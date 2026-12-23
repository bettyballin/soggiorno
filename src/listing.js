/**
 * Public listings and booking requests for the town site (Levanto).
 *
 * An apartment appears on the start page when the host ticks "Show on the Levanto page" (apartments.listed = 1),
 * it is a short-term apartment, its city is Levanto or the town next door (NEARBY) and it has a CIN (the code every
 * advert of a tourist rental in Italy must state; a place let only for 30 nights or more may be shown without one,
 * see LONG_STAY); the operator can also limit the page to named host accounts (LISTING_HOSTS).
 * `apartments.listing` holds the public details as JSON: the figures, what the apartment offers, a description in up
 * to four languages, the photos of the gallery and, where the hosts take bookings on their booking page, its number.
 * Everything is cleaned on write and again on read, and only what publicApartment() returns ever leaves the
 * server: no street address, no access notes, no calendar links, nothing about the owner.
 */
import { rulesOf } from "./tax.js";
import { cfg, canonicalEmail } from "./config.js";

export const TOWN = "Levanto";
/** Towns next door whose apartments may be shown too; the page then names the town on the card. */
export const NEARBY = ["Bonassola"];
/**
 * The Comune's tourist-tax rule for apartments, in force for 2026 (Giunta resolution 179 of 13 November 2025):
 * € 1.50 per person and night, the first three nights in a row, children under 14 exempt. It is what a new listing
 * starts with; the host's own rule decides what the page shows. Check it every year (README, "Texts and facts").
 */
export const TOWN_TAX = { rate: 1.5, exempt_under_age: 14, max_nights: 3, seasons: [] };
/**
 * Listings of the demo account are samples. The page marks those without a booking page as a preview, so that nobody
 * takes them for offers; the hosts' own apartments (levantoDemo.js) are booked on the hosts' booking pages.
 */
export const SAMPLE_OWNER = "demo@soggiorno.test";
/** The languages a host can write a description in, and a guest's request can name. The pages themselves come in PAGE_LANGS (public/levanto-i18n.js). */
export const LANGS = ["it", "en", "de", "fr"];
export const PAGE_LANGS = ["it", "en", "fr"];
export const AREAS = ["seafront", "old_town", "centre", "hillside", "valley"];
export const FEATURES = ["sea_view", "pool", "balcony", "terrace", "garden", "wifi", "ac", "washer", "dishwasher", "parking", "lift", "bike_storage", "board_storage", "family", "pets"];
/**
 * [key, smallest accepted value, largest accepted value] — below the range the value is dropped, above it is capped.
 * `min_nights` is the shortest stay the hosts accept (2 or more: one night is no minimum).
 */
const NUMBERS = [["sleeps", 1, 16], ["bedrooms", 0, 10], ["bathrooms", 1, 8], ["sqm", 10, 500], ["beach_min", 0, 120], ["station_min", 0, 120], ["price_from", 1, 5000], ["min_nights", 2, 365]];
/**
 * From this many nights on a let is no short let (Italian law draws the line at 30 days). A place its hosts let only
 * for that long or longer (`min_nights`) can be shown without a CIN: whether its advert needs one depends on the
 * contract (a holiday let does), which is the host's to know. README, "Levanto page".
 */
export const LONG_STAY = 30;
export const DESC_MAX = 700;
/** What a photo of the gallery shows; the page turns it into the photo's description in the visitor's language. */
export const PHOTO_KINDS = ["living", "dining", "kitchen", "bedroom", "bathroom", "balcony", "terrace", "garden", "pool", "view", "outside"];
export const PHOTOS_MAX = 12;
/**
 * The hosts' booking pages. An apartment with `booking_id` (the number of its page there) is booked on that site: the
 * start page asks for the dates and the guests and opens the page with them. Only this one site, and only by number:
 * a host account cannot put an address of its own choosing behind the page's button. The host can switch an apartment
 * to requests on this page instead (`requests`, see wayOf); the number stays stored for the way back.
 */
export const BOOKING_SITE = "https://www.vacation-bookings.com/d/";
/**
 * The contact page of the hosts whose places the demo account shows (levantoDemo.js). Their flat without a booking
 * page, let by the month, is asked for there: its listing says so (`contact: true`). The page gets this address for
 * the hosts' own places only: the demo account's listings (rows marked `sample`) and, once the hosts took their
 * apartments over into an account of their own (src/adopt.js), that account's listings (rows marked `hosts`). A place
 * of any other account without a booking page takes requests on this site.
 * Like the booking page it is a fixed address: no account can put one of its own behind the page's button.
 */
export const HOSTS_CONTACT = "https://www.cinqueterreholidayrentals.com/contact-us";

/** One line of text: control characters (including line breaks) become spaces, so the value is safe in a mail subject. */
export const line = (v, max) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** A paragraph: line breaks stay, other control characters go. */
export const para = (v, max) => (typeof v === "string" ? v : "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const whole = (v, min, max) => {
  if (v === "" || v == null || typeof v === "boolean") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min ? Math.min(max, n) : null;
};

/** A picture of this site: an upload (/photos/…) or one of the site's own files (/img/…). Anything else is not passed on. */
const photoPath = p => (typeof p === "string" && /^\/(photos|img)\/[\w./-]{1,150}$/.test(p) && !p.includes("..") ? p : null);
const asObject = raw => {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { return null; } }
  return o && typeof o === "object" && !Array.isArray(o) ? o : null;
};

/** Normalise listing details from a JSON string or an object. Unknown keys are dropped; null = not usable JSON. */
export function cleanListing(raw) {
  const o = asObject(raw);
  if (!o) return null;
  const out = {};
  if (AREAS.includes(o.area)) out.area = o.area;
  for (const [k, min, max] of NUMBERS) { const n = whole(o[k], min, max); if (n != null) out[k] = n; }
  if (Array.isArray(o.features)) { const f = FEATURES.filter(x => o.features.includes(x)); if (f.length) out.features = f; }
  if (o.desc && typeof o.desc === "object" && !Array.isArray(o.desc)) {
    const d = {};
    for (const l of LANGS) { const s = para(o.desc[l], DESC_MAX); if (s) d[l] = s; }
    if (Object.keys(d).length) out.desc = d;
  }
  // the gallery: pictures of this site only, each with what it shows (optional), without doubles
  if (Array.isArray(o.photos)) {
    const seen = new Set(), list = [];
    for (const x of o.photos.slice(0, 60)) {
      const src = photoPath(x && typeof x === "object" ? x.src : x);
      if (!src || seen.has(src) || list.length >= PHOTOS_MAX) continue;
      seen.add(src); list.push(PHOTO_KINDS.includes(x.kind) ? { src, kind: x.kind } : { src });
    }
    if (list.length) out.photos = list;
  }
  // a number only, never an address (see BOOKING_SITE)
  if ((typeof o.booking_id === "number" || typeof o.booking_id === "string") && /^[1-9]\d{0,11}$/.test(String(o.booking_id))) out.booking_id = Number(o.booking_id);
  // "ask the hosts on their contact page": a switch, never an address (see HOSTS_CONTACT)
  if (o.contact === true) out.contact = true;
  // the host's switch in the dashboard: booking requests on this page, whatever page the listing names (see wayOf)
  if (o.requests === true) out.requests = true;
  return out;
}
/**
 * The listing as a save from the dashboard stores it. The form there edits neither the gallery, the number of the
 * booking page, the contact switch nor the shortest stay, and it shows the switch to requests only for an apartment
 * that has a page to switch from: a save that does not name them keeps what is stored. null = not usable JSON.
 */
export function mergeListing(raw, stored) {
  const given = asObject(raw), next = cleanListing(given);
  if (!next) return null;
  const old = cleanListing(stored) || {};
  for (const k of ["photos", "booking_id", "contact", "requests", "min_nights"]) if (!(k in given) && old[k] != null) next[k] = old[k];
  return next;
}

/**
 * How a listed apartment is booked from the page: "book" on the hosts' booking page, "contact" on their contact page
 * (the demo account's listings only, see HOSTS_CONTACT), or "ask": a booking request on this page, which is checked
 * against the apartment's own calendar (src/calendar.js). An apartment without either page takes requests anyway;
 * `requests` is the host's switch for one that has a page: the request form takes its place.
 */
const wayOfListing = (l, theirs) => (l.requests ? "ask" : l.booking_id ? "book" : l.contact && theirs ? "contact" : "ask");
/** Is the row one of the hosts' own places: a sample of the demo account, or of the account that took the samples over? */
const theirs = a => !!(a.sample || a.hosts);
export const wayOf = a => wayOfListing(cleanListing(a.listing) || {}, theirs(a));
/** The hosts' page an apartment's listing names, whatever the switch says: "book" | "contact" | null (none: nothing to switch). */
export const pageOf = a => { const w = wayOfListing({ ...(cleanListing(a.listing) || {}), requests: false }, theirs(a)); return w === "ask" ? null : w; };

/** The town of the page or one next door, in the page's spelling; null for any other place. */
export const townOf = city => { const c = String(city || "").trim().toLowerCase(); return [TOWN, ...NEARBY].find(t => t.toLowerCase() === c) || null; };
export const isTown = city => townOf(city) != null;
/** Let only for LONG_STAY nights or more, as its listing says. */
export const longStay = a => ((cleanListing(a.listing) || {}).min_nights || 0) >= LONG_STAY;

/**
 * May this host account show apartments on the page? Yes unless the operator named the accounts (cfg.listingHosts)
 * and this is not one of them. The account's address must be in the spelling registration stores (canonicalEmail):
 * "Anna@…" or " anna@…" is another account, an older one or one made to look like the named host, not the named one.
 */
export const hostMayList = email =>
  !cfg.listingHosts.length || (typeof email === "string" && email === canonicalEmail(email) && cfg.listingHosts.includes(email));
/**
 * Why an apartment with the box ticked is not on the page: "type" | "host" | "town" | "cin", or null when it is shown.
 * `ownerEmail` is the account it belongs to (rows read for the public page carry it as owner_email); without it the
 * account is not checked.
 */
export const notShownBecause = (a, ownerEmail = a.owner_email) =>
  (a.type !== "ST" ? "type" : ownerEmail != null && !hostMayList(ownerEmail) ? "host" : !isTown(a.city) ? "town" : !line(a.cin, 40) && !longStay(a) ? "cin" : null);
export const NOT_SHOWN_TEXT = {
  type: "Only short-term apartments can be shown on the Levanto page",
  host: "This account has not been enabled for the Levanto page: ask the operator of this site",
  town: "Only apartments in Levanto or Bonassola can be shown on the Levanto page: set the city or untick the box",
  cin: "Enter the CIN before you show the apartment on the Levanto page: every advert has to state it",
};

const amount = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
const MONTH_DAY = /^\d{2}-\d{2}$/;
/** The host's tax rule as the page reads it: plain numbers, and only seasons in the form "MM-DD". */
const publicTax = r => ({
  rate: amount(r.rate, 100),
  seasons: (Array.isArray(r.seasons) ? r.seasons : []).filter(s => s && typeof s === "object" && typeof s.from === "string" && typeof s.to === "string" && MONTH_DAY.test(s.from) && MONTH_DAY.test(s.to)).slice(0, 12)
    .map(s => ({ from: s.from, to: s.to, rate: amount(s.rate, 100) })),
  exempt_under_age: Math.round(amount(r.exempt_under_age, 120)), max_nights: Math.round(amount(r.max_nights, 365)),
});

/**
 * The public view of an apartment row (`sample` and `hosts` are set by the query in routes/public.js: the demo
 * account's rows, and those of the account that took the hosts' apartments over).
 * Every field is bounded here, whatever the row holds: the host controls these values and every visitor downloads them.
 */
export function publicApartment(a) {
  const listing = cleanListing(a.listing) || {}, way = wayOfListing(listing, theirs(a));
  // the page learns the way from the address it gets (or none: requests here), never the number or the switches
  const { booking_id, contact, requests, ...details } = listing;
  const town = townOf(a.city);
  return {
    id: a.id, name: line(a.name, 80), photo: photoPath(a.photo), checkin: line(a.checkin, 5), checkout: line(a.checkout, 5), cin: line(a.cin, 40), cir: line(a.cir, 40),
    ...details,
    ...(town && town !== TOWN ? { town } : {}),
    ...(way === "book" ? { booking_url: BOOKING_SITE + booking_id } : way === "contact" ? { contact_url: HOSTS_CONTACT } : {}),
    // the host's own rule; without one, the rule a listing starts with is right for the town only (routes/owner.js)
    tax: publicTax(a.tax_rules || town === TOWN ? rulesOf(a) : { rate: 0 }),
    ...(a.sample ? { sample: true } : {}),
  };
}

export const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z]{2,}$/i;
export const isIsoDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const MAX_NIGHTS = 90, MAX_AHEAD_DAYS = 730;

/**
 * Check a booking request from the start page. `apt` is the listed apartment row, `today` the current date (YYYY-MM-DD)
 * in the town's time zone, `taken` the nights that are no longer free, as ranges [[from, to], …] (takenRanges() in
 * src/calendar.js: bookings and blocked dates). Returns { ok: true, value } with cleaned fields, or { ok: false, error }
 * where error names the field: name | email | dates | past | order | too_short | too_long | taken | pax | consent.
 */
export function validateEnquiry(b, apt, today, taken = []) {
  const fail = error => ({ ok: false, error });
  b = b && typeof b === "object" ? b : {};
  const v = {
    name: line(b.name, 100), email: line(b.email, 254).toLowerCase(), phone: line(b.phone, 40), message: para(b.message, 2000),
    from_date: typeof b.from_date === "string" ? b.from_date : "", to_date: typeof b.to_date === "string" ? b.to_date : "",
    pax: whole(b.pax, 1, 99), lang: LANGS.includes(b.lang) ? b.lang : "en",
  };
  if (v.name.length < 2) return fail("name");
  if (!EMAIL.test(v.email)) return fail("email");
  if (!isIsoDate(v.from_date) || !isIsoDate(v.to_date)) return fail("dates");
  if (v.from_date < today) return fail("past");
  if (v.to_date <= v.from_date) return fail("order");
  const listing = cleanListing(apt?.listing) || {};
  // a place let by the month (LONG_STAY nights or more) takes requests for a year; the shortest stay its hosts accept holds here too
  const most = (listing.min_nights || 0) >= LONG_STAY ? 365 : MAX_NIGHTS;
  if (listing.min_nights && v.to_date < addDays(v.from_date, listing.min_nights)) return fail("too_short");
  if (v.to_date > addDays(v.from_date, most)) return fail("too_long");
  if (v.from_date > addDays(today, MAX_AHEAD_DAYS)) return fail("dates");
  // a night that is booked or blocked: the departure day of one stay is free for the next arrival
  if (taken.some(([f, t]) => f < v.to_date && v.from_date < t)) return fail("taken");
  const sleeps = listing.sleeps || 16;
  if (v.pax == null || v.pax > sleeps) return fail("pax");
  if (b.consent !== true) return fail("consent");
  return { ok: true, value: v };
}

/** Plain-text mail that tells the host about a request. Guest text is quoted, never interpreted. */
export function enquiryMail(apt, v, dashboardUrl) {
  const n = Math.round((Date.parse(v.to_date) - Date.parse(v.from_date)) / 864e5);
  return {
    // the copy the app keeps of this mail (outbox) has no name, address or message: those are stored once, with the request
    logText: `New booking request from the ${TOWN} page. The details are under Today → Booking requests in your dashboard.\n${dashboardUrl}`,
    subject: `Booking request: ${line(apt.name, 80)} · ${v.from_date} → ${v.to_date} · ${v.pax} guest${v.pax === 1 ? "" : "s"}`,
    text: [
      `New booking request from the ${TOWN} page.`, "",
      `Apartment: ${apt.name}`, `Dates: ${v.from_date} → ${v.to_date} (${n} night${n === 1 ? "" : "s"})`, `Guests: ${v.pax}`,
      `Name: ${v.name}`, `E-mail: ${v.email}`, v.phone ? `Phone: ${v.phone}` : null, `Language: ${v.lang}`, "",
      v.message ? "Message:\n" + v.message.split("\n").map(l => "> " + l).join("\n") : "No message.", "",
      `Answer by replying to this e-mail. To confirm, open Today → Booking requests in your dashboard and accept the request: the booking is created and the guest receives the check-in link.`,
      dashboardUrl,
    ].filter(x => x != null).join("\n"),
  };
}
