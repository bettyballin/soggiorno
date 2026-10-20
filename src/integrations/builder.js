/**
 * Visual recipe builder: the host never sees recipe JSON. The server keeps a real browser open on the
 * portal, sends back a screenshot plus the position of every form control, the host (or the AI) says
 * what goes into which field, the server applies it, takes the next page, and at the end compiles the
 * recipe that the scheduler will run every month.
 *
 * Supported controls: text/number/date/email/password inputs and textareas (fill), drop-downs (select),
 * checkboxes and radio buttons (check), file inputs (upload: generated CSVs, the month's guest IDs, the
 * recorded payment receipt, or a fixed file the host uploads during set-up), buttons and links (click).
 * "Back" replays the recorded steps from the start up to the previous page, so a multi-page form can be
 * corrected without starting over. A session lives in memory for 20 minutes of inactivity.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { cfg } from "../config.js";
import { aiEnabled, proposeSteps } from "./ai.js";
import { PLACEHOLDERS, FILE_PLACEHOLDERS } from "./recipes.js";

const sessions = new Map();
const TTL = 20 * 60e3;
const fill = (s, data) => String(s ?? "").replace(/\{\{(\w+)\}\}/g, (_, k) => data[k] ?? "");
const loc = (page, s) => /^getBy\w+\(/.test(s) ? new Function("page", "return page." + s)(page) : page.locator(s);
const GOALS = {
  comune: "file the monthly tourist-tax declaration (imposta di soggiorno) for one accommodation",
  istat: "file the monthly ISTAT tourist-flow declaration (arrivi e presenze) for one accommodation",
};
export const FIXED_DIR = path.join(cfg.uploadDir, "recipe-files");

setInterval(() => { for (const [id, s] of sessions) if (Date.now() - s.lastUsed > TTL) abortBuilder(id); }, 60e3).unref();

async function launch() {
  let pw; try { pw = await import("playwright"); } catch { throw new Error("Playwright is not installed on this server (npm i playwright && npx playwright install chromium)"); }
  try { return await pw.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }); }
  catch (e) { throw new Error("browser not available: " + e.message.split("\n")[0]); }
}

/** Every visible control on the page with a stable selector, a human label and its box on the full-page screenshot. */
async function controlsOf(page) {
  return page.evaluate(() => {
    const out = []; const seen = new Set();
    const clean = s => String(s || "").trim().replace(/\s+/g, " ");
    const label = el => clean(el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.placeholder || el.closest("label")?.innerText || el.title || "").slice(0, 70);
    const sel = el => {
      const tag = el.tagName.toLowerCase(), type = (el.type || "").toLowerCase();
      if (el.id) return "#" + CSS.escape(el.id);
      if (el.name && (type === "radio" || type === "checkbox")) return `${tag}[name="${el.name}"][value="${(el.value || "").replace(/"/g, '\\\\"')}"]`;
      if (el.name) return `${tag}[name="${el.name}"]`;
      const t = clean(el.innerText).slice(0, 30); return t ? `text=${t}` : null;
    };
    for (const el of document.querySelectorAll("input, select, textarea, button, a[href], [role=button], [contenteditable=true]")) {
      const type = (el.type || "").toLowerCase();
      if (type === "hidden" || !(el.offsetWidth || el.offsetHeight)) continue;
      const s = sel(el); if (!s || seen.has(s)) continue; seen.add(s);
      const r = el.getBoundingClientRect();
      const tag = el.tagName.toLowerCase();
      const kind = tag === "select" ? "select" : tag === "textarea" || el.isContentEditable ? "text" : tag === "input" ? (["submit", "button", "image", "reset"].includes(type) ? "button" : ["checkbox", "radio"].includes(type) ? "check" : type === "file" ? "file" : "text") : "button";
      const text = clean(el.innerText || el.value).slice(0, 50);
      const lab = label(el) || (kind === "check" ? clean(el.value) : "") || text;
      const group = kind === "check" ? clean(el.closest("fieldset")?.querySelector("legend")?.innerText || "").slice(0, 50) || (type === "radio" ? el.name : "") : "";
      out.push({ selector: s, kind, type, label: lab, text, group, multiple: !!el.multiple, accept: el.accept || "",
        options: tag === "select" ? [...el.options].slice(0, 60).map(o => ({ value: o.value, label: clean(o.label).slice(0, 50) })) : undefined,
        box: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) } });
    }
    return out.slice(0, 120).map((c, i) => ({ id: i + 1, ...c }));
  });
}
/** The numbered control list the model sees: kind, label, group for radios, option values (format visible), no selectors. */
const summary = controls => controls.map(c => {
  const kind = c.kind === "check" ? c.type : c.kind === "text" && ["number", "date", "email", "tel", "password"].includes(c.type) ? c.type : c.kind === "button" && c.type === "a" ? "link" : c.kind;
  const opts = c.options ? ` options: ${c.options.slice(0, 12).map(o => o.value + (o.label && o.label !== o.value ? "=" + o.label : "")).join(" | ")}${c.options.length > 12 ? ` (+${c.options.length - 12} more)` : ""}` : "";
  const current = c.kind === "text" && c.label && c.text && c.type !== "password" ? ` = "${c.text.slice(0, 40)}"` : "";
  return `[${c.id}] ${kind} "${c.label || c.text || ""}"${current}${c.group ? ` (group: ${c.group})` : ""}${opts}`;
}).join("\n");

const norm = x => String(x ?? "").toLowerCase().replace(/^(input|select|textarea|button|a)(?=[#.\[])/, "").replace(/["'`\s]/g, "");
const ACTIONS = { fill: "fill", type: "fill", input: "fill", enter: "fill", write: "fill", select: "select", choose: "select", selectoption: "select", check: "check", tick: "check", radio: "check", upload: "upload", attach: "upload", file: "upload", setinputfiles: "upload", click: "click", press: "click", submit: "click", tap: "click", goto: "goto" };
/** Find the control an AI step means: number, exact/loose selector, id/name, or label text. Small models answer in every format. */
export function findControl(controls, st) {
  const ref = st.control ?? st.id ?? st.field ?? st.number ?? st.n ?? st.index;
  const num = typeof ref === "number" ? ref : /^\s*\[?#?(\d+)\]?\s*$/.test(String(ref ?? "")) ? +String(ref).match(/\d+/)[0] : /^\s*\[?(\d+)\]?\s*$/.test(String(st.selector ?? "")) ? +String(st.selector).match(/\d+/)[0] : null;
  if (num != null) { const c = controls.find(x => x.id === num); if (c) return c; }
  const sel = st.selector ?? (typeof ref === "string" ? ref : "") ?? "";
  if (!sel && !st.label) return null;
  let c = controls.find(x => x.selector === sel) || controls.find(x => norm(x.selector) === norm(sel));
  if (c) return c;
  const key = norm(sel).replace(/^text=/, "").replace(/^#/, "").replace(/^\[name=(.*)\]$/, "$1");
  c = controls.find(x => { const m = x.selector.match(/^#(.+)$|\[name="([^"]+)"\]/); return m && norm(m[1] || m[2]) === key; });
  if (c) return c;
  if (/type=["']?submit/i.test(sel)) { c = controls.find(x => x.kind === "button" && x.type === "submit"); if (c) return c; }
  const txt = norm(st.label || sel.replace(/^text=/, ""));
  return txt.length > 1 ? controls.find(x => norm(x.label) === txt || norm(x.text) === txt) || controls.find(x => (norm(x.label) || norm(x.text)) && (norm(x.label + x.text).includes(txt) || txt.includes(norm(x.label) || "\u0000"))) : null;
}
/** Without (usable) AI: recognise a plain login page and pre-fill it. */
export function loginGuess(controls) {
  const pw = controls.find(c => c.type === "password"); if (!pw) return [];
  const user = controls.filter(c => c.kind === "text" && c.type !== "password" && c.id < pw.id).pop();
  const btn = controls.find(c => c.kind === "button" && c.id > pw.id && /accedi|entra|login|log in|sign in|invia|conferma|continua|ok/i.test(c.label + " " + c.text)) || controls.find(c => c.kind === "button" && c.id > pw.id);
  return [user && { control: user.id, action: "fill", value: "{{user}}" }, { control: pw.id, action: "fill", value: "{{password}}" }, btn && { control: btn.id, action: "click", value: "" }].filter(Boolean);
}

async function snapshot(s) {
  const page = s.page;
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
  const controls = await controlsOf(page);
  const name = `builder-${s.id}-${s.pages.length + 1}-${Date.now()}.png`;
  await page.screenshot({ path: path.join(s.shotDir, name), fullPage: true });
  const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  const view = { n: s.pages.length + 1, url: page.url(), title: await page.title(), shot: name, size, controls };
  s.pages.push(view); s.lastUsed = Date.now();
  return view;
}

/* ---------- clean up what small models suggest ---------- */
const VALID = new Set(PLACEHOLDERS);
const FILE_KINDS = Object.keys(FILE_PLACEHOLDERS).filter(k => k !== "fixed");
const FILE_ALIASES = [[/ricevut|receipt|quietanz|pagament|versament|payment|f24|pagopa/i, "receipt"], [/istat|statist|flussi|movimento/i, "istat_csv"], [/elenco|lista|list|ospiti|guests?|csv/i, "guest_list_csv"], [/document|identit|\bid\b|passport|carta/i, "guest_ids"]];
/** What a field most likely wants, from its label (Italian and English portals). */
const LABEL_HINTS = [
  [/struttur|alloggi|immobil|denominaz|apartment|property|esercizio/i, "{{apartment}}"],
  [/indirizz|address|via\b/i, "{{address}}"], [/\bcomune\b|citt[aà]|city/i, "{{city}}"],
  [/\bcin\b|codice identificativo nazionale/i, "{{cin}}"], [/\bcir\b|codice identificativo regionale/i, "{{cir}}"],
  [/e-?mail|pec/i, "{{owner_email}}"], [/titolare|gestore|nome e cognome|owner|host name/i, "{{owner_name}}"],
  [/arriv.*(ital)/i, "{{arrivals_it}}"], [/arriv.*(stran|ester|foreign)/i, "{{arrivals_foreign}}"],
  [/pernott.*(impon|tassab|soggett)|notti.*impon|taxable/i, "{{taxable_nights}}"], [/pernott|notti|nights/i, "{{taxable_nights}}"],
  [/presenz|presences/i, "{{presences}}"], [/arriv|arrivals|check-?in/i, "{{arrivals}}"], [/ospiti|persone|guests|pax/i, "{{guests}}"],
  [/importo|ammontare|totale|amount|imposta.*(dovut|versat)|€|euro/i, "{{amount}}"],
  [/dal\b|inizio|from|first day/i, "{{period_first_day}}"], [/\bal\b|fine|to\b|last day/i, "{{period_last_day}}"],
  [/data|date|giorno/i, "{{today}}"],
  [/anno|year/i, "{{period_year}}"], [/periodo|mese|month|period|competenza|riferimento/i, "{{period}}"],
];
const periodFor = opts => {
  const v = (opts || []).map(o => o.value).filter(Boolean);
  if (v.some(x => /^\d{4}-\d{2}$/.test(x))) return "{{period}}";
  if (v.some(x => /^\d{2}\/\d{4}$/.test(x))) return "{{period_mm_yyyy}}";
  if (v.some(x => /^(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)$/i.test(x))) return "{{period_name_it}}";
  if (v.length >= 12 && v.some(x => /^0?\d$|^1[0-2]$/.test(x))) return v.some(x => /^0\d$/.test(x)) ? "{{period_mm}}" : "{{period_month}}";
  return null;
};
/**
 * Turn an AI step value into something that works every month: known placeholders stay, literal or
 * made-up values are replaced by what the field's label asks for. Returns { value, guess } — guess means
 * the host should look at it.
 */
function fixValue(c, action, raw, isLogin) {
  const v = String(raw ?? "").trim(), label = `${c.label} ${c.text}`;
  if (action === "upload") {
    const m = v.match(/\{\{file:([^}]+)\}\}/); const k = m?.[1];
    if (k && (FILE_KINDS.includes(k) || k.startsWith("fixed:"))) return { value: v };
    const alias = FILE_ALIASES.find(([re]) => re.test(`${k || v} ${label}`));
    return alias ? { value: `{{file:${alias[1]}}}`, guess: true } : { value: "{{file:receipt}}", guess: true };
  }
  if (action === "click") return { value: "" };
  if (action === "check") return { value: /^(false|0|no|off|uncheck)$/i.test(v) ? "false" : "true" };
  const placeholders = v.match(/\{\{\w+\}\}/g) || [];
  const allValid = placeholders.length && placeholders.every(x => VALID.has(x));
  const loginOnly = placeholders.some(x => x === "{{user}}" || x === "{{password}}");
  if (c.type === "password") return { value: "{{password}}" };
  if (allValid && !(loginOnly && !isLogin)) {
    if (action === "select" && c.options && v === "{{period}}") return { value: periodFor(c.options) || v };
    return { value: v };
  }
  if (isLogin && c.kind === "text") return { value: "{{user}}", guess: !loginOnly };
  if (action === "select") {
    if (/periodo|mese|month|period|competenza|riferimento/i.test(label) || /^\d{4}-\d{2}$|^\d{2}\/\d{4}$/.test(v)) { const p = periodFor(c.options); if (p) return { value: p, guess: false }; }
    const o = c.options?.find(o => o.value === v) || c.options?.find(o => norm(o.label) === norm(v));
    return { value: o ? o.value : (c.options?.[0]?.value ?? ""), guess: true };   // a fixed choice (e.g. tipo di dichiarazione)
  }
  if (c.type === "date") return { value: /\b(dal|inizio|from)\b/i.test(label) ? "{{period_first_day}}" : /\b(al|fine|to)\b/i.test(label) ? "{{period_last_day}}" : "{{today}}", guess: !/data|date/i.test(label) };
  const hint = LABEL_HINTS.find(([re]) => re.test(label));
  if (hint) return { value: c.type === "number" || hint[1] !== "{{amount}}" ? hint[1] : (/,/.test(v) ? "{{amount_comma}}" : "{{amount}}"), guess: false };
  if (/^\d{4}-\d{2}$/.test(v)) return { value: "{{period}}", guess: true };
  if (/^\d{2}\/\d{4}$/.test(v)) return { value: "{{period_mm_yyyy}}", guess: true };
  return { value: v, guess: true };   // a literal the host may really want (e.g. a fixed code) — flag it
}

/** AI proposal for the current page, mapped onto the page's control ids. */
async function suggest(s, feedback) {
  const view = s.pages[s.pages.length - 1];
  const login = loginGuess(view.controls);
  if (!aiEnabled()) return login.length ? { steps: login, note: "Looks like a login page: username, password and the login button are pre-filled.", done: false } : null;
  let prop;
  try { prop = await proposeSteps({ goal: GOALS[s.type] || GOALS.comune, url: view.url, controls: summary(view.controls), history: s.history, feedback }); }
  catch (e) {
    console.error("builder ai:", e.message);
    return { steps: login, note: `AI could not help (${e.message.slice(0, 160)})${login.length ? " — login fields pre-filled without AI." : ""}`, done: false };
  }
  const raw = Array.isArray(prop) ? prop : prop.steps || prop.actions || [];
  console.log("builder ai (raw):", JSON.stringify(prop));
  const seen = new Set(), radios = new Set(), steps = [];
  const isLogin = view.controls.some(c => c.type === "password");
  for (const st of raw) {
    if (!st || typeof st !== "object") continue;
    const c = findControl(view.controls, st); if (!c || seen.has(c.id)) continue;
    const verb = String(st.action || "").toLowerCase().replace(/[^a-z]/g, "");
    const a = ACTIONS[verb] || null;
    if (a === "click" && c.kind !== "button" && c.kind !== "check") continue;   // "click" on a text field / select / file input does nothing useful
    const action = c.kind === "file" ? "upload" : c.kind === "check" ? "check" : c.kind === "select" ? "select" : c.kind === "button" ? "click" : a === "click" ? "click" : "fill";
    if (action === "check") {
      const off = /^un|^deselect|^clear/.test(verb) || /^(false|0|no|off)$/i.test(String(st.value ?? ""));
      if (c.type === "radio") { const group = c.selector.match(/\[name="([^"]+)"\]/)?.[1] || c.selector; if (off || radios.has(group)) continue; radios.add(group); }
      seen.add(c.id); steps.push({ control: c.id, action, value: off ? "false" : "true" }); continue;
    }
    const { value, guess } = fixValue(c, action, st.value, isLogin);
    seen.add(c.id); steps.push({ control: c.id, action, value, ...(guess ? { guess: true } : {}), ...(st.submit ? { submit: true } : {}) });
  }
  const done = !!(prop.done ?? prop.final ?? prop.complete);
  if (done && !login.length && steps.length && steps[steps.length - 1].action === "click") steps[steps.length - 1].submit = true;
  if (!steps.length && login.length) return { steps: login, note: "The AI answer did not fit this page; login fields pre-filled instead.", done: false };
  // small models narrate as if they had acted ("logged in successfully") — drop such notes, nothing has run yet
  let note = String(prop.note || prop.comment || "").trim();
  if (/\b(successfully|logged in|submitted|completed|was sent|have (filled|entered|clicked)|ho (inserito|cliccato|inviato)|inviat[oa] con successo|accesso effettuato)\b/i.test(note)) note = "";
  console.log("builder ai (used):", steps.map(x => `${x.control}=${x.action}${x.value ? " " + x.value : ""}${x.guess ? " (guess)" : ""}${x.submit ? " SUBMIT" : ""}`).join(" · ") || "nothing");
  return { steps, note: steps.length ? note : `The AI made no usable suggestion for this page${note ? ": " + note : ""}. Pick the fields yourself or tell it what to do below.`, done };
}

/** Map previously applied steps of a page back onto its (re-captured) controls, so the host can edit them. */
const choicesFor = (view, steps) => steps.map(st => { const c = view.controls.find(x => x.selector === st.selector); return c ? { control: c.id, action: st.action, value: st.value || "", submit: !!st.submit } : null; }).filter(Boolean);

export async function startBuilder({ ownerId, url, type, data, portalId, resolveFile }) {
  const browser = await launch();
  const id = crypto.randomBytes(8).toString("hex");
  const shotDir = path.join(cfg.uploadDir, "shots"); fs.mkdirSync(shotDir, { recursive: true }); fs.mkdirSync(FIXED_DIR, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const s = { id, ownerId, type, data, resolveFile, portalId: portalId || null, browser, page, start: url, pageSteps: [], history: [], pages: [], shotDir, lastUsed: Date.now() };
  sessions.set(id, s);
  try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }); }
  catch (e) {
    await abortBuilder(id);
    const m = e.message.split("\n")[0];
    const why = /ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(m) ? "this address does not exist (no such domain). Check the portal address in the portal settings — copy it from the browser after opening the portal yourself."
      : /ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|Timeout/i.test(m) ? "the portal did not answer. It may be down or only reachable from Italy / during office hours — try again later."
      : /ERR_CERT|SSL/i.test(m) ? "the portal's security certificate was refused." : m;
    throw new Error("could not open the portal: " + why);
  }
  const view = await snapshot(s);
  return { session: id, page: view, ai: aiEnabled(), suggestion: await suggest(s) };
}

const get = (id, ownerId) => { const s = sessions.get(id); if (!s || s.ownerId !== ownerId) throw new Error("builder session expired – start again"); s.lastUsed = Date.now(); return s; };

/** Execute one recorded step on the live page (used by apply and by the replay after "back"). */
async function exec(s, st) {
  const v = fill(st.value, s.data);
  const l = loc(s.page, st.selector);
  if (st.action === "fill") await l.fill(v, { timeout: 8000 });
  else if (st.action === "select") await l.selectOption(v, { timeout: 8000 });
  else if (st.action === "check") await l.setChecked(v !== "false" && v !== "0", { timeout: 8000 });
  else if (st.action === "upload") {
    let files = await s.resolveFile(st.value, { sample: true });
    if (!files.length) throw new Error("no file available for " + st.value);
    const multiple = await l.evaluate(el => !!el.multiple).catch(() => false);
    await l.setInputFiles(multiple ? files : files[0], { timeout: 8000 });
  }
  else if (st.action === "click") { await l.click({ timeout: 8000 }); await s.page.waitForLoadState("domcontentloaded").catch(() => {}); }
}

/**
 * Apply the host's choices for the current page: [{control, action: fill|select|check|upload|click, value, submit}].
 * A step marked `submit` is recorded (with a pause before it) but never executed; it ends the recipe.
 */
export async function applyBuilder(id, ownerId, steps) {
  const s = get(id, ownerId);
  const view = s.pages[s.pages.length - 1];
  const applied = [], failed = [];
  let finished = false;
  for (const st of steps) {
    const c = view.controls.find(x => x.id === +st.control); if (!c) continue;
    const rec = { action: st.action, selector: c.selector, value: st.value ?? "", label: c.label };
    if (st.submit) { applied.push({ action: "pause" }, { ...rec, action: "click", submit: true }); s.history.push(`SUBMIT (not executed): ${c.label}`); finished = true; break; }
    try { await exec(s, rec); applied.push(rec); s.history.push(`${st.action} "${c.label || c.text || c.selector}"${rec.value ? " = " + rec.value : ""}`); }
    catch (e) { failed.push({ control: c.id, label: c.label, error: e.message.split("\n")[0] }); s.history.push(`FAILED ${st.action} "${c.label || c.text || c.selector}": ${e.message.split("\n")[0].slice(0, 80)}`); }
  }
  s.pageSteps.push(applied);
  if (finished) { const recipe = compile(s); await abortBuilder(id); return { finished: true, failed, recipe }; }
  const next = await snapshot(s);
  return { finished: false, failed, page: next, ai: aiEnabled(), suggestion: await suggest(s) };
}

export async function suggestBuilder(id, ownerId, feedback) { const s = get(id, ownerId); return suggest(s, feedback); }

/** One page back: replay everything up to the previous page and hand back that page's own choices for editing. */
export async function backBuilder(id, ownerId) {
  const s = get(id, ownerId);
  if (s.pageSteps.length === 0) throw new Error("already on the first page");
  const previous = s.pageSteps.pop();                 // the steps that were applied on the page we return to
  s.pages.pop(); s.history = s.history.slice(0, Math.max(0, s.history.length - previous.length));
  await s.page.goto(s.start, { waitUntil: "domcontentloaded", timeout: 30000 });
  for (const pageSteps of s.pageSteps) for (const st of pageSteps) { if (st.action === "pause" || st.submit) continue; try { await exec(s, st); } catch (e) { throw new Error(`could not replay “${st.label || st.selector}”: ${e.message.split("\n")[0]}`); } }
  s.pages.pop();                                      // snapshot() re-captures the page we return to
  const view = await snapshot(s);
  return { page: view, ai: aiEnabled(), choices: choicesFor(view, previous), suggestion: null };
}

/** Go back to the start page, forgetting every step. */
export async function restartBuilder(id, ownerId) {
  const s = get(id, ownerId); s.pageSteps = []; s.history = []; s.pages = [];
  await s.page.goto(s.start, { waitUntil: "domcontentloaded", timeout: 30000 });
  const view = await snapshot(s);
  return { page: view, ai: aiEnabled(), suggestion: await suggest(s) };
}

/** Store a file the host uploads during set-up (a form that always wants the same attachment). Returns the value token. */
export function storeFixedFile(file) {
  fs.mkdirSync(FIXED_DIR, { recursive: true });
  const name = crypto.randomBytes(8).toString("hex") + path.extname(file.originalname || "").toLowerCase().slice(0, 8);
  fs.renameSync(file.path, path.join(FIXED_DIR, name));
  return `{{file:fixed:${name}:${(file.originalname || "file").replace(/[^\w.\-]+/g, "_").slice(0, 60)}}}`;
}

const compile = s => {
  const steps = s.pageSteps.flat();
  return { name: `${s.type} recipe ${new Date().toISOString().slice(0, 10)}`, start: s.start, pages: s.pages.map(p => ({ title: p.title, url: p.url })),
    steps: steps.map(({ label, submit, ...st }) => st), labels: steps.filter(x => x.label).map(x => ({ selector: x.selector, label: x.label })) };
};

/** Finish without a submit step (the host could not find one): the recipe ends with a pause for review. */
export async function finishBuilder(id, ownerId) { const s = get(id, ownerId); if (!s.pageSteps.flat().some(x => x.action === "pause")) s.pageSteps.push([{ action: "pause" }]); const r = compile(s); await abortBuilder(id); return r; }

export async function abortBuilder(id) { const s = sessions.get(id); if (!s) return; sessions.delete(id); try { await s.browser.close(); } catch {} }
export const builderSessions = () => sessions.size;