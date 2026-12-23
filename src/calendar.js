/**
 * The apartment's own calendar: the one place that knows every night that is taken, whatever portal the stay came
 * from. Airbnb, Booking.com, Vrbo and Holidu read it as an iCal feed (one address per apartment) and close those
 * nights; their own calendars are read by src/integrations/ical.js. Together that is a sync in both directions with
 * this calendar in the middle.
 *
 * What is in the calendar:
 *  - bookings that are not cancelled (typed in by the host, accepted from a request, or imported from a portal);
 *  - blocks: nights the host closed (own use, repairs), and ranges a portal's calendar marks as closed.
 * The feed gives away dates only: "Reserved" for a booking, "Not available" for a block. No guest name, no e-mail,
 * no number of guests, no note, and nothing about which portal a stay came from.
 *
 * Dates are YYYY-MM-DD; a range is [from_date, to_date): the night before `to_date` is the last one taken, so a
 * departure and an arrival on the same day do not overlap.
 */
import crypto from "node:crypto";
import { db, token } from "./db.js";
import { cfg } from "./config.js";

export const todayInTown = () => new Intl.DateTimeFormat("sv-SE", { timeZone: cfg.tz }).format(new Date());
export const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
export const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** A block covers at most this many nights, and starts at most this far back or ahead: enough for a closed season, too little for a typing mistake in the year. */
export const BLOCK_MAX_NIGHTS = 730, BLOCK_MAX_AHEAD_DAYS = 1100;
export const NOTE_MAX = 200;

/* ---------- the feed's address ---------- */

/** The apartment's feed token; an apartment that has none yet (created before feeds, or by the seed) gets one now. */
export function feedToken(apt) {
  if (apt.feed_token) return apt.feed_token;
  const t = token();
  db.prepare("UPDATE apartments SET feed_token=? WHERE id=? AND feed_token IS NULL").run(t, apt.id);
  return (apt.feed_token = db.prepare("SELECT feed_token FROM apartments WHERE id=?").get(apt.id).feed_token);
}
/** A new token: whoever has the old address gets "not found" from now on. Returns the new token. */
export function replaceFeedToken(aptId) {
  const t = token();
  db.prepare("UPDATE apartments SET feed_token=? WHERE id=?").run(t, aptId);
  return t;
}
export const feedUrl = t => `${cfg.baseUrl}/cal/${t}.ics`;
/** The short-term apartment a feed address belongs to, or undefined. Only something shaped like a token reaches the database. */
export const apartmentByFeedToken = t =>
  (typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t) ? db.prepare("SELECT * FROM apartments WHERE feed_token=? AND type='ST'").get(t) : undefined);

/* ---------- the feed (RFC 5545) ---------- */

/**
 * Every event of this installation carries a UID that ends in ".soggiorno" after a random name the installation
 * chose once (meta table), so the same stay keeps its UID for good, and an event that comes back through a portal's
 * calendar is recognised as our own (ownUid, used by the importer).
 */
let installation;
const installationId = () => {
  if (installation) return installation;
  db.prepare("INSERT OR IGNORE INTO meta (key,value) VALUES ('calendar-id',?)").run(crypto.randomBytes(6).toString("hex"));
  return (installation = db.prepare("SELECT value FROM meta WHERE key='calendar-id'").get().value);
};
export const eventUid = (kind, id) => `${kind}-${id}@${installationId()}.soggiorno`;
export const ownUid = uid => /@(?:[\w-]+\.)*soggiorno$/i.test(String(uid ?? "").trim());

/** TEXT value: backslash, semicolon and comma escaped, a line break as \n, other control characters dropped (RFC 5545, 3.3.11). */
export const icsText = s => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
/** A content line folded at 75 octets (RFC 5545, 3.1): every further piece starts with one space. A character of several bytes is never cut in two. */
export function foldLine(line) {
  const out = []; let cur = "", bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 75) { out.push(cur); cur = " "; bytes = 1; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}
const ymd = iso => iso.replace(/-/g, "");
/** "2026-12-16 21:04:05" (SQLite, UTC) → 20261216T210405Z; anything else → the first second of 2026, so the feed never fails on a stored value. */
const stamp = t => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(t ?? "")); return m ? `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6]}Z` : "20260101T000000Z"; };

/**
 * What the feed lists: every booking that is not cancelled and every block that counts, oldest first.
 * Rows whose dates cannot be read or do not make a range are left out instead of breaking the feed.
 */
export function feedEvents(aptId) {
  const bookings = db.prepare("SELECT id, from_date, to_date, created_at FROM bookings WHERE apartment_id=? AND status<>'cancelled'").all(aptId)
    .map(b => ({ uid: eventUid("booking", b.id), from: b.from_date, to: b.to_date, at: b.created_at, summary: "Reserved" }));
  const blocks = db.prepare("SELECT id, from_date, to_date, created_at FROM blocks WHERE apartment_id=? AND state='active'").all(aptId)
    .map(b => ({ uid: eventUid("block", b.id), from: b.from_date, to: b.to_date, at: b.created_at, summary: "Not available" }));
  return [...bookings, ...blocks].filter(e => isDate(e.from) && isDate(e.to) && e.to > e.from).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.uid < b.uid ? -1 : 1));
}
/**
 * The feed as text. All-day events: DTSTART is the day of arrival, DTEND the day of departure (the end of an all-day
 * event is exclusive, so the departure day itself is free for the next arrival). DTSTAMP is when the entry was made,
 * so the text only changes when the calendar does and a portal that asks "changed since?" can be told "no".
 */
export function feedText(apt) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Soggiorno//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(String(apt.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80))}`];
  for (const e of feedEvents(apt.id)) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp(e.at)}`, `DTSTART;VALUE=DATE:${ymd(e.from)}`, `DTEND;VALUE=DATE:${ymd(e.to)}`, `SUMMARY:${icsText(e.summary)}`, "TRANSP:OPAQUE", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/* ---------- what is taken ---------- */

/** Bookings that are not cancelled and blocks that count, as ranges. `from`: only what ends after that day. */
export function liveEntries(aptId, from = "0000-00-00") {
  return [
    ...db.prepare("SELECT id, from_date, to_date, source, guest_name FROM bookings WHERE apartment_id=? AND status<>'cancelled' AND to_date>?").all(aptId, from).map(b => ({ kind: "booking", ...b })),
    ...db.prepare("SELECT id, from_date, to_date, source, state FROM blocks WHERE apartment_id=? AND state='active' AND to_date>?").all(aptId, from).map(b => ({ kind: "block", ...b })),
  ].filter(e => isDate(e.from_date) && isDate(e.to_date) && e.to_date > e.from_date);
}
const merge = ranges => {
  const out = [];
  for (const [f, t] of [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const last = out[out.length - 1];
    if (last && f <= last[1]) { if (t > last[1]) last[1] = t; } else out.push([f, t]);
  }
  return out;
};
/**
 * The nights that are taken from `from` on, as merged ranges [[from, to], …]: stays that follow each other without
 * a free night become one range, so the list says when the apartment is taken and not how many stays there are.
 */
export const takenRanges = (aptId, from = todayInTown()) => merge(liveEntries(aptId, from).map(e => [e.from_date < from ? from : e.from_date, e.to_date]));
/** Is any night of [from, to) taken? */
export const overlapsTaken = (ranges, from, to) => ranges.some(([f, t]) => f < to && from < t);
/** Is every night of [from, to) already taken by other entries of this apartment? `except`: a block that does not count (itself). */
export function covered(aptId, from, to, except = null) {
  let at = from;
  for (const [f, t] of merge(liveEntries(aptId, from).filter(e => !(except && e.kind === "block" && e.id === except)).map(e => [e.from_date, e.to_date]))) {
    if (f > at) return false;
    if (t > at) at = t;
    if (at >= to) return true;
  }
  return at >= to;
}

/* ---------- blocks ---------- */

/**
 * A block of the host's own. Returns { id } or { error, status }: the dates have to be a range of real days, not
 * absurdly long or far away, and free of bookings: closing nights a guest has booked would only hide a problem.
 * (Blocks may overlap each other; closed is closed.)
 */
export function addBlock(apt, b) {
  const from = b?.from_date, to = b?.to_date, today = todayInTown();
  if (apt.type !== "ST") return { status: 404, error: "not found" };
  if (!isDate(from) || !isDate(to)) return { status: 400, error: "Choose the first and the last day" };
  if (to <= from) return { status: 400, error: "The block must end after it starts" };
  if (to > addDays(from, BLOCK_MAX_NIGHTS) || from < addDays(today, -BLOCK_MAX_AHEAD_DAYS) || from > addDays(today, BLOCK_MAX_AHEAD_DAYS)) return { status: 400, error: "These dates are too long or too far away for a block" };
  const hit = liveEntries(apt.id).find(e => e.kind === "booking" && e.from_date < to && from < e.to_date);
  if (hit) return { status: 409, error: "A booking lies in these dates: {from} → {to}", vars: { from: hit.from_date, to: hit.to_date } };
  const note = typeof b.note === "string" ? b.note.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, NOTE_MAX) : "";
  const id = Number(db.prepare("INSERT INTO blocks (apartment_id, from_date, to_date, note, source, state) VALUES (?,?,?,?,'manual','active')").run(apt.id, from, to, note || null).lastInsertRowid);
  return { id };
}
/**
 * Unblock. A block of the host's own is deleted. A range that a portal's calendar marks as closed cannot be deleted
 * here (the next import would bring it back): it is set aside ("dismissed"), which opens the nights in this
 * calendar and in the feed for as long as the portal keeps listing the range, and it goes when the portal drops it.
 */
export function removeBlock(block) {
  if (block.source === "manual") db.prepare("DELETE FROM blocks WHERE id=?").run(block.id);
  else db.prepare("UPDATE blocks SET state='dismissed' WHERE id=?").run(block.id);
}

/* ---------- overlaps ---------- */

/**
 * Entries of one apartment that share a night, from today on, for the host's Today view. Only pairs with a booking
 * in them: two blocks on the same nights are no problem. `mirror` marks a pair whose other side is a range that a
 * portal's calendar showed as closed on nights that were already taken here: either that portal's copy of this
 * calendar (nothing to do) or a reservation made there (a double booking); only the host can tell.
 */
export function overlaps(ownerId) {
  const today = todayInTown(), out = [];
  for (const apt of db.prepare("SELECT id, name FROM apartments WHERE owner_id=? AND type='ST' ORDER BY name").all(ownerId)) {
    const list = [
      ...db.prepare("SELECT id, from_date, to_date, source, guest_name FROM bookings WHERE apartment_id=? AND status<>'cancelled' AND to_date>?").all(apt.id, today).map(b => ({ kind: "booking", ...b })),
      ...db.prepare("SELECT id, from_date, to_date, source, state, note FROM blocks WHERE apartment_id=? AND state IN ('active','mirror') AND to_date>?").all(apt.id, today).map(b => ({ kind: "block", ...b })),
    ].filter(e => isDate(e.from_date) && isDate(e.to_date) && e.to_date > e.from_date).sort((a, b) => (a.from_date < b.from_date ? -1 : a.from_date > b.from_date ? 1 : 0));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (b.from_date >= a.to_date) continue;
      if (a.kind !== "booking" && b.kind !== "booking") continue;
      out.push({ apartment_id: apt.id, apt_name: apt.name, from_date: b.from_date > a.from_date ? b.from_date : a.from_date, to_date: a.to_date < b.to_date ? a.to_date : b.to_date, a, b, mirror: a.state === "mirror" || b.state === "mirror" });
    }
  }
  return out;
}
