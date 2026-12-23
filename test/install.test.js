/**
 * A public installation: the demo account, whose password everybody knows, cannot log in; registration can be closed;
 * and the hosts take the sample apartments over into an account of their own (src/adopt.js).
 * Runs on its own database with mock e-mail, as an installation at a public address.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import express from "express";
import cookieSession from "cookie-session";

process.env.DB_PATH = "./data/test-install.db";
process.env.UPLOAD_DIR = "./data/test-install-uploads";
process.env.BASE_URL = "https://stay.example.test";
for (const k of ["DEMO_LOGIN", "DEMO_REQUESTS", "REGISTRATION", "LISTING_HOSTS", "SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "ADMIN_EMAIL", "AI_PROVIDER"]) process.env[k] = "";
for (const ext of ["", "-wal", "-shm"]) fs.rmSync(process.env.DB_PATH + ext, { force: true });
fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });

const { db } = await import("../src/db.js");
const { cfg, mocks } = await import("../src/config.js");
const L = await import("../src/listing.js");
const { LEVANTO_APARTMENTS } = await import("../src/levantoDemo.js");
const { seedIfEmpty, updateLevantoSamples, addLevantoBooking, addLevantoPlaces } = await import("../src/seed.js");
const { adoptSamples, hostsAccount, hostAccounts } = await import("../src/adopt.js");
const { sendMail, sendSms } = await import("../src/integrations/email.js");
const { runReminders } = await import("../src/jobs/reminders.js");
const { payOnline } = await import("../src/integrations/stripe.js");
const U = await import("../src/uploads.js");
const { default: pay } = await import("../src/routes/pay.js");
const { default: guest } = await import("../src/routes/guest.js");
const { default: site } = await import("../src/routes/public.js");
const { default: owner } = await import("../src/routes/owner.js");
const { default: auth, demoLocked } = await import("../src/routes/auth.js");

assert.equal(mocks.email, true, "tests must run with mock e-mail");
seedIfEmpty(); // a new installation: the demo account with its samples
const demo = db.prepare("SELECT * FROM owners WHERE email=?").get(L.SAMPLE_OWNER);
const NAMES = LEVANTO_APARTMENTS.map(a => a.name);
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(cookieSession({ name: "sg", secret: "test-secret", maxAge: 864e5, sameSite: "lax", httpOnly: true }));
app.use("/api/auth", auth);
app.use("/api/owner", owner);
app.use("/api/public", site);
app.use("/api/pay", pay);
app.use("/api/guest", guest);
const server = app.listen(0);
await new Promise(resolve => server.once("listening", resolve));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
let visitor = 0;
/** A browser of its own: it keeps the cookies the app sets, and drops the ones the app clears. */
const browser = () => {
  const jar = new Map(), ip = `10.9.${Math.floor(++visitor / 250)}.${visitor % 250 + 1}`;
  const call = async (method, url, body) => {
    const r = await fetch(base + url, {
      method, body: body == null ? undefined : JSON.stringify(body),
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}) },
    });
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(";"), i = pair.indexOf("="), k = pair.slice(0, i), v = pair.slice(i + 1); if (v) jar.set(k, v); else jar.delete(k); }
    return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
  };
  call.signedIn = () => jar.has("sg");
  return call;
};
/** Runs `fn` with settings changed, and puts them back whatever happens. */
const withCfg = async (patch, fn) => { const old = Object.fromEntries(Object.keys(patch).map(k => [k, cfg[k]])); Object.assign(cfg, patch); try { return await fn(); } finally { Object.assign(cfg, old); } };

test("the defaults: the demo account logs in on this computer only, registration is open until it is closed", () => {
  assert.equal(cfg.demoLogin, false, "this test's BASE_URL is a public address");
  assert.equal(cfg.registration, true);
  const read = env => {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", "const { cfg } = await import('./src/config.js'); console.log(JSON.stringify([cfg.demoLogin, cfg.demoRequests, cfg.registration]))"],
      { env: { ...process.env, DEMO_LOGIN: "", DEMO_REQUESTS: "", REGISTRATION: "", ...env }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split("\n").pop());
  };
  assert.deepEqual(read({ BASE_URL: "http://localhost:3000" }), [true, true, true]);
  assert.deepEqual(read({ BASE_URL: "http://127.0.0.1:3100/" }), [true, true, true]);
  assert.deepEqual(read({ BASE_URL: "https://stay.example.org" }), [false, false, true]);
  assert.deepEqual(read({ BASE_URL: "https://localhost.example.org" }), [false, false, true], "a name that only starts like this computer's");
  assert.deepEqual(read({ BASE_URL: "https://stay.example.org", DEMO_LOGIN: "true" }), [true, false, true]);
  assert.deepEqual(read({ BASE_URL: "http://localhost:3000", DEMO_LOGIN: "false" }), [false, true, true]);
  assert.deepEqual(read({ BASE_URL: "http://localhost:3000", REGISTRATION: "closed" }), [true, true, false]);
  assert.deepEqual(read({ BASE_URL: "http://localhost:3000", REGISTRATION: "Closed" }), [true, true, false]);
  assert.deepEqual(read({ BASE_URL: "http://localhost:3000", REGISTRATION: "open" }), [true, true, true]);
  // every way of saying "no" closes it: a switch that guards a door must not stay open over a word
  for (const no of ["false", "off", "no", "0", "CLOSED"]) assert.deepEqual(read({ BASE_URL: "https://stay.example.org", REGISTRATION: no }), [false, false, false], no);
  assert.equal(cfg.local, false);
});

test("a public address with the example secret: the server refuses to start", () => {
  const start = env => spawnSync(process.execPath, ["src/server.js"], { env: { ...process.env, DB_PATH: "./data/test-install-refused.db", PORT: "0", ...env }, encoding: "utf8", timeout: 20000 });
  for (const secret of ["", "change-me-to-a-long-random-string"]) {
    const r = start({ BASE_URL: "https://stay.example.org", APP_SECRET: secret });
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /APP_SECRET is not set, or is the example value/);
  }
  for (const ext of ["", "-wal", "-shm"]) fs.rmSync("./data/test-install-refused.db" + ext, { force: true });
});

test("on a public address nobody gets into the demo account: no login, no old session, no password reset", async () => {
  assert.equal(demoLocked(demo), true); assert.equal(demoLocked(null), false); assert.equal(demoLocked({ email: "anna@example.org" }), false);
  const b = browser();
  const refused = await b("POST", "/api/auth/login", { email: L.SAMPLE_OWNER, password: "demo1234" });
  assert.equal(refused.status, 403); assert.match(refused.body.error, /demo account is switched off/);
  assert.equal(b.signedIn(), false);
  assert.equal((await b("POST", "/api/auth/login", { email: " Demo@Soggiorno.Test ", password: "demo1234" })).status, 403, "the same account in another spelling");
  assert.deepEqual((await b("GET", "/api/auth/me")).body, { owner: null, demo: false, register: true });
  assert.equal((await b("GET", "/api/owner/dashboard")).status, 401);

  // a session that was made while the account could still log in (or a cookie copied from such a time)
  const old = browser();
  await withCfg({ demoLogin: true }, async () => {
    assert.equal((await old("POST", "/api/auth/login", { email: L.SAMPLE_OWNER, password: "demo1234" })).status, 200);
    assert.equal((await old("GET", "/api/owner/dashboard")).status, 200);
    assert.deepEqual((await old("GET", "/api/auth/me")).body, { owner: { id: demo.id, name: demo.name, email: demo.email, lang: demo.lang ?? null }, demo: true, register: true });
  });
  assert.equal(old.signedIn(), true);
  assert.equal((await old("GET", "/api/owner/dashboard")).status, 401, "the old session opens nothing");
  assert.equal(old.signedIn(), false, "and is thrown away");
  const again = browser();
  await withCfg({ demoLogin: true }, () => again("POST", "/api/auth/login", { email: L.SAMPLE_OWNER, password: "demo1234" }));
  assert.equal((await again("POST", "/api/auth/change-password", { current: "demo1234", password: "a-new-password" })).status, 401);
  assert.equal(db.prepare("SELECT password_hash FROM owners WHERE id=?").get(demo.id).password_hash, demo.password_hash, "its password is not changed");
  const third = browser();
  await withCfg({ demoLogin: true }, () => third("POST", "/api/auth/login", { email: L.SAMPLE_OWNER, password: "demo1234" }));
  assert.equal((await third("GET", "/api/auth/me")).body.owner, null);
  assert.equal(third.signedIn(), false);

  // no way in through the password reset either
  const mails = () => db.prepare("SELECT COUNT(*) c FROM outbox").get().c, before = mails();
  assert.deepEqual((await b("POST", "/api/auth/forgot", { email: L.SAMPLE_OWNER })).body, { ok: true }, "the answer is the same for every address");
  assert.equal(db.prepare("SELECT reset_token FROM owners WHERE id=?").get(demo.id).reset_token, null);
  assert.equal(mails(), before);
  db.prepare("UPDATE owners SET reset_token='left-over-token', reset_expires=? WHERE id=?").run(new Date(Date.now() + 3600e3).toISOString(), demo.id);
  const reset = await b("POST", "/api/auth/reset", { token: "left-over-token", password: "a-new-password" });
  assert.equal(reset.status, 400); assert.equal(b.signedIn(), false);
  assert.equal(db.prepare("SELECT password_hash FROM owners WHERE id=?").get(demo.id).password_hash, demo.password_hash);
  db.prepare("UPDATE owners SET reset_token=NULL, reset_expires=NULL WHERE id=?").run(demo.id);

  // every other account is untouched by all this
  const host = browser();
  assert.equal((await host("POST", "/api/auth/register", { name: "Anna Rossi", email: "Anna@Example.org", password: "a-long-password" })).status, 200);
  assert.equal((await host("GET", "/api/owner/dashboard")).status, 200);
  assert.equal((await host("GET", "/api/auth/me")).body.owner.email, "anna@example.org");
  assert.equal((await browser()("POST", "/api/auth/login", { email: "anna@example.org", password: "wrong" })).status, 401);
  assert.deepEqual((await b("POST", "/api/auth/forgot", { email: "anna@example.org" })).body, { ok: true });
  assert.ok(db.prepare("SELECT reset_token FROM owners WHERE email='anna@example.org'").get().reset_token);

  // an account's address is one plain address: the password reset goes there
  for (const email of ["one@example.org, two@example.org", "one@example.org;two@example.org", "no-at-sign", "x@y"]) {
    assert.equal((await browser()("POST", "/api/auth/register", { name: "Two", email, password: "a-long-password" })).status, 400, email);
  }

  // and the samples are still what the start page shows
  const { apartments } = (await b("GET", "/api/public/apartments")).body;
  assert.deepEqual(apartments.map(a => a.name), NAMES); assert.ok(apartments.every(a => a.sample === true));
});

test("closed registration: no new host accounts, and the login page is told", async () => {
  const b = browser(), n = () => db.prepare("SELECT COUNT(*) c FROM owners").get().c, before = n();
  await withCfg({ registration: false }, async () => {
    const r = await b("POST", "/api/auth/register", { name: "Marco", email: "marco@example.org", password: "a-long-password" });
    assert.equal(r.status, 403); assert.match(r.body.error, /switched off/);
    assert.equal(b.signedIn(), false); assert.equal(n(), before);
    assert.equal((await b("GET", "/api/auth/me")).body.register, false);
    assert.equal((await browser()("POST", "/api/auth/login", { email: "anna@example.org", password: "a-long-password" })).status, 200, "accounts that exist still log in");
  });
  assert.equal((await b("POST", "/api/auth/register", { name: "Marco", email: "marco@example.org", password: "a-long-password" })).status, 200);
});

test("the login page: no password in the page itself, the demo account and new accounts only where the server offers them", () => {
  const html = fs.readFileSync("public/index.html", "utf8"), js = fs.readFileSync("public/owner.js", "utf8");
  assert.equal(/demo1234|demo@soggiorno/.test(html), false, "the form is empty until the server says the demo account may log in");
  assert.match(html, /<button class="back" id="lNew" onclick="showRegister\(\)"/);
  const offers = js.slice(js.indexOf("function loginOffers"), js.indexOf("async function reload"));
  assert.match(offers, /if \(demo && /); assert.match(offers, /\$\("lNew"\)\.hidden = register === false/);
  assert.match(js, /const \{ owner, demo, register \} = await api\("\/auth\/me"\);\s*if \(!owner\) \{ loginOffers\(demo, register\);/);
  assert.equal(js.split("demo1234").length, 2, "the demo password is in one place: where the form is filled for a local installation");
});

test("the hosts take the sample apartments over: moved as they are, emptied of the demo's inventions, theirs from then on", async () => {
  const host = db.prepare("SELECT * FROM owners WHERE email='anna@example.org'").get(), marco = db.prepare("SELECT * FROM owners WHERE email='marco@example.org'").get();
  const aptsOf = id => db.prepare("SELECT * FROM apartments WHERE owner_id=? ORDER BY id").all(id);
  const samples = aptsOf(demo.id).filter(a => NAMES.includes(a.name));
  assert.equal(samples.length, NAMES.length);
  const ids = samples.map(a => a.id), [first, second] = ids, bonassola = samples.find(a => a.name === "Bonassola");
  const count = table => db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE apartment_id IN (${ids.join(",")})`).get().c;
  // what a demo account can gather: a blocked range, a filing, a tax payment with its receipt, a guest's document, links to its portals
  db.prepare("INSERT INTO blocks (apartment_id,from_date,to_date,note) VALUES (?,?,?,?)").run(first, day(50), day(53), "painter");
  const portal = db.prepare("SELECT id FROM portals WHERE owner_id=? LIMIT 1").get(demo.id).id;
  db.prepare("INSERT INTO filings (apartment_id,portal_id,kind,status) VALUES (?,?,'istat','queued')").run(first, portal);
  db.prepare("UPDATE apartments SET comune_portal_id=?, istat_portal_id=?, auto_portal_filing=1, ical_state='{\"x\":1}' WHERE id=?").run(portal, portal, first);
  fs.mkdirSync(path.join(cfg.uploadDir, "receipts"), { recursive: true });
  const receipt = path.join(cfg.uploadDir, "receipts", "r-1.pdf"), scan = path.join(cfg.uploadDir, "id-1.jpg"), foreign = path.join(cfg.uploadDir, "id-other.jpg");
  for (const f of [receipt, scan, foreign]) fs.writeFileSync(f, "x");
  db.prepare("INSERT INTO tax_payments (apartment_id,period,amount,receipt_file) VALUES (?,?,?,?)").run(first, "2026-08", 42, "r-1.pdf");
  const booking = db.prepare("SELECT id FROM bookings WHERE apartment_id=? LIMIT 1").get(first).id;
  db.prepare("INSERT INTO documents (booking_id,kind,stored_name) VALUES (?,'id','id-1.jpg')").run(booking);
  // a booking of another demo apartment, with a document: none of the takeover's business
  const elsewhere = aptsOf(demo.id).find(a => !NAMES.includes(a.name) && a.type === "ST");
  const otherBooking = db.prepare("SELECT id FROM bookings WHERE apartment_id=? LIMIT 1").get(elsewhere.id).id;
  db.prepare("INSERT INTO documents (booking_id,kind,stored_name) VALUES (?,'id','id-other.jpg')").run(otherBooking);
  const others = { bookings: db.prepare("SELECT COUNT(*) c FROM bookings").get().c - count("bookings"), apartments: aptsOf(demo.id).length - ids.length };
  const feed = id => db.prepare("SELECT feed_token FROM apartments WHERE id=?").get(id).feed_token;
  db.prepare("UPDATE apartments SET feed_token='feed-token-of-the-first' WHERE id=?").run(first);

  // who may, and who may not
  assert.throws(() => adoptSamples(""), /name the e-mail address/); assert.throws(() => adoptSamples(null), /name the e-mail address/);
  assert.throws(() => adoptSamples(" Demo@Soggiorno.Test "), /demo account cannot/);
  assert.throws(() => adoptSamples("nobody@example.org"), /no host account with the address nobody@example\.org/);

  // a dry run says what would happen and changes nothing
  const expected = { bookings: 2, requests: 1, blocks: 1, filings: 1, taxPayments: 1 };
  // of these, what the samples do not come with: the booking that has a guest's document, the block, the filing, the payment
  const own = { calendars: 0, bookings: 1, requests: 0, blocks: 1, filings: 1, taxPayments: 1 };
  const dry = await withCfg({ listingHosts: [L.SAMPLE_OWNER] }, () => adoptSamples(" Anna@Example.ORG ", { dryRun: true }));
  assert.deepEqual(dry, { host: { id: host.id, name: "Anna Rossi", email: "anna@example.org" }, moved: NAMES, left: [], removed: expected, files: 2, own, dryRun: true, listed: false });
  assert.equal(aptsOf(host.id).length, 0); assert.equal(count("bookings"), 2); assert.equal(hostsAccount(), null);
  assert.ok(fs.existsSync(receipt) && fs.existsSync(scan));

  // before: the flat in Bonassola is asked for on the hosts' contact page, as a sample
  const pub = async () => (await browser()("GET", "/api/public/apartments")).body.apartments;
  assert.equal((await pub()).find(a => a.name === "Bonassola").contact_url, L.HOSTS_CONTACT);

  // somebody worked in the demo account: the takeover names what it would delete and does nothing
  db.prepare("INSERT INTO alerts (owner_id,kind,ref) VALUES (0,'nudge-d3',?)").run(String(booking));
  assert.throws(() => adoptSamples("anna@example.org"), /hold entries that the samples do not come with \(1 booking\(s\), 1 blocked range\(s\), 1 filing\(s\), 1 tax payment\(s\)\).*--force/);
  assert.equal(aptsOf(host.id).length, 0); assert.equal(count("bookings"), 2); assert.equal(hostsAccount(), null); assert.ok(fs.existsSync(receipt) && fs.existsSync(scan));
  db.prepare("UPDATE apartments SET ical_urls=? WHERE id=?").run(JSON.stringify(["https://portal.example.org/cal.ics"]), second);
  assert.throws(() => adoptSamples("anna@example.org"), /1 portal calendar\(s\), 1 booking\(s\)/);
  db.prepare("UPDATE apartments SET ical_urls=NULL WHERE id=?").run(second);

  const done = adoptSamples("anna@example.org", { force: true });
  assert.deepEqual({ ...done, listed: null }, { ...dry, dryRun: false, listed: null }); assert.equal(done.listed, true);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM alerts WHERE kind='nudge-d3' AND ref=?").get(String(booking)).c, 0, "the mark that this booking's guest was reminded goes with it");
  const mine = aptsOf(host.id);
  assert.deepEqual(mine.map(a => a.id), ids, "the same rows, so every address that names an apartment keeps working");
  for (const before of samples) {
    const now = mine.find(a => a.id === before.id);
    for (const k of ["name", "type", "city", "address", "cin", "cir", "photo", "listing", "tax_rules", "checkin", "checkout", "access_notes", "listed"]) assert.equal(now[k], before[k], `${before.name}: ${k}`);
  }
  assert.equal(feed(first), "feed-token-of-the-first", "a calendar address a portal already reads stays the same");
  const moved = mine.find(a => a.id === first);
  assert.deepEqual([moved.comune_portal_id, moved.istat_portal_id, moved.auto_portal_filing, moved.ical_state], [null, null, 0, null], "the demo account's portals are not the host's");
  for (const table of ["bookings", "enquiries", "blocks", "filings", "tax_payments"]) assert.equal(count(table), 0, table);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM documents WHERE booking_id=?").get(booking).c, 0);
  assert.equal(fs.existsSync(receipt), false); assert.equal(fs.existsSync(scan), false);
  // the rest of the demo account is as it was
  assert.equal(aptsOf(demo.id).length, others.apartments); assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings").get().c, others.bookings);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM documents WHERE booking_id=?").get(otherBooking).c, 1); assert.ok(fs.existsSync(foreign));
  assert.equal(hostsAccount(), host.id);

  // on the page: the host's own listings now, with the pages they had
  const after = await pub();
  assert.deepEqual(after.map(a => a.name), NAMES);
  assert.ok(after.every(a => !("sample" in a)), "no preview mark");
  assert.equal(after.filter(a => a.booking_url).length, NAMES.length - 1);
  assert.equal(after.find(a => a.name === "Bonassola").contact_url, L.HOSTS_CONTACT, "the hosts' contact page went with them");
  assert.deepEqual((await withCfg({ listingHosts: ["anna@example.org"] }, pub)).map(a => a.name), NAMES);
  assert.deepEqual(await withCfg({ listingHosts: [L.SAMPLE_OWNER] }, pub), [], "the demo account has nothing left to show");
  // the contact page is theirs alone: another account's switch still opens nothing
  const A = db.prepare("INSERT INTO apartments (owner_id,type,name,city,address,listed,listing,cin) VALUES (?,'ST',?,?,?,1,?,?)");
  A.run(marco.id, "Casa di Marco", "Bonassola", "Via Roma 1", JSON.stringify({ sleeps: 2, min_nights: 30, contact: true }), "");
  const marcos = (await pub()).find(a => a.name === "Casa di Marco");
  assert.ok(marcos); assert.equal("contact_url" in marcos, false);

  // in the host's dashboard: the switch knows each apartment's page, and requests are passed on
  const anna = browser();
  assert.equal((await anna("POST", "/api/auth/login", { email: "anna@example.org", password: "a-long-password" })).status, 200);
  const dash = (await anna("GET", "/api/owner/dashboard")).body;
  assert.equal(dash.pageRequests, true);
  assert.deepEqual(Object.fromEntries(dash.apartments.filter(a => NAMES.includes(a.name)).map(a => [a.name, a.page])), Object.fromEntries(NAMES.map(n => [n, n === "Bonassola" ? "contact" : "book"])));
  const m = browser(); await m("POST", "/api/auth/login", { email: "marco@example.org", password: "a-long-password" });
  assert.equal((await m("GET", "/api/owner/dashboard")).body.apartments.find(a => a.name === "Casa di Marco").page, null);
  // switched to requests, an apartment takes one: it is no sample any more, so nothing holds the request back
  const row = mine.find(a => a.id === second);
  db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(JSON.stringify({ ...JSON.parse(row.listing), requests: true }), second);
  assert.equal((await browser()("GET", `/api/public/apartments/${second}/taken`)).status, 200);
  const sent = await browser()("POST", "/api/public/enquiries", { apartment_id: second, name: "Greta Sommer", email: "greta@example.org", phone: "", from_date: day(40), to_date: day(45), pax: 2, message: "Is there a cot?", lang: "de", consent: true, website: "" });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM enquiries WHERE apartment_id=?").get(second).c, 1);
  db.prepare("UPDATE apartments SET listing=? WHERE id=?").run(row.listing, second);

  // a second run finds nothing to do; the demo's later samples of a name the host has stay with the demo
  assert.deepEqual(adoptSamples("anna@example.org").moved, []);
  A.run(demo.id, "Napoleone", "Levanto", "somewhere", "{}", "IT011017C2NEWSAMPLE1");
  const second2 = adoptSamples("anna@example.org");
  assert.deepEqual([second2.moved, second2.left], [[], ["Napoleone"]]);
  assert.equal(aptsOf(host.id).filter(a => a.name === "Napoleone").length, 1);
  db.prepare("DELETE FROM apartments WHERE owner_id=? AND name='Napoleone'").run(demo.id);
  // nobody else can take them a second time
  assert.throws(() => adoptSamples("marco@example.org"), /already taken over by another account/);
  // and the one-time steps of the samples (seed.js) do not bring them back at the next start
  const n = aptsOf(demo.id).length;
  seedIfEmpty(); updateLevantoSamples(); addLevantoBooking(); addLevantoPlaces();
  assert.equal(aptsOf(demo.id).length, n); assert.equal(aptsOf(host.id).filter(a => NAMES.includes(a.name)).length, NAMES.length);
});

test("npm run adopt: the command says what it does, and fails with the reason", () => {
  const run = (...args) => spawnSync(process.execPath, ["bin/adopt.js", ...args], { env: { ...process.env }, encoding: "utf8" });
  const none = run(); assert.equal(none.status, 1); assert.match(none.stderr, /usage: npm run adopt/);
  const unknown = run("nobody@example.org"); assert.equal(unknown.status, 1); assert.match(unknown.stderr, /no host account with the address nobody@example\.org/);
  const taken = run("marco@example.org", "--dry-run"); assert.equal(taken.status, 1); assert.match(taken.stderr, /already taken over/);
  const again = run("anna@example.org", "--dry-run"); assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to move/); assert.match(again.stdout, /Dry run: nothing was changed/);
  assert.match(again.stdout, /Host accounts on this installation:\n\s+1\s+demo@soggiorno\.test .*the demo account\)\n\s+2\s+anna@example\.org /, "who has an account is in every answer");
  // a mistyped option, or two addresses, must not become a real run
  for (const args of [["anna@example.org", "--dryrun"], ["anna@example.org", "-n"], ["anna@example.org", "marco@example.org"]]) { const r = run(...args); assert.equal(r.status, 1, args.join(" ")); assert.match(r.stderr, /usage: npm run adopt/); }
  // "npm run adopt <e-mail> --dry-run" without the "--": npm keeps the option and says so in the environment
  const viaNpm = spawnSync(process.execPath, ["bin/adopt.js", "anna@example.org"], { env: { ...process.env, npm_config_dry_run: "true" }, encoding: "utf8" });
  assert.equal(viaNpm.status, 0, viaNpm.stderr); assert.match(viaNpm.stdout, /Dry run: nothing was changed/);
  assert.deepEqual(hostAccounts().map(o => [o.email, o.demo]), [[L.SAMPLE_OWNER, true], ["anna@example.org", false], ["marco@example.org", false]]);
  assert.equal(JSON.parse(fs.readFileSync("package.json", "utf8")).scripts.adopt, "node bin/adopt.js");
});

test("a new server, as the README describes it: the takeover needs no --force, because the samples hold nothing of anybody's", () => {
  const dbFile = "./data/test-install-fresh.db"; for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbFile + ext, { force: true });
  const script = `
    const { db } = await import("./src/db.js"); const { seedIfEmpty } = await import("./src/seed.js"); const { adoptSamples } = await import("./src/adopt.js");
    seedIfEmpty();
    db.prepare("INSERT INTO owners (name,email,password_hash) VALUES ('Anna','anna@example.org','x')").run();
    const r = adoptSamples("anna@example.org");
    console.log(JSON.stringify({ moved: r.moved.length, own: r.own, removed: r.removed, left: db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=1").get().c }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, DB_PATH: dbFile }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()), { moved: NAMES.length, own: { calendars: 0, bookings: 0, requests: 0, blocks: 0, filings: 0, taxPayments: 0 }, removed: { bookings: 2, requests: 1, blocks: 0, filings: 0, taxPayments: 0 }, left: 4 });
  for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbFile + ext, { force: true });
});

test("the locked demo account writes to nobody: its invented tenants keep their reminders in the database, no mail leaves", async () => {
  const rows = () => db.prepare("SELECT COUNT(*) c FROM outbox WHERE owner_id=?").get(demo.id).c, before = rows();
  assert.deepEqual(await sendMail({ ownerId: demo.id, to: "elena.conti@example.com", subject: "Rent reminder", text: "x" }), { held: true });
  assert.deepEqual(await sendSms({ ownerId: demo.id, to: "+39 333 0000000", text: "x" }), { held: true });
  const sent = await runReminders();
  assert.ok(sent.length >= 1, "the seed leaves one rent overdue: the step is recorded");
  assert.equal(rows(), before, "and nothing went out for the demo account");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM outbox WHERE to_addr LIKE '%example.com' AND subject LIKE 'Rent reminder%'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM tenants WHERE email LIKE '%@example.it'").get().c, 0, "the invented tenants have addresses that belong to nobody");
  // every other account's mail is untouched, and so is the demo's where it may log in
  const anna = db.prepare("SELECT id FROM owners WHERE email='anna@example.org'").get().id;
  assert.deepEqual(await sendMail({ ownerId: anna, to: "guest@example.org", subject: "Check-in", text: "x" }), { mocked: true });
  await withCfg({ demoLogin: true }, async () => assert.deepEqual(await sendMail({ ownerId: demo.id, to: "guest@example.org", subject: "Check-in", text: "x" }), { mocked: true }));
  assert.equal(rows(), before + 1);
});

test("the pretend checkout marks nothing paid on a public address, and leads back to this site only", async () => {
  const b = db.prepare("SELECT b.id, b.token FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE a.owner_id=? ORDER BY b.id LIMIT 1").get(demo.id);
  const paid = () => db.prepare("SELECT tax_paid FROM bookings WHERE id=?").get(b.id).tax_paid;
  const go = q => fetch(`${base}/api/pay/mock?${q}`, { redirect: "manual" });
  for (const kind of ["booking", "invoice", "autopay", "subscription"]) assert.equal((await go(`kind=${kind}&id=${b.id}`)).status, 404, kind);
  assert.equal(paid(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM invoices WHERE paid_via='mock'").get().c, 0);
  assert.equal(payOnline, false); assert.equal((await browser()("GET", `/api/guest/${b.token}`)).body.payOnline, false, "the guest's page is told, and shows no pay button");
  for (const f of ["public/guest.html", "public/tenant.html"]) assert.match(fs.readFileSync(f, "utf8"), /payOnline === false \? "" : `<button/);
  // on this computer it works as before, but a link cannot send the visitor to another site
  await withCfg({ local: true }, async () => {
    const away = await go(`kind=booking&id=${b.id}&back=${encodeURIComponent("https://elsewhere.example/landing")}`);
    assert.equal(away.status, 302); assert.equal(away.headers.get("location"), "/"); assert.equal(paid(), 1);
    const home = await go(`kind=booking&id=${b.id}&back=${encodeURIComponent(cfg.baseUrl + "/g/" + b.token)}`);
    assert.equal(home.headers.get("location"), `${cfg.baseUrl}/g/${b.token}?paid=1`);
    assert.equal((await go(`kind=booking&id=${b.id}&back=${encodeURIComponent(cfg.baseUrl + ".evil.example/x")}`)).headers.get("location"), "/", "a name that only starts like this site's");
  });
  db.prepare("UPDATE bookings SET tax_paid=0, tax_paid_at=NULL WHERE id=?").run(b.id);
});

test("a guest's file cannot act as a page of this site: stored by its declared type, shown only if it is a picture or a PDF", async () => {
  const name = f => new Promise(resolve => U.storedName(null, f, (_, n) => resolve(n)));
  assert.match(await name({ originalname: "passport.html", mimetype: "application/pdf" }), /^[0-9a-f]{24}\.pdf$/);
  assert.match(await name({ originalname: "passport.svg", mimetype: "image/jpeg" }), /^[0-9a-f]{24}\.jpg$/);
  assert.match(await name({ originalname: "IMG_1.HEIC", mimetype: "image/heic" }), /\.heic$/);
  assert.match(await name({ originalname: "x.svg", mimetype: "image/svg+xml" }), /\.bin$/, "a type without an ending of its own is kept as plain data");
  const accepted = f => new Promise(resolve => U.acceptUpload(null, f, (_, ok) => resolve(ok)));
  assert.equal(await accepted({ mimetype: "image/png" }), true); assert.equal(await accepted({ mimetype: "application/pdf" }), true);
  assert.equal(await accepted({ mimetype: "text/html" }), false); assert.equal(await accepted({ mimetype: "application/pdf+html" }), false);
  for (const [n, shown] of [["a.jpg", true], ["a.PDF", true], ["a.webp", true], ["a.html", false], ["a.svg", false], ["a.bin", false], ["a.heic", false], ["a", false], [null, false]]) assert.equal(U.shownInline(n), shown, String(n));
  assert.equal(U.headerName('pass"port\r\nX: 1.pdf'), "pass_port_X_ 1.pdf"); assert.equal(U.headerName(""), "document");
  for (const f of ["src/routes/guest.js", "src/routes/tenant.js"]) assert.match(fs.readFileSync(f, "utf8"), /filename: storedName \}\),\n\s+limits: \{ fileSize: 15 \* 1024 \* 1024 \},\n\s+fileFilter: acceptUpload,/);

  // a file stored by an older version under its own ending, opened by the host
  const anna = db.prepare("SELECT id FROM owners WHERE email='anna@example.org'").get().id, apt = db.prepare("SELECT id FROM apartments WHERE owner_id=? LIMIT 1").get(anna).id;
  const bk = Number(db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token) VALUES (?,?,?,?,?,1,'tok-install-doc')").run(apt, "G", "g@example.org", day(3), day(5)).lastInsertRowid);
  fs.writeFileSync(path.join(cfg.uploadDir, "old.html"), "<script>alert(1)</script>"); fs.writeFileSync(path.join(cfg.uploadDir, "pic.jpg"), "x");
  const D = db.prepare("INSERT INTO documents (booking_id,kind,original_name,stored_name,mime) VALUES (?,'id',?,?,?)");
  const page = Number(D.run(bk, 'passport".html', "old.html", "application/pdf").lastInsertRowid), pic = Number(D.run(bk, "foto.jpg", "pic.jpg", "image/jpeg").lastInsertRowid);
  const host = browser(); await host("POST", "/api/auth/login", { email: "anna@example.org", password: "a-long-password" });
  const a = await host("GET", `/api/owner/documents/${page}`);
  assert.equal(a.status, 200); assert.equal(a.headers.get("content-type"), "application/octet-stream"); assert.equal(a.headers.get("content-disposition"), 'attachment; filename="passport_.html"');
  const p = await host("GET", `/api/owner/documents/${pic}`);
  assert.match(p.headers.get("content-type"), /^image\/jpeg/); assert.equal(p.headers.get("content-disposition"), 'inline; filename="foto.jpg"');
  assert.equal((await browser()("GET", `/api/owner/documents/${page}`)).status, 401);
  db.prepare("DELETE FROM bookings WHERE id=?").run(bk);
});

test("an upload that is no readable picture is that upload's problem: the text recognition answers, the process lives", () => {
  const script = `
    const { readMrz, ocrShutdown } = await import("./src/integrations/ocr.js");
    for (const b of [Buffer.from("this is not a picture"), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), Buffer.alloc(0)]) { const r = await readMrz(b); if (r.parsed) throw new Error("read something"); }
    await ocrShutdown(); console.log("still alive");`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, DB_PATH: "./data/test-install.db" }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr.slice(-600)); assert.match(r.stdout, /still alive/);
});

test("the real server at a public address: no practice portal, no pretend checkout, and it says how it is set", async t => {
  const port = await new Promise(resolve => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const n = probe.address().port; probe.close(() => resolve(n)); }); });
  const dbFile = "./data/test-install-server.db", wipe = () => { for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbFile + ext, { force: true }); };
  wipe();
  const child = spawn(process.execPath, ["src/server.js"], { env: { ...process.env, PORT: String(port), BASE_URL: "https://stay.example.org", APP_SECRET: "a-secret-made-for-this-test-only-0123456789", DB_PATH: dbFile, REGISTRATION: "closed" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  t.after(() => { child.kill(); wipe(); });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(origin + "/api/health")).ok) break; } catch { /* not listening yet */ }
    if (i > 150 || child.exitCode != null) assert.fail("the server did not start:\n" + log);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  // the server answers a moment before its start message arrives here
  for (let i = 0; i < 50 && !log.includes("demo login"); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(log, /demo login off, new accounts closed/);
  for (const p of ["/demo-portal", "/demo-portal/login", "/api/pay/mock?kind=booking&id=1"]) assert.equal((await fetch(origin + p, { redirect: "manual" })).status, 404, p);
  const post = (p, body) => fetch(origin + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post("/api/auth/login", { email: L.SAMPLE_OWNER, password: "demo1234" })).status, 403);
  assert.equal((await post("/api/auth/register", { name: "X", email: "x@example.org", password: "a-long-password" })).status, 403);
  assert.deepEqual(await (await fetch(origin + "/api/auth/me")).json(), { owner: null, demo: false, register: false });
  assert.equal((await (await fetch(origin + "/api/public/apartments")).json()).apartments.length, NAMES.length, "the samples are on the page");
});
