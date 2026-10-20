/**
 * Pluggable LLM access. Nothing here is required: every caller degrades to a manual path when
 * AI_PROVIDER is unset. Configure with
 *   AI_PROVIDER=anthropic | gemini | openai      (openai also covers Mistral, Groq, Ollama… via AI_BASE_URL)
 *   AI_API_KEY=…   AI_MODEL=…   AI_BASE_URL=…    (base URL only for openai-compatible servers)
 *
 * Used for: reading ID documents from a photo (vision), repairing a broken recipe selector,
 * and proposing a recipe for a new portal from its page structure.
 */
import { cfg } from "../config.js";

export const aiEnabled = () => !!(cfg.aiProvider && (cfg.aiApiKey || cfg.aiProvider === "openai"));
/** True when the OpenAI-compatible endpoint is a local Ollama (free, nothing leaves the server). */
export const isOllama = () => cfg.aiProvider === "openai" && /11434|ollama/i.test(cfg.aiBaseUrl || "");

const DEFAULT_MODEL = { anthropic: "claude-sonnet-4-5", gemini: "gemini-2.5-flash", openai: "gpt-4o-mini", ollama: "qwen3-vl:8b" };
export const model = () => cfg.aiModel || (isOllama() ? DEFAULT_MODEL.ollama : DEFAULT_MODEL[cfg.aiProvider]);

/** Reachability, cached for 5 minutes, so the UI can say "configured but not running" instead of failing silently. */
let statusCache = { at: 0, ok: null, detail: "" };
export async function aiStatus(force = false) {
  if (!aiEnabled()) return { enabled: false, ok: false, detail: "not configured", model: null, local: false };
  const ttl = statusCache.ok ? 5 * 60e3 : 30e3; // re-check failures quickly, successes rarely
  if (!force && Date.now() - statusCache.at < ttl && statusCache.ok !== null) return { enabled: true, ...statusCache, model: model(), local: isOllama() };
  let ok = true, detail = "";
  if (cfg.aiProvider === "openai") {
    try {
      const r = await fetch(`${cfg.aiBaseUrl || "https://api.openai.com/v1"}/models`, { headers: cfg.aiApiKey ? { Authorization: `Bearer ${cfg.aiApiKey}` } : {}, signal: AbortSignal.timeout(5000) });
      if (!r.ok) { ok = false; detail = `endpoint answered ${r.status}`; }
      else if (isOllama()) { const j = await r.json(); const names = (j.data || []).map(m => m.id); if (!names.some(n => n === model() || n.startsWith(model() + ":") || n.split(":")[0] === model().split(":")[0])) { ok = false; detail = `model ${model()} not pulled (ollama pull ${model()})`; } }
    } catch (e) { ok = false; detail = isOllama() ? "Ollama not reachable: start it with `ollama serve` or the docker `ai` profile" : "endpoint not reachable: " + e.message; }
  }
  statusCache = { at: Date.now(), ok, detail };
  return { enabled: true, ok, detail, model: model(), local: isOllama() };
}

/** Ask for a JSON answer. `image` = { data: base64, mime }. Returns parsed JSON or throws. */
export async function askJson({ system, prompt, image, maxTokens = 1500 }) {
  if (!aiEnabled()) throw new Error("AI not configured (AI_PROVIDER / AI_API_KEY)");
  const text = await ask({ system, prompt, image, maxTokens });
  const j = firstJson(text);
  if (!j) throw new Error("AI returned no JSON: " + text.slice(0, 200));
  return j;
}
/** The first complete JSON object in a text; models sometimes answer with two objects, a trailing note or a ```json fence. */
export function firstJson(text) {
  const s = String(text || "");
  for (let i = s.indexOf("{"); i >= 0; i = s.indexOf("{", i + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let k = i; k < s.length; k++) {
      const c = s[k];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) { try { return JSON.parse(s.slice(i, k + 1)); } catch { break; } }
    }
  }
  return null;
}

export async function ask({ system, prompt, image, maxTokens = 1500 }) {
  const p = cfg.aiProvider;
  if (process.env.AI_DEBUG) console.log(`--- AI prompt (${prompt.length} chars) ---\n${system}\n${prompt}\n---`);
  if (p === "anthropic") {
    const content = [];
    if (image) content.push({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } });
    content.push({ type: "text", text: prompt });
    const r = await post("https://api.anthropic.com/v1/messages", { "x-api-key": cfg.aiApiKey, "anthropic-version": "2023-06-01" },
      { model: model(), max_tokens: maxTokens, system, messages: [{ role: "user", content }] });
    return r.content.map(c => c.text || "").join("");
  }
  if (p === "gemini") {
    const parts = [{ text: (system ? system + "\n\n" : "") + prompt }];
    if (image) parts.push({ inline_data: { mime_type: image.mime, data: image.data } });
    const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model()}:generateContent?key=${cfg.aiApiKey}`, {},
      { contents: [{ parts }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0 } });
    return r.candidates?.[0]?.content?.parts?.map(x => x.text || "").join("") || "";
  }
  if (isOllama()) return askOllama({ system, prompt, image, maxTokens });
  // openai-compatible (OpenAI, Mistral, Groq, …)
  const content = image
    ? [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } }]
    : prompt;
  const r = await post(`${cfg.aiBaseUrl || "https://api.openai.com/v1"}/chat/completions`, cfg.aiApiKey ? { Authorization: `Bearer ${cfg.aiApiKey}` } : {},
    { model: model(), max_tokens: maxTokens, temperature: 0, messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content }] });
  return r.choices?.[0]?.message?.content || "";
}

/**
 * Ollama's native chat API: lets us switch "thinking" off (qwen3-vl, qwen3, deepseek-r1 otherwise burn the whole
 * token budget on hidden reasoning and answer with an empty string) and force JSON output.
 */
async function askOllama({ system, prompt, image, maxTokens }) {
  const base = (cfg.aiBaseUrl || "http://localhost:11434").replace(/\/v1\/?$/, "");
  // keep_alive keeps the model in memory between guests (loading it again costs 10–30 s); num_ctx must hold
  // the image tokens (~1 000 for a 1 280 px photo) plus prompt and answer — Ollama's default 4 096 is too tight.
  const body = { model: model(), stream: false, format: "json", think: false, keep_alive: "2h", options: { temperature: 0, num_predict: maxTokens, num_ctx: 8192 },
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt, ...(image ? { images: [image.data] } : {}) }] };
  // Qwen3 also honours the "/no_think" soft switch in the prompt, for Ollama versions that ignore `think: false`.
  if (/qwen3/i.test(model())) body.messages[body.messages.length - 1].content += "\n/no_think";
  const call = async () => { try { return await post(`${base}/api/chat`, {}, body); } catch (e) { if (!/think/i.test(e.message)) throw e; delete body.think; return post(`${base}/api/chat`, {}, body); } };
  let text = answerText((await call()).message);
  if (/<think>/i.test(text) && !/<\/think>/i.test(text)) {
    // the model still "thought" and spent the whole budget on it: once more with room to finish
    body.options.num_predict = maxTokens * 4 + 2000;
    text = answerText((await call()).message);
  }
  return text;
}
const answerText = m => String((m?.content || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim() || m?.thinking || "");

/** Load the model into memory ahead of time (called when a guest opens the check-in page), so the photo read starts at once. */
let warming = 0;
export function warmUp() {
  if (!isOllama() || Date.now() - warming < 10 * 60e3) return;
  warming = Date.now();
  const base = (cfg.aiBaseUrl || "http://localhost:11434").replace(/\/v1\/?$/, "");
  fetch(`${base}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: model(), keep_alive: "2h" }), signal: AbortSignal.timeout(120e3) }).catch(() => { warming = 0; });
}

async function post(url, headers, body) {
  let res;
  try { res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(cfg.aiTimeoutMs) }); }
  catch (e) {
    const code = e.cause?.code || e.name || "";
    const where = new URL(url).origin;
    if (/TimeoutError|AbortError/.test(code)) throw new Error(`AI did not answer within ${Math.round(cfg.aiTimeoutMs / 1000)} s (${where}) — the model may still be loading; try again or raise AI_TIMEOUT_MS`);
    if (/ECONNREFUSED/.test(code)) throw new Error(`AI server not reachable at ${where}${isOllama() ? " — is Ollama running? Start it with: ollama serve (or open the Ollama app)" : ""}`);
    if (/ECONNRESET|UND_ERR_SOCKET|EPIPE/.test(code)) throw new Error(`AI server at ${where} dropped the connection${isOllama() ? " — Ollama probably ran out of memory or crashed; check the Ollama app, close other big apps, or use a smaller model" : ""}`);
    throw new Error(`AI request failed (${code || e.message}) at ${where}`);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`AI ${res.status}: ${(j.error?.message || JSON.stringify(j)).slice(0, 300)}`);
  return j;
}

/* ---------- task helpers ---------- */

/**
 * Read an identity document photo. Small local models read better when they transcribe first, so the
 * prompt asks for a transcript and then the fields; whatever key names or date formats come back are
 * normalised. Returns { fields, reason } where fields is null when nothing usable was read.
 */
export async function extractIdDocument(buffer, mime) {
  const image = { data: buffer.toString("base64"), mime };
  const prompt = `This is a photo of an identity document (passport, national ID card front or back, or driving licence) used for a lawful guest registration.
Step 1: transcribe every printed text line you can read, in reading order, into "transcript".
Step 2: fill the fields from that transcript. Labels may be in Italian (Cognome, Nome, Nato il, Luogo di nascita, Cittadinanza, Scadenza), German (Name, Vorname, Geburtsdatum, Geburtsort, Staatsangehörigkeit, Gültig bis), French or English.
Return ONLY this JSON object:
{"transcript": "...", "surname": "...", "name": "...", "sex": "M" or "F" or null, "birth_date": "YYYY-MM-DD", "birth_place": "...", "citizenship": "country name or ISO alpha-3", "doc_type": "passport" | "id_card" | "driving_licence" | "other", "doc_number": "...", "doc_issuer": "issuing country or authority", "expiry": "YYYY-MM-DD", "mrz": "the machine-readable lines with <<< joined by \\n, or null", "confidence": 0.0-1.0}
Use null for anything you cannot read. Never invent values.`;
  let raw = null, reason = null; const t0 = Date.now();
  try { raw = await askJson({ system: "You read identity documents accurately. Answer with JSON only.", prompt, image, maxTokens: 700 }); }
  catch (e) { reason = "ai_error: " + e.message.slice(0, 160); }
  let fields = raw ? normalizeIdFields(raw) : null;
  if (raw && !fields) {
    // one retry with a plainer request
    try { const again = await askJson({ system: "Answer with JSON only.", prompt: `Read the name, surname, date of birth (YYYY-MM-DD), nationality, document number and any machine-readable <<< lines from this ID document. JSON keys: surname, name, birth_date, citizenship, doc_number, mrz, doc_type.`, image, maxTokens: 500 }); fields = normalizeIdFields(again); }
    catch (e) { reason = "ai_error: " + e.message.slice(0, 160); }
    if (!fields) reason = reason || "ai_empty";
  }
  console.log(`id extract: ${fields ? "ok" : reason} in ${((Date.now() - t0) / 1000).toFixed(1)} s (${model()})`);
  return { fields, reason };
}

const KEYMAP = {
  surname: ["surname", "last_name", "lastname", "family_name", "familyname", "cognome", "nachname", "nom", "apellido", "name_surname"],
  name: ["name", "given_names", "given_name", "givenname", "first_name", "firstname", "forename", "nome", "vorname", "vornamen", "prenom", "prénom"],
  sex: ["sex", "gender", "sesso", "geschlecht", "sexe"],
  birth_date: ["birth_date", "birthdate", "date_of_birth", "dob", "data_di_nascita", "nato_il", "geburtsdatum", "date_de_naissance"],
  birth_place: ["birth_place", "birthplace", "place_of_birth", "luogo_di_nascita", "geburtsort", "lieu_de_naissance"],
  citizenship: ["citizenship", "nationality", "cittadinanza", "staatsangehoerigkeit", "staatsangehörigkeit", "nationalite", "nationalité", "country"],
  doc_type: ["doc_type", "document_type", "type", "document", "tipo_documento", "tipo", "dokumenttyp", "dokumentart", "art", "type_de_document"],
  doc_number: ["doc_number", "document_number", "number", "id_number", "passport_number", "numero", "numero_documento", "nummer", "dokumentnummer", "card_number"],
  doc_issuer: ["doc_issuer", "issuer", "issuing_authority", "issuing_country", "authority", "rilasciato_da", "behoerde", "behörde"],
  expiry: ["expiry", "expiry_date", "expires", "date_of_expiry", "scadenza", "gueltig_bis", "gültig_bis", "valid_until"],
  mrz: ["mrz", "machine_readable_zone", "mrz_lines"],
};
const COUNTRY3 = { italia: "ITA", italy: "ITA", italien: "ITA", italiana: "ITA", italian: "ITA", germania: "DEU", germany: "DEU", deutschland: "DEU", deutsch: "DEU", german: "DEU", tedesca: "DEU", austria: "AUT", oesterreich: "AUT", österreich: "AUT", austrian: "AUT", austriaca: "AUT", oesterreichisch: "AUT", österreichisch: "AUT", svizzera: "CHE", switzerland: "CHE", schweiz: "CHE", swiss: "CHE", francia: "FRA", france: "FRA", frankreich: "FRA", french: "FRA", francese: "FRA", spagna: "ESP", spain: "ESP", spanien: "ESP", spanish: "ESP", "regno unito": "GBR", "united kingdom": "GBR", british: "GBR", uk: "GBR", "paesi bassi": "NLD", netherlands: "NLD", niederlande: "NLD", dutch: "NLD", belgio: "BEL", belgium: "BEL", belgien: "BEL", polonia: "POL", poland: "POL", polen: "POL", "stati uniti": "USA", "united states": "USA", usa: "USA", american: "USA" };
const flat = s => String(s ?? "").trim();
const toIso = v => {
  const s = flat(v); if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-zäöü]+)\s+(\d{4})/); if (m) { const mi = ["jan", "feb", "mar", "apr", "ma", "jun", "jul", "aug", "sep", "o", "nov", "d"].findIndex(x => m[2].toLowerCase().startsWith(x)); if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  return null;
};
/** Map whatever keys/formats the model produced onto our guest fields. Returns null when neither a name nor an MRZ was read. */
export function normalizeIdFields(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Array.isArray(raw)) raw = raw[0] || {};
  if (raw.fields && typeof raw.fields === "object") raw = { ...raw, ...raw.fields };
  if (raw.data && typeof raw.data === "object") raw = { ...raw, ...raw.data };
  const lower = {}; for (const [k, v] of Object.entries(raw)) lower[k.toLowerCase().replace(/[\s-]+/g, "_")] = v;
  const pick = key => { for (const alias of KEYMAP[key]) { const v = lower[alias]; if (v !== undefined && v !== null && flat(v) !== "" && !/^(null|n\/a|unknown|not legible)$/i.test(flat(v))) return v; } return null; };
  const out = {};
  out.surname = pick("surname") ? flat(pick("surname")).toUpperCase() : null;
  out.name = pick("name") ? flat(pick("name")).toUpperCase() : null;
  if (out.surname && !out.name && /\s/.test(out.surname) && !lower.given_names) { /* a single "name" field holding both: leave as is, host can split */ }
  const sex = flat(pick("sex")).toUpperCase(); out.sex = /^(M|MALE|MAN|MASCHIO|MASCHILE|MÄNNLICH|MAENNLICH|UOMO|HOMME|MASCULIN)$/.test(sex) ? "M" : /^(F|W|FEMALE|WOMAN|FEMMINA|FEMMINILE|WEIBLICH|DONNA|FEMME|FÉMININ|FEMININ)$/.test(sex) ? "F" : null;
  out.birth_date = toIso(pick("birth_date"));
  out.birth_place = pick("birth_place") ? flat(pick("birth_place")).replace(/\s*\(.*?\)\s*$/, "").toUpperCase() : null;
  const cit = flat(pick("citizenship")); out.citizenship = cit ? (COUNTRY3[cit.toLowerCase()] || (cit.length === 3 ? cit.toUpperCase() : cit.toUpperCase())) : null;
  const dt = flat(pick("doc_type")).toLowerCase(); out.doc_type = /pass|reisep/.test(dt) ? "passport" : /driv|patente|führer|fuehrer|permis/.test(dt) ? "driving_licence" : /\bid\b|ident|carta|personal|ausweis|cie|cni/.test(dt) ? "id_card" : dt ? "other" : null;
  out.doc_number = pick("doc_number") ? flat(pick("doc_number")).replace(/\s+/g, "").toUpperCase() : null;
  const iss = flat(pick("doc_issuer")); out.doc_issuer = iss ? (COUNTRY3[iss.toLowerCase()] || iss.toUpperCase()) : null;
  out.expiry = toIso(pick("expiry"));
  const mrz = pick("mrz"); out.mrz = mrz ? (Array.isArray(mrz) ? mrz.join("\n") : flat(mrz)).replace(/\\n/g, "\n") : null;
  out.confidence = typeof raw.confidence === "number" ? raw.confidence : null;
  out.transcript = typeof raw.transcript === "string" ? raw.transcript.slice(0, 2000) : null;
  if (!out.surname && !out.name && !out.mrz) return null;
  return out;
}

/** Given a failed recipe step and a summary of the page's controls, propose a new selector. */
export async function repairSelector(step, controls) {
  const j = await askJson({
    system: "You fix browser-automation selectors. Answer with JSON only.",
    prompt: `A recipe step failed because its selector no longer matches.\nStep: ${JSON.stringify(step)}\nControls on the page (CSS selector → description):\n${controls}\n\nReturn {"selector": "<css selector of the control that this step clearly meant>", "confidence": 0-1, "reason": "..."}. If nothing fits, selector null.`,
    maxTokens: 300,
  });
  return j.selector && j.confidence >= 0.6 ? j.selector : null;
}

/** Propose recipe steps for ONE page, given its controls and the goal. Used by the discovery loop. */
/** The host's data, as the model should see it: one line per group, with the Italian words portals use. */
export const PLACEHOLDER_GUIDE = `login: {{user}} username / e-mail (nome utente, codice) · {{password}}
accommodation: {{apartment}} name (struttura, denominazione) · {{address}} (indirizzo) · {{city}} (comune) · {{cin}} · {{cir}} · {{owner_name}} (titolare, gestore) · {{owner_email}}
declared month (periodo, mese/anno di riferimento, competenza) — take the format the field wants: {{period}} YYYY-MM · {{period_mm_yyyy}} MM/YYYY · {{period_month}} M · {{period_mm}} MM · {{period_year}} YYYY · {{period_name_it}} Italian month name · {{period_first_day}} {{period_last_day}} YYYY-MM-DD · {{period_first_day_it}} {{period_last_day_it}} DD/MM/YYYY
today (data dichiarazione, data versamento): {{today}} YYYY-MM-DD · {{today_it}} DD/MM/YYYY
counts: {{arrivals}} arrivals (arrivi) · {{arrivals_it}} Italian arrivals · {{arrivals_foreign}} foreign arrivals · {{guests}} guests (ospiti) · {{taxable_nights}} taxable nights (pernottamenti imponibili) · {{nights}} all nights (pernottamenti totali) · {{presences}} presences (presenze)
money: {{amount}} tax due, decimal point (importo, imposta dovuta/versata) · {{amount_comma}} same with decimal comma
files: {{file:receipt}} payment receipt PDF (ricevuta, quietanza) · {{file:istat_csv}} ISTAT CSV · {{file:guest_list_csv}} guest list CSV · {{file:guest_ids}} guest ID scans`;

/**
 * Map the numbered controls of one portal page to the host's placeholders and propose the steps for it.
 * `controls` is the numbered list from builder.js; `history` what was done on earlier pages; `feedback` the
 * host's correction for this page, if any.
 */
export async function proposeSteps({ goal, url, controls, history = [], feedback = "" }) {
  const done = history.slice(-12).join("; ");
  return askJson({
    system: "You match the fields of a web form on an Italian municipal portal to a host's data placeholders. Answer with one JSON object only.",
    prompt: `Task: ${goal}. The host runs your steps every month; real data replaces the placeholders.
Page: ${url}${done ? `\nDone on earlier pages: ${done}` : ""}${feedback ? `\nHost feedback — follow it: ${feedback}` : ""}

Placeholders:
${PLACEHOLDER_GUIDE}

Controls:
${controls}

Reply shape (numbers are examples):
{"steps":[{"control":2,"action":"select","value":"{{period}}"},{"control":3,"action":"fill","value":"{{arrivals}}"},{"control":7,"action":"check","value":"true"},{"control":9,"action":"upload","value":"{{file:receipt}}"},{"control":11,"action":"click"}],"done":true,"note":"Declaration form: period, arrivals, receipt, then Invia."}

Rules:
- control = the number in [brackets]; action = fill | select | check | upload | click.
- value = one {{…}} token copied from the Placeholders list. Never write a number, date, month or text of your own.
- select: options that are months, years or dates → the period placeholder in the options' format (options like 2026-01 → {{period}}; 01/2026 → {{period_mm_yyyy}}; marzo → {{period_name_it}}). Any other select → one listed option value.
- radio: check exactly ONE per group, the ordinary/standard one. checkbox (consent): "true".
- Skip fields that are already filled (shown as = "…") and controls with no matching placeholder (search, print, logout).
- Login page: {{user}}, {{password}}, then click the login button.
- note: one sentence — what this page is and what you propose. Nothing has run yet.
- End with the click that leads on and "done": false. Only when that click sends the final declaration: "done": true.`,
    maxTokens: 900,
  });
}