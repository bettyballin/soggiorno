/**
 * Alloggiati Web (Polizia di Stato) SOAP web service client.
 *
 * Flow: GenerateToken(Utente, Password, WsKey) → token valid ~24h → Test(…) validates schedine
 * without sending → Send(…) files them. Place/document codes come from the service's own code
 * tables (Tabella). Field layout below follows the 168-character "schedina" format described in
 * the official WS manual; verify against the manual version your Questura hands out before go-live.
 *
 * With ALLOGGIATI_LIVE=false (default) only Test() is ever called, never Send().
 */
import { cfg } from "../config.js";

const NS = "AlloggiatiService";

function envelope(method, fields) {
  const body = Object.entries(fields).map(([k, v]) =>
    Array.isArray(v)
      ? `<${k}>${v.map(s => `<string>${esc(s)}</string>`).join("")}</${k}>`
      : `<${k}>${esc(v)}</${k}>`).join("");
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
<soap:Body><${method} xmlns="${NS}">${body}</${method}></soap:Body></soap:Envelope>`;
}
const esc = s => String(s ?? "").replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
const pick = (xml, tag) => (xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1];

async function call(method, fields) {
  const res = await fetch(cfg.alloggiatiUrl, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `${NS}/${method}` },
    body: envelope(method, fields),
  });
  const xml = await res.text();
  if (!res.ok) throw new Error(`Alloggiati HTTP ${res.status}: ${xml.slice(0, 300)}`);
  const ok = pick(xml, "esito") === "true";
  return { ok, xml, error: ok ? null : (pick(xml, "ErroreDettaglio") || pick(xml, "ErroreDes") || "unknown"), token: pick(xml, "token") };
}

export async function generateToken({ user, password, wskey }) {
  const r = await call("GenerateToken", { Utente: user, Password: password, WsKey: wskey });
  if (!r.ok) throw new Error("GenerateToken failed: " + r.error);
  return r.token;
}

/** Fixed-width helper: pad/truncate to n chars, uppercase, strip accents. */
const fw = (s, n) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().padEnd(n).slice(0, n);
const itDate = iso => { if (!iso) return "          "; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };

/**
 * Build one 168-char schedina line.
 * codes: { tipoAlloggiato, comuneNascita, provNascita, statoNascita, cittadinanza, tipoDoc, luogoRilascio }
 * These are Alloggiati code-table values (e.g. stato = 100000100 for Italia). Lookup via tabella().
 */
export function schedina(g, booking, codes) {
  const perm = Math.max(1, Math.round((Date.parse(booking.to_date) - Date.parse(booking.from_date)) / 864e5));
  return [
    fw(codes.tipoAlloggiato ?? (g.is_main ? "16" : "19"), 2),   // 16 ospite singolo / 17 capofamiglia / 19 familiare
    itDate(booking.from_date),                                    // data arrivo
    fw(String(perm).padStart(2, "0"), 2),                          // permanenza (giorni)
    fw(g.surname, 50), fw(g.name, 30), fw(g.sex === "F" ? "2" : "1", 1),
    itDate(g.birth_date),
    fw(codes.comuneNascita, 9), fw(codes.provNascita, 2), fw(codes.statoNascita, 9),
    fw(codes.cittadinanza, 9),
    fw(codes.tipoDoc, 5), fw(g.doc_number, 20), fw(codes.luogoRilascio, 9),
  ].join("");
}

export async function test({ user, token, lines }) {
  return call("Test", { Utente: user, token, ElencoSchedine: lines });
}
export async function send({ user, token, lines }) {
  if (!cfg.alloggiatiLive) return { ok: true, mocked: true, xml: "", error: null };
  return call("Send", { Utente: user, token, ElencoSchedine: lines });
}
/** Download a code table: 'Luoghi' | 'Tipi_Documento' | 'Tipi_Alloggiato' | 'Stati' | … */
export async function tabella({ user, token, tipo }) {
  const r = await call("Tabella", { Utente: user, token, tipo });
  return r;
}
