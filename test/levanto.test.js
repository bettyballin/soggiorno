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
for (const k of ["SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "ADMIN_EMAIL", "AI_PROVIDER"]) process.env[k] = "";
for (const ext of ["", "-wal", "-shm"]) fs.rmSync(process.env.DB_PATH + ext, { force: true });

const { db } = await import("../src/db.js");
const { cfg, mocks } = await import("../src/config.js");
const L = await import("../src/listing.js");
const { LEVANTO_APARTMENTS, LEVANTO_TAX } = await import("../src/levantoDemo.js");
const { seedLevanto, seedIfEmpty, updateLevantoSamples } = await import("../src/seed.js");
const { purgeEnquiries, purgeOutbox, ENQUIRY_RETENTION_DAYS, OUTBOX_RETENTION_DAYS, reportLimitHours, openDeadlines, clockTime, zonedTime } = await import("../src/jobs/scheduler.js");
const { rulesOf } = await import("../src/tax.js");
const { default: site, perVisitor, DAILY_CAP, DAILY_PER_VISITOR } = await import("../src/routes/public.js");
const { default: owner } = await import("../src/routes/owner.js");
const { default: auth } = await import("../src/routes/auth.js");
const { pageLang, renderStartPage, startPage } = await import("../src/startPage.js");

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

test("publicApartment gives out nothing private", () => {
  const row = {
    id: 7, owner_id: 3, owner_email: "host@example.test", type: "ST", name: "Casa Prova", city: "Levanto", address: "Via Segreta 12",
    access_notes: "Key box code 4711", ical_urls: "https://calendar.example/secret.ics", comune_portal_id: 2, photo: "/photos/abc123.jpg",
    checkin: "15:00", checkout: "10:00", cin: "IT011017C2ABCDEFGH", cir: "011017-LT-0001", tax_rules: JSON.stringify({ rate: 1.5, exempt_under_age: 14, max_nights: 3 }),
    listed: 1, listing: JSON.stringify({ area: "centre", sleeps: 4, features: ["wifi"], desc: { en: "Nice." }, secret: "no" }),
  };
  const p = L.publicApartment(row);
  const allowed = ["id", "name", "photo", "checkin", "checkout", "cin", "cir", "area", "sleeps", "bedrooms", "bathrooms", "sqm", "beach_min", "station_min", "price_from", "features", "desc", "tax", "sample"];
  for (const k of Object.keys(p)) assert.ok(allowed.includes(k), "unexpected public field " + k);
  const json = JSON.stringify(p);
  for (const secret of ["Via Segreta", "4711", "calendar.example", "host@example.test", "owner"]) assert.ok(!json.includes(secret), secret + " leaked");
  assert.deepEqual(p.tax, { rate: 1.5, seasons: [], exempt_under_age: 14, max_nights: 3 });
  assert.equal(p.photo, "/photos/abc123.jpg");
  assert.equal("sample" in p, false);
  assert.equal(L.publicApartment({ ...row, sample: 1 }).sample, true);
  for (const bad of ["https://evil.example/x.png", "//evil.example/x.png", "/photos/../../etc/passwd", "javascript:alert(1)", "/uploads/x.jpg", 5])
    assert.equal(L.publicApartment({ ...row, photo: bad }).photo, null, String(bad));
  assert.equal(L.publicApartment({ ...row, photo: "/img/levanto/apts/napoleone.webp" }).photo, "/img/levanto/apts/napoleone.webp");
  // whatever the row holds, what the visitors download is bounded
  const wild = L.publicApartment({ ...row, name: "N".repeat(300), checkin: "15:00 <b>", cin: "C".repeat(90),
    tax_rules: JSON.stringify({ rate: 1e9, exempt_under_age: "x", max_nights: -3, seasons: [{ from: "06-01", to: "09-30", rate: 2 }, { from: "<script>", to: "x", rate: 9 }, null, "s"] }) });
  assert.equal(wild.name.length, 80); assert.equal(wild.checkin.length, 5); assert.equal(wild.cin.length, 40);
  assert.deepEqual(wild.tax, { rate: 100, seasons: [{ from: "06-01", to: "09-30", rate: 2 }], exempt_under_age: 0, max_nights: 0 });
  // a tax rule that is not a JSON object counts as no rule
  for (const broken of ["null", "[1]", '"text"', "{oops", "7"]) assert.equal(L.publicApartment({ ...row, tax_rules: broken }).tax.rate, 1.5, broken);
});

test("an apartment is shown only when it is short-term, in Levanto and has a CIN", () => {
  const a = { type: "ST", city: "Levanto", cin: "IT011017C2ABCDEFGH" };
  assert.equal(L.notShownBecause(a), null);
  assert.equal(L.notShownBecause({ ...a, city: " LEVANTO " }), null);
  assert.equal(L.notShownBecause({ ...a, type: "LT" }), "type");
  assert.equal(L.notShownBecause({ ...a, city: "Bonassola" }), "town");
  for (const cin of ["", "   ", null, undefined, "\n"]) assert.equal(L.notShownBecause({ ...a, cin }), "cin", JSON.stringify(cin));
  for (const why of ["type", "host", "town", "cin"]) assert.ok(L.NOT_SHOWN_TEXT[why].length > 20);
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
app.use("/api/owner", (req, _res, next) => { req.session = { ownerId: Number(req.get("x-test-owner")) || null }; next(); }, owner);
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

test("sample data: six Levanto apartments with the town's tourist-tax rule", () => {
  assert.equal(seeded, 6); assert.equal(LEVANTO_APARTMENTS.length, 6);
  assert.deepEqual(LEVANTO_TAX, { rate: 1.5, exempt_under_age: 14, max_nights: 3, seasons: [] });
  const names = new Set();
  for (const a of LEVANTO_APARTMENTS) {
    names.add(a.name);
    assert.deepEqual(L.cleanListing(a.listing), a.listing, a.name + ": listing loses something when cleaned");
    assert.deepEqual(Object.keys(a.listing.desc).sort(), [...L.LANGS].sort(), a.name + ": description in every language");
    for (const l of L.LANGS) assert.ok(a.listing.desc[l].length <= L.DESC_MAX && a.listing.desc[l].length > 80, `${a.name}/${l}: description length`);
    assert.ok(fs.existsSync("public" + a.photo), a.name + ": picture " + a.photo);
    assert.match(a.cin, /DEMO/, a.name + ": the CIN must be recognisable as a placeholder");
    assert.match(a.address, /example/i, a.name + ": the address must be recognisable as an example");
  }
  assert.equal(names.size, 6);
  const rows = db.prepare("SELECT * FROM apartments WHERE owner_id=?").all(demoId);
  assert.equal(rows.length, 6);
  for (const r of rows) { assert.equal(r.listed, 1); assert.equal(r.city, L.TOWN); assert.deepEqual(JSON.parse(r.tax_rules), LEVANTO_TAX); }
  assert.equal(db.prepare("SELECT COUNT(*) c FROM enquiries e JOIN apartments a ON a.id=e.apartment_id WHERE a.owner_id=? AND e.status='new'").get(demoId).c, 1);
});

test("GET /api/public/apartments lists what hosts switched on: in Levanto, short-term, with a CIN", async () => {
  const r = await call("GET", "/api/public/apartments");
  assert.equal(r.status, 200); assert.equal(r.body.town, "Levanto"); assert.equal(r.body.sample_requests, true);
  assert.match(r.headers.get("cache-control"), /max-age=60/);
  const ids = r.body.apartments.map(a => a.id);
  assert.ok(ids.includes(realId) && ids.includes(otherApt));
  for (const id of [hiddenId, elsewhereId, longTermId, noCinId]) assert.ok(!ids.includes(id), "apartment " + id + " must not be public");
  assert.equal(r.body.apartments.length, 8);
  assert.equal(r.body.apartments.filter(a => a.sample).length, 6, "the demo account's apartments are marked as examples");
  const real = r.body.apartments.find(a => a.id === realId);
  assert.equal("sample" in real, false); assert.equal(real.sleeps, 3); assert.equal(real.desc.en, "A real flat.");
  const json = JSON.stringify(r.body);
  for (const secret of ["Via Segreta", "4711", "example address", "host@example.test", "access_notes", "owner_id", "Wi-Fi code"]) assert.ok(!json.includes(secret), secret + " leaked");
  const sample = r.body.apartments.find(a => a.sample);
  assert.deepEqual(sample.tax, { rate: 1.5, seasons: [], exempt_under_age: 14, max_nights: 3 });
  assert.ok(r.body.apartments.every(a => a.cin), "every apartment on the page states its CIN");
});

test("one stored value that cannot be read never hides the list", async () => {
  db.prepare("UPDATE apartments SET tax_rules='null', listing='{not json' WHERE id=?").run(otherApt);
  try {
    const r = await call("GET", "/api/public/apartments");
    assert.equal(r.status, 200); assert.equal(r.body.apartments.length, 8);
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
  seedIfEmpty(); assert.equal(count(), 6);
  seedIfEmpty(); assert.equal(count(), 6, "not added a second time");
  db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId);
  seedIfEmpty(); assert.equal(count(), 0, "samples the host deleted stay deleted");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=?").get(hostId).c, 5, "other hosts are left alone");
});

test("the five invented samples of earlier versions become the hosts' apartments once, leaving what the host changed", () => {
  const rows = () => db.prepare("SELECT id, name, photo, cin, listing FROM apartments WHERE owner_id=? ORDER BY id").all(demoId);
  const old = ["Il Poggiolo", "Persiane Verdi", "Casa Gattafin", "Le Fasce", "Onda Lunga"];
  const O = db.prepare("INSERT INTO apartments (owner_id,type,name,city,cin,listed,listing,photo) VALUES (?,'ST',?,'Levanto',?,1,'{}','/img/levanto/apt-old.svg')");
  db.prepare("DELETE FROM meta WHERE key='levanto-demo-2'").run(); // a database of 0.4.4: the first samples, not the second
  const ids = old.map((n, i) => Number(O.run(demoId, n, `IT011017C2DEMO000${i + 1}`).lastInsertRowid));
  db.prepare("UPDATE apartments SET name='Casa di Anna' WHERE id=?").run(ids[1]); // renamed by the host
  db.prepare("DELETE FROM apartments WHERE id=?").run(ids[4]); // deleted by the host
  try {
    seedIfEmpty();
    const after = rows();
    assert.deepEqual(after.map(r => r.name), ["Napoleone", "Casa di Anna", "Cicerone", "Luigi XIV", "Churchill"].sort((a, b) => after.find(r => r.name === a).id - after.find(r => r.name === b).id));
    const byName = Object.fromEntries(after.map(r => [r.name, r]));
    assert.equal(byName.Napoleone.id, ids[0], "changed in place: its bookings and requests stay");
    assert.equal(byName["Luigi XIV"].id, ids[2]); assert.equal(byName.Cicerone.id, ids[3]);
    assert.equal(byName["Casa di Anna"].photo, "/img/levanto/apt-old.svg", "what the host renamed is left alone");
    assert.ok(!after.some(r => r.name === "Charlot"), "the sample the host deleted stays deleted");
    assert.equal(byName.Churchill.cin, "IT011017C2DEMO0006", "the sixth is added");
    assert.deepEqual(JSON.parse(byName.Napoleone.listing), L.cleanListing(LEVANTO_APARTMENTS[0].listing));
    assert.ok(db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-2'").get());
    updateLevantoSamples(); seedIfEmpty();
    assert.deepEqual(rows(), after, "only once");
  } finally { db.prepare("DELETE FROM apartments WHERE owner_id=?").run(demoId); }
});

/* ---------- the page and its texts ---------- */

const html = fs.readFileSync("public/levanto.html", "utf8"), PAGE = html;
const script = fs.readFileSync("public/levanto.js", "utf8");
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

test("texts: all four languages have the same keys, with matching placeholders", () => {
  assert.deepEqual(Object.keys(T).sort(), ["de", "en", "fr", "it"]);
  const keys = Object.keys(T.en);
  assert.ok(keys.length > 200);
  const slots = s => (s.match(/\{\w+\}/g) || []).sort().join(" ");
  for (const l of ["it", "de", "fr"]) {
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
    const list = plain(s).replace(/(\d)[., ](\d{3})(?!\d)/g, "$1$2").replace(/(\d),(\d)/g, "$1.$2").match(/\d+(?:\.\d+)?/g) || [];
    for (const w of worded[k] || []) { const i = list.indexOf(w); if (i >= 0) list.splice(i, 1); }
    return list.map(Number).sort((a, b) => a - b).join(" ");
  };
  for (const k of Object.keys(T.en)) for (const l of ["it", "de", "fr"]) assert.equal(figures(T[l][k], k), figures(T.en[k], k), `${l}.${k}: figures differ from English`);
});

test("page: every text key exists, and the English written into the page is the English of the dictionary", () => {
  const { out, problems } = fallbackTexts();
  assert.deepEqual(problems, []);
  assert.ok(out.size > 150);
  for (const [k, text] of out) {
    assert.ok(k in T.en, `the page uses "${k}", which the dictionary does not have`);
    assert.equal(text, plain(T.en[k]), `"${k}": page text and dictionary differ`);
  }
  // the head carries the same English as the dictionary (search engines and link previews read it without the script)
  const head = html.slice(0, html.indexOf("</head>"));
  const attr = re => plain(unescape((re.exec(head) || [])[1] || ""));
  assert.equal(attr(/<title>([^<]*)<\/title>/), plain(T.en.title));
  assert.equal(attr(/<meta name="description" content="([^"]*)">/), plain(T.en.meta_desc));
  assert.equal(attr(/<meta property="og:title" content="([^"]*)">/), plain(T.en.title));
  assert.equal(attr(/<meta property="og:description" content="([^"]*)">/), plain(T.en.meta_desc));
});

test("the server sends the page in the visitor's language", () => {
  assert.equal(pageLang("de", "fr-FR,fr;q=0.9"), "de", "the address wins");
  assert.equal(pageLang("xx", "fr-FR,fr;q=0.9,en;q=0.8"), "fr");
  assert.equal(pageLang(undefined, "sv-SE,sv;q=0.9,de-CH;q=0.8,en;q=0.7"), "de", "first language of the browser that the page has");
  assert.equal(pageLang(undefined, "en;q=0.5, it;q=0.9"), "it", "by weight");
  assert.equal(pageLang(undefined, "it;q=0, fr"), "fr");
  assert.equal(pageLang(["de", "fr"], "*"), "en");
  assert.equal(pageLang({ toString: "x" }, "de"), "de", "?lang[toString]=x arrives as an object: no language, and no error");
  assert.equal(pageLang(undefined, undefined), "en");
  // the language chosen here before (cookie) comes after the address and before the browser's
  assert.equal(pageLang(undefined, "fr-FR,fr;q=0.9", "de"), "de");
  assert.equal(pageLang("it", "fr-FR,fr;q=0.9", "de"), "it");
  assert.equal(pageLang("xx", "fr", "zz"), "fr");
  assert.equal(pageLang(undefined, undefined, "__proto__"), "en");

  for (const lang of ["en", "it", "de", "fr"]) {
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
    for (const l of ["en", "it", "de", "fr"]) assert.ok(head.includes(`<link rel="alternate" hreflang="${l}" href="https://example.test/?lang=${l}">`));
    assert.ok(head.includes('<link rel="alternate" hreflang="x-default" href="https://example.test/">'));
    assert.ok(head.includes('<meta property="og:image" content="https://example.test/img/levanto/share.jpg">'));
    // the language switch is a row of links that work without the script; the current one is marked
    const switcher = /<div class="seg langs"[^>]*>([\s\S]*?)<\/div>/.exec(page)[1];
    for (const l of ["en", "it", "de", "fr"]) assert.ok(switcher.includes(`<a href="/?lang=${l}" data-lang="${l}" lang="${l}" hreflang="${l}"`), "language link " + l);
    assert.deepEqual([...switcher.matchAll(/data-lang="(\w+)"[^>]*aria-current="true"/g)].map(m => m[1]), [lang]);
    assert.equal(page.split(`href="/legal/privacy-guest.html?lang=${lang}"`).length - 1, 2, "both links to the privacy notice carry the language");
    assert.ok(!page.includes('href="/legal/privacy-guest.html"'));
    // everything after the head keeps its structure: same tags in the same order
    const tags = s => s.slice(s.indexOf("<body")).match(/<\/?[a-z0-9]+/g).join(" ");
    assert.equal(tags(page), tags(html));
  }
  assert.ok(fs.existsSync("public/img/levanto/share.jpg"), "the picture for link previews");

  // characters that mean something in HTML arrive as text
  const odd = renderStartPage(html, { en: { ...T.en, hero_tag: 'A <b> & "c" $1', hero_alt: 'x" onload="y' } }, "en", "http://h");
  assert.ok(odd.includes('data-i18n="hero_tag">A &lt;b&gt; &amp; &quot;c&quot; $1</span>'));
  assert.ok(odd.includes('alt="x&quot; onload=&quot;y"'));
  // an unknown language falls back to English, and the files on disk render too
  assert.ok(renderStartPage(html, T, "xx", "http://h").includes(`<title>${T.en.title}</title>`));
  assert.ok(startPage("de", "http://h").includes(`<title>${T.de.title}</title>`));
});

test("script: every text key it asks for exists, and no dictionary key is left unused", () => {
  const used = new Set(fallbackTexts().out.keys());
  for (const m of script.matchAll(/\bt\(\s*"([a-z0-9_]+)"\s*[,)]/g)) used.add(m[1]);
  for (const m of script.matchAll(/\bt\([^"()`]*\?\s*"([a-z0-9_]+)"\s*:\s*"([a-z0-9_]+)"\s*[,)]/g)) { used.add(m[1]); used.add(m[2]); }
  for (const m of script.matchAll(/\btn\(\s*"([a-z0-9_]+)"/g)) { used.add(m[1] + "_one"); used.add(m[1] + "_other"); }
  // families built from a prefix: areas, features and the error codes of the request form
  for (const a of L.AREAS) used.add("area_" + a);
  for (const f of L.FEATURES) used.add("f_" + f);
  for (const e of ["name", "email", "dates", "past", "order", "too_long", "pax", "consent", "apartment", "slow", "limit", "busy", "network", "generic"]) {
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
  for (const m of html.matchAll(/href="#([a-z][\w-]*)"/g)) if (!m[1].startsWith("i-")) assert.ok(ids.has(m[1]), "link to #" + m[1] + " has no target");
  for (const m of script.matchAll(/\$\("([\w-]+)"\)/g)) assert.ok(ids.has(m[1]), `the script looks for #${m[1]}, which the page does not have`);
  for (const lang of L.LANGS) assert.ok(html.includes(`<a href="/?lang=${lang}" data-lang="${lang}"`), "language link " + lang);
  // the page is sent with a content-security policy that allows no inline script or style (src/server.js)
  assert.ok(!/<[^>]+\sstyle=|<style|<[^>]+\son[a-z]+=|<script(?![^>]*\ssrc=)/i.test(html), "no inline style, script or event handler in the page");
  assert.ok(!/style="|\son[a-z]+="|setAttribute\("style"|cssText/.test(script), "none written by the script either");
  for (const f of ["/levanto.css", "/levanto.js", "/levanto-i18n.js", "/img/levanto/hero.webp"]) { assert.ok(html.includes(f), f + " is not referenced"); assert.ok(fs.existsSync("public" + f), f + " is missing"); }
});

test("the pictures of the gallery are there, stay light, load nothing from elsewhere and are described in every language", () => {
  // any number of pictures, drawn or photographed (SVG, JPEG, PNG or WebP), so that they can be replaced: README, "Pictures"
  const figures = html.match(/<figure class="poster">/g) || [];
  const pictures = [...html.matchAll(/<img src="(\/img\/levanto\/art\/[\w.-]+\.(svg|jpe?g|png|webp))"[^>]*\sdata-i18n-attr="alt:(art(\d+)_alt)"/g)];
  assert.ok(pictures.length >= 1 && pictures.length === figures.length, "every picture of the gallery has a file of a known type and a description");
  assert.equal(new Set(pictures.map(p => p[1])).size, pictures.length, "different pictures");
  for (const [, src, type, key, n] of pictures) {
    assert.ok(fs.existsSync("public" + src), src + " is missing");
    const data = fs.readFileSync("public" + src);
    assert.ok(data.length <= 500 * 1024, src + " is larger than 500 KB: make it smaller, so that the page stays fast on a phone");
    if (type === "svg") {
      const svg = data.toString("utf8");
      assert.match(svg, /^(?:<\?xml[^>]*\?>\s*)?<svg\b[^>]*\sviewBox="/, src + " has a viewBox, so that it scales with the page");
      // opened on its own, an SVG runs in the site's own origin: no scripts, and nothing loaded from other sites
      assert.ok(!/<script|<foreignObject|\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?:https?:|\/\/)|url\(\s*["']?(?:https?:|\/\/)|@import/i.test(svg), src + " draws everything itself");
    }
    for (const l of ["en", "it", "de", "fr"]) assert.ok(T[l][key] && T[l][key].trim().length > 3, `${l}.${key}`);
  }
  // the pictures speak for themselves: no captions and no other words in the section, only its name for screen readers
  const section = html.slice(html.indexOf('<section class="art" id="pictures"'), html.indexOf("</section>", html.indexOf('id="pictures"')));
  assert.ok(section.length > 0 && !/<figcaption|<p\b/.test(section), "the gallery has no captions");
  assert.deepEqual([...section.matchAll(/data-i18n="([^"]+)"/g)].map(m => m[1]), ["art_eyebrow"]);
  assert.match(section, /<h2 class="sr-only" id="art-h" data-i18n="art_eyebrow">/);
});

test("cards: every feature an apartment can have is shown by a symbol of its own", () => {
  const map = JSON.parse(/const FEATURE_ICON = (\{[^}]+\});/.exec(script)[1]);
  const symbols = new Set([...html.matchAll(/<symbol id="i-([a-z0-9-]+)"/g)].map(m => m[1]));
  assert.deepEqual(Object.keys(map).sort(), [...L.FEATURES].sort(), "a symbol for each feature, and none for a feature that does not exist");
  for (const [f, i] of Object.entries(map)) assert.ok(symbols.has(i), `${f}: the page has no symbol i-${i}`);
  assert.equal(new Set(Object.values(map)).size, Object.keys(map).length, "no two features share a symbol");
});

test("the static copy for GitHub Pages: the page in four languages and the samples as a file, nothing that needs the server", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "levanto-pages-")), out = path.join(tmp, "site");
  const build = (...extra) => spawnSync(process.execPath, ["scripts/build-pages.js", "--base", "https://example.test/site/", ...extra], { encoding: "utf8" });
  try {
    const r = build("--out", out);
    assert.equal(r.status, 0, r.stderr);
    const read = rel => fs.readFileSync(path.join(out, rel), "utf8");
    for (const l of L.LANGS) {
      const page = read(`${l}/index.html`);
      assert.ok(page.startsWith(`<!doctype html>\n<html lang="${l}" data-static="/site/">`), l);
      assert.ok(page.includes(`<title>${T[l].title.replace(/&/g, "&amp;")}</title>`), l + ": written in its language");
      assert.ok(page.includes(`<link rel="canonical" href="https://example.test/site/${l}/">`), l);
      for (const m of L.LANGS) assert.ok(page.includes(`<a href="/site/${m}/" data-lang="${m}"`), `${l}: link to ${m}`);
      for (const m of page.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) assert.ok(m[1].startsWith("/site/"), `${l}: ${m[1]} is outside the site`);
      assert.ok(!/fonts\.googleapis|fonts\.gstatic|\/api\/|\/host"|\/tenant-login"/.test(page), l + ": no fonts from elsewhere, no API, no host app");
      assert.ok(page.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'self';`), l + ": a policy instead of the server's header");
      assert.ok(page.includes('data-i18n="static_note">') && !page.includes('data-i18n="static_note" hidden'), l + ": says that it is a copy");
    }
    assert.ok(read("index.html").startsWith('<!doctype html>\n<html lang="en" data-static="/site/" data-static-root>'), "the site's own address");
    const list = JSON.parse(read("apartments.json"));
    assert.equal(list.sample_requests, false);
    assert.equal(list.apartments.length, 6);
    for (const a of list.apartments) {
      assert.ok(a.sample && a.cin, a.name);
      assert.ok(a.photo.startsWith("/site/img/levanto/") && fs.existsSync(path.join(out, a.photo.slice("/site/".length))), a.photo);
      for (const k of ["address", "access_notes", "ical_url", "owner_email"]) assert.ok(!(k in a), `${a.name}: ${k} must not be published`);
    }
    // the page's own files and nothing else: no source code, tests, records or data
    const files = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(path.relative(out, p).split(path.sep).join("/")); } };
    walk(out);
    assert.deepEqual(files.filter(f => !/^(index\.html|(it|en|de|fr)\/index\.html|apartments\.json|app\.css|levanto\.css|levanto\.js|levanto-i18n\.js|img\/levanto\/[\w/.-]+\.(svg|png|jpe?g|webp)|legal\/privacy-guest\.html|\.nojekyll)$/.test(f)), []);
    assert.ok(!/fonts\.googleapis/.test(read("legal/privacy-guest.html")));

    // with the address of the app, the links to the host app lead there
    const withApp = build("--out", path.join(tmp, "with-app"), "--app", "https://app.example.test/");
    assert.equal(withApp.status, 0, withApp.stderr);
    const de = fs.readFileSync(path.join(tmp, "with-app", "de", "index.html"), "utf8");
    assert.ok(de.includes('href="https://app.example.test/host"') && de.includes('href="https://app.example.test/tenant-login"'));
    // a folder with other files in it is never emptied
    const refused = build("--out", "test");
    assert.notEqual(refused.status, 0);
    assert.ok(fs.existsSync("test/levanto.test.js"));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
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
  const german = { "Accept-Language": "de-DE,de;q=0.9,en;q=0.8" };

  // the language: the address, then the earlier choice (cookie), then the browser, then English
  for (const [path, headers, lang] of [
    ["/", german, "de"], ["/?lang=fr", german, "fr"], ["/?lang=xx", german, "de"], ["/", {}, "en"],
    ["/", { ...german, Cookie: "sg=abc; sg_lang=it" }, "it"], ["/", { ...german, Cookie: "sg_lang=zz" }, "de"], ["/?lang=en", { ...german, Cookie: "sg_lang=it" }, "en"],
  ]) {
    const r = await get(path, headers), page = await r.text(), what = `${path} ${JSON.stringify(headers)}`;
    assert.equal(r.status, 200, what); assert.match(r.headers.get("content-type"), /^text\/html/);
    assert.equal(r.headers.get("content-language"), lang, what);
    assert.ok(page.includes(`<html lang="${lang}"`), what);
    assert.ok(page.includes(`<title>${T[lang].title}</title>`), what);
    assert.ok(page.includes(`<link rel="canonical" href="http://localhost:${port}/?lang=${lang}">`), what);
    assert.ok(page.includes(`<meta property="og:image" content="http://localhost:${port}/img/levanto/share.jpg">`), what);
  }
  const r = await get("/", german);
  assert.match(r.headers.get("vary"), /Accept-Language/); assert.match(r.headers.get("vary"), /Cookie/);
  assert.equal(r.headers.get("cache-control"), "no-cache");
  const csp = r.headers.get("content-security-policy");
  for (const part of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) assert.ok(csp.split("; ").includes(part), part);
  assert.ok(!csp.includes("unsafe"), "no unsafe-inline, no unsafe-eval");
  assert.equal(r.headers.get("x-frame-options"), "DENY"); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-powered-by"), null);

  // one address for the page; the host app has moved to /host
  for (const [from, to] of [["/levanto", "/"], ["/levanto.html", "/"], ["/levanto?lang=de", "/?lang=de"]]) {
    const moved = await get(from); assert.equal(moved.status, 302, from); assert.equal(moved.headers.get("location"), to, from);
  }
  const host = await get("/host"); assert.equal(host.status, 200); assert.ok((await host.text()).includes("/owner.js"));
  for (const [file, type] of [["/levanto.js", /javascript/], ["/levanto-i18n.js", /javascript/], ["/levanto.css", /css/], ["/img/levanto/share.jpg", /image\/jpeg/], ["/img/levanto/hero.webp", /image\/webp/], [html.match(/<img src="(\/img\/levanto\/art\/[^"]+)"/)[1], /^image\//], ["/legal/privacy-guest.html", /html/]]) {
    const f = await get(file); assert.equal(f.status, 200, file); assert.match(f.headers.get("content-type"), type, file);
  }

  // a fresh installation shows the six sample apartments; on a local address requests to them are passed on
  const list = await (await get("/api/public/apartments")).json();
  assert.equal(list.apartments.length, 6); assert.ok(list.apartments.every(a => a.sample && a.cin)); assert.equal(list.sample_requests, true);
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
  assert.equal(child.exitCode, null);
});
