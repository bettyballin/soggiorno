/**
 * Public listings and booking requests for the town site (Levanto).
 *
 * An apartment appears on the start page when the host ticks "Show on the Levanto page" (apartments.listed = 1),
 * it is a short-term apartment, its city is Levanto and it has a CIN (the code every advert of a tourist rental in
 * Italy must state); the operator can also limit the page to named host accounts (LISTING_HOSTS).
 * `apartments.listing` holds the public details as JSON.
 * Everything is cleaned on write and again on read, and only what publicApartment() returns ever leaves the
 * server: no street address, no access notes, no calendar links, nothing about the owner.
 */
import { rulesOf } from "./tax.js";
import { cfg, canonicalEmail } from "./config.js";

export const TOWN = "Levanto";
/**
 * The Comune's tourist-tax rule for apartments, in force for 2026 (Giunta resolution 179 of 13 November 2025):
 * € 1.50 per person and night, the first three nights in a row, children under 14 exempt. It is what a new listing
 * starts with; the host's own rule decides what the page shows. Check it every year (README, "Texts and facts").
 */
export const TOWN_TAX = { rate: 1.5, exempt_under_age: 14, max_nights: 3, seasons: [] };
/** Listings of the demo account are examples; the start page labels them so nobody takes them for real offers. */
export const SAMPLE_OWNER = "demo@soggiorno.test";
export const LANGS = ["it", "en", "de", "fr"];
export const AREAS = ["seafront", "old_town", "centre", "hillside", "valley"];
export const FEATURES = ["sea_view", "balcony", "terrace", "garden", "wifi", "ac", "washer", "dishwasher", "parking", "lift", "bike_storage", "board_storage", "family", "pets"];
/** [key, smallest accepted value, largest accepted value] — below the range the value is dropped, above it is capped. */
const NUMBERS = [["sleeps", 1, 16], ["bedrooms", 0, 10], ["bathrooms", 1, 8], ["sqm", 10, 500], ["beach_min", 0, 120], ["station_min", 0, 120], ["price_from", 1, 5000]];
export const DESC_MAX = 700;

/** One line of text: control characters (including line breaks) become spaces, so the value is safe in a mail subject. */
export const line = (v, max) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** A paragraph: line breaks stay, other control characters go. */
export const para = (v, max) => (typeof v === "string" ? v : "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const whole = (v, min, max) => {
  if (v === "" || v == null || typeof v === "boolean") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min ? Math.min(max, n) : null;
};

/** Normalise listing details from a JSON string or an object. Unknown keys are dropped; null = not usable JSON. */
export function cleanListing(raw) {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { return null; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const out = {};
  if (AREAS.includes(o.area)) out.area = o.area;
  for (const [k, min, max] of NUMBERS) { const n = whole(o[k], min, max); if (n != null) out[k] = n; }
  if (Array.isArray(o.features)) { const f = FEATURES.filter(x => o.features.includes(x)); if (f.length) out.features = f; }
  if (o.desc && typeof o.desc === "object" && !Array.isArray(o.desc)) {
    const d = {};
    for (const l of LANGS) { const s = para(o.desc[l], DESC_MAX); if (s) d[l] = s; }
    if (Object.keys(d).length) out.desc = d;
  }
  return out;
}

export const isTown = city => String(city || "").trim().toLowerCase() === TOWN.toLowerCase();
/** Photos are set by the server only (upload → /photos/…, examples → /img/…); anything else is not passed on. */
const photoPath = p => (typeof p === "string" && /^\/(photos|img)\/[\w./-]+$/.test(p) && !p.includes("..") ? p : null);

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
  (a.type !== "ST" ? "type" : ownerEmail != null && !hostMayList(ownerEmail) ? "host" : !isTown(a.city) ? "town" : !line(a.cin, 40) ? "cin" : null);
export const NOT_SHOWN_TEXT = {
  type: "Only short-term apartments can be shown on the Levanto page",
  host: "This account has not been enabled for the Levanto page: ask the operator of this site",
  town: "Only apartments in Levanto can be shown on the Levanto page: set the city to Levanto or untick the box",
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
 * The public view of an apartment row (`sample` is set by the query in routes/public.js for the demo account).
 * Every field is bounded here, whatever the row holds: the host controls these values and every visitor downloads them.
 */
export function publicApartment(a) {
  return {
    id: a.id, name: line(a.name, 80), photo: photoPath(a.photo), checkin: line(a.checkin, 5), checkout: line(a.checkout, 5), cin: line(a.cin, 40), cir: line(a.cir, 40),
    ...(cleanListing(a.listing) || {}),
    tax: publicTax(rulesOf(a)),
    ...(a.sample ? { sample: true } : {}),
  };
}

const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z]{2,}$/i;
export const isIsoDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const MAX_NIGHTS = 90, MAX_AHEAD_DAYS = 730;

/**
 * Check a booking request from the start page. `apt` is the listed apartment row, `today` the current date (YYYY-MM-DD)
 * in the town's time zone. Returns { ok: true, value } with cleaned fields, or { ok: false, error } where error names
 * the field: name | email | dates | past | order | too_long | pax | consent.
 */
export function validateEnquiry(b, apt, today) {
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
  if (v.to_date > addDays(v.from_date, MAX_NIGHTS)) return fail("too_long");
  if (v.from_date > addDays(today, MAX_AHEAD_DAYS)) return fail("dates");
  const sleeps = (cleanListing(apt?.listing) || {}).sleeps || 16;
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
