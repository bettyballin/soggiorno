/**
 * The Levanto start page: listing rules, the public endpoints behind the page, booking requests in the dashboard,
 * the sample data and the four-language texts. Runs on its own database with mock e-mail, so nothing leaves the machine.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import express from "express";

process.env.DB_PATH = "./data/test-levanto.db";
process.env.UPLOAD_DIR = "./data/test-uploads";
process.env.DEMO_REQUESTS = "true"; // requests to the sample apartments are passed on, as on a local installation; one test switches it off
process.env.DEMO_LOGIN = "true"; // and the demo account may log in, as on a local installation (test/install.test.js has the public one)
for (const k of ["SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "ADMIN_EMAIL", "AI_PROVIDER"]) process.env[k] = "";
for (const ext of ["", "-wal", "-shm"]) fs.rmSync(process.env.DB_PATH + ext, { force: true });

const { db } = await import("../src/db.js");
const { cfg, mocks } = await import("../src/config.js");
const L = await import("../src/listing.js");
const { LEVANTO_APARTMENTS, LEVANTO_TAX, OLD_SAMPLE_CIN, FIRST_SET } = await import("../src/levantoDemo.js");
const { seedLevanto, seedIfEmpty, updateLevantoSamples, addLevantoBooking, addLevantoPlaces } = await import("../src/seed.js");
const { purgeEnquiries, purgeOutbox, ENQUIRY_RETENTION_DAYS, OUTBOX_RETENTION_DAYS, reportLimitHours, openDeadlines, clockTime, zonedTime } = await import("../src/jobs/scheduler.js");
const { rulesOf } = await import("../src/tax.js");
const { default: site, publicList, perVisitor, DAILY_CAP, DAILY_PER_VISITOR } = await import("../src/routes/public.js");
const { default: owner } = await import("../src/routes/owner.js");
const { default: auth } = await import("../src/routes/auth.js");
const { signIn } = await import("../src/logins.js");
const { PAGES, pageLang, renderStartPage, startPage, sitePage, putApartments, readCards, aptNumber, shareImage } = await import("../src/startPage.js");

const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: cfg.tz }).format(new Date());

/* ---------- listing rules (src/listing.js) ---------- */

test("cleanListing keeps known fields, drops the rest and clamps numbers", () => {
  const l = L.cleanListing({
    area: "seafront", sleeps: 99, bedrooms: 0, bathrooms: "2", sqm: 5, beach_min: 3.4, station_min: true, price_from: "120",
    features: ["pets", "sea_view", "jacuzzi", "wifi"], desc: { en: "  Bright flat.\r\n\r\n\r\n\r\nSecond line\u0007 ", xx: "ignored", it: 7, de: "" },
    owner_id: 1, address: "Via Segreta 1",
  });
  assert.deepEqual(l, {
    area: "seafront", sleeps: 16, bedrooms: 0, bathrooms: 2, beach_min: 3, price_from: 120,
    features: ["sea_view", "wifi", "pets"], desc: { en: "Bright flat.\n\nSecond line" },
  });
  assert.deepEqual(L.cleanListing('{"area":"moon","sleeps":"x"}'), {});
  assert.equal(L.cleanListing("{not json"), null);
  assert.equal(L.cleanListing([1, 2]), null);
  assert.equal(L.cleanListing(null), null);
  assert.equal(L.cleanListing({ desc: { en: "x".repeat(2000) } }).desc.en.length, L.DESC_MAX);
});

test("cleanListing keeps photos that are files of this site and the number of the booking page, never an address", () => {
  const p1 = "/img/levanto/apts/napoleone-1.webp", p2 = "/img/levanto/apts/napoleone-2.webp";
  const l = L.cleanListing({ sleeps: 2, booking_id: "52103290", photos: [{ src: p1, kind: "terrace" }, { src: p1, kind: "living" }, { src: "https://evil.example/x.jpg", kind: "living" }, "/photos/abc123.jpg", { src: p2, kind: "<b>" }, null, 7] });
  assert.deepEqual(l, { sleeps: 2, photos: [{ src: p1, kind: "terrace" }, { src: "/photos/abc123.jpg" }, { src: p2 }], booking_id: 52103290 });
  assert.equal(L.cleanListing({ photos: Array.from({ length: 40 }, (_, i) => `/photos/p${i}.jpg`) }).photos.length, L.PHOTOS_MAX);
  assert.equal("photos" in L.cleanListing({ photos: ["//evil.example/x.png", "javascript:alert(1)", "/photos/../../etc/passwd"] }), false);
  // a path is as long as a file name of this site, not as long as the request allows
  assert.equal("photos" in L.cleanListing({ photos: ["/img/" + "a".repeat(200) + ".webp"] }), false);
  assert.equal(L.cleanListing({ photos: ["/img/" + "a".repeat(140) + ".webp"] }).photos.length, 1);
  for (const bad of ["https://evil.example/d/1", "52103290/../x", "52103290?x=1", "0", -5, 1.5, "", null, [52103290], "1".repeat(13)])
    assert.equal("booking_id" in L.cleanListing({ booking_id: bad }), false, String(bad));
  // what visitors get: the address, built here from the number, and the photos
  const row = { id: 1, name: "Casa", listing: JSON.stringify(l), tax_rules: "{}" };
  const pub = L.publicApartment(row);
  assert.equal(pub.booking_url, "https://www.vacation-bookings.com/d/52103290"); assert.equal(pub.booking_url, L.BOOKING_SITE + 52103290);
  assert.equal("booking_id" in pub, false); assert.deepEqual(pub.photos, l.photos);
  assert.equal("booking_url" in L.publicApartment({ ...row, listing: "{}" }), false);
  // the dashboard's form knows neither: a save from there leaves them as they are, unless it names them
  assert.deepEqual(L.mergeListing(JSON.stringify({ sleeps: 4 }), JSON.stringify(l)), { sleeps: 4, photos: l.photos, booking_id: 52103290 });
  assert.deepEqual(L.mergeListing({ sleeps: 4, photos: [], booking_id: null }, l), { sleeps: 4 });
  assert.deepEqual(L.mergeListing({ sleeps: 4 }, "{broken"), { sleeps: 4 });
  assert.equal(L.mergeListing("{broken", l), null);
});

test("publicApartment gives out nothing private", () => {
  const row = {
    id: 7, owner_id: 3, owner_email: "host@example.test", type: "ST", name: "Casa Prova", city: "Levanto", address: "Via Segreta 12",
    access_notes: "Key box code 4711", ical_urls: "https://calendar.example/secret.ics", comune_portal_id: 2, photo: "/photos/abc123.jpg",
    checkin: "15:00", checkout: "10:00", cin: "IT011017C2ABCDEFGH", cir: "011017-LT-0001", tax_rules: JSON.stringify({ rate: 1.5, exempt_under_age: 14, max_nights: 3 }),
    listed: 1, listing: JSON.stringify({ area: "centre", sleeps: 4, features: ["wifi"], desc: { en: "Nice." }, secret: "no" }),
  };
  const p = L.publicApartment(row);
  const allowed = ["id", "name", "photo", "checkin", "checkout", "cin", "cir", "area", "sleeps", "bedrooms", "bathrooms", "sqm", "beach_min", "station_min", "price_from", "features", "desc", "photos", "booking_url", "contact_url", "town", "min_nights", "tax", "sample"];
  for (const k of Object.keys(p)) assert.ok(allowed.includes(k), "unexpected public field " + k);
  const json = JSON.stringify(p);
  for (const secret of ["Via Segreta", "4711", "calendar.example", "host@example.test", "owner"]) assert.ok(!json.includes(secret), secret + " leaked");
  assert.deepEqual(p.tax, { rate: 1.5, seasons: [], exempt_under_age: 14, max_nights: 3 });
  assert.equal(p.photo, "/photos/abc123.jpg");
  assert.equal("sample" in p, false);
  assert.equal(L.publicApartment({ ...row, sample: 1 }).sample, true);
  for (const bad of ["https://evil.example/x.png", "//evil.example/x.png", "/photos/../../etc/passwd", "javascript:alert(1)", "/uploads/x.jpg", 5])
    assert.equal(L.publicApartment({ ...row, photo: bad }).photo, null, String(bad));
  assert.equal(L.publicApartment({ ...row, photo: "/img/levanto/apts/napoleone-1.webp" }).photo, "/img/levanto/apts/napoleone-1.webp");
  // whatever the row holds, what the visitors download is bounded
  const wild = L.publicApartment({ ...row, name: "N".repeat(300), checkin: "15:00 <b>", cin: "C".repeat(90),
    tax_rules: JSON.stringify({ rate: 1e9, exempt_under_age: "x", max_nights: -3, seasons: [{ from: "06-01", to: "09-30", rate: 2 }, { from: "<script>", to: "x", rate: 9 }, null, "s"] }) });
  assert.equal(wild.name.length, 80); assert.equal(wild.checkin.length, 5); assert.equal(wild.cin.length, 40);
  assert.deepEqual(wild.tax, { rate: 100, seasons: [{ from: "06-01", to: "09-30", rate: 2 }], exempt_under_age: 0, max_nights: 0 });
  // a tax rule that is not a JSON object counts as no rule
  for (const broken of ["null", "[1]", '"text"', "{oops", "7"]) assert.equal(L.publicApartment({ ...row, tax_rules: broken }).tax.rate, 1.5, broken);
});

test("an apartment is shown only when it is short-term, in Levanto or the town next door, and has a CIN", () => {
  const a = { type: "ST", city: "Levanto", cin: "IT011017C2ABCDEFGH" };
  assert.equal(L.notShownBecause(a), null);
  assert.equal(L.notShownBecause({ ...a, city: " LEVANTO " }), null);
  assert.equal(L.notShownBecause({ ...a, type: "LT" }), "type");
  assert.equal(L.notShownBecause({ ...a, city: " bonassola " }), null, "the town next door");
  for (const city of ["Monterosso", "Bonassola Levanto", "", null]) assert.equal(L.notShownBecause({ ...a, city }), "town", String(city));
  assert.equal(L.townOf(" LEVANTO "), "Levanto"); assert.equal(L.townOf("bonassola"), "Bonassola"); assert.equal(L.townOf("La Spezia"), null);
  for (const cin of ["", "   ", null, undefined, "\n"]) assert.equal(L.notShownBecause({ ...a, cin }), "cin", JSON.stringify(cin));
  // a place let only for 30 nights or more may be shown without a CIN; a shorter minimum changes nothing
  assert.equal(L.notShownBecause({ ...a, cin: "", listing: JSON.stringify({ min_nights: L.LONG_STAY }) }), null);
  assert.equal(L.notShownBecause({ ...a, cin: "", listing: { min_nights: L.LONG_STAY - 1 } }), "cin");
  assert.equal(L.notShownBecause({ ...a, cin: "", listing: "{broken" }), "cin");
  assert.equal(L.longStay({ listing: { min_nights: 45 } }), true); assert.equal(L.longStay({}), false);
  for (const why of ["type", "host", "town", "cin"]) assert.ok(L.NOT_SHOWN_TEXT[why].length > 20);
  assert.match(L.NOT_SHOWN_TEXT.town, /Levanto or Bonassola/);
});

test("the town next door, the shortest stay and the hosts' contact page reach the page only where they apply", () => {
  const row = { id: 9, type: "ST", name: "Flat", city: "bonassola", cin: "", listing: JSON.stringify({ bedrooms: 2, min_nights: 30, contact: true, features: ["pool", "terrace"] }) };
  const p = L.publicApartment({ ...row, sample: 1 });
  assert.equal(p.town, "Bonassola"); assert.equal(p.min_nights, 30); assert.equal(p.contact_url, L.HOSTS_CONTACT); assert.deepEqual(p.features, ["pool", "terrace"]);
  assert.equal("contact" in p, false, "the switch itself is not sent"); assert.equal("booking_url" in p, false);
  assert.deepEqual(p.tax, { rate: 0, seasons: [], exempt_under_age: 0, max_nights: 0 }, "Levanto's tax rule is not Bonassola's");
  assert.equal(L.publicApartment({ ...row, tax_rules: JSON.stringify({ rate: 2 }) }).tax.rate, 2, "the host's own rule is shown");
  // only the samples lead to these hosts' contact page: another host's flat does not
  assert.equal("contact_url" in L.publicApartment(row), false);
  // a booking page comes first; Levanto itself is not named as a town
  const both = L.publicApartment({ ...row, city: "Levanto", sample: 1, listing: JSON.stringify({ booking_id: 5, contact: true }) });
  assert.equal(both.booking_url, "https://www.vacation-bookings.com/d/5"); assert.equal("contact_url" in both, false); assert.equal("town" in both, false);
  assert.equal(both.tax.rate, 1.5, "in Levanto the town's rule holds where the host stored none");
  // the fields are bounded like the others, and a dashboard save that does not name them keeps them
  assert.deepEqual(L.cleanListing({ min_nights: 9999, contact: "yes" }), { min_nights: 365 });
  assert.deepEqual(L.cleanListing({ min_nights: 1, contact: true }), { contact: true });
  assert.deepEqual(L.mergeListing({ sleeps: 4 }, { min_nights: 30, contact: true, sleeps: 2 }), { sleeps: 4, min_nights: 30, contact: true });
  assert.deepEqual(L.mergeListing({ sleeps: 4, contact: false, min_nights: null }, { min_nights: 30, contact: true }), { sleeps: 4 });
  assert.ok(L.FEATURES.includes("pool") && L.PHOTO_KINDS.includes("pool"));
});

test("the operator can name the host accounts that may appear (LISTING_HOSTS)", () => {
  const a = { type: "ST", city: "Levanto", cin: "IT011017C2ABCDEFGH" };
  assert.deepEqual(cfg.listingHosts, [], "empty by default: every host may list");
  assert.equal(L.hostMayList("anyone@example.org"), true);
  cfg.listingHosts = ["anna@example.org"];
  try {
    assert.equal(L.hostMayList("anna@example.org"), true); assert.equal(L.hostMayList("marco@example.org"), false); assert.equal(L.hostMayList(null), false);
    // only the spelling registration stores counts: another spelling is another account, not the named host
    for (const look of ["Anna@example.org", " anna@example.org", "anna@example.org ", "ANNA@EXAMPLE.ORG", "anna@example.org\u00a0"]) assert.equal(L.hostMayList(look), false, JSON.stringify(look));
    assert.equal(L.notShownBecause(a), null, "without an account nothing is checked");
    assert.equal(L.notShownBecause(a, "marco@example.org"), "host");
    assert.equal(L.notShownBecause({ ...a, owner_email: "marco@example.org" }), "host", "rows of the public page carry the account");
    assert.equal(L.notShownBecause({ ...a, owner_email: "anna@example.org" }), null);
    assert.equal(L.notShownBecause({ ...a, type: "LT" }, "marco@example.org"), "type");
  } finally { cfg.listingHosts = []; }
});

test("the tax rule the page shows: season bounds are short strings, or the season is left out", () => {
  const seasons = [{ from: ["06-01"], to: "09-30", rate: 3 }, { from: "06-01", to: [["09-30"]], rate: 3 }, { from: "06-01", to: "09-30", rate: 3 }];
  assert.deepEqual(L.publicApartment({ id: 1, name: "x", tax_rules: JSON.stringify({ rate: 2, seasons }) }).tax.seasons, [{ from: "06-01", to: "09-30", rate: 3 }]);
  assert.deepEqual(rulesOf({ tax_rules: JSON.stringify({ seasons: 5 }) }).seasons, [], "a rule whose seasons are not a list does not break the host's own pages");
});

test("validateEnquiry names the field that is wrong, in a fixed order", () => {
  const apt = { listing: JSON.stringify({ sleeps: 4 }) };
  const good = { name: "Anna Keller", email: "Anna@Example.com", from_date: day(30), to_date: day(34), pax: 2, lang: "de", message: "Hallo\r\nzweite Zeile\u0000", phone: " +49 170 000 ", consent: true };
  const err = (patch, a = apt) => L.validateEnquiry({ ...good, ...patch }, a, today).error;
  assert.equal(err({ name: "A" }), "name");
  assert.equal(err({ name: 5 }), "name");
  assert.equal(err({ email: "anna@example" }), "email");
  assert.equal(err({ email: "anna@exa mple.com" }), "email");
  assert.equal(err({ email: "a@b.com, c@d.com" }), "email");
  assert.equal(err({ from_date: "30.06.2027" }), "dates");
  assert.equal(err({ to_date: "2027-02-30" }), "dates");
  assert.equal(err({ from_date: day(-1) }), "past");
  assert.equal(err({ to_date: good.from_date }), "order");
  assert.equal(err({ to_date: day(30 + L.MAX_NIGHTS + 1) }), "too_long");
  assert.equal(err({ from_date: day(L.MAX_AHEAD_DAYS + 5), to_date: day(L.MAX_AHEAD_DAYS + 8) }), "dates");
  assert.equal(err({ pax: 5 }), "pax");
  assert.equal(err({ pax: 0 }), "pax");
  assert.equal(err({ pax: "two" }), "pax");
  assert.equal(err({ pax: 17 }, { listing: null }), "pax");
  assert.equal(err({ pax: 16 }, { listing: null }), undefined);
  assert.equal(err({ consent: "true" }), "consent");
  assert.equal(err({ consent: undefined }), "consent");
  assert.equal(L.validateEnquiry(null, apt, today).error, "name");
  // arrival today is allowed, the longest stay too
  assert.equal(err({ from_date: today, to_date: day(L.MAX_NIGHTS - 1) }), undefined);
  assert.equal(err({ to_date: day(30 + L.MAX_NIGHTS) }), undefined, "exactly the longest stay");
  // a place let by the month: nothing shorter than its hosts accept, and up to a year
  const monthly = { listing: JSON.stringify({ min_nights: 30 }) };
  assert.equal(err({ to_date: day(30 + 29) }, monthly), "too_short");
  assert.equal(err({ to_date: day(30 + 30) }, monthly), undefined, "exactly the shortest stay");
  assert.equal(err({ to_date: day(30 + 365) }, monthly), undefined);
  assert.equal(err({ to_date: day(30 + 366) }, monthly), "too_long");
  const weekly = { listing: JSON.stringify({ min_nights: 7 }) };
  assert.equal(err({ to_date: day(30 + 6) }, weekly), "too_short");
  assert.equal(err({ to_date: day(30 + L.MAX_NIGHTS) }, weekly), undefined);
  assert.equal(err({ to_date: day(30 + L.MAX_NIGHTS + 1) }, weekly), "too_long", "a shorter minimum does not lift the limit");
  const ok = L.validateEnquiry({ ...good, lang: "xx", name: "  Anna\nKeller  " }, apt, today);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { name: "Anna Keller", email: "anna@example.com", phone: "+49 170 000", message: "Hallo\nzweite Zeile", from_date: good.from_date, to_date: good.to_date, pax: 2, lang: "en" });
});

test("enquiryMail quotes what the guest wrote and keeps the subject on one line", () => {
  const m = L.enquiryMail({ name: "Casa\r\nBcc: someone@example.com" }, { name: "Anna", email: "anna@example.com", phone: "", from_date: "2027-06-01", to_date: "2027-06-02", pax: 1, lang: "de", message: "Line one\nLine two" }, "https://app.example/host");
  assert.ok(!/[\r\n]/.test(m.subject), "subject must be a single line");
  assert.match(m.subject, /2027-06-01 → 2027-06-02 · 1 guest$/);
  assert.match(m.text, /\(1 night\)/);
  assert.match(m.text, /> Line one\n> Line two/);
  assert.ok(!m.text.includes("Phone:"));
  assert.ok(m.text.trimEnd().endsWith("https://app.example/host"));
  // the copy the app keeps (outbox) names nobody: the request itself is stored once, and deleted on time
  assert.ok(!/Anna|anna@example|Line one|2027/.test(m.logText)); assert.ok(m.logText.endsWith("https://app.example/host"));
  const n = L.enquiryMail({ name: "Casa" }, { name: "A", email: "a@b.it", phone: "1", from_date: "2027-06-01", to_date: "2027-06-04", pax: 3, lang: "it", message: "" }, "x");
  assert.match(n.subject, /3 guests$/); assert.match(n.text, /\(3 nights\)/); assert.match(n.text, /No message\./); assert.match(n.text, /Phone: 1/);
});

/* ---------- the endpoints behind the page and the dashboard ---------- */

assert.equal(mocks.email, true, "tests must run with mock e-mail");
const O = db.prepare("INSERT INTO owners (name,email,password_hash) VALUES (?,?,'x')");
const demoId = O.run("Demo Host", L.SAMPLE_OWNER).lastInsertRowid;
const hostId = O.run("Real Host", "host@example.test").lastInsertRowid;
const otherId = O.run("Other Host", "other@example.test").lastInsertRowid;
const A = db.prepare("INSERT INTO apartments (owner_id,type,name,city,address,access_notes,listed,listing,cin) VALUES (?,?,?,?,?,?,?,?,?)");
const listing = JSON.stringify({ area: "centre", sleeps: 3, price_from: 90, desc: { en: "A real flat." } });
const realId = Number(A.run(hostId, "ST", "Casa Vera", " levanto ", "Via Segreta 12", "Key box code 4711", 1, listing, "IT011017C2TESTVERA1").lastInsertRowid);
const hiddenId = Number(A.run(hostId, "ST", "Casa Nascosta", "Levanto", "", "", 0, listing, "").lastInsertRowid);
const elsewhereId = Number(A.run(hostId, "ST", "Casa Altrove", "Monterosso al Mare", "", "", 1, listing, "IT011019C2TESTALTR1").lastInsertRowid);
const longTermId = Number(A.run(hostId, "LT", "Affitto Lungo", "Levanto", "", "", 1, listing, "IT011017C2TESTLUNG1").lastInsertRowid);
const noCinId = Number(A.run(hostId, "ST", "Casa Senza Codice", "Levanto", "", "", 1, listing, "  ").lastInsertRowid);
const otherApt = Number(A.run(otherId, "ST", "Casa Altrui", "Levanto", "", "", 1, listing, "IT011017C2TESTALTU1").lastInsertRowid);
const seeded = seedLevanto(demoId);

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/api/public", site);
app.use("/api/owner", (req, _res, next) => { req.session = {}; const id = Number(req.get("x-test-owner")); if (id) signIn(req, id); next(); }, owner);
app.use("/api/auth", (req, _res, next) => { req.session = {}; next(); }, auth);
const server = app.listen(0);
await new Promise(resolve => server.once("listening", resolve));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
let visitor = 0;
/** Every call comes from a new address unless `ip` is given, so the request limit per visitor does not get in the way. */
const call = async (method, path, body, { ip, as } = {}) => {
  const r = await fetch(base + path, {
    method, body: body == null ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip || `10.1.${Math.floor(++visitor / 250)}.${visitor % 250 + 1}`, ...(as ? { "X-Test-Owner": String(as) } : {}) },
  });
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};
const request = (patch = {}) => ({ apartment_id: realId, name: "Greta Sommer", email: "greta@example.org", phone: "", from_date: day(40), to_date: day(45), pax: 2, message: "Is there a cot?", lang: "de", consent: true, website: "", ...patch });
const stored = () => db.prepare("SELECT * FROM enquiries WHERE apartment_id=? ORDER BY id").all(realId);

test("sample data: the hosts' six apartments, two villas and their flat in Bonassola, with photos, codes and booking pages", () => {
  assert.equal(seeded, 9); assert.equal(LEVANTO_APARTMENTS.length, 9); assert.equal(FIRST_SET, 6);
  assert.deepEqual(LEVANTO_TAX, { rate: 1.5, exempt_under_age: 14, max_nights: 3, seasons: [] });
  const names = new Set(), files = new Set();
  // the flat in Bonassola is let by the month and asked for on the hosts' contact page: one photo, no code, no booking page
  const monthly = LEVANTO_APARTMENTS.filter(a => a.listing.contact), holiday = LEVANTO_APARTMENTS.filter(a => !a.listing.contact);
  assert.deepEqual(monthly.map(a => a.name), ["Bonassola"]); assert.equal(holiday.length, 8);
  for (const a of LEVANTO_APARTMENTS) {
    names.add(a.name);
    assert.deepEqual(L.cleanListing(a.listing), a.listing, a.name + ": listing loses something when cleaned");
    assert.deepEqual(Object.keys(a.listing.desc).sort(), [...L.LANGS].sort(), a.name + ": description in every language");
    for (const l of L.LANGS) assert.ok(a.listing.desc[l].length <= L.DESC_MAX && a.listing.desc[l].length > 80, `${a.name}/${l}: description length`);
    assert.match(a.address, /example/i, a.name + ": the address must be recognisable as an example");
    assert.equal(a.listing.photos[0].src, a.photo, a.name + ": the cover is the first photo");
    // light enough for a phone, and each photo says what it shows
    for (const ph of a.listing.photos) {
      assert.ok(fs.existsSync("public" + ph.src), ph.src + " is missing");
      assert.ok(fs.statSync("public" + ph.src).size <= 300 * 1024, ph.src + " is larger than 300 KB");
      assert.ok(L.PHOTO_KINDS.includes(ph.kind), ph.src + ": " + ph.kind);
      assert.ok(!files.has(ph.src), ph.src + " is used twice"); files.add(ph.src);
    }
    assert.equal(L.notShownBecause({ type: "ST", city: a.city || L.TOWN, cin: a.cin, listing: a.listing }), null, a.name + " may be shown");
  }
  for (const a of holiday) {
    // the codes are the ones on the hosts' booking pages: the national CIN and Liguria's CITRA, both for Levanto (011017)
    assert.match(a.cin, /^IT011017C2[A-Z0-9]{8}$/, a.name + ": CIN");
    assert.match(a.cir, /^011017-LT-\d{4}$/, a.name + ": CITRA");
    assert.ok(Number.isInteger(a.listing.booking_id) && a.listing.booking_id > 0, a.name + ": the number of its booking page");
    assert.equal(a.listing.photos.length, 8, a.name); assert.ok(a.listing.sleeps > 0 && a.listing.price_from > 0, a.name);
    assert.equal(a.city, undefined, a.name + " is in Levanto"); assert.notEqual(a.tax, false);
  }
  for (const a of monthly) {
    assert.equal(a.city, "Bonassola"); assert.equal(a.cin, ""); assert.equal(a.cir, ""); assert.equal(a.tax, false);
    assert.equal(a.listing.min_nights, 30); assert.equal("booking_id" in a.listing, false); assert.equal(a.listing.photos.length, 1);
    for (const k of ["sleeps", "sqm", "price_from"]) assert.equal(k in a.listing, false, k + ": the hosts' page does not say");
  }
  // only the two villas have a pool, and each shows it first
  const pools = LEVANTO_APARTMENTS.filter(a => a.listing.features.includes("pool"));
  assert.deepEqual(pools.map(a => a.name), ["Villa Mesco", "Villa Nespolo"]);
  for (const a of pools) assert.equal(a.listing.photos[0].kind, "pool", a.name);
  assert.equal(names.size, 9);
  for (const k of ["cin", "cir"]) assert.equal(new Set(holiday.map(a => a[k])).size, 8, k + ": one each");
  assert.equal(new Set(holiday.map(a => a.listing.booking_id)).size, 8, "a booking page each");
  assert.equal(files.size, 65);
  assert.deepEqual(fs.readdirSync("public/img/levanto/apts").sort(), [...files].map(f => path.basename(f)).sort(), "the folder holds these photos and no others");
  const rows = db.prepare("SELECT * FROM apartments WHERE owner_id=?").all(demoId);
  assert.equal(rows.length, 9);
  for (const r of rows) {
    assert.equal(r.listed, 1);
    if (r.name === "Bonassola") { assert.equal(r.city, "Bonassola"); assert.equal(r.tax_rules, null); assert.equal(r.tax_per_night, 0); }
    else { assert.equal(r.city, L.TOWN); assert.deepEqual(JSON.parse(r.tax_rules), LEVANTO_TAX); }
  }
  assert.equal(db.prepare("SELECT COUNT(*) c FROM enquiries e JOIN apartments a ON a.id=e.apartment_id WHERE a.owner_id=? AND e.status='new'").get(demoId).c, 1);
});

test("GET /api/public/apartments lists what hosts switched on: in Levanto, short-term, with a CIN", async () => {
  const r = await call("GET", "/api/public/apartments");
  assert.equal(r.status, 200); assert.equal(r.body.town, "Levanto"); assert.equal(r.body.sample_requests, true);
  assert.match(r.headers.get("cache-control"), /max-age=60/);
  const ids = r.body.apartments.map(a => a.id);
  assert.ok(ids.includes(realId) && ids.includes(otherApt));
  for (const id of [hiddenId, elsewhereId, longTermId, noCinId]) assert.ok(!ids.includes(id), "apartment " + id + " must not be public");
  assert.equal(r.body.apartments.length, 11);
  assert.equal(r.body.apartments.filter(a => a.sample).length, 9, "the demo account's apartments are marked as examples");
  const real = r.body.apartments.find(a => a.id === realId);
  assert.equal("sample" in real, false); assert.equal(real.sleeps, 3); assert.equal(real.desc.en, "A real flat.");
  const json = JSON.stringify(r.body);
  for (const secret of ["Via Segreta", "4711", "example address", "host@example.test", "access_notes", "owner_id", "Wi-Fi code"]) assert.ok(!json.includes(secret), secret + " leaked");
  const sample = r.body.apartments.find(a => a.sample);
  assert.deepEqual(sample.tax, { rate: 1.5, seasons: [], exempt_under_age: 14, max_nights: 3 });
  // the hosts' apartments and villas come with their photos and the address of their booking page; an apartment without has neither
  const monthly = r.body.apartments.filter(a => a.min_nights >= L.LONG_STAY);
  for (const a of r.body.apartments.filter(a => a.sample && !monthly.includes(a))) {
    assert.match(a.booking_url, /^https:\/\/www\.vacation-bookings\.com\/d\/\d+$/, a.name); assert.equal("booking_id" in a, false);
    assert.equal(a.photos.length, 8, a.name); assert.equal(a.photos[0].src, a.photo); assert.equal("town" in a, false, a.name);
  }
  assert.equal("booking_url" in real, false); assert.equal("photos" in real, false);
  // the flat let by the month: its town, the shortest stay and the hosts' contact page, no tax of Levanto's
  assert.deepEqual(monthly.map(a => [a.name, a.town, a.min_nights, a.contact_url, a.tax.rate, a.photos.length]), [["Bonassola", "Bonassola", 30, L.HOSTS_CONTACT, 0, 1]]);
  for (const k of ["booking_url", "contact", "cin", "cir", "sleeps", "price_from"]) assert.equal(k in monthly[0] && !!monthly[0][k], false, k);
  assert.ok(r.body.apartments.every(a => a.cin || monthly.includes(a)), "every holiday rental on the page states its CIN");
});

test("one stored value that cannot be read never hides the list", async () => {
  db.prepare("UPDATE apartments SET tax_rules='null', listing='{not json' WHERE id=?").run(otherApt);
  try {
    const r = await call("GET", "/api/public/apartments");
    assert.equal(r.status, 200); assert.equal(r.body.apartments.length, 11);
    const a = r.body.apartments.find(x => x.id === otherApt);
    assert.equal(a.tax.rate, 1.5); assert.equal("sleeps" in a, false); assert.equal(a.name, "Casa Altrui");
    // the dashboard of that host still opens too
    assert.equal((await call("GET", "/api/owner/dashboard", null, { as: otherId })).status, 200);
  } finally { db.prepare("UPDATE apartments SET tax_rules=NULL, listing=? WHERE id=?").run(listing, otherApt); }
});

test("POST /api/public/enquiries checks the request before anything is stored", async () => {
  for (const [patch, status, error] of [
    [{ apartment_id: 999999 }, 404, "apartment"], [{ apartment_id: hiddenId }, 404, "apartment"], [{ apartment_id: elsewhereId }, 404, "apartment"],
    [{ apartment_id: longTermId }, 404, "apartment"], [{ apartment_id: noCinId }, 404, "apartment"], [{ apartment_id: "1 OR 1=1" }, 404, "apartment"],
    [{ name: "" }, 400, "name"], [{ email: "nobody" }, 400, "email"], [{ from_date: "" }, 400, "dates"], [{ from_date: day(-2) }, 400, "past"],
    [{ to_date: day(39) }, 400, "order"], [{ to_date: day(200) }, 400, "too_long"], [{ pax: 4 }, 400, "pax"], [{ consent: false }, 400, "consent"],
  ]) {
    const r = await call("POST", "/api/public/enquiries", request(patch));
    assert.equal(r.status, status, JSON.stringify(patch)); assert.equal(r.body.error, error, JSON.stringify(patch));
  }
  assert.equal(stored().length, 0);
  // a bot that fills the hidden field gets the usual answer, and nothing happens
  const bot = await call("POST", "/api/public/enquiries", request({ website: "https://spam.example" }));
  assert.equal(bot.status, 200); assert.deepEqual(bot.body, { ok: true }); assert.equal(stored().length, 0);
});

test("a valid request is stored once and the host is told by e-mail", async () => {
  const before = db.prepare("SELECT COUNT(*) c FROM outbox").get().c;
  const r = await call("POST", "/api/public/enquiries", request({ name: " Greta\tSommer ", email: "Greta@Example.org", lang: "de" }));
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true });
  const rows = stored();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "Greta Sommer"); assert.equal(rows[0].email, "greta@example.org"); assert.equal(rows[0].status, "new");
  assert.equal(rows[0].pax, 2); assert.equal(rows[0].lang, "de"); assert.equal(rows[0].from_date, day(40));
  const mails = db.prepare("SELECT * FROM outbox ORDER BY id").all().slice(before);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to_addr, "host@example.test"); assert.equal(mails[0].status, "mock"); assert.equal(mails[0].owner_id, hostId);
  assert.match(mails[0].subject, /^Booking request: Casa Vera · /);
  // the mail itself carries the request; the copy the app keeps does not: no name, address or message
  for (const personal of ["Greta", "greta@", "cot"]) assert.ok(!(mails[0].subject + mails[0].body).includes(personal), personal + " is kept in the outbox");
  assert.match(mails[0].body, /Booking requests in your dashboard/); assert.match(mails[0].body, /\/host$/);
  // the same request sent twice is still one request, and one e-mail
  const again = await call("POST", "/api/public/enquiries", request());
  assert.equal(again.status, 200); assert.equal(stored().length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM outbox").get().c, before + 1);
  // a corrected one (another number of guests, a new message) is a new request, so that the host sees the correction
  const corrected = await call("POST", "/api/public/enquiries", request({ pax: 3, message: "We are three" }));
  assert.equal(corrected.status, 200); assert.equal(stored().length, 2); assert.equal(stored()[1].pax, 3);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM outbox").get().c, before + 2);
  db.prepare("DELETE FROM enquiries WHERE id=?").run(stored()[1].id);
  // other dates are a new request
  await call("POST", "/api/public/enquiries", request({ from_date: day(60), to_date: day(62) }));
  assert.equal(stored().length, 2);
});

test("registration keeps one spelling of an address, so that a look-alike cannot pass for a named host", async () => {
  const hash = (await import("bcryptjs")).default.hashSync("old password 1", 4);
  const oldId = Number(db.prepare("INSERT INTO owners (name,email,password_hash) VALUES (?,?,?)").run("Older Account", "Old.Host@Example.org", hash).lastInsertRowid);
  const made = [];
  const register = async email => { const r = await call("POST", "/api/auth/register", { name: "Someone", email, password: "a long password" }); if (r.body?.owner) made.push(r.body.owner.id); return r; };
  try {
    const anna = await register(" Anna@Example.ORG ");
    assert.equal(anna.status, 200); assert.equal(anna.body.owner.email, "anna@example.org");
    assert.equal((await register("ANNA@example.org")).status, 409, "another spelling of a registered address");
    assert.equal((await register("old.host@example.org")).status, 409, "also of an account from before");
    assert.equal((await register("\u212Aate@example.org")).body.owner.email, "kate@example.org", "look-alike letters become plain ones");
    assert.equal((await call("POST", "/api/auth/login", { email: "ANNA@example.org ", password: "a long password" })).status, 200, "any spelling logs in");
    assert.equal((await call("POST", "/api/auth/login", { email: "Old.Host@Example.org", password: "old password 1" })).status, 200, "an account from before keeps its spelling");
    assert.equal((await call("POST", "/api/auth/login", { email: "anna@example.org", password: "not the password" })).status, 401);
    cfg.listingHosts = ["anna@example.org", "old.host@example.org"];
    try { assert.equal(L.hostMayList("anna@example.org"), true); assert.equal(L.hostMayList("Old.Host@Example.org"), false, "an older spelling is not the named host"); }
    finally { cfg.listingHosts = []; }
  } finally {
    for (const id of [...made, oldId]) { db.prepare("DELETE FROM reminder_settings WHERE owner_id=?").run(id); db.prepare("DELETE FROM owners WHERE id=?").run(id); }
  }
});

test("one visitor can send only a few requests in a row", async () => {
  const ip = "10.9.9.9", codes = [];
  for (let i = 0; i < 9; i++) codes.push((await call("POST", "/api/public/enquiries", request({ apartment_id: 999999 }), { ip })).status);
  assert.deepEqual(codes, [404, 404, 404, 404, 404, 404, 404, 404, 429]);
  const r = await call("POST", "/api/public/enquiries", request(), { ip });
  assert.equal(r.status, 429); assert.ok(+r.headers.get("retry-after") > 0);
  assert.equal((await call("GET", "/api/public/apartments", null, { ip })).status, 200, "reading the list is not affected");
});

test("limits: what one visitor can store in a day, and the open requests of one apartment", async () => {
  const send = (patch, opts) => call("POST", "/api/public/enquiries", request({ apartment_id: otherApt, ...patch }), opts);
  // per visitor: what was stored from one address counts, not the tries
  const ip = "10.8.8.8";
  for (let i = 0; i < DAILY_PER_VISITOR; i++) perVisitor.add(ip);
  const mine = await send({ email: "limit@example.org" }, { ip });
  assert.equal(mine.status, 429); assert.equal(mine.body.error, "limit");
  assert.ok(+mine.headers.get("retry-after") > 3600, "the wait is the rest of the day");
  assert.equal((await send({ email: "limit@example.org" })).status, 200, "another visitor is not affected");
  // per apartment: only unanswered requests of the last day count, so a host who answers keeps the form open
  const E = db.prepare("INSERT INTO enquiries (apartment_id,name,email,from_date,to_date,pax) VALUES (?,?,?,?,?,1)");
  const open = () => db.prepare("SELECT COUNT(*) c FROM enquiries WHERE apartment_id=? AND status='new'").get(otherApt).c;
  while (open() < DAILY_CAP) E.run(otherApt, "Flood", `flood${open()}@example.org`, day(20), day(22));
  const full = await send({ email: "late@example.org" });
  assert.equal(full.status, 429); assert.equal(full.body.error, "busy"); assert.equal(full.headers.get("retry-after"), "3600");
  assert.equal(open(), DAILY_CAP);
  // a request that is already stored is answered as before, also while the apartment takes no new ones
  assert.equal((await send({ email: "limit@example.org" })).status, 200); assert.equal(open(), DAILY_CAP);
  db.prepare("UPDATE enquiries SET status='declined' WHERE apartment_id=? AND name='Flood'").run(otherApt);
  assert.equal((await send({ email: "late@example.org" })).status, 200);
  db.prepare("DELETE FROM enquiries WHERE apartment_id=?").run(otherApt);
});

test("requests to the sample apartments are passed on only where that is switched on", async () => {
  const sample = db.prepare("SELECT id FROM apartments WHERE owner_id=? ORDER BY id").get(demoId).id;
  const count = () => db.prepare("SELECT COUNT(*) c FROM enquiries WHERE apartment_id=?").get(sample).c, before = count();
  const send = patch => call("POST", "/api/public/enquiries", request({ apartment_id: sample, pax: 1, ...patch }));
  cfg.demoRequests = false; // a public installation: the demo account's password is known to everybody
  try {
    const r = await send();
    assert.equal(r.status, 409); assert.equal(r.body.error, "sample"); assert.equal(count(), before);
    assert.equal((await call("GET", "/api/public/apartments")).body.sample_requests, false);
    assert.equal((await send({ name: "" })).body.error, "name", "a form that is wrong is told so first");
    assert.equal((await call("POST", "/api/public/enquiries", request({ email: "real@example.org", from_date: day(80), to_date: day(82) }))).status, 200, "real apartments take requests as always");
    db.prepare("DELETE FROM enquiries WHERE email='real@example.org'").run();
  } finally { cfg.demoRequests = true; }
  assert.equal((await send()).status, 200); assert.equal(count(), before + 1);
  db.prepare("DELETE FROM enquiries WHERE apartment_id=? AND email='greta@example.org'").run(sample);
});

test("dashboard: requests show under Today, can be declined, and accepting one creates the booking, once", async () => {
  assert.equal((await call("GET", "/api/owner/dashboard")).status, 401);
  const dash = await call("GET", "/api/owner/dashboard", null, { as: hostId });
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.body.enquiries.map(e => e.apt_name), ["Casa Vera", "Casa Vera"]);
  assert.deepEqual(dash.body.town, { name: "Levanto", tax: LEVANTO_TAX });
  // the dashboard says why an apartment with the box ticked is not on the page
  const why = Object.fromEntries(dash.body.apartments.map(a => [a.id, a.not_shown]));
  assert.equal(why[realId], null); assert.equal(why[hiddenId], null); assert.equal(why[noCinId], "cin"); assert.equal(why[elsewhereId], "town");
  const [first, second] = stored();
  // another host cannot touch it
  assert.equal((await call("PUT", `/api/owner/enquiries/${first.id}`, { status: "declined" }, { as: otherId })).status, 404);
  assert.equal((await call("PUT", `/api/owner/enquiries/${first.id}`, { status: "accepted" }, { as: hostId })).status, 400);
  assert.equal((await call("PUT", `/api/owner/enquiries/${second.id}`, { status: "declined" }, { as: hostId })).status, 200);
  // accept the first: the booking form sends the request's id along
  const b = await call("POST", `/api/owner/apartments/${realId}/bookings`, { guest_name: first.name, email: first.email, from_date: first.from_date, to_date: first.to_date, pax: first.pax, lang: first.lang, enquiry_id: first.id }, { as: hostId });
  assert.equal(b.status, 200); assert.match(b.body.link, /\/g\/[\w-]+$/);
  const [a1, a2] = stored();
  assert.equal(a1.status, "accepted"); assert.equal(a1.booking_id, b.body.id); assert.equal(a2.status, "declined");
  assert.ok(a1.answered_at && a2.answered_at, "the time of the answer is kept");
  assert.deepEqual((await call("GET", "/api/owner/dashboard", null, { as: hostId })).body.enquiries, []);
  // a request is answered once: no second booking from it, no booking from a declined one, no reopening after the booking
  const bookings = () => db.prepare("SELECT COUNT(*) c FROM bookings WHERE apartment_id=?").get(realId).c, made = bookings();
  const accept = id => call("POST", `/api/owner/apartments/${realId}/bookings`, { guest_name: "X Y", from_date: day(70), to_date: day(72), enquiry_id: id }, { as: hostId });
  // ... nor from a request of another host's apartment, or from something that is no id at all
  const foreign = db.prepare("SELECT e.id FROM enquiries e JOIN apartments a ON a.id=e.apartment_id WHERE a.owner_id=?").get(demoId).id;
  for (const id of [first.id, second.id, foreign, 999999, "abc", 1.5]) {
    const r = await accept(id);
    assert.equal(r.status, 409, "enquiry_id " + id); assert.match(r.body.error, /already been answered/);
  }
  assert.equal(bookings(), made);
  assert.equal(db.prepare("SELECT status FROM enquiries WHERE id=?").get(foreign).status, "new");
  for (const status of ["new", "declined"]) assert.equal((await call("PUT", `/api/owner/enquiries/${first.id}`, { status }, { as: hostId })).status, 409);
  // a declined request can be taken back, and then accepted
  assert.equal((await call("PUT", `/api/owner/enquiries/${second.id}`, { status: "new" }, { as: hostId })).status, 200);
  assert.equal(db.prepare("SELECT answered_at FROM enquiries WHERE id=?").get(second.id).answered_at, null);
  assert.equal((await accept(second.id)).status, 200); assert.equal(bookings(), made + 1);
  // a booking without a request works as before
  assert.equal((await call("POST", `/api/owner/apartments/${realId}/bookings`, { guest_name: "Walk In", from_date: day(90), to_date: day(91) }, { as: hostId })).status, 200);
});

test("the mail log shows each host only their own mails, and no visitor data", async () => {
  db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status, owner_id) VALUES ('admin@example.test','Soggiorno error: x','stack','email','mock',NULL)").run();
  db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status, owner_id) VALUES ('other@example.test','Reset your password','https://app.example/reset/secret-token','email','mock',?)").run(otherId);
  assert.equal((await call("GET", "/api/owner/outbox")).status, 401);
  const mine = (await call("GET", "/api/owner/outbox", null, { as: hostId })).body;
  assert.ok(mine.length >= 2);
  assert.ok(mine.every(m => m.to_addr === "host@example.test"), "only this host's mails");
  const text = JSON.stringify(mine);
  for (const secret of ["secret-token", "Soggiorno error", "greta@example.org", "Is there a cot"]) assert.ok(!text.includes(secret), secret + " is visible in another account");
  assert.equal("owner_id" in mine[0], false);
  const theirs = (await call("GET", "/api/owner/outbox", null, { as: otherId })).body;
  assert.ok(theirs.some(m => m.body.includes("secret-token"))); assert.ok(theirs.every(m => m.to_addr !== "host@example.test"));
});

test("exports: a cell that a spreadsheet would run as a formula is neutralised", async () => {
  const B = db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token) VALUES (?,?,?,?,?,1,?)");
  B.run(realId, '=HYPERLINK("http://evil.example","x")', "+39@example.org", day(100), day(101), "tok-csv-1");
  B.run(realId, "@SUM(1)", "-1@example.org", day(102), day(103), "tok-csv-2");
  const r = await fetch(base + "/api/owner/export/bookings.csv", { headers: { "X-Test-Owner": String(hostId) } });
  assert.equal(r.status, 200);
  const csv = await r.text();
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.example"",""x"")"`)); assert.ok(csv.includes(`"'@SUM(1)"`));
  assert.ok(csv.includes(`"'+39@example.org"`)); assert.ok(csv.includes(`"'-1@example.org"`));
  assert.ok(csv.includes('"Casa Vera"') && csv.includes('"Greta Sommer"'), "ordinary values are left alone");
  db.prepare("DELETE FROM bookings WHERE token LIKE 'tok-csv-%'").run();
});

test("dashboard: the box can be ticked only for an apartment that can be shown, and the public details are cleaned on save", async () => {
  const put = (body, id = hiddenId) => call("PUT", `/api/owner/apartments/${id}`, body, { as: hostId });
  const row = (id = hiddenId) => db.prepare("SELECT listed, listing, tax_rules, tax_per_night, tax_min_age, cin FROM apartments WHERE id=?").get(id);
  const details = JSON.stringify({ area: "hillside", sleeps: 2, hack: "<script>", features: ["wifi", "nope"] });
  // no CIN yet: the page promises that every listing states it
  const noCin = await put({ listed: true, listing: details });
  assert.equal(noCin.status, 400); assert.equal(noCin.body.error, L.NOT_SHOWN_TEXT.cin); assert.equal(row().listed, 0);
  assert.equal((await put({ listed: true, cin: "IT011017C2TESTNASC1", listing: details })).status, 200);
  assert.equal(row().listed, 1); assert.deepEqual(JSON.parse(row().listing), { area: "hillside", sleeps: 2, features: ["wifi"] });
  // it had no tax rule of its own: it starts with the town's, not with the app's general default
  assert.deepEqual(JSON.parse(row().tax_rules), LEVANTO_TAX); assert.equal(row().tax_per_night, 1.5); assert.equal(row().tax_min_age, 13);
  // while it is shown, the CIN cannot be removed and the city cannot be changed
  assert.equal((await put({ cin: "" })).body.error, L.NOT_SHOWN_TEXT.cin);
  assert.equal((await put({ city: "Genova" })).body.error, L.NOT_SHOWN_TEXT.town);
  assert.equal(row().cin, "IT011017C2TESTNASC1");
  assert.equal((await put({ listing: "{broken" })).status, 400);
  for (const bad of ["null", "[]", '"x"', "{broken"]) assert.equal((await put({ tax_rules: bad })).status, 400, "tax_rules " + bad);
  assert.equal((await put({ tax_rules: JSON.stringify({ rate: 2 }) })).status, 200);
  assert.equal((await put({ listed: "yes" })).status, 200);
  assert.equal(row().listed, 0); assert.deepEqual(JSON.parse(row().listing), { area: "hillside", sleeps: 2, features: ["wifi"] });
  // unticked, it can be anything again; an apartment that was ticked before these rules still takes unrelated edits
  assert.equal((await put({ cin: "", city: "Genova" })).status, 200); assert.equal((await put({ city: "Levanto" })).status, 200);
  assert.equal((await put({ name: "Casa Senza Codice" }, noCinId)).status, 200);
  // a long-term apartment cannot be ticked; the fixture's tick (from before these rules) stays, and the page ignores it
  assert.equal((await put({ listed: 0 }, longTermId)).status, 200);
  assert.equal((await put({ listed: 1 }, longTermId)).body.error, L.NOT_SHOWN_TEXT.type);
  db.prepare("UPDATE apartments SET listed=1 WHERE id=?").run(longTermId);
  assert.equal((await put({ listed: 1 }, longTermId)).status, 200, "the same tick again changes nothing that decides the listing");
  assert.equal((await call("PUT", `/api/owner/apartments/${hiddenId}`, { listed: 1 }, { as: otherId })).status, 404);
  // a new apartment follows the same rules
  const post = body => call("POST", "/api/owner/apartments", { type: "ST", name: "Casa Nuova", city: "Levanto", ...body }, { as: hostId });
  assert.equal((await post({ listed: 1 })).body.error, L.NOT_SHOWN_TEXT.cin);
  assert.equal((await post({ listed: 1, cin: "IT011017C2TESTNUOV1", city: "La Spezia" })).body.error, L.NOT_SHOWN_TEXT.town);
  const made = await post({ listed: 1, cin: "IT011017C2TESTNUOV1" });
  assert.equal(made.status, 200); assert.deepEqual(JSON.parse(row(made.body.id).tax_rules), LEVANTO_TAX);
  db.prepare("DELETE FROM apartments WHERE id=?").run(made.body.id);
  // the town next door: shown under its own name and without Levanto's tax rule; moved to Levanto, it starts with the town's
  const nextDoor = await post({ name: "Casa Accanto", city: "Bonassola", cin: "IT011005C2TESTACCA1", listed: 1 });
  assert.equal(nextDoor.status, 200); assert.equal(row(nextDoor.body.id).tax_rules, null, "Levanto's rule is not Bonassola's");
  const onPage = id => call("GET", "/api/public/apartments").then(r => r.body.apartments.find(a => a.id === id));
  assert.equal((await onPage(nextDoor.body.id)).town, "Bonassola"); assert.equal((await onPage(nextDoor.body.id)).tax.rate, 0);
  assert.equal((await put({ city: "Levanto" }, nextDoor.body.id)).status, 200); assert.deepEqual(JSON.parse(row(nextDoor.body.id).tax_rules), LEVANTO_TAX);
  db.prepare("DELETE FROM apartments WHERE id=?").run(nextDoor.body.id);
  // let only for 30 nights or more: no CIN needed, and a save that does not name the shortest stay keeps it, and the place on the page
  assert.equal((await post({ name: "Casa al Mese", listed: 1, listing: JSON.stringify({ min_nights: L.LONG_STAY - 1 }) })).body.error, L.NOT_SHOWN_TEXT.cin);
  const byMonth = await post({ name: "Casa al Mese", listed: 1, listing: JSON.stringify({ min_nights: L.LONG_STAY }) });
  assert.equal(byMonth.status, 200);
  assert.equal((await put({ city: "Bonassola", listing: JSON.stringify({ sleeps: 2 }) }, byMonth.body.id)).status, 200);
  assert.deepEqual(JSON.parse(row(byMonth.body.id).listing), { sleeps: 2, min_nights: L.LONG_STAY }); assert.equal((await onPage(byMonth.body.id)).min_nights, L.LONG_STAY);
  assert.equal((await put({ city: "Levanto", listing: JSON.stringify({ sleeps: 2, min_nights: null }) }, byMonth.body.id)).body.error, L.NOT_SHOWN_TEXT.cin, "without the shortest stay it needs a CIN again");
  db.prepare("DELETE FROM apartments WHERE id=?").run(byMonth.body.id);
  // the operator named the accounts that may appear: the others leave the page, cannot tick the box and are told why
  const names = async () => (await call("GET", "/api/public/apartments")).body.apartments.map(a => a.name);
  assert.ok((await names()).includes("Casa Vera") && (await names()).includes("Casa Altrui"));
  cfg.listingHosts = ["other@example.test"];
  try {
    assert.deepEqual(await names(), ["Casa Altrui"], "only the named account is on the page, the samples are gone too");
    assert.equal((await call("POST", "/api/public/enquiries", request())).status, 404, "no request to an apartment that is not shown");
    assert.equal((await post({ listed: 1, cin: "IT011017C2TESTNUOV1" })).body.error, L.NOT_SHOWN_TEXT.host);
    assert.equal((await put({ listed: 1, cin: "IT011017C2TESTNASC1" })).body.error, L.NOT_SHOWN_TEXT.host);
    const dash = (await call("GET", "/api/owner/dashboard", null, { as: hostId })).body;
    assert.equal(dash.apartments.find(a => a.id === realId).not_shown, "host");
    assert.equal((await put({ name: "Casa Vera" }, realId)).status, 200, "unrelated edits still work");
    // the dashboard form sends the box, the town and the CIN with every save: that save must go through too
    const row = db.prepare("SELECT city, cin, access_notes FROM apartments WHERE id=?").get(realId);
    assert.equal((await put({ listed: 1, city: row.city, cin: row.cin, access_notes: "New key box code" }, realId)).status, 200);
    assert.equal(db.prepare("SELECT access_notes FROM apartments WHERE id=?").get(realId).access_notes, "New key box code");
    db.prepare("UPDATE apartments SET access_notes=? WHERE id=?").run(row.access_notes, realId);
  } finally { cfg.listingHosts = []; }
  assert.ok((await names()).includes("Casa Vera"));
});

test("dashboard: a save keeps the photos and the booking page, which its form does not know", async () => {
  const get = () => JSON.parse(db.prepare("SELECT listing FROM apartments WHERE id=?").get(hiddenId).listing);
  const put = listing => call("PUT", `/api/owner/apartments/${hiddenId}`, { listing: JSON.stringify(listing) }, { as: hostId });
  const before = db.prepare("SELECT listing FROM apartments WHERE id=?").get(hiddenId).listing;
  const photos = [{ src: "/img/levanto/apts/napoleone-1.webp", kind: "terrace" }, { src: "/photos/abc123.jpg" }];
  db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(JSON.stringify({ sleeps: 2, photos, booking_id: 52103290 }), hiddenId);
  try {
    assert.equal((await put({ sleeps: 5, area: "centre" })).status, 200);
    assert.deepEqual(get(), { area: "centre", sleeps: 5, photos, booking_id: 52103290 });
    assert.equal((await put({ sleeps: 5, photos: [], booking_id: null })).status, 200);
    assert.deepEqual(get(), { sleeps: 5 });
  } finally { db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(before, hiddenId); }
});

test("the host's switch: booking requests on this site instead of the booking page, checked against the calendar", async () => {
  // the rule (src/listing.js): a switch that is exactly true, beside the number, which stays for the way back
  assert.deepEqual(L.cleanListing({ booking_id: 52103290, requests: true }), { booking_id: 52103290, requests: true });
  for (const bad of [false, 1, "true", "yes", null, {}]) assert.equal("requests" in L.cleanListing({ requests: bad }), false, String(bad));
  const way = (listing, sample) => L.wayOf({ listing: JSON.stringify(listing), sample }), page = (listing, sample) => L.pageOf({ listing: JSON.stringify(listing), sample });
  assert.equal(way({ booking_id: 5 }), "book"); assert.equal(way({ booking_id: 5, requests: true }), "ask");
  assert.equal(way({ contact: true }, 1), "contact"); assert.equal(way({ contact: true, requests: true }, 1), "ask");
  assert.equal(way({ contact: true }), "ask", "the contact page is the demo account's only"); assert.equal(way({}), "ask"); assert.equal(L.wayOf({ listing: "{not json" }), "ask");
  assert.equal(page({ booking_id: 5, requests: true }), "book"); assert.equal(page({ contact: true, requests: true }, 1), "contact");
  assert.equal(page({ contact: true, requests: true }), null); assert.equal(page({ requests: true }), null); assert.equal(page({}), null);
  const row = { id: 1, name: "Casa", city: "Levanto", cin: "IT1", listing: JSON.stringify({ sleeps: 2, booking_id: 52103290, requests: true }) };
  for (const pub of [L.publicApartment(row), L.publicApartment({ ...row, sample: 1, listing: JSON.stringify({ sleeps: 2, contact: true, requests: true }) })]) {
    for (const k of ["booking_url", "contact_url", "booking_id", "contact", "requests"]) assert.equal(k in pub, false, k);
    assert.equal(pub.sleeps, 2);
  }
  // a save that does not name the switch keeps it; one that switches it off drops it and keeps the number
  assert.deepEqual(L.mergeListing({ sleeps: 4 }, { booking_id: 5, requests: true }), { sleeps: 4, booking_id: 5, requests: true });
  assert.deepEqual(L.mergeListing({ sleeps: 4, requests: false }, { booking_id: 5, requests: true }), { sleeps: 4, booking_id: 5 });
  assert.deepEqual(L.mergeListing({ sleeps: 4, requests: true }, { booking_id: 5 }), { sleeps: 4, requests: true, booking_id: 5 });

  // through the dashboard, and what the page gets
  const listingOf = id => db.prepare("SELECT listing FROM apartments WHERE id=?").get(id).listing;
  const before = listingOf(realId), details = JSON.parse(before);
  const put = listing => call("PUT", `/api/owner/apartments/${realId}`, { listing: JSON.stringify(listing) }, { as: hostId });
  const onPage = async id => (await call("GET", "/api/public/apartments")).body.apartments.find(a => a.id === id);
  const inDash = async (as, id) => { const d = (await call("GET", "/api/owner/dashboard", null, { as })).body; return { requests: d.pageRequests, page: d.apartments.find(a => a.id === id).page }; };
  const taken = id => call("GET", `/api/public/apartments/${id}/taken`);
  assert.equal((await inDash(hostId, realId)).page, null, "nothing to switch without a page");
  db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(JSON.stringify({ ...details, booking_id: 52103290 }), realId);
  try {
    assert.match((await onPage(realId)).booking_url, /\/d\/52103290$/); assert.equal((await taken(realId)).status, 404);
    assert.deepEqual(await inDash(hostId, realId), { requests: true, page: "book" });
    assert.equal((await put({ ...details, requests: true })).status, 200);
    assert.deepEqual(JSON.parse(listingOf(realId)), { ...details, booking_id: 52103290, requests: true });
    const shown = await onPage(realId);
    for (const k of ["booking_url", "booking_id", "requests"]) assert.equal(k in shown, false, k);
    const free = await taken(realId); assert.equal(free.status, 200); assert.ok(Array.isArray(free.body.taken));
    // its own calendar decides: a stay shows as taken, and a request for those nights is refused
    db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token) VALUES (?,?,?,?,?,1,?)").run(realId, "Occupata Adesso", "occupata@example.org", day(200), day(203), "tok-switch-1");
    assert.ok((await taken(realId)).body.taken.some(([f, t]) => f <= day(200) && t >= day(203)), "the stay is in the taken dates");
    const ask = (from, to) => call("POST", "/api/public/enquiries", request({ email: "switch@example.org", from_date: from, to_date: to }), { ip: "203.0.113.77" });
    assert.deepEqual((await ask(day(201), day(202))).body, { error: "taken" });
    assert.equal((await ask(day(203), day(205))).status, 200, "free from the day the stay ends");
    assert.equal((await inDash(hostId, realId)).page, "book", "the page it can be switched back to");
    assert.equal((await put({ ...details, sleeps: 3 })).status, 200); // a save that does not name the switch
    assert.equal("booking_url" in (await onPage(realId)), false);
    assert.equal((await put({ ...details, requests: false })).status, 200);
    assert.deepEqual(JSON.parse(listingOf(realId)), { ...details, booking_id: 52103290 });
    assert.match((await onPage(realId)).booking_url, /\/d\/52103290$/); assert.equal((await taken(realId)).status, 404);
    // the contact page is the demo account's: for any other account there is no page to switch from
    db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(JSON.stringify({ ...details, contact: true }), realId);
    assert.equal((await inDash(hostId, realId)).page, null);
  } finally {
    db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(before, realId);
    db.prepare("DELETE FROM bookings WHERE token='tok-switch-1'").run(); db.prepare("DELETE FROM enquiries WHERE email='switch@example.org'").run();
  }

  // the demo account: its requests are passed on only where that is switched on, and its dashboard says so
  const sample = db.prepare("SELECT id, listing FROM apartments WHERE owner_id=? AND listing LIKE '%booking_id%' ORDER BY id").get(demoId);
  db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(JSON.stringify({ ...JSON.parse(sample.listing), requests: true }), sample.id);
  try {
    const shown = await onPage(sample.id);
    assert.equal(shown.sample, true); assert.equal("booking_url" in shown, false);
    assert.equal((await taken(sample.id)).status, 200); assert.deepEqual(await inDash(demoId, sample.id), { requests: true, page: "book" });
    cfg.demoRequests = false;
    assert.equal((await taken(sample.id)).status, 404); assert.deepEqual(await inDash(demoId, sample.id), { requests: false, page: "book" });
    assert.equal((await inDash(hostId, realId)).requests, true, "another account's requests arrive as always");
    const flat = db.prepare("SELECT id FROM apartments WHERE owner_id=? AND listing LIKE '%\"contact\":true%'").get(demoId);
    assert.ok(flat, "the demo account's flat that is asked for on the contact page"); assert.equal((await inDash(demoId, flat.id)).page, "contact");
  } finally { cfg.demoRequests = true; db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(sample.listing, sample.id); }

  // the dashboard form has the switch and says it in every language; the page offers such an apartment in its booking form
  const form = fs.readFileSync("public/owner.js", "utf8"), texts = fs.readFileSync("public/owner-i18n.js", "utf8");
  assert.ok(form.includes('id="lWay"') && form.includes('requests: way ? way.value === "request" : undefined'), "the form sends the switch only where it shows it");
  const said = [...form.slice(form.indexOf("${a.page ?"), form.indexOf('id="lTaxNote"')).matchAll(/_\("((?:[^"\\]|\\.)+)"\)/g)].map(m => m[1]);
  assert.equal(said.length, 4, "the label, its tip, the request and the note; the two pages are a choice of one");
  for (const k of [...said, "Opens your booking page (vacation-bookings.com)", "Opens your contact page"]) assert.equal(texts.split(JSON.stringify(k) + ": ").length - 1, 3, `"${k}" in Italian, German and French`);
  assert.ok(script.includes("const pickable = a => bookable(a) || canAsk(a);") && script.includes("state.apts.some(pickable)") && script.includes("if (!bookable(a)) return askFor(f, a, v);"));
  for (const l of L.PAGE_LANGS) assert.ok(T[l].bk_hint_ask && T[l].bk_hint_ask !== T[l].bk_hint, l);
});

test("old booking requests and old mail copies are deleted after their retention periods", () => {
  const E = db.prepare("INSERT INTO enquiries (apartment_id,name,email,from_date,to_date,pax,status,answered_at) VALUES (?,?,?,?,?,1,?,?)");
  const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 19).replace("T", " ");
  const has = id => !!db.prepare("SELECT 1 FROM enquiries WHERE id=?").get(id);
  const old = E.run(realId, "Old", "old@example.org", day(-ENQUIRY_RETENTION_DAYS - 9), day(-ENQUIRY_RETENTION_DAYS - 2), "new", null).lastInsertRowid;
  const recent = E.run(realId, "Recent", "recent@example.org", day(-ENQUIRY_RETENTION_DAYS + 1), day(-ENQUIRY_RETENTION_DAYS + 3), "new", null).lastInsertRowid;
  // declined long ago, for a stay that is still far ahead: the answer ended its purpose
  const declined = E.run(realId, "Declined", "no@example.org", day(300), day(305), "declined", ago(ENQUIRY_RETENTION_DAYS + 2)).lastInsertRowid;
  const declinedLately = E.run(realId, "Lately", "lately@example.org", day(300), day(305), "declined", ago(ENQUIRY_RETENTION_DAYS - 2)).lastInsertRowid;
  const acceptedLongAgo = E.run(realId, "Accepted", "yes@example.org", day(300), day(305), "accepted", ago(ENQUIRY_RETENTION_DAYS + 2)).lastInsertRowid;
  assert.equal(purgeEnquiries(), 2);
  assert.deepEqual([old, recent, declined, declinedLately, acceptedLongAgo].map(has), [false, true, false, true, true]);
  assert.equal(purgeEnquiries(), 0);

  const O = db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status, owner_id, created_at) VALUES ('x@example.test','Old mail','text','email','mock',?,?)");
  const oldMail = O.run(hostId, ago(OUTBOX_RETENTION_DAYS + 3)).lastInsertRowid, newMail = O.run(hostId, ago(OUTBOX_RETENTION_DAYS - 3)).lastInsertRowid;
  assert.equal(purgeOutbox(), 1);
  assert.equal(db.prepare("SELECT 1 FROM outbox WHERE id=?").get(oldMail), undefined); assert.ok(db.prepare("SELECT 1 FROM outbox WHERE id=?").get(newMail));
});

test("police report: six hours for a stay of not more than 24 hours, 24 hours otherwise", () => {
  const at = s => Date.parse(s);
  assert.equal(reportLimitHours(at("2027-01-10T15:00:00"), at("2027-01-11T10:00:00")), 6, "one night");
  assert.equal(reportLimitHours(at("2027-01-10T15:00:00"), at("2027-01-11T15:00:00")), 6, "exactly 24 hours");
  assert.equal(reportLimitHours(at("2027-01-10T08:00:00"), at("2027-01-11T11:00:00")), 24, "one night, but longer than 24 hours");
  assert.equal(reportLimitHours(at("2027-01-10T15:00:00"), at("2027-01-13T10:00:00")), 24, "three nights");
  assert.equal(reportLimitHours(at("2027-01-10T15:00:00"), NaN), 24, "unreadable check-out time: the general limit");
  // the dashboard's countdown uses it: two arrivals of today, one for one night and one for three
  const plus = n => new Date(Date.parse(today + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const B = db.prepare("INSERT INTO bookings (apartment_id, guest_name, from_date, to_date, pax, token) VALUES (?,?,?,?,1,?)");
  const one = Number(B.run(realId, "Una Notte", today, plus(1), "tok-one-night").lastInsertRowid), three = Number(B.run(realId, "Tre Notti", today, plus(3), "tok-three-nights").lastInsertRowid);
  try {
    const open = openDeadlines(hostId), a = open.find(b => b.id === one), b = open.find(b => b.id === three);
    assert.equal(a.limitHours, 6); assert.equal(b.limitHours, 24);
    assert.equal(b.hoursLeft - a.hoursLeft, 18, "same arrival, 18 hours less for the one-night stay");
  } finally { db.prepare("DELETE FROM bookings WHERE id IN (?,?)").run(one, three); }
  // check-in and check-out are free text: times as hosts type them, read in the town's time zone
  for (const [typed, read] of [["15:00", "15:00"], ["9:00", "09:00"], ["10.00", "10:00"], ["10:00 ", "10:00"], ["15h30", "15:30"], ["15", "15:00"]]) assert.equal(clockTime(typed, "?"), read, typed);
  for (const unread of ["ore 15", "15-19", "24:00", "", null]) assert.equal(clockTime(unread, "?"), "?", String(unread));
  assert.equal(zonedTime("2026-07-01", "15:00", "Europe/Rome"), Date.UTC(2026, 6, 1, 13, 0), "summer time");
  assert.equal(zonedTime("2026-01-15", "15:00", "Europe/Rome"), Date.UTC(2026, 0, 15, 14, 0), "winter time");
  assert.ok(Number.isNaN(zonedTime("not a date", "15:00")));
  const times = db.prepare("SELECT checkin, checkout FROM apartments WHERE id=?").get(realId);
  db.prepare("UPDATE apartments SET checkin='15.00', checkout='9:00' WHERE id=?").run(realId);
  const night = Number(B.run(realId, "Una Notte", today, plus(1), "tok-typed-times").lastInsertRowid);
  try { assert.equal(openDeadlines(hostId).find(b => b.id === night).limitHours, 6, "a check-out typed as 9:00 keeps the six hours"); }
  finally { db.prepare("DELETE FROM bookings WHERE id=?").run(night); db.prepare("UPDATE apartments SET checkin=?, checkout=? WHERE id=?").run(times.checkin, times.checkout, realId); }
});

test("a database that already has the demo account gets the sample apartments once", () => {
  const count = () => db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=?").get(demoId).c;
  db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId); // as if the database were older than the Levanto page
  assert.equal(db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo'").get(), undefined);
  seedIfEmpty(); assert.equal(count(), 9);
  seedIfEmpty(); assert.equal(count(), 9, "not added a second time");
  db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId);
  seedIfEmpty(); assert.equal(count(), 0, "samples the host deleted stay deleted");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=?").get(hostId).c, 5, "other hosts are left alone");
});

test("the five invented samples of earlier versions become the hosts' apartments once, leaving what the host changed", () => {
  const rows = () => db.prepare("SELECT id, name, photo, cin, listing FROM apartments WHERE owner_id=? ORDER BY id").all(demoId);
  const old = ["Il Poggiolo", "Persiane Verdi", "Casa Gattafin", "Le Fasce", "Onda Lunga"];
  const O = db.prepare("INSERT INTO apartments (owner_id,type,name,city,cin,listed,listing,photo) VALUES (?,'ST',?,'Levanto',?,1,'{}','/img/levanto/apt-old.svg')");
  db.prepare("DELETE FROM meta WHERE key IN ('levanto-demo-2','levanto-demo-3','levanto-demo-4')").run(); // a database of 0.4.4: the first samples and their marker only
  const ids = old.map((n, i) => Number(O.run(demoId, n, `IT011017C2DEMO000${i + 1}`).lastInsertRowid));
  db.prepare("UPDATE apartments SET name='Casa di Anna' WHERE id=?").run(ids[1]); // renamed by the host
  db.prepare("DELETE FROM apartments WHERE id=?").run(ids[4]); // deleted by the host
  try {
    updateLevantoSamples(); // on its own: the markers checked below are this step's, not those of the later steps
    const after = rows();
    assert.deepEqual(after.map(r => r.name), ["Napoleone", "Casa di Anna", "Cicerone", "Luigi XIV", "Churchill", "Villa Mesco", "Villa Nespolo", "Bonassola"].sort((a, b) => after.find(r => r.name === a).id - after.find(r => r.name === b).id));
    const byName = Object.fromEntries(after.map(r => [r.name, r]));
    assert.equal(byName.Napoleone.id, ids[0], "changed in place: its bookings and requests stay");
    assert.equal(byName["Luigi XIV"].id, ids[2]); assert.equal(byName.Cicerone.id, ids[3]);
    assert.equal(byName["Casa di Anna"].photo, "/img/levanto/apt-old.svg", "what the host renamed is left alone");
    assert.ok(!after.some(r => r.name === "Charlot"), "the sample the host deleted stays deleted");
    assert.equal(byName.Churchill.cin, LEVANTO_APARTMENTS[5].cin, "the sixth is added, and the later places with it");
    assert.equal(db.prepare("SELECT city FROM apartments WHERE id=?").get(byName.Bonassola.id).city, "Bonassola");
    for (const k of ["levanto-demo-3", "levanto-demo-4"]) assert.ok(db.prepare("SELECT 1 FROM meta WHERE key=?").get(k), k + ": the later steps have nothing to add");
    assert.deepEqual(JSON.parse(byName.Napoleone.listing), L.cleanListing(LEVANTO_APARTMENTS[0].listing));
    assert.ok(db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-2'").get());
    updateLevantoSamples(); seedIfEmpty();
    assert.deepEqual(rows(), after, "only once");
  } finally { db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId); }
});

test("the hosts' apartments as the version before had them get their photos, codes and booking pages once, then the villas and the flat", () => {
  const rows = () => db.prepare("SELECT id, name, city, photo, cin, cir, listing FROM apartments WHERE owner_id=? ORDER BY id").all(demoId);
  const first = LEVANTO_APARTMENTS.slice(0, FIRST_SET), later = LEVANTO_APARTMENTS.slice(FIRST_SET), renamed = first.findIndex(a => a.name === "Charlot");
  const names = later.map(a => a.name);
  assert.deepEqual(names, ["Villa Mesco", "Villa Nespolo", "Bonassola"]);
  db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId);
  seedLevanto(demoId);
  // as that version left them: six apartments with placeholder codes and one cover picture each, no photos and no booking page
  for (const n of names) db.prepare("DELETE FROM apartments WHERE owner_id=? AND name=?").run(demoId, n);
  first.forEach((a, i) => {
    const { photos, booking_id, ...old } = a.listing;
    db.prepare("UPDATE apartments SET cin=?, cir='', photo=?, listing=? WHERE owner_id=? AND name=?").run(OLD_SAMPLE_CIN(i), a.photo.replace("-1.webp", ".webp"), JSON.stringify(old), demoId, a.name);
  });
  db.prepare("UPDATE apartments SET name='Casa di Anna' WHERE owner_id=? AND name='Charlot'").run(demoId); // renamed by the host
  db.prepare("DELETE FROM meta WHERE key IN ('levanto-demo-3','levanto-demo-4')").run();
  try {
    seedIfEmpty(); // the start of the server: of the one-time steps only these two are still open
    const byName = Object.fromEntries(rows().map(r => [r.name, r]));
    for (const a of first.filter((_, i) => i !== renamed)) {
      const r = byName[a.name];
      assert.equal(r.cin, a.cin, a.name); assert.equal(r.cir, a.cir, a.name); assert.equal(r.photo, a.photo, a.name);
      assert.deepEqual(JSON.parse(r.listing), L.cleanListing(a.listing), a.name);
    }
    const kept = byName["Casa di Anna"];
    assert.equal(kept.cin, OLD_SAMPLE_CIN(renamed), "what the host renamed keeps its details");
    assert.equal("photos" in JSON.parse(kept.listing), false);
    assert.equal(kept.photo, first[renamed].photo, "but its picture follows the file, which has a new name");
    for (const a of later) {
      const r = byName[a.name];
      assert.ok(r, a.name + " is added"); assert.equal(r.cin, a.cin); assert.equal(r.city, a.city || L.TOWN);
      assert.deepEqual(JSON.parse(r.listing), L.cleanListing(a.listing), a.name);
    }
    for (const k of ["levanto-demo-3", "levanto-demo-4"]) assert.ok(db.prepare("SELECT 1 FROM meta WHERE key=?").get(k), k);
    // only once: a placeholder put back is not replaced again, and a villa the host deleted stays deleted
    db.prepare("UPDATE apartments SET cin=? WHERE id=?").run(OLD_SAMPLE_CIN(0), byName.Napoleone.id);
    db.prepare("DELETE FROM apartments WHERE id=?").run(byName["Villa Mesco"].id);
    addLevantoBooking(); addLevantoPlaces(); seedIfEmpty();
    assert.equal(rows().find(r => r.name === "Napoleone").cin, OLD_SAMPLE_CIN(0), "only once");
    assert.ok(!rows().some(r => r.name === "Villa Mesco"), "only once");
  } finally { db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId); }
});

test("the villas and the flat are added only beside the hosts' apartments, and never twice", () => {
  const count = name => db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=? AND name=?").get(demoId, name).c;
  const total = () => db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=?").get(demoId).c;
  const reset = () => { db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId); db.prepare("DELETE FROM meta WHERE key='levanto-demo-4'").run(); };
  const sample = (a, name = a.name, cin = a.cin) => db.prepare("INSERT INTO apartments (owner_id,type,name,city,cin,listed,listing) VALUES (?,'ST',?,'Levanto',?,1,'{}')").run(demoId, name, cin);
  const [napoleone] = LEVANTO_APARTMENTS;
  try {
    // the host removed the six, or made them their own: nothing is added
    reset(); addLevantoPlaces(); assert.equal(total(), 0);
    reset(); sample(napoleone, "Casa mia"); sample(napoleone, napoleone.name, "IT011017C2OWNCODE1"); addLevantoPlaces(); assert.equal(total(), 2);
    assert.ok(db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-4'").get(), "and it is not tried again");
    // one of the six is still the sample: the three come, except one whose name is taken
    reset(); sample(napoleone); sample(napoleone, "Villa Nespolo", "IT011017C2OWNCODE2"); addLevantoPlaces();
    assert.equal(total(), 4); assert.equal(count("Villa Mesco"), 1); assert.equal(count("Bonassola"), 1); assert.equal(count("Villa Nespolo"), 1);
    assert.equal(db.prepare("SELECT cin FROM apartments WHERE owner_id=? AND name='Villa Nespolo'").get(demoId).cin, "IT011017C2OWNCODE2", "the host's own stays as it is");
    // before the earlier step has run, this one waits
    reset(); sample(napoleone); const m3 = db.prepare("SELECT value FROM meta WHERE key='levanto-demo-3'").get();
    db.prepare("DELETE FROM meta WHERE key='levanto-demo-3'").run();
    try { addLevantoPlaces(); assert.equal(total(), 1); assert.equal(db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-4'").get(), undefined); }
    finally { db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('levanto-demo-3',?)").run(m3.value); }
  } finally {
    db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId);
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('levanto-demo-4',?)").run(new Date().toISOString());
  }
});

/* ---------- the pages and their texts ---------- */

const html = fs.readFileSync("public/levanto.html", "utf8"), PAGE = html;
const HOSTS = fs.readFileSync("public/levanto-hosts.html", "utf8"); // the page for hosts, linked from the footer of the start page
const script = fs.readFileSync("public/levanto.js", "utf8") + "\n" + fs.readFileSync("public/levanto-cards.js", "utf8"); // the page's own two scripts
const box = {}; vm.runInNewContext(fs.readFileSync("public/levanto-i18n.js", "utf8"), box);
const T = box.LEVANTO_I18N;
const plain = s => s.replace(/ /g, " ").replace(/\s+/g, " ").trim();
const unescape = s => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[e]);

/** The English text written into the page, by key: element content for data-i18n, attribute values for data-i18n-attr. */
function fallbackTexts(html = PAGE) {
  const out = new Map(), problems = [];
  const put = (k, v) => { if (out.has(k) && out.get(k) !== v) problems.push(`"${k}" has two different texts in the page`); out.set(k, v); };
  for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>/g)) {
    const end = html.indexOf("<", m.index + m[0].length);
    if (!html.startsWith("</" + m[1], end)) problems.push(`"${m[2]}": an element with data-i18n must contain text only`);
    put(m[2], plain(unescape(html.slice(m.index + m[0].length, end))));
  }
  for (const m of html.matchAll(/<[^>]*\sdata-i18n-attr="([^"]+)"[^>]*>/g)) for (const pair of m[1].split(";")) {
    const [attr, key] = pair.split(":");
    const v = new RegExp(`\\s${attr}="([^"]*)"`).exec(m[0]);
    if (!v) problems.push(`"${key}": attribute ${attr} is missing`); else put(key, plain(unescape(v[1])));
  }
  return { out, problems };
}

test("texts: all three languages have the same keys, with matching placeholders", () => {
  assert.deepEqual(Object.keys(T).sort(), [...L.PAGE_LANGS].sort());
  const keys = Object.keys(T.en);
  assert.ok(keys.length > 200);
  const slots = s => (s.match(/\{\w+\}/g) || []).sort().join(" ");
  for (const l of ["it", "fr"]) {
    assert.deepEqual(Object.keys(T[l]).filter(k => !(k in T.en)), [], l + ": keys that English does not have");
    assert.deepEqual(keys.filter(k => !(k in T[l])), [], l + ": missing keys");
    for (const k of keys) {
      assert.ok(typeof T[l][k] === "string" && T[l][k].trim(), `${l}.${k} is empty`);
      assert.equal(slots(T[l][k]), slots(T.en[k]), `${l}.${k}: placeholders differ from English`);
    }
  }
  for (const k of keys.filter(k => k.endsWith("_one"))) assert.ok(k.replace(/_one$/, "_other") in T.en, k + " needs its _other form");
});

test("texts: figures are the same in every language", () => {
  // a century may be written out or in Roman numerals ("duecentesca", "XIIIe siècle")
  const worded = { r6_p: ["13"] };
  const figures = (s, k) => {
    const list = plain(s).replace(/\b6venti\b/g, "") /* the site's name is no figure */.replace(/(\d)[., ](\d{3})(?!\d)/g, "$1$2").replace(/(\d),(\d)/g, "$1.$2").match(/\d+(?:\.\d+)?/g) || [];
    for (const w of worded[k] || []) { const i = list.indexOf(w); if (i >= 0) list.splice(i, 1); }
    return list.map(Number).sort((a, b) => a - b).join(" ");
  };
  for (const k of Object.keys(T.en)) for (const l of ["it", "fr"]) assert.equal(figures(T[l][k], k), figures(T.en[k], k), `${l}.${k}: figures differ from English`);
});

test("pages: every text key exists, and the English written into each page is the English of the dictionary", () => {
  for (const [name, page, least] of [["start", html, 120], ["hosts", HOSTS, 35]]) {
    const { out, problems } = fallbackTexts(page);
    assert.deepEqual(problems, [], name);
    assert.ok(out.size > least, name + ": " + out.size + " texts");
    for (const [k, text] of out) {
      assert.ok(k in T.en, `the ${name} page uses "${k}", which the dictionary does not have`);
      assert.equal(text, plain(T.en[k]), `"${k}": the text of the ${name} page and the dictionary differ`);
    }
    // the head carries the same English as the dictionary (search engines and link previews read it without the script)
    const head = page.slice(0, page.indexOf("</head>")), P = PAGES[name];
    const attr = re => plain(unescape((re.exec(head) || [])[1] || ""));
    assert.equal(attr(/<title>([^<]*)<\/title>/), plain(T.en[P.title]), name);
    assert.equal(attr(/<meta name="description" content="([^"]*)">/), plain(T.en[P.desc]), name);
    assert.equal(attr(/<meta property="og:title" content="([^"]*)">/), plain(T.en[P.title]), name);
    assert.equal(attr(/<meta property="og:description" content="([^"]*)">/), plain(T.en[P.desc]), name);
  }
  // the start page is for guests: what is for hosts is on their page, one link away in the footer
  assert.ok(!/id="hosts"|data-i18n="h_|href="\/host"[^>]*class="btn/.test(html), "no host section and no host button on the start page");
  assert.match(html, /<nav class="fcol"[^>]*>(?:(?!<\/nav>)[\s\S])*<a href="\/for-hosts" id="hostsLink" data-lang-link data-i18n="f_hosts">/, "the footer leads to the page for hosts");
  assert.match(HOSTS, /<a class="back" href="\/" data-lang-link>/, "and that page leads back");
});

test("the server sends the page in the visitor's language", () => {
  assert.equal(pageLang("it", "fr-FR,fr;q=0.9"), "it", "the address wins");
  assert.equal(pageLang("xx", "fr-FR,fr;q=0.9,en;q=0.8"), "fr");
  assert.equal(pageLang(undefined, "sv-SE,sv;q=0.9,it-CH;q=0.8,en;q=0.7"), "it", "first language of the browser that the page has");
  assert.equal(pageLang(undefined, "en;q=0.5, it;q=0.9"), "it", "by weight");
  assert.equal(pageLang(undefined, "it;q=0, fr"), "fr");
  assert.equal(pageLang(["it", "fr"], "*"), "en");
  assert.equal(pageLang({ toString: "x" }, "fr"), "fr", "?lang[toString]=x arrives as an object: no language, and no error");
  assert.equal(pageLang(undefined, undefined), "en");
  // the language chosen here before (cookie) comes after the address and before the browser's
  assert.equal(pageLang(undefined, "fr-FR,fr;q=0.9", "it"), "it");
  assert.equal(pageLang("en", "fr-FR,fr;q=0.9", "it"), "en");
  // German, which the pages had until December 2026: old links and an earlier choice lead to the browser's next language, else English
  assert.equal(pageLang("de", "de-DE,de;q=0.9,fr;q=0.5", "de"), "fr");
  assert.equal(pageLang("de", "de-DE,de;q=0.9", "de"), "en");
  assert.equal(pageLang("xx", "fr", "zz"), "fr");
  assert.equal(pageLang(undefined, undefined, "__proto__"), "en");

  const tags = s => s.slice(s.indexOf("<body")).match(/<\/?[a-z0-9]+/g).join(" ");
  for (const lang of L.PAGE_LANGS) {
    const page = renderStartPage(html, T, lang, "https://example.test/");
    assert.ok(page.includes(`<html lang="${lang}"`));
    const { out, problems } = fallbackTexts(page);
    assert.deepEqual(problems, []);
    assert.equal(out.size, fallbackTexts().out.size);
    for (const [k, text] of out) {
      assert.equal(text, plain(T[lang][k]), `${lang}.${k} is not the text the server wrote into the page`);
      assert.ok(!/\{\w+\}/.test(T[lang][k]), `${lang}.${k}: a text written into the page cannot have a placeholder`);
    }
    const head = page.slice(0, page.indexOf("</head>"));
    assert.ok(head.includes(`<title>${T[lang].title}</title>`));
    assert.ok(head.includes(`<meta name="description" content="${T[lang].meta_desc}">`));
    assert.ok(head.includes(`<meta property="og:title" content="${T[lang].title}">`));
    assert.ok(head.includes(`<link rel="canonical" href="https://example.test/?lang=${lang}">`));
    for (const l of L.PAGE_LANGS) assert.ok(head.includes(`<link rel="alternate" hreflang="${l}" href="https://example.test/?lang=${l}">`));
    assert.ok(head.includes('<link rel="alternate" hreflang="x-default" href="https://example.test/">'));
    assert.ok(head.includes('<meta property="og:image" content="https://example.test/img/levanto/share.jpg">'));
    // the language switch is a row of links that work without the script; the current one is marked
    const switcher = /<div class="seg langs"[^>]*>([\s\S]*?)<\/div>/.exec(page)[1];
    for (const l of L.PAGE_LANGS) assert.ok(switcher.includes(`<a href="/?lang=${l}" data-lang="${l}" lang="${l}" hreflang="${l}"`), "language link " + l);
    assert.deepEqual([...switcher.matchAll(/data-lang="(\w+)"[^>]*aria-current="true"/g)].map(m => m[1]), [lang]);
    assert.equal(page.split(`href="/legal/privacy-guest.html?lang=${lang}"`).length - 1, 2, "both links to the privacy notice carry the language");
    assert.ok(!page.includes('href="/legal/privacy-guest.html"'));
    assert.ok(page.includes(`<a href="/for-hosts?lang=${lang}" id="hostsLink"`), "so does the link to the page for hosts");

    // the page for hosts: its own title and addresses, and its links back to the start page in the same language
    const hosts = renderStartPage(HOSTS, T, lang, "https://example.test/", { page: "hosts" });
    assert.ok(hosts.includes(`<html lang="${lang}"`));
    for (const [k, text] of fallbackTexts(hosts).out) assert.equal(text, plain(T[lang][k]), `${lang}.${k} is not the text the server wrote into the page for hosts`);
    const hhead = hosts.slice(0, hosts.indexOf("</head>"));
    assert.ok(hhead.includes(`<title>${T[lang].hp_title}</title>`) && hhead.includes(`<meta name="description" content="${T[lang].hp_desc}">`));
    assert.ok(hhead.includes(`<link rel="canonical" href="https://example.test/for-hosts?lang=${lang}">`));
    for (const l of L.PAGE_LANGS) {
      assert.ok(hhead.includes(`<link rel="alternate" hreflang="${l}" href="https://example.test/for-hosts?lang=${l}">`));
      assert.ok(hosts.includes(`<a href="/for-hosts?lang=${l}" data-lang="${l}" lang="${l}" hreflang="${l}"`), "language link " + l);
    }
    assert.ok(hhead.includes('<link rel="alternate" hreflang="x-default" href="https://example.test/for-hosts">'));
    assert.deepEqual([...hosts.matchAll(/data-lang="(\w+)"[^>]*aria-current="true"/g)].map(m => m[1]), [lang]);
    assert.ok(hosts.includes(`<a class="back" href="/?lang=${lang}" data-lang-link>`) && hosts.includes(`href="/?lang=${lang}#apartments" data-lang-link`));
    assert.ok(!/<a\b[^>]*href="\/(?:#[^"]*)?"[^>]*data-lang-link/.test(hosts), "no link to the start page loses the language");
    assert.equal(tags(hosts), tags(HOSTS));
    // everything after the head keeps its structure: same tags in the same order
    assert.equal(tags(page), tags(html));
  }
  assert.ok(fs.existsSync("public/img/levanto/share.jpg"), "the picture for link previews");

  // characters that mean something in HTML arrive as text
  const odd = renderStartPage(html, { en: { ...T.en, hero_tag: 'A <b> & "c" $1', hero_alt: 'x" onload="y' } }, "en", "http://h");
  assert.ok(odd.includes('data-i18n="hero_tag">A &lt;b&gt; &amp; &quot;c&quot; $1</span>'));
  assert.ok(odd.includes('alt="x&quot; onload=&quot;y"'));
  // an unknown language falls back to English, and the files on disk render too
  assert.ok(renderStartPage(html, T, "xx", "http://h").includes(`<title>${T.en.title}</title>`));
  assert.ok(startPage("it", "http://h").includes(`<title>${T.it.title}</title>`));
  assert.ok(sitePage("hosts", "fr", "http://h").includes(`<title>${T.fr.hp_title}</title>`));
});

test("script: every text key it asks for exists, and no dictionary key is left unused", () => {
  const used = new Set([...fallbackTexts().out.keys(), ...fallbackTexts(HOSTS).out.keys()]);
  for (const P of Object.values(PAGES)) { used.add(P.title); used.add(P.desc); } // written into the head by src/startPage.js
  for (const m of script.matchAll(/\bt\(\s*"([a-z0-9_]+)"\s*[,)]/g)) used.add(m[1]);
  for (const m of script.matchAll(/\bt\([^"()`]*\?\s*"([a-z0-9_]+)"\s*:\s*"([a-z0-9_]+)"\s*[,)]/g)) { used.add(m[1]); used.add(m[2]); }
  for (const m of script.matchAll(/\btn\(\s*"([a-z0-9_]+)"/g)) { used.add(m[1] + "_one"); used.add(m[1] + "_other"); }
  // families built from a prefix: areas, features, what a photo shows, and the error codes of the two forms
  for (const a of L.AREAS) used.add("area_" + a);
  for (const f of L.FEATURES) used.add("f_" + f);
  for (const k of L.PHOTO_KINDS) used.add("pk_" + k);
  for (const e of ["name", "email", "dates", "past", "order", "too_short", "too_long", "taken", "pax", "consent", "apartment", "slow", "limit", "busy", "network", "choose", "generic"]) {
    used.add("e_" + e);
    if (e !== "generic") assert.ok(script.includes(`"${e}"`), `the script does not know the error "${e}"`);
  }
  assert.deepEqual([...used].filter(k => !(k in T.en)).sort(), [], "keys used but not in the dictionary");
  assert.deepEqual(Object.keys(T.en).filter(k => !used.has(k)).sort(), [], "dictionary keys that nothing uses");
});

test("page: every icon and every in-page link has its target", () => {
  const symbols = new Set([...html.matchAll(/<symbol id="(i-[a-z0-9-]+)"/g)].map(m => m[1]));
  const wanted = new Set([...html.matchAll(/href="#(i-[a-z0-9-]+)"/g)].map(m => m[1]));
  for (const m of script.matchAll(/\bicon\("([a-z0-9-]+)"/g)) wanted.add("i-" + m[1]);
  assert.deepEqual([...wanted].filter(i => !symbols.has(i)), [], "icons without a symbol");
  // ids in the page, and those of elements the script creates itself
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g), ...script.matchAll(/\sid="([\w-]+)"/g)].map(m => m[1]));
  ids.add("aptsData"); // the list of apartments, put into the page by the server (putApartments)
  for (const m of html.matchAll(/href="#([a-z][\w-]*)"/g)) if (!m[1].startsWith("i-")) assert.ok(ids.has(m[1]), "link to #" + m[1] + " has no target");
  for (const m of script.matchAll(/\$\("([\w-]+)"\)/g)) assert.ok(ids.has(m[1]), `the script looks for #${m[1]}, which the page does not have`);
  for (const lang of L.PAGE_LANGS) assert.ok(html.includes(`<a href="/?lang=${lang}" data-lang="${lang}"`), "language link " + lang);
  // the page is sent with a content-security policy that allows no inline script or style (src/server.js)
  assert.ok(!/<[^>]+\sstyle=|<style|<[^>]+\son[a-z]+=|<script(?![^>]*\ssrc=)/i.test(html), "no inline style, script or event handler in the page");
  assert.ok(!/style="|\son[a-z]+="|setAttribute\("style"|cssText/.test(script), "none written by the script either");
  for (const f of ["/levanto.css", "/levanto.js", "/levanto-cards.js", "/levanto-i18n.js", "/img/levanto/hero.webp", "/img/levanto/small/hero-720.webp"]) { assert.ok(html.includes(f), f + " is not referenced"); assert.ok(fs.existsSync("public" + f), f + " is missing"); }

  // the page for hosts: its own few symbols, the same logo, no script at all
  const hsymbols = new Map([...HOSTS.matchAll(/<symbol id="(i-[a-z0-9-]+)"[^\n]*/g)].map(m => [m[1], m[0]]));
  const hwanted = new Set([...HOSTS.matchAll(/href="#(i-[a-z0-9-]+)"/g)].map(m => m[1]));
  assert.deepEqual([...hwanted].filter(i => !hsymbols.has(i)), [], "icons without a symbol on the page for hosts");
  assert.deepEqual([...hsymbols.keys()].filter(i => !hwanted.has(i)), [], "symbols the page for hosts does not use");
  // one logo on both pages: the sea, the star that rises from it, the line it is cut along, the sign in the browser tab, and the same drawing as a file
  const logo = page => [/<symbol id="i-sea"[^\n]*/, /<symbol id="i-star"[^\n]*/, /<clipPath id="sky"[^\n]*/, /<link rel="icon"[^\n]*/].map(re => re.exec(page)[0]);
  assert.deepEqual(logo(HOSTS), logo(html));
  for (const page of [html, HOSTS]) assert.equal((page.match(/<use href="#i-sea"><\/use><g clip-path="url\(#sky\)"><use class="star" href="#i-star"><\/use><\/g><\/svg><span class="wm"><b>6<\/b>venti<\/span>/g) || []).length, 2, "in the header and the footer");
  const drawn = s => [...s.matchAll(/ d="([^"]+)"/g)].map(m => m[1]).sort();
  assert.deepEqual(drawn(fs.readFileSync("public/img/levanto/6venti.svg", "utf8")), drawn(logo(html).slice(0, 3).join("")));
  const hids = new Set([...HOSTS.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  for (const m of HOSTS.matchAll(/href="#([a-z][\w-]*)"/g)) if (!m[1].startsWith("i-")) assert.ok(hids.has(m[1]), "page for hosts: link to #" + m[1] + " has no target");
  assert.ok(!/<[^>]+\sstyle=|<style|<[^>]+\son[a-z]+=|<script/i.test(HOSTS), "no script and no inline style on the page for hosts");
  for (const lang of L.PAGE_LANGS) assert.ok(HOSTS.includes(`<a href="/for-hosts?lang=${lang}" data-lang="${lang}"`), "page for hosts: language link " + lang);
});

test("booking: the form sends the visitor to the hosts' booking page with the dates and the guests, and nothing else", () => {
  // the two forms (the band on the page and the one in an apartment's dialog) have the fields the script reads
  for (const id of ["bkForm", "bkApt", "bkFrom", "bkTo", "bkAdults", "bkChildren", "bkErr", "bkDone", "bookForm", "bdFrom", "bdTo", "bdAdults", "bdChildren", "bdStay", "bdErr", "bdDone"]) {
    assert.ok(html.includes(`id="${id}"`), "the page has no #" + id); assert.ok(script.includes(`"${id}"`), "the script does not use #" + id);
  }
  // hidden until the list shows that an apartment can be booked, and so are the links to it
  assert.match(html, /<section class="sec book" id="book"[^>]*\shidden>/);
  const links = [...html.matchAll(/<a\b[^>]*href="#book"[^>]*>/g)].map(m => m[0]);
  assert.ok(links.length >= 3 && links.every(a => /\sdata-book-link\s[^>]*\bhidden\b/.test(a)), "every link to the form is hidden with it");
  // the address is the one the server gave, with five values added; the page's policy lets no form leave the site, so it is a link
  const fn = /function bookingUrl\(a, v\) \{([\s\S]*?)\n  \}/.exec(script)[1];
  assert.deepEqual([...fn.matchAll(/\["(\w+)", /g)].map(m => m[1]), ["locale", "checkin", "checkout", "adults", "children"]);
  assert.match(fn, /new URL\(a\.booking_url\)/);
  assert.match(script, /const BOOK_LOCALE = \{ it: "it_IT", en: "en_GB", fr: "fr_FR" \}/);
  assert.match(script, /window\.open\(url, "_blank", "noopener,noreferrer"\)/);
  assert.match(script, /rel="noopener noreferrer"/);
  assert.ok(!/<form\b[^>]*\saction=/.test(html), "no form posts anywhere by itself");
});

test("the pictures of the reasons are there, stay light, load nothing from elsewhere and are described in every language", () => {
  // the first three reasons have a symbol, the others a picture each (SVG, JPEG, PNG or WebP) that can be replaced: README, "The reasons"
  const block = html.slice(html.indexOf('<section class="sec" id="why"'), html.indexOf('<div class="journey" id="coast">'));
  const pictures = [...block.matchAll(/<figure class="why-fig"><img src="(\/img\/levanto\/[\w/.-]+\.(svg|jpe?g|png|webp))"[^>]*\sdata-i18n-attr="alt:(why_r(\d)_alt)"/g)];
  assert.deepEqual(pictures.map(p => p[4]), ["4", "5", "6", "7", "8"], "one picture for each of the last five reasons, in order");
  assert.deepEqual([...block.matchAll(/<li class="why-item (key|pic)">\s*<(span class="ico"|figure)/g)].map(m => m[1] + ":" + m[2].slice(0, 4)), [...Array(3).fill("key:span"), ...Array(5).fill("pic:figu")]);
  assert.equal(new Set(pictures.map(p => p[1])).size, pictures.length, "different pictures");
  for (const [, src, type, key] of pictures) {
    assert.ok(fs.existsSync("public" + src), src + " is missing");
    const data = fs.readFileSync("public" + src);
    assert.ok(data.length <= 500 * 1024, src + " is larger than 500 KB: make it smaller, so that the page stays fast on a phone");
    if (type === "svg") {
      const svg = data.toString("utf8");
      assert.match(svg, /^(?:<\?xml[^>]*\?>\s*)?<svg\b[^>]*\sviewBox="/, src + " has a viewBox, so that it scales with the page");
      // opened on its own, an SVG runs in the site's own origin: no scripts, and nothing loaded from other sites
      assert.ok(!/<script|<foreignObject|\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?:https?:|\/\/)|url\(\s*["']?(?:https?:|\/\/)|@import/i.test(svg), src + " draws everything itself");
    }
    for (const l of L.PAGE_LANGS) assert.ok(T[l][key] && T[l][key].trim().length > 3, `${l}.${key}`);
  }
  // the strip of pictures that stood below the map is gone, with its words
  assert.ok(!/id="pictures"|class="gallery"/.test(html));
  for (const l of L.PAGE_LANGS) assert.ok(!Object.keys(T[l]).some(k => /^art\d*_|^why_(road|pines)_/.test(k)), l);
});

test("why Levanto: eight reasons in order, and photographs whose words come from the dictionary", () => {
  const block = html.slice(html.indexOf('<section class="sec" id="why"'), html.indexOf('<div class="journey" id="coast">'));
  const list = block.slice(block.indexOf('<ol class="why-list"'), block.indexOf("</ol>"));
  assert.ok(block.length > 0 && list.length > 0, "the list of reasons is in the block, before the map");
  // eight, in order, each a title and a text from the dictionary
  assert.deepEqual([...list.matchAll(/data-i18n="([^"]+)"/g)].map(m => m[1]), [1, 2, 3, 4, 5, 6, 7, 8].flatMap(n => [`r${n}_t`, `r${n}_p`]));
  assert.equal((list.match(/<li\b/g) || []).length, 8, "nothing else in the list");
  // every photograph is a file of this site with a description from the dictionary, every caption comes from the dictionary
  const imgs = [...block.matchAll(/<img src="(\/img\/levanto\/[\w/.-]+)"[^>]*\sdata-i18n-attr="alt:why_\w+_alt"/g)];
  assert.ok(imgs.length >= 1 && imgs.length === (block.match(/<img\b/g) || []).length, "no picture without a description from the dictionary");
  assert.equal((block.match(/<figcaption\b[^>]*\sdata-i18n="why_\w+_cap"/g) || []).length, (block.match(/<figcaption\b/g) || []).length, "no caption outside the dictionary");
  for (const [, src] of imgs) assert.ok(fs.existsSync("public" + src), src + " is missing");
});

test("the map of the coast: light pictures in three sizes, the stops in the picture and in order, its sources named, the airports by distance", () => {
  const css = fs.readFileSync("public/levanto.css", "utf8");
  const block = html.slice(html.indexOf('<div class="journey" id="coast">'), html.indexOf('<div class="routes" id="routes">'));
  assert.ok(block.length > 0, "the map comes before the two lines of stops");
  // one picture in three sizes, each within its weight. The page says which one a browser fetches, so that it fetches one only:
  // the small one where the map stays still (no script, reduced motion, a low window), the finest on a wide and fine screen,
  // else the one whose pixels the positions are
  const pic = /<picture>\s*<source id="jStill" media="([^"]+)" srcset="([^"]+)" sizes="[^"]+">\s*<source media="([^"]+)" srcset="([^" ]+)">\s*<img id="jImg" src="([^"]+)" width="(\d+)" height="(\d+)" alt="[^"]+" data-i18n-attr="alt:j_alt" loading="lazy" decoding="async">\s*<\/picture>/.exec(block);
  assert.ok(pic, "the picture of the map and its sources");
  const W = +pic[6], H = +pic[7], small = pic[2].split(",").map(c => c.trim().split(/\s+/)), LIMIT = { "1500w": 150, "2700w": 400, "3600w": 650 };
  assert.deepEqual(small.map(c => c[1]), ["1500w", W + "w"]);
  assert.equal(small[1][0], pic[5], "the positions are pixels of the picture every browser can fall back on");
  for (const q of ["(scripting: none)", "(prefers-reduced-motion: reduce)", "(max-height: 482px)"]) assert.ok(pic[1].split(",").map(m => m.trim()).includes(q), q);
  assert.match(pic[3], /^\(min-width: 1000px\) and \(min-resolution: 1\.5dppx\)/);
  for (const [src, wide] of [...small, [pic[4], "3600w"]]) {
    assert.match(src, /^\/img\/levanto\/map\/[\w.-]+\.webp$/);
    const data = fs.readFileSync("public" + src);
    assert.equal(data.subarray(0, 4).toString("latin1") + data.subarray(8, 12).toString("latin1"), "RIFFWEBP", src);
    assert.ok(data.length <= LIMIT[wide] * 1024, `${src} is larger than ${LIMIT[wide]} KB`);
  }
  // the script leaves that choice to the page: on the stage it only rules the small picture out
  assert.ok(/small\.media = on \? "not all" : still\.media/.test(script) && !/\.srcset\b/.test(script), "no picture chosen by the script");
  // the drawing over the picture has its size, and so has the stage in the style sheet
  assert.ok(block.includes(`<svg class="jrail" id="jRail" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"`));
  assert.ok(css.includes(`aspect-ratio:${W}/${H}`) && css.includes(`width:${W}px;height:${H}px`), "the style sheet knows the picture's size");
  // the stage is measured in svh, and only a browser that knows the unit switches it on (else its height would be nothing)
  assert.ok(/CSS\.supports\("height", "1svh"\)/.test(script) && css.includes(".jprobe{position:fixed;top:0;left:0;width:0;height:100svh;"), "the stage asks for svh");
  assert.ok(!/\.live[^{}]*\{[^}]*\d(?:vh|dvh)\b/.test(css.slice(css.indexOf(".journey.live{"), css.indexOf("/* a pin:"))), "no height of the stage in a unit that moves with a phone's toolbar");
  // seven stops in the order of travel, each with its place in the picture, its station and its share of the line
  const stops = [...block.matchAll(/<li(?: class="here")? data-x="([\d.]+)" data-y="([\d.]+)" data-sx="([\d.]+)" data-sy="([\d.]+)" data-t="([\d.]+)"><b>([^<]+)<\/b><span data-i18n="(\w+)">[^<]*<\/span><i data-i18n="(jv_\d)">/g)];
  assert.deepEqual(stops.map(s => s[6]), ["Levanto", "Monterosso", "Vernazza", "Corniglia", "Manarola", "Riomaggiore", "La Spezia"]);
  assert.deepEqual(stops.map(s => s[7]), ["rt_start", "rt_m1", "rt_m2", "rt_m3", "rt_m4", "rt_m5", "rt_m6"]);
  assert.deepEqual(stops.map(s => s[8]), stops.map((_, i) => "jv_" + i));
  assert.equal((block.match(/<li\b/g) || []).length, stops.length, "no stop without its figures");
  stops.forEach((s, i) => {
    const [x, y, sx, sy, t] = s.slice(1, 6).map(Number);
    assert.ok(x > 0 && x < W && y > 0 && y < H && sx > 0 && sx < W && sy > 0 && sy < H, s[6] + " lies in the picture");
    assert.ok(Math.hypot(x - sx, y - sy) < 120, s[6] + ": its station is in the place or beside it");
    assert.ok(i === 0 ? t === 0 : t > +stops[i - 1][5] && t <= 1, s[6] + " comes after the stop before it");
  });
  assert.equal(+stops.at(-1)[5], 1, "the line ends at the last stop");
  const minutes = stops.slice(1).map(s => parseInt(T.en[s[7]], 10));
  assert.deepEqual(minutes, [...minutes].sort((a, b) => a - b), "the times grow along the line");
  // the line that draws itself: once as its dark edge and once on top, from the first station to the last
  const line = /<path class="r-done" id="jDone" pathLength="1000" d="(M([\d.]+) ([\d.]+)[^"]*L([\d.]+) ([\d.]+))"/.exec(block);
  assert.ok(line && block.includes(`<path class="r-case" id="jCase" pathLength="1000" d="${line[1]}"`), "edge and line are the same path");
  assert.ok(Math.hypot(line[2] - stops[0][3], line[3] - stops[0][4]) < 3 && Math.hypot(line[4] - stops.at(-1)[3], line[5] - stops.at(-1)[4]) < 3, "from Levanto's station to La Spezia's");
  assert.equal((block.match(/<g transform="translate\([\d.]+ [\d.]+\) scale\([\d.]+\)"><circle r="[\d.]+"><\/circle><\/g>/g) || []).length, stops.length, "a dot for every station");
  // the script takes every position from the page, and never a picture from elsewhere
  assert.ok(/li\.dataset\.x/.test(script) && !/coast[\w-]*\.webp|https?:\/\/[^"'`\s]*(?:tile|openstreetmap|overpass)/.test(script), "no picture address and no map service in the script");
  // where the map comes from: on the map with a link, and in the footer in every language
  assert.match(block, /<a href="https:\/\/www\.openstreetmap\.org\/copyright" target="_blank" rel="noopener">© OpenStreetMap<\/a>/);
  assert.match(css.slice(css.indexOf("@media print{")), /\.jcredit a::after\{content:" \(openstreetmap\.org\/copyright\)"\}/, "on paper the address is printed");
  assert.ok(html.includes('<p data-i18n="f_map">'));
  for (const l of L.PAGE_LANGS) {
    assert.match(T[l].f_map, /OpenStreetMap.*ODbL.*Copernicus.*EU-DEM.*ETOPO1.*National Oceanic and Atmospheric Administration.*SRTM.*U\.S\. Geological Survey/s, l);
    assert.match(T[l].j_relief, /Copernicus EU-DEM, NOAA, USGS/, l);
  }
  // how the picture is made stays in the repository: the builder, its painter, its look and the map query
  for (const f of ["build.js", "paint.js", "look.json", "query.overpassql"]) assert.ok(fs.existsSync("scripts/map/" + f), f);
  // the airports as a line of stops, the nearest first, with the distances the text about arriving by plane gives
  const lineAir = html.slice(html.indexOf('<ol class="line mid" id="lineAir">'), html.indexOf("</ol>", html.indexOf('id="lineAir"')));
  const air = [...lineAir.matchAll(/<li><b data-i18n="(ap_\w+)">[^<]*<\/b><span data-i18n="(rt_a\d)">/g)];
  assert.deepEqual(air.map(a => a[1]), ["ap_goa", "ap_psa", "ap_lin", "ap_mxp"]);
  assert.ok(lineAir.includes('<li class="here"><b>Levanto</b><span data-i18n="rt_start">'), "the line starts in Levanto");
  assert.match(css, /\.line\.mid\{--n:5\}/, "five stops on that line");
  const km = air.map(a => parseInt(T.en[a[2]], 10));
  assert.deepEqual(km, [...km].sort((a, b) => a - b));
  assert.ok(km.every(k => k % 5 === 0 && k > 50 && k < 400), "rounded to 5 km");
  for (const l of L.PAGE_LANGS) assert.ok(T[l].get_air_p.includes(String(km[0])) && T[l].get_air_p.includes(String(km[1])), l + ": the same distances as in the text");
});

test("cards: every feature an apartment can have is shown by a symbol of its own", () => {
  const map = JSON.parse(/const FEATURE_ICON = (\{[^}]+\});/.exec(script)[1]);
  const symbols = new Set([...html.matchAll(/<symbol id="i-([a-z0-9-]+)"/g)].map(m => m[1]));
  assert.deepEqual(Object.keys(map).sort(), [...L.FEATURES].sort(), "a symbol for each feature, and none for a feature that does not exist");
  for (const [f, i] of Object.entries(map)) assert.ok(symbols.has(i), `${f}: the page has no symbol i-${i}`);
  assert.equal(new Set(Object.values(map)).size, Object.keys(map).length, "no two features share a symbol");
});

test("the static copy for GitHub Pages: the page in three languages and the samples as a file, nothing that needs the server", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "levanto-pages-")), out = path.join(tmp, "site");
  const build = (...extra) => spawnSync(process.execPath, ["scripts/build-pages.js", "--base", "https://example.test/site/", ...extra], { encoding: "utf8" });
  try {
    const r = build("--out", out);
    assert.equal(r.status, 0, r.stderr);
    const read = rel => fs.readFileSync(path.join(out, rel), "utf8");
    for (const l of L.PAGE_LANGS) {
      const page = read(`${l}/index.html`);
      assert.ok(page.startsWith(`<!doctype html>\n<html lang="${l}" data-static="/site/">`), l);
      assert.ok(page.includes(`<title>${T[l].title.replace(/&/g, "&amp;")}</title>`), l + ": written in its language");
      assert.ok(page.includes(`<link rel="canonical" href="https://example.test/site/${l}/">`), l);
      for (const m of L.PAGE_LANGS) assert.ok(page.includes(`<a href="/site/${m}/" data-lang="${m}"`), `${l}: link to ${m}`);
      for (const m of page.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) assert.ok(m[1].startsWith("/site/"), `${l}: ${m[1]} is outside the site`);
      assert.ok(!/fonts\.googleapis|fonts\.gstatic|\/api\/|\/host"|\/tenant-login"/.test(page), l + ": no fonts from elsewhere, no API, no host app");
      assert.ok(page.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'self';`), l + ": a policy instead of the server's header");
      assert.ok(page.includes(`<a href="/site/${l}/for-hosts/" id="hostsLink"`), l + ": the footer leads to the page for hosts");
      const sized = [...page.matchAll(/\ssrcset="([^"]+)"/g)].flatMap(m => m[1].split(",").map(c => c.trim().split(/\s+/)[0]));
      assert.ok(sized.every(u => u.startsWith("/site/img/levanto/") && fs.existsSync(path.join(out, u.slice("/site/".length)))), l + ": every picture in several sizes, below the site's path");
      assert.equal(sized.filter(u => u.includes("/map/")).length, 3, l + ": the map in its three sizes");
      // the apartments are in the page, each with a page of its own in its language
      const own = [...page.matchAll(/<a class="btn" href="\/site\/(\w\w)\/(apartments\/\d+-[\w-]+)\/" data-open="\d+"/g)];
      assert.ok(own.length === 9 && own.every(m => m[1] === l), l + ": nine cards, each with its address");
      for (const [, , rel] of own) {
        const one = read(`${l}/${rel}/index.html`);
        assert.ok(one.includes(`<link rel="canonical" href="https://example.test/site/${l}/${rel}/">`) && one.includes(`<link rel="alternate" hreflang="x-default" href="https://example.test/site/en/${rel}/">`), `${l}/${rel}`);
        assert.match(one, /<meta property="og:image" content="https:\/\/example\.test\/site\/img\/levanto\/share\/[\w-]+\.jpg">/, `${l}/${rel}: its own preview picture`);
        assert.match(one, /<dialog class="req" id="req" open data-served/, `${l}/${rel}`);
        for (const m of one.matchAll(/\s(?:href|src|data-src)="(\/[^"]*)"/g)) assert.ok(m[1].startsWith("/site/") && !m[1].startsWith("/site/site/"), `${l}/${rel}: ${m[1]}`);
      }
      const inPage = JSON.parse(/<script type="application\/json" id="aptsData">([\s\S]*?)<\/script>/.exec(page)[1]);
      assert.deepEqual(inPage, JSON.parse(read("apartments.json")), l + ": the list in the page is the one in the file");
      // the page for hosts, one per language
      const hosts = read(`${l}/for-hosts/index.html`);
      assert.ok(hosts.startsWith(`<!doctype html>\n<html lang="${l}" data-static="/site/">`), l);
      assert.ok(hosts.includes(`<title>${T[l].hp_title}</title>`) && hosts.includes(`<link rel="canonical" href="https://example.test/site/${l}/for-hosts/">`), l);
      assert.ok(hosts.includes('<link rel="alternate" hreflang="x-default" href="https://example.test/site/en/for-hosts/">'), l);
      for (const m of L.PAGE_LANGS) assert.ok(hosts.includes(`<a href="/site/${m}/for-hosts/" data-lang="${m}"`), `${l}: hosts page, link to ${m}`);
      assert.ok(hosts.includes(`<a class="back" href="/site/${l}/" data-lang-link>`) && hosts.includes(`href="/site/${l}/#apartments"`), l + ": back to the start page");
      for (const m of hosts.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) assert.ok(m[1].startsWith("/site/"), `${l}: ${m[1]} is outside the site`);
      assert.ok(!/fonts\.googleapis|\/api\/|\/host"|\/tenant-login"|<script/.test(hosts), l + ": hosts page, nothing that needs a server");
      assert.ok(hosts.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'self';`), l);
    }
    assert.ok(read("index.html").startsWith('<!doctype html>\n<html lang="en" data-static="/site/" data-static-root>'), "the site's own address");
    const list = JSON.parse(read("apartments.json"));
    assert.equal(list.sample_requests, false);
    assert.equal(list.apartments.length, 9);
    for (const a of list.apartments) {
      const monthly = a.name === "Bonassola";
      assert.ok(a.sample && (a.cin || monthly), a.name);
      assert.ok(a.photo.startsWith("/site/img/levanto/") && fs.existsSync(path.join(out, a.photo.slice("/site/".length))), a.photo);
      assert.equal(a.photos.length, monthly ? 1 : 8, a.name);
      for (const ph of a.photos) assert.ok(ph.src.startsWith("/site/img/levanto/apts/") && fs.existsSync(path.join(out, ph.src.slice("/site/".length))), ph.src);
      if (monthly) { assert.equal(a.contact_url, L.HOSTS_CONTACT, "asking the hosts works in the copy too"); assert.equal(a.town, "Bonassola"); assert.equal(a.min_nights, 30); assert.equal("booking_url" in a, false); }
      else assert.match(a.booking_url, /^https:\/\/www\.vacation-bookings\.com\/d\/\d+$/, a.name + ": booking works in the copy too");
      for (const k of ["address", "access_notes", "ical_url", "owner_email"]) assert.ok(!(k in a), `${a.name}: ${k} must not be published`);
    }
    // the page's own files and nothing else: no source code, tests, records or data
    const files = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(path.relative(out, p).split(path.sep).join("/")); } };
    walk(out);
    assert.deepEqual(files.filter(f => !/^(index\.html|(it|en|fr)\/(for-hosts\/|apartments\/\d+-[\w-]+\/)?index\.html|apartments\.json|app\.css|levanto\.css|levanto\.js|levanto-cards\.js|levanto-i18n\.js|fonts\/(manrope\.css|manrope-latin(-ext)?\.woff2|LICENSE\.txt)|img\/levanto\/[\w/.-]+\.(svg|png|jpe?g|webp)|legal\/privacy-guest\.html|\.nojekyll)$/.test(f)), []);
    assert.ok(!/fonts\.googleapis/.test(read("legal/privacy-guest.html")) && read("legal/privacy-guest.html").includes('href="../fonts/manrope.css"'), "the privacy notice brings its font along");

    // with the address of the app, the links to the host app lead there
    const withApp = build("--out", path.join(tmp, "with-app"), "--app", "https://app.example.test/");
    assert.equal(withApp.status, 0, withApp.stderr);
    const fr = fs.readFileSync(path.join(tmp, "with-app", "fr", "index.html"), "utf8");
    assert.ok(fr.includes('href="https://app.example.test/host"') && fr.includes('href="https://app.example.test/tenant-login"'));
    assert.ok(fs.readFileSync(path.join(tmp, "with-app", "fr", "for-hosts", "index.html"), "utf8").includes('<a class="btn big" href="https://app.example.test/host">'), "the page for hosts opens the app");
    // a folder with other files in it is never emptied
    const refused = build("--out", "test");
    assert.notEqual(refused.status, 0);
    assert.ok(fs.existsSync("test/levanto.test.js"));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("the start page leaves with its apartments: the browser's own cards, the list as data, and nothing a host writes can break out", () => {
  const cards = readCards(), list = { town: "Levanto", sample_requests: false, apartments: [
    { id: 7, name: "Casa Àgata & Ciò", photo: null, photos: [{ src: "/img/levanto/apts/mesco-1.webp", kind: "pool" }, { src: "/photos/two.jpg" }], sleeps: 4, bedrooms: 0, sqm: 45, price_from: 80, desc: { fr: "Au bord de la mer.\nAvec $& et $1.", en: "By the sea." }, cin: "IT1", tax: { rate: 1.5, max_nights: 3, exempt_under_age: 14, seasons: [] }, booking_url: "https://www.vacation-bookings.com/d/5" },
    { id: 8, name: '</script><script>alert(1)</script> "x" <!--', desc: { it: "<img src=x onerror=alert(1)>" }, cin: "<b>", tax: { rate: 0, seasons: [] }, booking_url: "javascript:alert(1)" },
  ] };
  const raw = renderStartPage(html, T, "fr", "https://example.test"), page = putApartments(raw, cards, T, "fr", list);
  // the cards stand where the placeholders were
  assert.equal((page.match(/<article class="apt-card" id="apt-\d+">/g) || []).length, 2);
  assert.ok(!page.includes("skel") && page.includes('<div class="apts" id="apts" data-lang="fr">'));
  assert.ok(page.includes('<h3 id="apt-7-n">Casa Àgata &amp; Ciò</h3>') && page.includes('href="/apartments/7-casa-agata-cio?lang=fr"'));
  // only the first photo is fetched at once, and only when it comes near
  assert.match(page, /<img src="\/img\/levanto\/apts\/mesco-1\.webp" alt="" loading="lazy" width="1200" height="800"><img data-src="\/photos\/two\.jpg"/);
  // the data: exactly the list, in an element that is no script to a browser, and that its content cannot end
  const block = /<script type="application\/json" id="aptsData">([\s\S]*?)<\/script>/.exec(page)[1];
  assert.deepEqual(JSON.parse(block), list); assert.ok(!block.includes("<"));
  assert.ok(page.indexOf('id="aptsData"') < page.indexOf('src="/levanto-i18n.js"'), "before the scripts that read it");
  // what a host writes arrives as text
  assert.ok(!/<script>alert|<img src=x|<b>\s*<\/span>/.test(page) && page.includes("&lt;/script&gt;&lt;script&gt;alert(1)"));
  assert.equal((page.match(/<script\b/g) || []).length, (html.match(/<script\b/g) || []).length + 1);
  assert.ok(!/href="javascript:/.test(page));
  // at an apartment's own address: its details open in the page, and the head is about it
  const [a, b] = list.apartments, one = putApartments(renderStartPage(html, T, "fr", "https://example.test/", { apt: a, cards }), cards, T, "fr", list, { apt: a });
  assert.match(one, /<dialog class="req" id="req" open data-served aria-labelledby="reqName"/);
  assert.ok(one.includes('<h2 id="reqName">Casa Àgata &amp; Ciò</h2>') && one.includes('<p class="desc">Au bord de la mer.\nAvec $&amp; et $1.</p>'));
  const head = one.slice(0, one.indexOf("</head>")), title = "Casa Àgata &amp; Ciò · Hébergement à Levanto · 6venti", desc = "4 couchages · Studio · 45 m². Au bord de la mer. Avec $&amp; et $1.";
  for (const tag of [`<title>${title}</title>`, `<meta name="description" content="${desc}">`, `<meta property="og:title" content="${title}">`, `<meta property="og:description" content="${desc}">`,
    '<link rel="canonical" href="https://example.test/apartments/7-casa-agata-cio?lang=fr">', '<link rel="alternate" hreflang="it" href="https://example.test/apartments/7-casa-agata-cio?lang=it">', '<link rel="alternate" hreflang="x-default" href="https://example.test/apartments/7-casa-agata-cio">',
    '<meta property="og:url" content="https://example.test/apartments/7-casa-agata-cio?lang=fr">', '<meta property="og:image" content="https://example.test/img/levanto/share/mesco-1.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">']) assert.ok(head.includes(tag), tag);
  // a description in another language stays out of the head, a name cannot break out of it, and without a photo the site's picture stands in
  const evil = renderStartPage(html, T, "fr", "https://example.test", { apt: b, cards }), ehead = evil.slice(0, evil.indexOf("</head>"));
  assert.ok(!/<script>|onerror/.test(ehead) && ehead.includes("https://example.test/img/levanto/share.jpg"));
  assert.ok(ehead.includes('href="https://example.test/apartments/8-script-script-alert-1-script-x?lang=fr"'));
  // a long text is cut at a word
  const long = cards({ texts: T, lang: () => "en", sampleRequests: () => false, href: () => "" }).headOf({ id: 1, name: "X", desc: { en: "word ".repeat(100) } }).desc;
  assert.ok(long.length <= 201 && /word…$/.test(long));
  const faces = cards({ texts: T, lang: () => "en", sampleRequests: () => false, href: () => "" }).headOf({ id: 1, name: "X", desc: { en: "a" + "😀".repeat(150) } }).desc;
  assert.ok(faces.isWellFormed() && faces.endsWith("😀…"), "never in the middle of a character");
  // the language links stay with the apartment; on the start page they stay with the start page
  const langs = p => [...p.matchAll(/<a href="([^"]*)" data-lang="\w\w"/g)].map(m => m[1]);
  assert.deepEqual(langs(one), L.PAGE_LANGS.map(l => "/apartments/7-casa-agata-cio?lang=" + l)); assert.deepEqual(langs(page), L.PAGE_LANGS.map(l => "/?lang=" + l));
  // neither figures nor a text in this language: the site's own description, not an empty one
  assert.ok(ehead.includes(`<meta name="description" content="${T.fr.meta_desc}">`) && ehead.includes(`<meta property="og:description" content="${T.fr.meta_desc}">`));
  // no apartments: the page says so, with and without the script
  const none = putApartments(raw, cards, T, "fr", { ...list, apartments: [] }); assert.ok(none.includes('"apartments":[]') && !none.includes('class="apt-card" id=') && none.includes(`<b>${T.fr.apts_empty_t.replace(/'/g, "&#39;")}</b>`));
  // an apartment that cannot be written is left out; the others, the data and the page still go out
  const bad = { id: 9, get name() { throw new Error("no name"); } }, noted = [], error = console.error; console.error = (...x) => noted.push(x.join(" "));
  try {
    const rest = putApartments(raw, cards, T, "fr", { ...list, apartments: [a, bad, b] }, { data: list, apt: bad });
    assert.deepEqual([...rest.matchAll(/<article class="apt-card" id="apt-(\d+)">/g)].map(m => +m[1]), [7, 8]); assert.ok(rest.includes('id="aptsData"') && !rest.includes("data-served"));
    const plain = sitePage("start", "fr", "https://example.test", { list, apt: bad }); assert.ok(plain.includes(`<title>${T.fr.title}</title>`) && plain.includes('id="apt-7"'));
  } finally { console.error = error; }
  assert.ok(noted.length >= 3 && noted.every(n => n.includes(" 9 ")), "each noted in the log");
  // the last part of an address: the number counts
  for (const [part, n] of [["12-villa-mesco", 12], ["12", 12], ["12abc", 0], ["-1", 0], ["0", 0], ["x", 0], ["1234567890", 0], [undefined, 0]]) assert.equal(aptNumber(part), n, String(part));
  assert.equal(cards.slug({ id: 3, name: "日本" }), "3"); assert.equal(aptNumber(cards.slug({ id: 3, name: "日本" })), 3);
});

const cardsIn = lang => readCards()({ texts: T, lang: () => lang, sampleRequests: () => false, href: () => "" });

test("the order of the page and of the cards: apartments first, the villas large, and nothing moves for who wants no movement", () => {
  assert.deepEqual([...html.matchAll(/<section class="[^"]*" id="(\w+)"/g)].map(m => m[1]), ["top", "apartments", "book", "why", "guests"]);
  assert.deepEqual([...html.slice(html.indexOf('id="nav"'), html.indexOf("</nav>")).matchAll(/href="#(\w+)"/g)].map(m => m[1]), ["apartments", "why", "guests", "book"]);
  const { arrange } = cardsIn("en"), pool = { features: ["pool"] }, shown = apts => { const { order, shape } = arrange(apts); return order.map(a => a.id + shape(a)).join(","); };
  assert.equal(shown([{ id: 1 }, { id: 2, min_nights: L.LONG_STAY }, { id: 3, ...pool }, { id: 4, min_nights: 3 }, { id: 5, ...pool }, { id: 6, ...pool }]), "3 lead,5 lead,1,4,6,2 wide");
  assert.equal(shown([{ id: 1, min_nights: L.LONG_STAY - 1 }, { id: 2, ...pool, min_nights: L.LONG_STAY }]), "1,2 wide", "a pool does not make a place let by the month a large one");
  assert.equal(shown([]), "");
  // every endless movement of the style sheet is switched off again under reduced motion, and the script asks before it moves anything
  const css = fs.readFileSync("public/levanto.css", "utf8"), script = fs.readFileSync("public/levanto.js", "utf8"), calm = css.slice(css.lastIndexOf("@media (prefers-reduced-motion:reduce)"), css.indexOf("@media print", css.lastIndexOf("@media (prefers-reduced-motion:reduce)")));
  for (const s of [".hero-art::before", ".hero-art::after", "dialog.req[open]::backdrop", ".top .brand svg,.top .brand .star{transition:none}"]) assert.ok(calm.includes(s), s);
  // the photographs that move with the page do so only where movement is welcome
  // the wave: a strip two pages wide that moves by one of its two waves, so that it starts over unseen; the photographs: a frame
  // with overflow:hidden would be the scroller that view() follows, and they would stand still
  assert.match(css, /\.hero-art::before,\.hero-art::after\{[^}]*width:200%/); assert.equal((css.match(/0 0\/50% 100% repeat-x/g) || []).length, 4); assert.ok(css.includes("@keyframes alongH{to{transform:translateX(-50%)}}"));
  for (const frame of ["why-fig", "book-art"]) assert.match(css, new RegExp(`\\.${frame}\\{[^}]*overflow:hidden;overflow:clip[;}]`), frame);
  // every animation, transition of a large thing and hidden start belongs to a block for those who welcome movement (and for screens: paper shows all)
  const block = at => { let d = 0, i = css.indexOf("{", at); const from = i; do { if (css[i] === "{") d++; if (css[i] === "}") d--; i++; } while (d); return css.slice(from, i); };
  const welcome = [...css.matchAll(/@media (screen and )?\(prefers-reduced-motion:no-preference\)/g)].map(m => block(m.index)), moving = welcome.join("\n"), count = (s, re) => (s.match(re) || []).length;
  assert.equal(welcome.length, 2);
  for (const re of [/animation-timeline:/g, /\.wait\{opacity:0/g, /animation:(settle|sail|dawn|rise|unveil|lag|leave|drift)/g, /::details-content\{height:0/g, /dialog\.req:not\(\[open\]\)\{opacity:0/g, /@view-transition/g]) { assert.ok(count(moving, re) > 0, String(re)); assert.equal(count(moving, re), count(css, re), re + " outside of it"); }
  assert.ok(css.includes("@media screen and (prefers-reduced-motion:no-preference)") && !welcome[0].includes(".wait"), "what waits for the page to scroll is never hidden on paper");
  assert.match(script, /if \(!step \|\| calm\.matches\) return;/); assert.match(script, /!dlg\.animate \|\| calm\.matches/);
  // what comes into view: only the script hides it, only below the window, and never without the means to show it again
  assert.match(script, /if \(!\("IntersectionObserver" in window\) \|\| !document\.body\.animate \|\| calm\.matches\) return;/); assert.match(script, /if \(el\.getBoundingClientRect\(\)\.top < edge\) return;/);
  assert.ok(!/class="[^"]*\bwait\b/.test(html), "nothing is hidden in the page as it is sent");
});

test("every sample apartment has a preview picture in the shape link previews want", () => {
  for (const a of publicList().apartments.filter(x => x.sample)) {
    const s = shareImage(a.photos[0].src);
    assert.match(s.src, /^\/img\/levanto\/share\/[\w-]+\.jpg$/, a.name);
    const f = fs.readFileSync("public" + s.src); let i = 2, size = null; // the size as the JPEG itself states it
    while (!size && i < f.length) { const mark = f[i + 1], len = f.readUInt16BE(i + 2); if (mark >= 0xc0 && mark <= 0xc3) size = [f.readUInt16BE(i + 7), f.readUInt16BE(i + 5)]; i += 2 + len; }
    assert.deepEqual(size, [s.width, s.height], a.name); assert.deepEqual(size, [1200, 630]);
    assert.ok(f.length < 300 * 1024, a.name + ": some services take no larger picture");
  }
  // a host's own upload is shown as it is; no photo, no picture of its own
  assert.deepEqual(shareImage("/photos/abc.jpg"), { src: "/photos/abc.jpg" }); assert.equal(shareImage(""), null);
  assert.deepEqual(shareImage("/img/levanto/apts/none-9.webp"), { src: "/img/levanto/apts/none-9.webp" });
});

test("the number of guests: kept as it was named, cut to what an apartment sleeps, and the page says so", () => {
  // the functions of the page's script, run on their own
  const part = (from, to) => { const i = script.indexOf(from), j = script.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return script.slice(i, j); };
  const code = part("  const given = () =>", "  /** The choice above the list") + part("  const fitText = a =>", "  const putFit");
  const box = { state: { keep: {} }, tn: (k, n) => `${k}:${n}`, t: (k, v) => `${k}:${v.n}` };
  vm.runInNewContext(code + "; this.given = given; this.setParty = setParty; this.fitText = fitText;", box);
  const keep = () => ({ ...box.state.keep });
  assert.equal(box.given(), 0); assert.equal(box.fitText({ sleeps: 1 }), "", "nothing named, nothing to say (the form starts with two)");
  box.setParty(5); assert.deepEqual(keep(), { pax: 5, adults: 5, children: 0 });
  assert.equal(box.fitText({ sleeps: 4 }), "sleeps:4. fit_given:5"); assert.equal(box.fitText({ sleeps: 5 }), ""); assert.equal(box.fitText({}), "", "a host who has not said how many"); assert.equal(box.fitText(null), "");
  // children named before stay children
  box.state.keep = { adults: 2, children: 2 }; box.setParty(5); assert.deepEqual(keep(), { adults: 3, children: 2, pax: 5 });
  box.setParty(2); assert.deepEqual(keep(), { adults: 1, children: 1, pax: 2 }); box.setParty(0); assert.deepEqual(keep(), {});
  // checking or asking for a small apartment must not replace the number named before with the smaller one its form shows
  assert.match(part("  function book(f, e) {", "\n  }\n"), /if \(!given\(\)\) Object\.assign\(state\.keep, \{ adults: v\.adults/); assert.match(part("  async function send(ev) {", "\n  }\n"), /if \(!given\(\)\) setParty\(v\.pax\)/);
  for (const id of ["pick", "pickPax", "pickN", "bkFit"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<div class="pick" id="pick" hidden>/, "not there before the list is, nor without the script");
  // the way there on a phone: a symbol in the bar, with its name for those who do not see it
  assert.match(html, /<a class="btn ghost ib top-apts" href="#apartments" aria-label="Apartments" data-i18n-attr="aria-label:nav_apts">/);
});

test("the details that come open with the page can be closed before the script is there, and without it nothing stands empty", () => {
  assert.match(html, /<form method="dialog" class="req-xf"><button class="req-x" id="reqX" aria-label="Close"/);
  const css = fs.readFileSync("public/levanto.css", "utf8"), bare = css.slice(css.indexOf("@media (scripting:none){"));
  assert.match(bare.slice(0, bare.indexOf("}")), /\.req-x,\.shots img\[data-src\]\{display:none!important/);
});

test("the font comes from this server: no page asks Google, and the file has every weight the pages use", () => {
  const pages = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(html|css|js|svg)$/.test(p)) pages.push(p); } };
  walk("public");
  for (const p of pages) assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(fs.readFileSync(p, "utf8")), p);
  for (const p of ["levanto", "levanto-hosts", "index", "guest", "tenant", "tenant-login", "reset"]) assert.ok(fs.readFileSync(`public/${p}.html`, "utf8").includes('<link rel="stylesheet" href="/fonts/manrope.css">'), p);
  for (const p of ["privacy-guest", "privacy-tenant"]) assert.ok(fs.readFileSync(`public/legal/${p}.html`, "utf8").includes('<link rel="stylesheet" href="../fonts/manrope.css">'), p);
  const css = fs.readFileSync("public/fonts/manrope.css", "utf8"), files = [...css.matchAll(/url\("([^"]+)"\) format\("woff2"\)/g)].map(m => m[1]);
  assert.deepEqual(files, ["manrope-latin-ext.woff2", "manrope-latin.woff2"]); assert.equal((css.match(/font-weight:400 700/g) || []).length, 2);
  for (const f of files) assert.equal(fs.readFileSync("public/fonts/" + f).subarray(0, 4).toString("latin1"), "wOF2", f);
  assert.match(fs.readFileSync("public/fonts/LICENSE.txt", "utf8"), /Manrope Project Authors[\s\S]*SIL Open Font License, Version 1\.1/);
});

test("pictures for a phone: smaller copies, named beside the large ones", () => {
  assert.match(html, /<picture><source media="\(max-width: 640px\)" srcset="(\/img\/levanto\/small\/hero-720\.webp)"><img src="\/img\/levanto\/hero\.webp"[^>]*fetchpriority="high"><\/picture>/);
  const size = f => fs.statSync("public" + f).size;
  assert.ok(size("/img/levanto/small/hero-720.webp") < 120 * 1024, "the first picture on a phone stays under 120 KB");
  // the trees in front are the same two files again, cut by a mask of the same shape: nothing large is fetched twice
  const layers = [...html.matchAll(/<source media="\(max-width: 640px\)" srcset="([^"]*hero[^"]*)"><img src="([^"]*hero[^"]*)" width="(\d+)" height="(\d+)"/g)].map(m => m.slice(1).join(" ")), css = fs.readFileSync("public/levanto.css", "utf8");
  assert.equal(layers.length, 2); assert.equal(layers[0], layers[1]); assert.match(html, /<picture class="hero-front" aria-hidden="true">.*alt=""><\/picture>/);
  for (const f of ["hero-front", "small/hero-front-720", "hero-boat", "hero-water"]) { assert.ok(css.includes(`url("img/levanto/${f}.webp")`), f); assert.ok(size(`/img/levanto/${f}.webp`) < 8 * 1024, f + " stays small"); }
  const pairs = [...html.matchAll(/<img src="([^"]+)" srcset="(\/img\/levanto\/small\/[^ ]+) (\d+)w, ([^ ]+) (\d+)w" sizes="[^"]+" width="(\d+)"/g)];
  assert.equal(pairs.length, 6);
  for (const [, src, small, w, large, W, width] of pairs) { assert.equal(large, src); assert.equal(W, width); assert.ok(+w < +W && size(small) < size(src) * 0.6, small); }
});

test("the tourist-tax rule of the sample apartments is the one the page states", () => {
  assert.ok(T.en.k1_p.includes("€" + LEVANTO_TAX.rate.toFixed(2)), "rate");
  assert.ok(T.en.k1_p.includes("under " + LEVANTO_TAX.exempt_under_age), "age");
  assert.ok(T.en.hr5.includes("€" + LEVANTO_TAX.rate.toFixed(2)), "rate in the host checklist");
  assert.equal(LEVANTO_TAX.max_nights, 3); assert.match(T.en.k1_p, /three nights/); assert.match(T.en.hr5, /three nights/);
  const portal = JSON.parse(fs.readFileSync("recipes/portals-it.json", "utf8")).portals.find(p => p.id === "levanto");
  assert.ok(portal && portal.rates.includes("€1.50") && portal.url.startsWith("https://"), "Levanto is in the list of known portals");
});

/* ---------- the real server, started the way `npm start` starts it ---------- */

test("the server sends the start page in the right language with strict headers, and survives a failing route", async t => {
  const port = await new Promise(resolve => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const n = probe.address().port; probe.close(() => resolve(n)); }); });
  const dbFile = "./data/test-levanto-server.db", wipe = () => { for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbFile + ext, { force: true }); };
  wipe();
  const child = spawn(process.execPath, ["src/server.js"], { env: { ...process.env, PORT: String(port), BASE_URL: `http://localhost:${port}`, DB_PATH: dbFile, DEMO_REQUESTS: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  t.after(() => { child.kill(); wipe(); });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(origin + "/api/health")).ok) break; } catch { /* not listening yet */ }
    if (i > 150 || child.exitCode != null) assert.fail("the server did not start:\n" + log);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const get = (path, headers = {}) => fetch(origin + path, { headers, redirect: "manual" });
  const italian = { "Accept-Language": "it-IT,it;q=0.9,en;q=0.8" };

  // the language: the address, then the earlier choice (cookie), then the browser, then English
  for (const [path, headers, lang] of [
    ["/", italian, "it"], ["/?lang=fr", italian, "fr"], ["/?lang=xx", italian, "it"], ["/", {}, "en"],
    ["/", { ...italian, Cookie: "sg=abc; sg_lang=fr" }, "fr"], ["/", { ...italian, Cookie: "sg_lang=zz" }, "it"], ["/?lang=en", { ...italian, Cookie: "sg_lang=fr" }, "en"],
    ["/?lang=de", { "Accept-Language": "de-DE,de;q=0.9,fr;q=0.8", Cookie: "sg_lang=de" }, "fr"], ["/?lang=de", {}, "en"], // (a language the pages no longer have)
  ]) {
    const r = await get(path, headers), page = await r.text(), what = `${path} ${JSON.stringify(headers)}`;
    assert.equal(r.status, 200, what); assert.match(r.headers.get("content-type"), /^text\/html/);
    assert.equal(r.headers.get("content-language"), lang, what);
    assert.ok(page.includes(`<html lang="${lang}"`), what);
    assert.ok(page.includes(`<title>${T[lang].title}</title>`), what);
    assert.ok(page.includes(`<link rel="canonical" href="http://localhost:${port}/?lang=${lang}">`), what);
    assert.ok(page.includes(`<meta property="og:image" content="http://localhost:${port}/img/levanto/share.jpg">`), what);
  }
  const r = await get("/", italian);
  assert.match(r.headers.get("vary"), /Accept-Language/); assert.match(r.headers.get("vary"), /Cookie/);
  assert.equal(r.headers.get("cache-control"), "no-cache");
  const csp = r.headers.get("content-security-policy");
  for (const part of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) assert.ok(csp.split("; ").includes(part), part);
  assert.ok(!csp.includes("unsafe"), "no unsafe-inline, no unsafe-eval");
  assert.equal(r.headers.get("x-frame-options"), "DENY"); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-powered-by"), null);

  // the page for hosts: the same rules for the language and the same headers
  for (const [path, headers, lang] of [["/for-hosts", italian, "it"], ["/for-hosts?lang=fr", italian, "fr"], ["/for-hosts", { Cookie: "sg_lang=fr" }, "fr"], ["/for-hosts", {}, "en"]]) {
    const h = await get(path, headers), page = await h.text(), what = `${path} ${JSON.stringify(headers)}`;
    assert.equal(h.status, 200, what); assert.equal(h.headers.get("content-language"), lang, what);
    assert.ok(page.includes(`<title>${T[lang].hp_title}</title>`) && page.includes(`<link rel="canonical" href="http://localhost:${port}/for-hosts?lang=${lang}">`), what);
    assert.equal(h.headers.get("content-security-policy"), csp, what); assert.equal(h.headers.get("cache-control"), "no-cache", what);
  }

  // one address for each page; the host app has moved to /host
  for (const [from, to] of [["/levanto", "/"], ["/levanto.html", "/"], ["/levanto?lang=it", "/?lang=it"], ["/levanto-hosts", "/for-hosts"], ["/levanto-hosts.html?lang=fr", "/for-hosts?lang=fr"]]) {
    const moved = await get(from); assert.equal(moved.status, 302, from); assert.equal(moved.headers.get("location"), to, from);
  }
  const host = await get("/host"); assert.equal(host.status, 200); assert.ok((await host.text()).includes("/owner.js"));
  for (const [file, type] of [["/levanto.js", /javascript/], ["/levanto-i18n.js", /javascript/], ["/levanto.css", /css/], ["/img/levanto/share.jpg", /image\/jpeg/], ["/img/levanto/hero.webp", /image\/webp/], [html.match(/<img src="(\/img\/levanto\/art\/[^"]+)"/)[1], /^image\//], ["/legal/privacy-guest.html", /html/]]) {
    const f = await get(file); assert.equal(f.status, 200, file); assert.match(f.headers.get("content-type"), type, file);
  }

  // a fresh installation shows the nine sample places; on a local address requests to them are passed on
  const list = await (await get("/api/public/apartments")).json();
  assert.equal(list.apartments.length, 9); assert.equal(list.sample_requests, true);
  assert.equal(list.apartments.filter(a => a.sample && a.cin && a.booking_url && a.photos.length === 8).length, 8);
  assert.deepEqual(list.apartments.filter(a => !a.booking_url).map(a => [a.name, a.contact_url]), [["Bonassola", L.HOSTS_CONTACT]]);
  for (const ph of list.apartments[0].photos) { const f = await get(ph.src); assert.equal(f.status, 200, ph.src); assert.match(f.headers.get("content-type"), /image\/webp/, ph.src); }
  // the start page brings them along, each with an address of its own that carries its name and picture
  const front = await (await get("/?lang=it")).text(), inPage = JSON.parse(/<script type="application\/json" id="aptsData">([\s\S]*?)<\/script>/.exec(front)[1]);
  assert.deepEqual(inPage, list, "the same list as from the API");
  const links = [...front.matchAll(/<a class="btn" href="(\/apartments\/(\d+)-[\w-]+\?lang=it)" data-open="(\d+)"/g)];
  // the villas with a pool first, the flat let by the month last
  assert.deepEqual(links.map(m => +m[2]), Array.from(cardsIn("it").arrange(list.apartments).order, a => a.id));
  assert.deepEqual([...front.matchAll(/<article class="apt-card (lead|wide)" id="apt-(\d+)"/g)].map(m => [m[1], list.apartments.find(a => a.id === +m[2]).name]), [["lead", "Villa Mesco"], ["lead", "Villa Nespolo"], ["wide", "Bonassola"]]);
  for (const [, to, id] of links) {
    const one = await get(to), page = await one.text(), a = list.apartments.find(x => x.id === +id);
    assert.equal(one.status, 200, to); assert.equal(one.headers.get("content-security-policy"), csp, to); assert.equal(one.headers.get("cache-control"), "no-cache", to);
    assert.ok(page.includes(`<title>${T.it.apt_title.replace("{name}", a.name).replace("{town}", a.town || "Levanto")}</title>`), to);
    assert.ok(page.includes(`<link rel="canonical" href="http://localhost:${port}${to}">`), to);
    const picture = /<meta property="og:image" content="http:\/\/localhost:\d+(\/img\/levanto\/share\/[\w-]+\.jpg)">/.exec(page), file = await get(picture[1]);
    assert.equal(file.status, 200, picture[1]); assert.match(file.headers.get("content-type"), /image\/jpeg/);
  }
  assert.equal((await get(`/apartments/${list.apartments[0].id}`)).status, 200, "only the number counts");
  const gone = await get("/apartments/99999-gone?lang=it"), gonePage = await gone.text();
  assert.equal(gone.status, 404); assert.ok(gonePage.includes(`<title>${T.it.title}</title>`) && !gonePage.includes("data-served"), "an apartment that is gone: the start page, which says so");
  for (const bad of ["/apartments/villa", "/apartments/0-x", "/apartments/12abc"]) assert.equal((await get(bad)).status, 404, bad);
  assert.equal((await get("/apartments?lang=fr")).headers.get("location"), "/?lang=fr#apartments");
  // an address the page's script would not read the number from leads to the plain one
  for (const [odd, to] of [["/APARTMENTS/12-x?lang=en", "/apartments/12?lang=en"], ["/apartments/%31%32", "/apartments/12"], ["/apartments/12%2Dx/", "/apartments/12"]]) {
    const r = await get(odd); assert.equal(r.status, 302, odd); assert.equal(r.headers.get("location"), to, odd);
  }
  assert.equal((await get("/apartments/99999-gone/")).status, 404, "one that it does read stays");
  const font = await get("/fonts/manrope-latin.woff2"); assert.equal(font.status, 200); assert.match(font.headers.get("cache-control"), /max-age=2592000/);
  assert.equal((await get("/fonts/manrope.css")).headers.get("cache-control"), "no-cache", "the style sheet may change");
  const post = (path, body) => fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const sent = await post("/api/public/enquiries", request({ apartment_id: list.apartments[0].id, pax: 1 }));
  assert.equal(sent.status, 200); assert.deepEqual(await sent.json(), { ok: true });
  // a body that is not JSON is refused, and a route that fails does not take the server down
  const broken = await post("/api/public/enquiries", "{not json");
  assert.equal(broken.status, 400); assert.equal(typeof (await broken.json()).error, "string");
  // (a password that is not a string makes the registration route throw)
  const failing = await post("/api/auth/register", { name: "x", email: "throws@example.test", password: { length: 9 } });
  assert.equal(failing.status, 500); assert.equal(typeof (await failing.json()).error, "string");
  assert.equal((await get("/api/health")).status, 200, "still running:\n" + log);
  // while the list cannot be read: the start page comes without it, and an apartment's address says "later", not "this is the start page"
  const { DatabaseSync } = await import("node:sqlite"), other = new DatabaseSync(dbFile);
  other.exec("ALTER TABLE apartments RENAME TO apartments_away");
  const bare = await get("/"), later = await get(links[0][1]);
  other.exec("ALTER TABLE apartments_away RENAME TO apartments"); other.close();
  assert.equal(bare.status, 200); assert.ok(!(await bare.text()).includes('id="aptsData"')); assert.equal(later.status, 503);
  assert.equal((await get(links[0][1])).status, 200, "and it is back");
  // the start page is written for every visit: one visitor cannot ask for it without end
  let refused = null;
  for (let i = 0; i < 300 && !refused; i++) { const r = await get("/"); await r.arrayBuffer(); if (r.status === 429) refused = r; }
  assert.ok(refused && +refused.headers.get("retry-after") > 0);
  assert.equal(child.exitCode, null);
});
