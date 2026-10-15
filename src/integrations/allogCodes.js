/**
 * Alloggiati Web code tables and the resolver that turns guest data into schedina codes.
 *
 * The web service hands out its decode tables through Tabella(Utente, token, tipo). Table names used
 * here: "Luoghi" (comuni + stati), "Tipi_Documento", "Tipi_Alloggiato". The rows come back as text,
 * one entry per line, fields separated by ";" (code;description;province;…). The parser is tolerant;
 * verify the exact names against the WS manual your Questura provides and adjust TABLES below.
 *
 * Resolution order per field: a manual override stored on the guest → exact match → normalised match
 * → alias/ISO lookup → fuzzy match (Dice coefficient ≥ 0.85). Anything unresolved is reported so the
 * host can fix it in the UI; the schedina is never sent with guessed codes.
 */
import { db, decrypt } from "../db.js";
import * as allog from "./alloggiati.js";
import { COUNTRIES_IT, COUNTRY_ALIASES } from "../data/countries.js";

export const TABLES = ["Luoghi", "Tipi_Documento", "Tipi_Alloggiato"];
const GLOBAL = 0; // tables are the same for everybody; stored once under owner_id 0

const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ']/g, " ").replace(/\s+/g, " ").trim();

/** Download all tables with one host's credentials. Returns counts per table. */
export async function syncTables(portal) {
  const creds = decrypt(portal.credentials_enc);
  if (!creds) throw new Error("no Alloggiati credentials stored");
  const token = await allog.generateToken(creds);
  const counts = {};
  const ins = db.prepare("INSERT OR REPLACE INTO allog_codes (owner_id, tipo, code, label, extra) VALUES (?,?,?,?,?)");
  for (const tipo of TABLES) {
    const r = await allog.tabella({ user: creds.user, token, tipo });
    if (!r.ok) throw new Error(`Tabella ${tipo}: ${r.error}`);
    const rows = parseTable(r.xml);
    db.exec("BEGIN");
    try { db.prepare("DELETE FROM allog_codes WHERE owner_id=? AND tipo=?").run(GLOBAL, tipo); for (const row of rows) ins.run(GLOBAL, tipo, row.code, row.label, row.extra); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
    counts[tipo] = rows.length;
  }
  return counts;
}
/** Parse the text body of a Tabella response: "code;label;extra;…" per line. Exported for tests. */
export function parseTable(xmlOrText) {
  const body = (xmlOrText.match(/<CSV>([\s\S]*?)<\/CSV>/i) || xmlOrText.match(/<TabellaResult>([\s\S]*?)<\/TabellaResult>/i) || [, xmlOrText])[1];
  const text = body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^codice/i.test(l)).map(l => { const f = l.split(";"); return { code: f[0].trim(), label: (f[1] || "").trim(), extra: (f[2] || "").trim() }; }).filter(r => r.code && r.label);
}
export const tablesLoaded = () => db.prepare("SELECT COUNT(*) c FROM allog_codes").get().c > 0;

/** Free-text search in a table, for the owner's "fix code" dialog. */
export function search(tipo, q, limit = 15) {
  const n = norm(q);
  if (!n) return [];
  return db.prepare("SELECT code, label, extra FROM allog_codes WHERE owner_id=? AND tipo=? AND label LIKE ? ORDER BY length(label) LIMIT ?").all(GLOBAL, tipo, `%${n.split(" ")[0]}%`, 200)
    .map(r => ({ ...r, score: dice(norm(r.label), n) })).sort((a, b) => b.score - a.score).slice(0, limit);
}

function lookup(tipo, label, { onlyStates = false, onlyComuni = false } = {}) {
  const n = norm(label); if (!n) return null;
  let rows = db.prepare("SELECT code, label, extra FROM allog_codes WHERE owner_id=? AND tipo=?").all(GLOBAL, tipo);
  if (onlyStates) rows = rows.filter(r => r.extra === "ES" || /^1/.test(r.code));
  if (onlyComuni) rows = rows.filter(r => r.extra !== "ES" && !/^1/.test(r.code));
  const exact = rows.find(r => norm(r.label) === n); if (exact) return exact;
  let best = null, bs = 0;
  for (const r of rows) { const s = dice(norm(r.label), n); if (s > bs) { bs = s; best = r; } }
  return bs >= 0.85 ? best : null;
}
const countryName = s => { const u = norm(s); if (!u) return null; return COUNTRIES_IT[u] || COUNTRY_ALIASES[u] || COUNTRIES_IT[u.replace(/ /g, "")] || s; };

/** Resolve all codes for one guest. Returns { codes, missing: [field…], labels } */
export function resolveGuest(g, booking, guestCount) {
  const over = g.codes ? safeJson(g.codes) : {};
  const codes = {}, missing = [], labels = {};
  const take = (field, found) => { if (over[field]) { codes[field] = over[field]; return; } if (found) { codes[field] = found.code; labels[field] = found.label; } else missing.push(field); };

  const cit = countryName(g.citizenship);
  const isItalian = cit === "ITALIA";
  take("cittadinanza", lookup("Luoghi", cit, { onlyStates: true }));
  if (isItalian) {
    take("comuneNascita", lookup("Luoghi", g.birth_place, { onlyComuni: true }));
    codes.statoNascita = codes.cittadinanza; // Italy
    const c = db.prepare("SELECT extra FROM allog_codes WHERE owner_id=? AND tipo='Luoghi' AND code=?").get(GLOBAL, codes.comuneNascita || "");
    codes.provNascita = c?.extra || "";
  } else {
    codes.comuneNascita = ""; codes.provNascita = "";
    take("statoNascita", lookup("Luoghi", countryName(g.birth_place) || cit, { onlyStates: true }) || lookup("Luoghi", cit, { onlyStates: true }));
  }
  const docLabel = { passport: "PASSAPORTO ORDINARIO", id_card: "CARTA DI IDENTITA'", driving_licence: "PATENTE DI GUIDA" }[g.doc_type] || g.doc_type;
  take("tipoDoc", lookup("Tipi_Documento", docLabel));
  // issuing place: a state for foreigners, a comune or state for Italians
  const issuer = g.doc_issuer ? countryName(g.doc_issuer) : (isItalian ? g.birth_place : cit);
  take("luogoRilascio", lookup("Luoghi", issuer, isItalian && !COUNTRIES_IT[norm(g.doc_issuer)] ? {} : { onlyStates: true }) || lookup("Luoghi", cit, { onlyStates: true }));
  codes.tipoAlloggiato = over.tipoAlloggiato || (guestCount === 1 ? "16" : g.is_main ? "17" : "19");
  return { codes, missing: [...new Set(missing)], labels };
}
const safeJson = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };

/** Sørensen–Dice similarity on bigrams */
function dice(a, b) {
  if (!a || !b) return 0; if (a === b) return 1;
  const bg = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const A = bg(a), B = bg(b); let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) || 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}
