/**
 * iCal import for Airbnb / Booking.com / VRBO calendars. Each platform offers an export URL per
 * listing (Airbnb: listing → Availability → Sync calendars → Export; Booking: Rates & Availability →
 * Sync calendars). Feeds carry dates and a summary ("Reserved", "CLOSED - Not available") but rarely a
 * guest name or e-mail, so an imported booking starts as "Airbnb guest" and the host sends the check-in
 * link through the platform's message thread (or adds the e-mail once known).
 */
import { db, token } from "../db.js";

/** Minimal VEVENT parser. Handles folded lines, DATE and DATE-TIME values. Exported for tests. */
export function parseIcs(text) {
  const lines = text.replace(/\r\n[ \t]/g, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const events = []; let cur = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(":"); if (i < 0) continue;
      const key = line.slice(0, i).split(";")[0].toUpperCase(), val = line.slice(i + 1);
      if (key === "DTSTART" || key === "DTEND") cur[key] = val.slice(0, 8).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
      else if (["UID", "SUMMARY", "DESCRIPTION", "STATUS"].includes(key)) cur[key] = val.replace(/\\n/g, "\n").replace(/\\,/g, ",");
    }
  }
  return events.filter(e => e.DTSTART && e.DTEND);
}
const isBlock = e => /not available|closed|blocked|unavailable|non disponibile/i.test(e.SUMMARY || "") && !/reserved/i.test(e.SUMMARY || "");
const sourceOf = url => /airbnb/i.test(url) ? "airbnb" : /booking\.com/i.test(url) ? "booking" : /vrbo|homeaway/i.test(url) ? "vrbo" : "ical";

/** Fetch and merge one apartment's feeds. Returns { added, updated, skipped }. */
export async function syncApartment(apt) {
  const urls = (apt.ical_urls || "").split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  const out = { added: 0, updated: 0, skipped: 0, errors: [] };
  for (const url of urls) {
    let text;
    try { const r = await fetch(url, { headers: { "User-Agent": "Soggiorno/1.0" } }); if (!r.ok) throw new Error("HTTP " + r.status); text = await r.text(); }
    catch (e) { out.errors.push(`${url}: ${e.message}`); continue; }
    const src = sourceOf(url);
    for (const ev of parseIcs(text)) {
      if (isBlock(ev) || ev.DTEND <= ev.DTSTART) { out.skipped++; continue; }
      const uid = `${src}:${ev.UID || ev.DTSTART + ev.DTEND}`;
      const ex = db.prepare("SELECT id, from_date, to_date FROM bookings WHERE apartment_id=? AND external_uid=?").get(apt.id, uid);
      const name = guestNameFrom(ev, src);
      if (ex) {
        if (ex.from_date !== ev.DTSTART || ex.to_date !== ev.DTEND) { db.prepare("UPDATE bookings SET from_date=?, to_date=? WHERE id=?").run(ev.DTSTART, ev.DTEND, ex.id); out.updated++; }
      } else {
        if (ev.DTEND < new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)) { out.skipped++; continue; } // ignore old history
        db.prepare("INSERT INTO bookings (apartment_id, guest_name, email, from_date, to_date, pax, token, status, source, external_uid) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .run(apt.id, name, "", ev.DTSTART, ev.DTEND, 1, token(), "confirmed", src, uid);
        out.added++;
      }
    }
  }
  return out;
}
function guestNameFrom(ev, src) {
  const s = (ev.SUMMARY || "").trim();
  if (s && !/^(reserved|booked|riservato|prenotato)$/i.test(s) && !/^(airbnb|booking)/i.test(s)) return s.slice(0, 80);
  const m = (ev.DESCRIPTION || "").match(/(?:guest|ospite|name)[:\s]+([^\n]+)/i);
  return m ? m[1].trim().slice(0, 80) : `${src === "ical" ? "Imported" : src[0].toUpperCase() + src.slice(1)} guest`;
}
