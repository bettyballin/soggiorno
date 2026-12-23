/**
 * iCal import for the calendars of Airbnb, Booking.com, Vrbo and Holidu: one side of a sync in both directions. The
 * other side is the apartment's own feed (src/calendar.js), which those portals read. Each portal offers an export
 * address per listing (Airbnb: Availability → Connect to another website; Booking.com: Rates & Availability → Sync
 * calendars; Vrbo: Calendar → Export; Holidu: iCal & Synchronization); the host pastes them into "Calendar URLs".
 * Feeds carry dates and a summary ("Reserved", "CLOSED - Not available") but rarely a guest name or e-mail, so an
 * imported booking starts as "Airbnb guest" and the host sends the check-in link through the platform's message
 * thread (or adds the e-mail once known).
 *
 * What keeps the two directions from feeding each other:
 *  1. An event that carries one of this app's own UIDs is our feed coming back and is skipped.
 *  2. An event that a portal labels as closed ("Not available", "Blocked", …) never becomes a guest. It is kept as a
 *     block with the portal as its source, so those nights close on the other portals too. If, when it first shows
 *     up, every one of its nights is already taken here, it adds nothing and is most likely the portal's copy of this
 *     calendar: it is then only remembered ("mirror"), stays out of the feed, and stays out for as long as the portal
 *     lists it, also after the stay it copied is gone. So a copy can never keep nights closed on its own.
 *  3. Our own blocks go out as "Not available": a portal that hands them back under a UID of its own falls under 2.
 * What an import may take away:
 *  - A booking with a future arrival that is gone from the calendar it came from is cancelled, but only when that
 *    calendar was fetched and read as a whole calendar, only when a second import at least MISSING_GRACE_MS later
 *    still does not find it (portals do send an incomplete calendar now and then, and a wrong cancellation would
 *    open the nights everywhere), and never when guests of that booking are already registered. If the portal lists
 *    it again, it is restored.
 *  - A closed range that the portal no longer lists goes the same way (a mirror at once: it never counted).
 */
import crypto from "node:crypto";
import { db, token, nowIso } from "../db.js";
import { cfg } from "../config.js";
import { ownUid, todayInTown, covered, isDate } from "../calendar.js";
import { moveIdDeletion } from "../files.js";

const unescapeText = v => v.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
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
      else if (["UID", "SUMMARY", "DESCRIPTION", "STATUS"].includes(key)) cur[key] = unescapeText(val);
    }
  }
  return events.filter(e => e.DTSTART && e.DTEND);
}
/**
 * Is this text one whole calendar? It has to begin and end as one, with every event closed. An error page, a login
 * page or a download that broke off half-way is not, and nothing may be cancelled on the strength of it.
 */
export function isCalendar(text) {
  if (typeof text !== "string") return false;
  const t = text.replace(/^﻿/, "").trim();
  return /^BEGIN:VCALENDAR\b/i.test(t) && /END:VCALENDAR$/i.test(t) && (t.match(/^BEGIN:VEVENT\s*$/gim) || []).length === (t.match(/^END:VEVENT\s*$/gim) || []).length;
}
/** A range the portal marks as closed, not a stay (see 2. above). "Reserved …" is a stay whatever else the summary says. */
export const isBlock = e => /not available|unavailable|closed|blocked|non disponibile|chius[oa]|bloccat[oa]|nicht verfügbar|geschlossen|gesperrt|blockiert|geblockt|indisponible|ferm[ée]|bloqu[ée]/i.test(e.SUMMARY || "") && !/reserved/i.test(e.SUMMARY || "");
const hostOf = url => { try { return new URL(url).hostname; } catch { return ""; } };
/** The portal a calendar address belongs to, by its host name (Holidu's host tool is Bookiply; Vrbo also trades as Abritel and FeWo-direkt). */
export const sourceOf = url => {
  const h = hostOf(url) || String(url);
  return /airbnb/i.test(h) ? "airbnb" : /booking\.com/i.test(h) ? "booking" : /vrbo|homeaway|abritel|fewo-direkt/i.test(h) ? "vrbo" : /holidu|bookiply/i.test(h) ? "holidu" : "ical";
};
/** Names a calendar in the database without storing its address a second time (the address carries the portal's secret). */
export const feedKey = url => crypto.createHash("sha256").update(url).digest("hex").slice(0, 16);
export const calendarUrls = apt => [...new Set((apt.ical_urls || "").split(/[\n,]/).map(s => s.trim()).filter(Boolean))];
/** How long a booking must have been missing from its calendar before a further import cancels it. */
export const MISSING_GRACE_MS = 10 * 60e3;
const FETCH_TIMEOUT_MS = 20e3, MAX_CALENDAR_CHARS = 5e6;

async function readCalendar(url, fetchImpl) {
  if (!/^https?:\/\//i.test(url)) throw new Error("not a web address");
  if (url.startsWith(cfg.baseUrl + "/cal/")) throw new Error("this is the apartment's own calendar address; paste the portal's export address here");
  const r = await fetchImpl(url, { headers: { "User-Agent": "Soggiorno/1.0", Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const text = await r.text();
  if (text.length > MAX_CALENDAR_CHARS) throw new Error("the calendar is too large");
  if (!isCalendar(text)) throw new Error("the answer is not a complete calendar");
  return parseIcs(text);
}

/**
 * Closed ranges imported from a calendar the apartment no longer reads would stay closed for good (nothing would
 * ever take them away): they go when the address is removed. Bookings stay; they are stays that happened or will.
 */
export function dropOrphanBlocks(apt) {
  const keys = calendarUrls(apt).map(feedKey);
  return Number(db.prepare(`DELETE FROM blocks WHERE apartment_id=? AND source<>'manual' AND (feed_key IS NULL OR feed_key NOT IN (${keys.map(() => "?").join(",") || "''"}))`).run(apt.id, ...keys).changes);
}

/**
 * Fetch and merge one apartment's calendars. Returns { added, updated, skipped, cancelled, restored, missing, errors }
 * and stores, per calendar, what this import found (apartments.ical_state, shown in the dashboard).
 * `fetchImpl` stands in for fetch in tests; `now` for the clock.
 */
export async function syncApartment(apt, { fetchImpl = fetch, now = Date.now() } = {}) {
  const out = { added: 0, updated: 0, skipped: 0, cancelled: 0, restored: 0, missing: 0, errors: [] };
  const today = todayInTown(), state = [], stampNow = new Date(now).toISOString();
  const old = new Date(now - 30 * 864e5).toISOString().slice(0, 10);
  const overdue = at => now - Date.parse(at) >= MISSING_GRACE_MS;
  dropOrphanBlocks(apt);
  for (const url of calendarUrls(apt)) {
    const src = sourceOf(url), key = feedKey(url);
    const st = { key, source: src, host: hostOf(url), at: stampNow, ok: false, bookings: 0, closed: 0 };
    state.push(st);
    let events;
    try { events = await readCalendar(url, fetchImpl); }
    catch (e) { st.error = String(e.name === "TimeoutError" ? "no answer in time" : e.message).slice(0, 200); out.errors.push(`${st.host || "calendar"}: ${st.error}`); continue; }
    st.ok = true;
    const seenBookings = new Set(), seenBlocks = new Set();
    for (const ev of events) {
      if (!isDate(ev.DTSTART) || !isDate(ev.DTEND) || ev.DTEND <= ev.DTSTART || ownUid(ev.UID)) { out.skipped++; continue; }
      const uid = `${src}:${ev.UID || ev.DTSTART + ev.DTEND}`;
      // A booking we already have: by its UID, else one from this calendar with the same dates (a portal that numbers its events anew at every export; the dates as the portal gave them, before a guest corrected them).
      const bk = db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND external_uid=?").get(apt.id, uid)
        || db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND feed_key=? AND COALESCE(booked_from,from_date)=? AND COALESCE(booked_to,to_date)=? AND status<>'cancelled' ORDER BY id").all(apt.id, key, ev.DTSTART, ev.DTEND).find(b => !seenBookings.has(b.id));
      if (bk) {
        seenBookings.add(bk.id); st.bookings++;
        const back = bk.status === "cancelled" && bk.cancelled_by === "feed";
        if (bk.from_date !== ev.DTSTART || bk.to_date !== ev.DTEND) out.updated++;
        if (bk.to_date !== ev.DTEND) moveIdDeletion(bk.id, ev.DTEND);
        if (back) out.restored++;
        db.prepare("UPDATE bookings SET from_date=?, to_date=?, booked_from=NULL, booked_to=NULL, external_uid=?, feed_key=?, feed_missing_at=NULL, status=?, cancelled_by=? WHERE id=?")
          .run(ev.DTSTART, ev.DTEND, uid, key, back ? "confirmed" : bk.status, back ? null : bk.cancelled_by, bk.id);
        continue;
      }
      if (isBlock(ev)) {
        st.closed++;
        const bl = db.prepare("SELECT * FROM blocks WHERE apartment_id=? AND external_uid=?").get(apt.id, uid)
          || db.prepare("SELECT * FROM blocks WHERE apartment_id=? AND feed_key=? AND from_date=? AND to_date=? ORDER BY id").all(apt.id, key, ev.DTSTART, ev.DTEND).find(b => !seenBlocks.has(b.id));
        if (bl) {
          seenBlocks.add(bl.id);
          db.prepare("UPDATE blocks SET from_date=?, to_date=?, external_uid=?, feed_key=?, feed_missing_at=NULL WHERE id=?").run(ev.DTSTART, ev.DTEND, uid, key, bl.id);
        } else if (ev.DTEND <= today) out.skipped++; // a closed range in the past changes nothing
        else {
          const mirror = covered(apt.id, ev.DTSTART, ev.DTEND);
          seenBlocks.add(Number(db.prepare("INSERT INTO blocks (apartment_id, from_date, to_date, source, state, external_uid, feed_key) VALUES (?,?,?,?,?,?,?)")
            .run(apt.id, ev.DTSTART, ev.DTEND, src, mirror ? "mirror" : "active", uid, key).lastInsertRowid));
          if (mirror) out.skipped++; else out.added++;
        }
        continue;
      }
      if (ev.DTEND < old) { out.skipped++; continue; } // ignore old history
      st.bookings++;
      seenBookings.add(Number(db.prepare("INSERT INTO bookings (apartment_id, guest_name, email, from_date, to_date, pax, token, status, source, external_uid, feed_key) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(apt.id, guestNameFrom(ev, src), "", ev.DTSTART, ev.DTEND, 1, token(), "confirmed", src, uid, key).lastInsertRowid));
      out.added++;
    }
    // What this calendar no longer lists. Reached only after a whole calendar was read. The arrival is the portal's: a guest
    // who moves it to today on the check-in page must not keep a booking alive that the portal has dropped.
    const listed = db.prepare("UPDATE bookings SET feed_listed=? WHERE id=?");
    for (const b of db.prepare("SELECT id FROM bookings WHERE apartment_id=? AND feed_key=?").all(apt.id, key)) listed.run(seenBookings.has(b.id) ? 1 : 0, b.id);
    const gone = db.prepare(`SELECT b.id, b.feed_missing_at, EXISTS (SELECT 1 FROM guests g WHERE g.booking_id=b.id) AS registered FROM bookings b
      WHERE b.apartment_id=? AND b.feed_key=? AND b.status NOT IN ('cancelled','filed') AND COALESCE(b.booked_from,b.from_date)>?`).all(apt.id, key, today).filter(b => !seenBookings.has(b.id));
    for (const b of gone) {
      if (b.registered) continue; // guests are registered: the host decides, never an import
      if (b.feed_missing_at && overdue(b.feed_missing_at)) { db.prepare("UPDATE bookings SET status='cancelled', cancelled_by='feed' WHERE id=?").run(b.id); out.cancelled++; }
      else { if (!b.feed_missing_at) db.prepare("UPDATE bookings SET feed_missing_at=? WHERE id=?").run(stampNow, b.id); out.missing++; }
    }
    for (const b of db.prepare("SELECT id, state, feed_missing_at FROM blocks WHERE apartment_id=? AND feed_key=?").all(apt.id, key).filter(b => !seenBlocks.has(b.id))) {
      if (b.state !== "active" || (b.feed_missing_at && overdue(b.feed_missing_at))) db.prepare("DELETE FROM blocks WHERE id=?").run(b.id);
      else if (!b.feed_missing_at) db.prepare("UPDATE blocks SET feed_missing_at=? WHERE id=?").run(stampNow, b.id);
    }
  }
  db.prepare("UPDATE apartments SET ical_state=? WHERE id=?").run(JSON.stringify(state), apt.id);
  return out;
}
/** Do a booking's dates come from a portal's calendar now? Not if the host removed the calendar, or it no longer lists the booking. */
export const followsCalendar = (booking, apt) => !!booking.feed_key && !!booking.feed_listed && calendarUrls(apt).some(u => feedKey(u) === booking.feed_key);
/** What the last import found per calendar, for the dashboard: never the address, only the portal and its host name. */
export function calendarState(apt) {
  let stored = []; try { stored = JSON.parse(apt.ical_state || "[]"); } catch { /* shown as never imported */ }
  if (!Array.isArray(stored)) stored = [];
  return calendarUrls(apt).map(url => {
    const key = feedKey(url), s = stored.find(x => x && x.key === key);
    return s ? { source: s.source, host: s.host, at: s.at, ok: !!s.ok, error: s.error || null, bookings: +s.bookings || 0, closed: +s.closed || 0 } : { source: sourceOf(url), host: hostOf(url), at: null, ok: false, error: null, bookings: 0, closed: 0 };
  });
}
function guestNameFrom(ev, src) {
  const s = (ev.SUMMARY || "").trim();
  if (s && !/^(reserved|booked|riservato|prenotato)$/i.test(s) && !/^(airbnb|booking|holidu|vrbo)/i.test(s)) return s.slice(0, 80);
  const m = (ev.DESCRIPTION || "").match(/(?:guest|ospite|name)[:\s]+([^\n]+)/i);
  return m ? m[1].trim().slice(0, 80) : `${src === "ical" ? "Imported" : src[0].toUpperCase() + src.slice(1)} guest`;
}
