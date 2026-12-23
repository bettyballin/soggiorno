/**
 * Filing logic shared by the owner API and the scheduler.
 *  - fileAlloggiati(bookingId): build schedine from the guests on file, resolve codes, Test(), Send().
 *  - runPortalFiling(apartment, kind, period, opts): run a comune/ISTAT recipe for one month.
 */
import fs from "node:fs";
import path from "node:path";
import { cfg } from "./config.js";
import { db, nowIso, nights, decrypt } from "./db.js";
import * as allog from "./integrations/alloggiati.js";
import { resolveGuest, tablesLoaded } from "./integrations/allogCodes.js";
import { runRecipe } from "./integrations/recipes.js";
import { taxBreakdown } from "./tax.js";
import { istatSummary, istatCsv } from "./istat.js";

export function alloggiatiReadiness(booking) {
  const guests = db.prepare("SELECT * FROM guests WHERE booking_id=?").all(booking.id);
  const problems = [];
  if (!guests.length) problems.push("no guest data yet");
  else if (guests.length < booking.pax) problems.push(`${guests.length} of ${booking.pax} guests registered`);
  if (!booking.id_verified) problems.push("identity not verified de visu");
  if (!tablesLoaded()) problems.push("Alloggiati code tables not downloaded (Portals → Sync tables)");
  const resolved = guests.map(g => ({ g, ...resolveGuest(g, booking, guests.length) }));
  const missing = resolved.flatMap(r => r.missing.map(m => `${r.g.surname}: ${m}`));
  if (tablesLoaded() && missing.length) problems.push("codes missing: " + missing.join(", "));
  return { guests, resolved, problems, ready: problems.length === 0 };
}

/**
 * Who is in none of the reports sent to the police for a booking that counts as reported: a guest added, or given
 * another name, afterwards. [] when no report was sent from here (the host set the booking to "filed" by hand).
 */
export function guestsNotFiled(booking, guests) {
  if (booking.status !== "filed") return [];
  const who = line => line.slice(14, 94); // surname and given names in the record (integrations/alloggiati.js)
  const sent = db.prepare("SELECT payload FROM filings WHERE booking_id=? AND kind='alloggiati' AND status='sent'").all(booking.id).flatMap(f => JSON.parse(f.payload || "[]")).map(who);
  return sent.length ? guests.filter(g => !sent.includes(who(allog.schedina(g, booking, {})))).map(g => `${g.surname} ${g.name}`) : [];
}

/** Returns { id, status, lines?, error?, problems? } and records a filings row (unless nothing could be prepared). */
export async function fileAlloggiati(bookingId, { auto = false } = {}) {
  const bk = db.prepare("SELECT b.*, a.owner_id FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=?").get(bookingId);
  if (!bk) throw new Error("booking not found");
  const r = alloggiatiReadiness(bk);
  const portal = db.prepare("SELECT * FROM portals WHERE owner_id=? AND type='alloggiati'").get(bk.owner_id);
  if (!r.guests.length) return { status: "not-ready", problems: r.problems };
  const lines = r.resolved.map(x => allog.schedina(x.g, bk, x.codes));
  const ins = db.prepare("INSERT INTO filings (booking_id, apartment_id, portal_id, kind, status, payload) VALUES (?,?,?,?,?,?)");
  if (!r.ready || !portal?.credentials_enc) {
    // keep the prepared lines so the host can upload them by hand if needed
    const why = !portal?.credentials_enc ? "no Alloggiati credentials stored" : r.problems.join("; ");
    const f = ins.run(bk.id, bk.apartment_id, portal?.id || null, "alloggiati", "prepared", JSON.stringify(lines));
    db.prepare("UPDATE filings SET error=? WHERE id=?").run(why, f.lastInsertRowid);
    return { id: f.lastInsertRowid, status: "prepared", lines, problems: r.problems, error: why };
  }
  const f = ins.run(bk.id, bk.apartment_id, portal.id, "alloggiati", "queued", JSON.stringify(lines)); const fid = f.lastInsertRowid;
  try {
    const creds = decrypt(portal.credentials_enc);
    const tk = await allog.generateToken(creds);
    const t = await allog.test({ user: creds.user, token: tk, lines });
    if (!t.ok) { db.prepare("UPDATE filings SET status='error', error=? WHERE id=?").run(t.error, fid); return { id: fid, status: "error", error: t.error }; }
    const s = await allog.send({ user: creds.user, token: tk, lines });
    const status = s.mocked ? "tested" : s.ok ? "sent" : "error";
    db.prepare("UPDATE filings SET status=?, receipt=?, error=?, sent_at=? WHERE id=?").run(status, s.mocked ? "Test() passed; Send() skipped (ALLOGGIATI_LIVE=false)" : s.xml.slice(0, 2000), s.error, nowIso(), fid);
    if (status === "sent") db.prepare("UPDATE bookings SET status='filed' WHERE id=?").run(bk.id);
    return { id: fid, status, auto };
  } catch (e) {
    db.prepare("UPDATE filings SET status='error', error=? WHERE id=?").run(e.message, fid);
    return { id: fid, status: "error", error: e.message };
  }
}

const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
/** Everything a portal form may ask for one apartment and month, keyed by placeholder name. */
export function portalData(apt, period) {
  const bks = db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND substr(from_date,1,7)=? AND status<>'cancelled'").all(apt.id, period);
  const breakdowns = bks.map(b => taxBreakdown(b, apt, db.prepare("SELECT * FROM guests WHERE booking_id=?").all(b.id)));
  const istat = istatSummary(apt, period);
  const [y, m] = period.split("-");
  const lastDay = new Date(Date.UTC(+y, +m, 0)).getUTCDate();
  const it = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const today = new Date().toISOString().slice(0, 10);
  const owner = db.prepare("SELECT name, email FROM owners WHERE id=?").get(apt.owner_id) || {};
  return {
    period, period_year: y, period_month: String(+m), period_mm: m, period_mm_yyyy: `${m}/${y}`, period_name_it: MONTHS_IT[+m - 1],
    period_first_day: `${period}-01`, period_last_day: `${period}-${String(lastDay).padStart(2, "0")}`, period_first_day_it: it(`${period}-01`), period_last_day_it: it(`${period}-${String(lastDay).padStart(2, "0")}`),
    today, today_it: it(today), owner_name: owner.name || "", owner_email: owner.email || "", cin: apt.cin || "", cir: apt.cir || "", empty: "",
    amount: breakdowns.reduce((s, b) => s + b.total, 0).toFixed(2), amount_comma: breakdowns.reduce((s, b) => s + b.total, 0).toFixed(2).replace(".", ","),
    taxable_nights: breakdowns.reduce((s, b) => s + b.taxableNights, 0), nights: bks.reduce((s, b) => s + nights(b.from_date, b.to_date), 0),
    arrivals: bks.length, guests: bks.reduce((s, b) => s + b.pax, 0), presences: istat.presences, arrivals_it: istat.byCountry.ITALIA?.arrivals || 0, arrivals_foreign: istat.arrivals - (istat.byCountry.ITALIA?.arrivals || 0),
    apartment: apt.name, address: apt.address || "", city: apt.city || "",
  };
}

/**
 * Resolves {{file:…}} tokens to files on disk for one apartment and month:
 *   istat_csv · guest_list_csv (generated) · guest_ids (the month's ID scans) · receipt (recorded with the tax payment) · fixed:<stored>:<name>
 * With { sample: true } (set-up assistant) a small placeholder PDF stands in for anything that does not exist yet.
 */
export function fileResolver(apt, period) {
  const tmp = path.resolve(cfg.uploadDir, "tmp"); fs.mkdirSync(tmp, { recursive: true });
  return async (token, { sample = false } = {}) => {
    const m = String(token).match(/\{\{file:([^}]+)\}\}/); const spec = m ? m[1] : String(token);
    const [kind, ...rest] = spec.split(":");
    const placeholder = () => { if (!sample) return []; const f = path.join(tmp, "sample.pdf"); if (!fs.existsSync(f)) fs.writeFileSync(f, SAMPLE_PDF); return [f]; };
    if (kind === "fixed") { const f = path.resolve(cfg.uploadDir, "recipe-files", path.basename(rest[0] || "")); return fs.existsSync(f) ? [f] : placeholder(); }
    if (kind === "istat_csv") { const f = path.join(tmp, `istat-${apt.id}-${period}.csv`); fs.writeFileSync(f, "\ufeff" + istatCsv(istatSummary(apt, period))); return [f]; }
    if (kind === "guest_list_csv") {
      const rows = db.prepare("SELECT b.from_date, b.to_date, b.pax, g.surname, g.name, g.birth_date, g.citizenship, g.doc_type, g.doc_number FROM bookings b LEFT JOIN guests g ON g.booking_id=b.id WHERE b.apartment_id=? AND substr(b.from_date,1,7)=? AND b.status<>'cancelled' ORDER BY b.from_date, g.id").all(apt.id, period);
      const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const csv = ["arrivo;partenza;ospiti;cognome;nome;nascita;cittadinanza;documento;numero", ...rows.map(r => [r.from_date, r.to_date, r.pax, r.surname, r.name, r.birth_date, r.citizenship, r.doc_type, r.doc_number].map(esc).join(";"))].join("\n");
      const f = path.join(tmp, `guests-${apt.id}-${period}.csv`); fs.writeFileSync(f, "\ufeff" + csv); return [f];
    }
    if (kind === "guest_ids") {
      const docs = db.prepare("SELECT d.stored_name FROM documents d JOIN bookings b ON b.id=d.booking_id WHERE b.apartment_id=? AND substr(b.from_date,1,7)=? AND b.status<>'cancelled' AND d.kind='id' ORDER BY d.id").all(apt.id, period).map(d => path.resolve(cfg.uploadDir, d.stored_name)).filter(f => fs.existsSync(f));
      return docs.length ? docs : placeholder();
    }
    if (kind === "receipt") {
      const tp = db.prepare("SELECT receipt_file FROM tax_payments WHERE apartment_id=? AND period=? AND receipt_file IS NOT NULL ORDER BY id DESC").get(apt.id, period);
      const f = tp && path.resolve(cfg.uploadDir, "receipts", tp.receipt_file);
      if (f && fs.existsSync(f)) return [f];
      if (sample) return placeholder();
      throw new Error(`no payment receipt recorded for ${apt.name} ${period} (Short-term → apartment → Record tax payment → attach the receipt)`);
    }
    return placeholder();
  };
}
// a valid one-page PDF ("Soggiorno sample") used only while setting a form up
const SAMPLE_PDF = Buffer.from("JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDEwMF0vQ29udGVudHMgNCAwIFIvUmVzb3VyY2VzPDwvRm9udDw8L0YxIDUgMCBSPj4+Pj4+ZW5kb2JqCjQgMCBvYmo8PC9MZW5ndGggNDQ+PnN0cmVhbQpCVCAvRjEgMTIgVGYgMjAgNTAgVGQgKFNvZ2dpb3JubyBzYW1wbGUpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iajw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUxL0Jhc2VGb250L0hlbHZldGljYT4+ZW5kb2JqCnRyYWlsZXI8PC9Sb290IDEgMCBSPj4K", "base64");

/** Run a comune or ISTAT recipe for one apartment and month. */
export async function runPortalFiling(apt, kind, { period, portalId, supervised = true } = {}) {
  const pid = portalId || (kind === "comune" ? apt.comune_portal_id : apt.istat_portal_id);
  const portal = pid && db.prepare("SELECT * FROM portals WHERE id=? AND owner_id=? AND type=?").get(pid, apt.owner_id, kind);
  if (!portal?.recipe) throw new Error(`no ${kind} portal with a recipe assigned to ${apt.name}`);
  period = period || new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 7);
  const data = { ...portalData(apt, period), ...(decrypt(portal.credentials_enc) || {}) };
  const f = db.prepare("INSERT INTO filings (apartment_id, portal_id, kind, status, payload) VALUES (?,?,?,?,?)").run(apt.id, portal.id, kind, "running", JSON.stringify({ period, amount: data.amount, taxable_nights: data.taxable_nights, arrivals: data.arrivals, presences: data.presences }));
  const out = await runRecipe(JSON.parse(portal.recipe), data, { supervised, portal, resolveFile: fileResolver(apt, period) });
  const status = out.dryRun ? "dry-run" : out.stoppedBeforeSubmit ? "awaiting-review" : out.ok ? "sent" : "error";
  db.prepare("UPDATE filings SET status=?, receipt=?, error=?, screenshot=?, sent_at=? WHERE id=?").run(status, out.receipt || JSON.stringify(out.log), out.error || out.note || null, out.screenshot || null, nowIso(), f.lastInsertRowid);
  if (out.repairedRecipe) db.prepare("UPDATE portals SET recipe=? WHERE id=?").run(JSON.stringify(out.repairedRecipe, null, 2), portal.id);
  return { id: f.lastInsertRowid, status, ...out, period };
}
