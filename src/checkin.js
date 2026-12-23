/**
 * What a guest may do with a check-in link (/g/<token>), and for how long.
 *
 * Whoever has the link needs no login, and the host reads what it sends in the dashboard. So every value is checked
 * here before it is stored: dates are real dates, choices are choices the form offers, text is plain text of a
 * sensible length. The dashboard escapes what it shows as well; neither of the two relies on the other.
 *
 * The link opens the guests' personal data and, once the host has verified them, the way into the apartment. It stops
 * working when the booking is cancelled and some days after departure (GUEST_LINK_DAYS), and the access notes are
 * shown until the day of departure only.
 */
import crypto from "node:crypto";
import { cfg } from "./config.js";
import { db } from "./db.js";
import { isDate, addDays, todayInTown } from "./calendar.js";
import { rulesOf } from "./tax.js";

export const LANGS = ["it", "en", "de", "fr"];
export const MAX_PAX = 30;
/** A guest may correct the dates by this many days against what the host or the portal entered; more is for the host to change. */
export const GUEST_SHIFT_DAYS = 7;
const DOC_TYPES = ["passport", "id_card", "driving_licence", "other"];
const TEXT_MAX = { surname: 100, name: 100, birth_place: 100, citizenship: 60, doc_number: 40, doc_issuer: 100 };

/**
 * The day of departure that the host or the portal entered. How long the link works and the access notes are shown is
 * measured by it: a guest who moves the departure must not get the door code of the next guests, and one who enters an
 * earlier day must not be locked out before the tourist tax is paid.
 */
const departure = b => b.booked_to || b.to_date;
/** Why a check-in link no longer works: "cancelled", "over", or null while it does. A booking without a readable departure has no working link. */
export function linkClosed(b, today = todayInTown()) {
  if (b.status === "cancelled") return "cancelled";
  return !isDate(departure(b)) || today > addDays(departure(b), cfg.guestLinkDays) ? "over" : null;
}
/** Are the access notes (door code, key box) shown now? Only to verified guests, and no longer than the stay. */
export const accessOpen = (b, today = todayInTown()) => !!b.id_verified && isDate(b.to_date) && today <= b.to_date && today <= departure(b);

/** Error text for the dates, the number of guests and the language of a booking, or null. Only the fields that are there are checked. */
export function stayError(b) {
  for (const k of ["from_date", "to_date"]) if (k in b && !isDate(b[k])) return "Choose the day of arrival and the day of departure";
  if ("from_date" in b && "to_date" in b && b.to_date <= b.from_date) return "The departure must be after the arrival";
  if ("pax" in b && !(Number.isInteger(+b.pax) && +b.pax >= 1 && +b.pax <= MAX_PAX)) return "The number of guests is not valid";
  if (b.lang != null && b.lang !== "" && !LANGS.includes(b.lang)) return "This language is not available";
  return null;
}

/**
 * The dates, number of guests and language a guest sends. What is missing or empty stays as it is. Returns
 * { value } with the fields to store, or { code, error }; the page shows the text for `code` in the guest's language.
 */
export function guestStay(body, booking, today = todayInTown()) {
  const b = body && typeof body === "object" ? body : {}, given = k => b[k] != null && b[k] !== "";
  const value = {};
  if (given("lang")) { if (!LANGS.includes(b.lang)) return { code: "lang", error: "this language is not available" }; value.lang = b.lang; }
  if (given("pax")) {
    const n = typeof b.pax === "number" || typeof b.pax === "string" ? +b.pax : NaN;
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAX) return { code: "pax", error: "the number of guests is not valid" };
    value.pax = n;
  }
  const from = given("from_date") ? b.from_date : booking.from_date, to = given("to_date") ? b.to_date : booking.to_date;
  if (from !== booking.from_date || to !== booking.to_date) {
    if (!isDate(from) || !isDate(to) || to <= from) return { code: "dates", error: "the departure must be after the arrival" };
    // against the dates the host or the portal entered, not against the guest's own last change: otherwise a guest
    // could move the stay, and with it the end of the link, a week at a time without end
    const near = (d, booked) => isDate(booked) && d >= addDays(booked, -GUEST_SHIFT_DAYS) && d <= addDays(booked, GUEST_SHIFT_DAYS);
    if (!near(from, booking.booked_from || booking.from_date) || !near(to, booking.booked_to || booking.to_date)) return { code: "dates_far", error: `the dates can be corrected by up to ${GUEST_SHIFT_DAYS} days; ask your host for more` };
    // a stay that has ended is not made longer from here: the nights would be closed in the portals' calendars again
    if (today > departure(booking) && to > today && to > booking.to_date) return { code: "dates_late", error: "the stay is over; ask your host to change the departure" };
    Object.assign(value, { from_date: from, to_date: to });
  }
  return { value };
}

/** Plain text: control characters become blanks (a line break would start a new record in the police file). null = not a text, or too long. */
const plain = (v, max) => {
  if (v == null) return "";
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  return s.length > max ? null : s;
};
export const birthDateOk = d => isDate(d) && d >= "1900-01-01" && d <= todayInTown();

/** One guest as registered on the page: { value } ready to store, or { code, error }. The host may enter any reason for an exemption. */
export function guestDetails(body, apt, { byHost = false } = {}) {
  const g = body && typeof body === "object" ? body : {}, value = {};
  for (const [k, max] of Object.entries(TEXT_MAX)) {
    value[k] = plain(g[k], max);
    if (value[k] == null) return { code: "text", error: `${k.replace("_", " ")}: too long, or not a text` };
  }
  if (!value.surname || !value.name || !g.birth_date) return { code: "required", error: "surname, name and birth date required" };
  if (!birthDateOk(g.birth_date)) return { code: "birth", error: "the birth date is not valid" };
  value.birth_date = g.birth_date;
  value.sex = ["M", "F"].includes(g.sex) ? g.sex : "";
  value.doc_type = DOC_TYPES.includes(g.doc_type) ? g.doc_type : "";
  // an exemption frees the guest from the tourist tax: only the reasons this apartment's rule lists count
  if (byHost) {
    const why = plain(g.exemption, 60); if (why == null) return { code: "text", error: "exemption: too long, or not a text" };
    value.exemption = why || null; return { value };
  }
  if (g.exemption != null && g.exemption !== "" && !rulesOf(apt).exemptions.includes(g.exemption)) return { code: "exemption", error: "this exemption does not apply here" };
  value.exemption = g.exemption || null;
  return { value };
}
/**
 * Stores a guest (the first one is the main guest). When all guests are in and there is no room for the video call
 * yet, it makes one and returns its name; otherwise null.
 */
export function addGuest(booking, g) {
  const count = db.prepare("SELECT COUNT(*) c FROM guests WHERE booking_id=?").get(booking.id).c;
  db.prepare("INSERT INTO guests (booking_id,surname,name,sex,birth_date,birth_place,citizenship,doc_type,doc_number,doc_issuer,is_main,exemption) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(booking.id, g.surname, g.name, g.sex, g.birth_date, g.birth_place, g.citizenship, g.doc_type, g.doc_number, g.doc_issuer, count === 0 ? 1 : 0, g.exemption);
  if (count + 1 < booking.pax || booking.video_room) return null;
  const room = "soggiorno-" + crypto.randomBytes(6).toString("hex");
  db.prepare("UPDATE bookings SET video_room=? WHERE id=?").run(room, booking.id);
  return room;
}
