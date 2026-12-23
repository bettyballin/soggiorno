/**
 * The apartment's own calendar: the iCal feed the portals read (src/calendar.js, src/routes/calendar.js), blocked
 * dates, the import as the other side of the sync (src/integrations/ical.js: no echoes, careful cancellations),
 * the overlap report and the booking request that is refused for dates that are taken.
 * Runs on its own database with mock e-mail. No portal is ever called: fetch is replaced by a stand-in that only
 * answers for the addresses a test has set up, and fails for every other one.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import express from "express";

process.env.DB_PATH = "./data/test-calendar.db";
process.env.UPLOAD_DIR = "./data/test-uploads";
process.env.BASE_URL = "https://stay.example.test";
process.env.DEMO_REQUESTS = "true";
for (const k of ["SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "ADMIN_EMAIL", "AI_PROVIDER", "LISTING_HOSTS"]) process.env[k] = "";
for (const ext of ["", "-wal", "-shm"]) fs.rmSync(process.env.DB_PATH + ext, { force: true });

const { db } = await import("../src/db.js");
const { cfg, mocks } = await import("../src/config.js");
const C = await import("../src/calendar.js");
const I = await import("../src/integrations/ical.js");
const L = await import("../src/listing.js");
const { openDeadlines, hourly, calendarSync } = await import("../src/jobs/scheduler.js");
const { istatSummary } = await import("../src/istat.js");
const { portalData } = await import("../src/filing.js");
const { default: feed } = await import("../src/routes/calendar.js");
const { default: site } = await import("../src/routes/public.js");
const { default: owner } = await import("../src/routes/owner.js");
const { signIn } = await import("../src/logins.js");

assert.equal(mocks.email, true, "tests must run with mock e-mail");
cfg.listingHosts = [];

/* ---------- the portals' stand-in ---------- */
const net = globalThis.fetch; // the real one, for this test's own server only
/** address → what the "portal" answers: the calendar's text, { status, body } or an Error. Anything else fails. */
const portals = new Map();
let fetched = [];
globalThis.fetch = async url => {
  fetched.push(String(url));
  const a = portals.get(String(url));
  if (a === undefined) throw new Error("a test tried to call " + url);
  if (a instanceof Error) throw a;
  if (typeof a === "string") return { ok: true, status: 200, text: async () => a };
  return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => a.body ?? "" };
};
after(() => { globalThis.fetch = net; });

/* ---------- hosts, apartments, the app ---------- */
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const O = db.prepare("INSERT INTO owners (name,email,password_hash) VALUES (?,?,'x')");
const hostId = Number(O.run("Calendar Host", "host@example.test").lastInsertRowid), otherId = Number(O.run("Other Host", "other@example.test").lastInsertRowid);
const A = db.prepare("INSERT INTO apartments (owner_id,type,name,city,address,access_notes,listed,listing,cin) VALUES (?,?,?,?,?,?,?,?,?)");
const LISTING = { area: "centre", sleeps: 4, price_from: 90, desc: { en: "A flat." } };
let made = 0;
const newApt = (name, { owner: o = hostId, type = "ST", listed = 1, city = "Levanto", listing = LISTING } = {}) =>
  Number(A.run(o, type, name, city, "Via Segreta 12", "Key box code 4711", listed, JSON.stringify(listing), `IT011017C2CAL${String(++made).padStart(6, "0")}`).lastInsertRowid);
const aptRow = id => db.prepare("SELECT * FROM apartments WHERE id=?").get(id);
const B = db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token,status) VALUES (?,?,?,?,?,?,?,?)");
const newBooking = (aptId, from, to, { name = "Guest", email = "", status = "confirmed", pax = 2 } = {}) =>
  Number(B.run(aptId, name, email, from, to, pax, "tok-cal-" + ++made, status).lastInsertRowid);
const bookingsOf = id => db.prepare("SELECT * FROM bookings WHERE apartment_id=? ORDER BY from_date, id").all(id);
const blocksOf = id => db.prepare("SELECT * FROM blocks WHERE apartment_id=? ORDER BY from_date, id").all(id);
const setUrls = (id, ...urls) => db.prepare("UPDATE apartments SET ical_urls=? WHERE id=?").run(urls.join("\n"), id);

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/cal", feed);
app.use("/api/public", site);
app.use("/api/owner", (req, _res, next) => { req.session = {}; const id = Number(req.get("x-test-owner")); if (id) signIn(req, id); next(); }, owner);
const server = app.listen(0);
await new Promise(resolve => server.once("listening", resolve));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
let visitor = 0;
/** Every call comes from a new address, so the request limit per visitor does not get in the way. */
const call = async (method, path, body, { as } = {}) => {
  const r = await net(base + path, {
    method, body: body == null ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.2.${Math.floor(++visitor / 250)}.${visitor % 250 + 1}`, ...(as ? { "X-Test-Owner": String(as) } : {}) },
  });
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};
const dashApt = async (id, as = hostId) => (await call("GET", "/api/owner/dashboard", null, { as })).body.apartments.find(a => a.id === id);
/** The path of an apartment's feed, as the dashboard shows the address. */
const feedPath = async id => new URL((await dashApt(id)).feed_url).pathname;
const getFeed = async (path, headers = {}) => { const r = await net(base + path, { headers }); return { status: r.status, headers: r.headers, text: await r.text() }; };
const feedBody = async id => (await getFeed(await feedPath(id))).text;
const block = (id, from, to, note, as = hostId) => call("POST", `/api/owner/apartments/${id}/blocks`, { from_date: from, to_date: to, note }, { as });

/** A portal's calendar. `whole: false` leaves the end off, as a download that broke off does. */
const ev = (uid, from, to, summary = "Reserved") => ({ uid, from, to, summary });
const ics = (events, { whole = true } = {}) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Portal//EN",
  ...events.flatMap(e => ["BEGIN:VEVENT", `UID:${e.uid}`, `DTSTART;VALUE=DATE:${e.from.replaceAll("-", "")}`, `DTEND;VALUE=DATE:${e.to.replaceAll("-", "")}`, `SUMMARY:${e.summary}`, "END:VEVENT"]),
  ...(whole ? ["END:VCALENDAR"] : [])].join("\r\n") + "\r\n";
const sync = (id, now) => I.syncApartment(aptRow(id), now ? { now } : {});
const unfold = s => s.replace(/\r\n /g, "");
const events = text => I.parseIcs(text).map(e => [e.DTSTART, e.DTEND, e.SUMMARY]);

/* ---------- the feed's form (RFC 5545) ---------- */

test("a content line is folded at 75 octets, and never inside a character", () => {
  for (const line of ["SUMMARY:" + "x".repeat(300), "X-WR-CALNAME:" + "è".repeat(120), "X-WR-CALNAME:a" + "€".repeat(70) + "😀".repeat(40), "SHORT:1", "A:" + "b".repeat(73), "A:" + "b".repeat(74), ""]) {
    const folded = C.foldLine(line), parts = folded.split("\r\n");
    for (const p of parts) {
      assert.ok(Buffer.byteLength(p) <= 75, `${Buffer.byteLength(p)} octets in a piece of ${line.slice(0, 20)}`);
      assert.equal(Buffer.from(p, "utf8").toString("utf8"), p); assert.ok(!p.includes("�"), "a character was cut in two");
    }
    for (const p of parts.slice(1)) assert.ok(p.startsWith(" "), "a further piece starts with a space");
    assert.equal(unfold(folded), line);
  }
  assert.equal(C.foldLine("A:" + "b".repeat(73)).includes("\r\n"), false, "75 octets fit on one line");
  assert.equal(C.foldLine("A:" + "b".repeat(74)).split("\r\n").length, 2);
});

test("text is escaped as RFC 5545 asks and comes back unchanged through parseIcs", () => {
  assert.equal(C.icsText("a\\b;c,d\ne\r\nf"), "a\\\\b\\;c\\,d\\ne\\nf");
  assert.equal(C.icsText("bell\u0007 tab\tstays"), "bell tab\tstays");
  assert.equal(C.icsText(null), "");
  const text = "Casa \"Sole\"; mare, monti \\ e più\nseconda riga " + "lunghissima ".repeat(12) + "\\n no line break, a backslash and an n";
  const cal = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:x@example", "DTSTART;VALUE=DATE:20270105", "DTEND;VALUE=DATE:20270109", "SUMMARY:" + C.icsText(text), "END:VEVENT", "END:VCALENDAR"].map(C.foldLine).join("\r\n") + "\r\n";
  assert.ok(cal.split("\r\n").length > 9, "the long summary was folded");
  assert.deepEqual(I.parseIcs(cal), [{ UID: "x@example", DTSTART: "2027-01-05", DTEND: "2027-01-09", SUMMARY: text }]);
});

test("the feed lists bookings and blocks as all-day events, in RFC 5545 form, and gives away nothing personal", async () => {
  const name = 'Casa "Mare"; vista, sole \\ ' + "è".repeat(50);
  const id = newApt(name);
  const b1 = newBooking(id, day(10), day(14), { name: "Zelda Quixote-Ünique", email: "zelda.private@example.org" });
  db.prepare("UPDATE bookings SET source='airbnb', external_uid='airbnb:HMABCDEF@airbnb.com' WHERE id=?").run(b1);
  db.prepare("INSERT INTO guests (booking_id,surname,name,doc_number,citizenship) VALUES (?,?,?,?,?)").run(b1, "Quixote-Ünique", "Zelda", "YA1234567", "GERMANIA");
  const b2 = newBooking(id, day(20), day(21), { name: "Bartolomeo Riservato", email: "barto@example.org" });
  newBooking(id, day(30), day(33), { name: "Carla Annullata", status: "cancelled" });
  const blk = (await block(id, day(40), day(47), "Idraulico Mario, tel 333 1234567")).body.id;
  const K = db.prepare("INSERT INTO blocks (apartment_id,from_date,to_date,source,state,external_uid) VALUES (?,?,?,?,?,?)");
  K.run(id, day(10), day(14), "booking", "mirror", "booking:copy-1"); K.run(id, day(60), day(62), "vrbo", "dismissed", "vrbo:aside-1");

  const path = await feedPath(id);
  assert.match(path, /^\/cal\/[A-Za-z0-9_-]{20,64}\.ics$/);
  const r = await getFeed(path);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "text/calendar; charset=utf-8");
  assert.match(r.headers.get("cache-control"), /no-cache/); assert.ok(r.headers.get("etag"));
  assert.match(r.headers.get("x-robots-tag"), /noindex/);

  // lines: CRLF only, none longer than 75 octets
  const body = r.text;
  assert.ok(!/[^\r]\n/.test(body) && !/\r(?!\n)/.test(body), "every line ends with CRLF");
  assert.ok(body.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:") && body.endsWith("END:VCALENDAR\r\n"));
  for (const line of body.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, "a line of " + Buffer.byteLength(line) + " octets");
  assert.ok(I.isCalendar(body));
  const lines = unfold(body).split("\r\n");
  assert.ok(lines.includes("X-WR-CALNAME:" + C.icsText(name)), "the calendar's name is escaped and folded, not cut");
  assert.ok(lines.includes('X-WR-CALNAME:Casa "Mare"\\; vista\\, sole \\\\ ' + "è".repeat(50)));

  // events: the two stays and the block; arrival and departure day as dates
  assert.deepEqual(events(body), [[day(10), day(14), "Reserved"], [day(20), day(21), "Reserved"], [day(40), day(47), "Not available"]]);
  const ymd = s => s.replaceAll("-", "");
  const blocks = unfold(body).split("BEGIN:VEVENT\r\n").slice(1).map(x => x.split("\r\nEND:VEVENT")[0].split("\r\n"));
  assert.equal(blocks.length, 3);
  for (const [i, [from, to]] of [[day(10), day(14)], [day(20), day(21)], [day(40), day(47)]].entries()) {
    const one = key => { const hit = blocks[i].filter(l => l.startsWith(key)); assert.equal(hit.length, 1, key); return hit[0]; };
    assert.equal(one("DTSTART"), "DTSTART;VALUE=DATE:" + ymd(from)); assert.equal(one("DTEND"), "DTEND;VALUE=DATE:" + ymd(to));
    assert.match(one("DTSTAMP"), /^DTSTAMP:\d{8}T\d{6}Z$/); assert.match(one("UID"), /^UID:\S+@\S+$/); one("SUMMARY");
  }
  const uids = I.parseIcs(body).map(e => e.UID);
  assert.deepEqual(uids, [C.eventUid("booking", b1), C.eventUid("booking", b2), C.eventUid("block", blk)]);
  assert.equal(new Set(uids).size, 3); for (const u of uids) assert.ok(C.ownUid(u), u);

  // dates and two fixed words, nothing else: no guest, no note, no portal, no address, no link
  for (const secret of ["Zelda", "Quixote", "zelda.private", "@example.org", "Bartolomeo", "barto", "Carla", "Idraulico", "Mario", "333", "YA1234567", "GERMANIA", "airbnb", "HMABCDEF", "booking:", "vrbo", "tok-cal", "Via Segreta", "4711"])
    assert.ok(!body.toLowerCase().includes(secret.toLowerCase()), `the feed contains "${secret}"`);
  assert.deepEqual([...new Set(I.parseIcs(body).map(e => e.SUMMARY))], ["Reserved", "Not available"]);
  assert.deepEqual([...new Set(lines.map(l => l.split(/[:;]/)[0]))].sort(), ["BEGIN", "CALSCALE", "DTEND", "DTSTAMP", "DTSTART", "END", "METHOD", "PRODID", "SUMMARY", "TRANSP", "UID", "VERSION", "X-WR-CALNAME", ""].sort());

  // the same calendar gives the same text (stable UIDs and stamps), so "changed since?" is answered with 304
  const again = await getFeed(path);
  assert.equal(again.text, body); assert.equal(again.headers.get("etag"), r.headers.get("etag"));
  const unchanged = await getFeed(path, { "If-None-Match": r.headers.get("etag") });
  assert.equal(unchanged.status, 304); assert.equal(unchanged.text, "");
  assert.equal((await call("DELETE", `/api/owner/blocks/${blk}`, null, { as: hostId })).status, 200);
  const changed = await getFeed(path, { "If-None-Match": r.headers.get("etag") });
  assert.equal(changed.status, 200); assert.notEqual(changed.headers.get("etag"), r.headers.get("etag"));
  assert.deepEqual(events(changed.text), [[day(10), day(14), "Reserved"], [day(20), day(21), "Reserved"]]);
});

test("the feed's address: unknown, malformed and replaced tokens answer 404, and only the owner can replace it", async () => {
  const id = newApt("Casa Token"); newBooking(id, day(5), day(8));
  const path = await feedPath(id), token = path.match(/^\/cal\/([\w-]+)\.ics$/)[1];
  assert.equal((await getFeed(path)).status, 200);
  assert.equal(await feedPath(id), path, "the address stays the same from one visit to the next");
  assert.equal((await dashApt(id)).feed_url, cfg.baseUrl + path);
  for (const bad of [`/cal/${"x".repeat(token.length)}.ics`, `/cal/${token}`, `/cal/${token}.txt`, `/cal/${token.slice(0, -1)}.ics`, `/cal/${token}x.ics`, "/cal/.ics", `/cal/${token}.ics/more`, "/cal/%27%20OR%201%3D1--.ics", `/cal/${token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase()}.ics`]) {
    const r = await getFeed(bad);
    assert.equal(r.status, 404, bad); assert.ok(!r.text.includes("VCALENDAR"), bad);
  }
  // replacing: not without a login, not by another host
  assert.equal((await call("POST", `/api/owner/apartments/${id}/feed-token`)).status, 401);
  assert.equal((await call("POST", `/api/owner/apartments/${id}/feed-token`, null, { as: otherId })).status, 404);
  assert.equal(await feedPath(id), path);
  const r = await call("POST", `/api/owner/apartments/${id}/feed-token`, null, { as: hostId });
  assert.equal(r.status, 200);
  const fresh = new URL(r.body.feed_url).pathname;
  assert.match(fresh, /^\/cal\/[A-Za-z0-9_-]{20,64}\.ics$/); assert.notEqual(fresh, path);
  assert.equal((await getFeed(path)).status, 404, "the old address is cut off");
  assert.equal((await getFeed(fresh)).status, 200);
  assert.equal(await feedPath(id), fresh);
  // every apartment has an address of its own; a long-term flat has no calendar for portals
  const second = newApt("Casa Token Due");
  assert.notEqual(await feedPath(second), fresh);
  const lt = newApt("Affitto Lungo", { type: "LT" });
  db.prepare("UPDATE apartments SET feed_token=? WHERE id=?").run("L".repeat(32), lt);
  assert.equal((await getFeed(`/cal/${"L".repeat(32)}.ics`)).status, 404);
  assert.equal((await call("POST", `/api/owner/apartments/${lt}/feed-token`, null, { as: hostId })).status, 404);
  // the dashboard hands out the address, not the columns behind it
  const shown = await dashApt(id);
  assert.equal("feed_token" in shown, false); assert.equal("ical_state" in shown, false);
});

/* ---------- blocked dates ---------- */

test("blocked dates: set and lifted by the host, refused over a booking, and never a guest anywhere", async () => {
  const id = newApt("Casa Blocchi");
  newBooking(id, day(20), day(24), { name: "Ospite Vero" });
  for (const bad of [{}, { from_date: day(3) }, { from_date: "2027-02-30", to_date: "2027-03-02" }, { from_date: day(5), to_date: day(5) }, { from_date: day(6), to_date: day(5) },
    { from_date: day(5), to_date: day(5 + C.BLOCK_MAX_NIGHTS + 1) }, { from_date: day(C.BLOCK_MAX_AHEAD_DAYS + 5), to_date: day(C.BLOCK_MAX_AHEAD_DAYS + 6) }, { from_date: "tomorrow", to_date: "later" }]) {
    const r = await call("POST", `/api/owner/apartments/${id}/blocks`, bad, { as: hostId });
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(typeof r.body.error, "string");
  }
  // not over a booking: closing booked nights would only hide a problem
  for (const [f, t] of [[day(22), day(26)], [day(18), day(21)], [day(21), day(22)], [day(10), day(40)]]) {
    const r = await block(id, f, t);
    assert.equal(r.status, 409); assert.deepEqual(r.body.vars, { from: day(20), to: day(24) }); assert.match(r.body.error, /booking/);
  }
  assert.equal((await block(id, day(1), day(3), "", otherId)).status, 404, "another host's apartment");
  assert.equal((await call("POST", `/api/owner/apartments/${id}/blocks`, { from_date: day(1), to_date: day(3) })).status, 401);
  assert.equal((await block(newApt("Affitto Lungo Due", { type: "LT" }), day(1), day(3))).status, 404);
  assert.deepEqual(blocksOf(id), []);

  // next to a booking is fine: the day of departure is free, and so is the day of arrival for a block that ends on it
  const after = await block(id, day(24), day(27), "  own use\u0007\n" + "x".repeat(400)), before = await block(id, day(17), day(20));
  assert.equal(after.status, 200); assert.equal(before.status, 200);
  const stored = blocksOf(id);
  assert.deepEqual(stored.map(k => [k.from_date, k.to_date, k.source, k.state]), [[day(17), day(20), "manual", "active"], [day(24), day(27), "manual", "active"]]);
  assert.equal(stored[1].note.length, C.NOTE_MAX); assert.ok(stored[1].note.startsWith("own use x")); assert.ok(!/[\u0000-\u001f]/.test(stored[1].note));
  assert.equal(stored[0].note, null);
  assert.deepEqual(events(await feedBody(id)), [[day(17), day(20), "Not available"], [day(20), day(24), "Reserved"], [day(24), day(27), "Not available"]]);
  const shown = await dashApt(id);
  assert.deepEqual(shown.blocks.map(k => [k.id, k.from_date, k.to_date, k.source, k.state]), stored.map(k => [k.id, k.from_date, k.to_date, "manual", "active"]));
  assert.equal(shown.bookings.length, 1);

  // unblock: by the owner only, and once
  assert.equal((await call("DELETE", `/api/owner/blocks/${before.body.id}`, null, { as: otherId })).status, 404);
  assert.equal((await call("DELETE", `/api/owner/blocks/${before.body.id}`, null, { as: hostId })).status, 200);
  assert.equal((await call("DELETE", `/api/owner/blocks/${before.body.id}`, null, { as: hostId })).status, 404);
  assert.deepEqual(events(await feedBody(id)), [[day(20), day(24), "Reserved"], [day(24), day(27), "Not available"]]);

  // An apartment that is closed today and for weeks, with a cancelled stay beginning today beside it: for the police
  // filing, the tourist tax, the statistics and the reminders there is nobody there.
  const closed = newApt("Casa Solo Blocchi"), today = C.todayInTown(), plus = n => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  assert.equal((await block(closed, plus(-1), plus(40), "works")).status, 200);
  const cancelled = newBooking(closed, today, plus(3), { name: "Disdetta Oggi", email: "disdetta@example.org", status: "cancelled" });
  const control = newApt("Casa Con Ospite"), guest = newBooking(control, today, plus(3), { name: "Arriva Oggi", email: "arriva@example.org" });
  assert.deepEqual(openDeadlines(hostId).map(d => d.id), [guest], "only the real arrival has a police deadline");
  for (const period of new Set([plus(-1).slice(0, 7), today.slice(0, 7), plus(40).slice(0, 7)])) {
    const s = istatSummary(aptRow(closed), period), p = portalData(aptRow(closed), period);
    assert.deepEqual([s.arrivals, s.presences, s.bookings], [0, 0, 0], period);
    assert.deepEqual([p.arrivals, p.guests, p.nights, p.taxable_nights, p.amount], [0, 0, 0, 0, "0.00"], period);
  }
  assert.equal(istatSummary(aptRow(control), today.slice(0, 7)).arrivals, 2, "the control: a stay counts");
  const dash = (await call("GET", "/api/owner/dashboard", null, { as: hostId })).body;
  assert.deepEqual(dash.deadlines.map(d => d.id), [guest]);
  const row = dash.apartments.find(a => a.id === closed);
  assert.deepEqual(row.bookings.map(b => [b.id, b.status]), [[cancelled, "cancelled"]]); assert.equal(row.blocks.length, 1);
  // the hourly jobs (reminders to guests, deadline alerts, auto-filing): mail for the guest who arrives, none for a block or a cancelled stay
  assert.equal(db.prepare("SELECT COUNT(*) c FROM apartments WHERE ical_urls IS NOT NULL AND ical_urls<>''").get().c, 0, "no calendar is read in this run");
  fetched = [];
  const report = await hourly();
  assert.deepEqual(report.errors, []); assert.deepEqual(fetched, []);
  const mail = db.prepare("SELECT to_addr, subject, body FROM outbox").all();
  assert.equal(mail.filter(m => m.to_addr === "arriva@example.org").length, 1);
  assert.equal(mail.filter(m => m.to_addr === "disdetta@example.org").length, 0);
  assert.ok(mail.some(m => m.to_addr === "host@example.test" && /Arriva Oggi/.test(m.subject)));
  assert.ok(!mail.some(m => /Casa Solo Blocchi|Disdetta Oggi/.test(m.subject + m.body)));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings WHERE apartment_id=?").get(closed).c, 1, "a block is no booking");
});

/* ---------- the import: one side of a sync in both directions ---------- */

test("sourceOf names the portal by its host, Holidu included, and isBlock tells a closed range from a stay", () => {
  for (const [url, src] of [["https://www.airbnb.com/calendar/ical/123.ics?s=abc", "airbnb"], ["https://www.airbnb.it/calendar/ical/1.ics", "airbnb"],
    ["https://admin.booking.com/hotel/hoteladmin/ical.html?t=abc", "booking"], ["https://ical.booking.com/v1/export?t=abc", "booking"],
    ["http://www.vrbo.com/icalendar/abc.ics", "vrbo"], ["https://www.homeaway.com/icalendar/x.ics", "vrbo"], ["https://www.abritel.fr/icalendar/x.ics", "vrbo"], ["https://www.fewo-direkt.de/icalendar/x.ics", "vrbo"],
    ["https://api.holidu.com/rest/v6/ical/abc.ics", "holidu"], ["https://www.holidu.it/ical/abc", "holidu"], ["https://app.bookiply.com/ical/abc", "holidu"],
    ["https://calendar.example.org/airbnb/holidu.ics", "ical"], ["https://example.org/x.ics?from=booking.com", "ical"], ["https://calendar.google.com/calendar/ical/x/basic.ics", "ical"]])
    assert.equal(I.sourceOf(url), src, url);
  for (const s of ["Airbnb (Not available)", "CLOSED - Not available", "Not available", "Blocked", "Unavailable", "Non disponibile", "Nicht verfügbar", "Indisponible", "Chiuso"]) assert.equal(I.isBlock({ SUMMARY: s }), true, s);
  for (const s of ["Reserved", "Reserved - Not available", "Anna Rossi", "", undefined]) assert.equal(I.isBlock({ SUMMARY: s }), false, String(s));
  // the words of our own feed: a block reads as closed and a booking as a stay, also for another installation that imports it
  assert.equal(I.isBlock({ SUMMARY: "Not available" }), true); assert.equal(I.isBlock({ SUMMARY: "Reserved" }), false);
  assert.ok(C.ownUid(C.eventUid("booking", 7))); assert.ok(C.ownUid("block-3@abc123.soggiorno"));
  for (const foreign of ["abc@airbnb.com", "x@soggiorno.example.org", "soggiorno", "", null, undefined, "booking-1@host"]) assert.equal(C.ownUid(foreign), false, String(foreign));
  assert.equal(I.isCalendar(ics([])), true); assert.equal(I.isCalendar(ics([ev("a", day(1), day(2))], { whole: false })), false);
  assert.equal(I.isCalendar("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nEND:VCALENDAR\r\n"), false, "an event that never ends");
  for (const not of ["", "<html>BEGIN:VCALENDAR END:VCALENDAR</html>", null, 7]) assert.equal(I.isCalendar(not), false);
});

test("no echoes: the app's own events that come back through a portal's calendar are skipped", async () => {
  const id = newApt("Casa Eco"), url = "https://www.airbnb.com/calendar/ical/eco.ics?s=secret-eco";
  try {
    const stay = newBooking(id, day(10), day(14), { name: "Anna Diretta" });
    const own = (await block(id, day(20), day(25), "own use")).body.id;
    const feedText = await feedBody(id);
    assert.deepEqual(events(feedText), [[day(10), day(14), "Reserved"], [day(20), day(25), "Not available"]]);
    const mine = () => C.overlaps(hostId).filter(o => o.apartment_id === id);

    // 1. a portal that hands our events back as they are (our UIDs): skipped, whatever they are called
    setUrls(id, url); portals.set(url, feedText);
    let out = await sync(id);
    assert.deepEqual([out.added, out.updated, out.cancelled, out.skipped, out.errors], [0, 0, 0, 2, []]);
    assert.deepEqual(bookingsOf(id).map(b => b.id), [stay]); assert.deepEqual(blocksOf(id).map(k => k.id), [own]);
    assert.equal(await feedBody(id), feedText);

    // 2. a portal that copies them under UIDs of its own, as closed dates: remembered as copies, never guests, never exported
    portals.set(url, ics([ev("c1@airbnb.com", day(10), day(14), "Airbnb (Not available)"), ev("c2@airbnb.com", day(20), day(25), "Airbnb (Not available)")]));
    out = await sync(id);
    assert.deepEqual([out.added, out.cancelled, out.errors], [0, 0, []]);
    assert.deepEqual(bookingsOf(id).map(b => b.id), [stay], "a copy is no guest");
    assert.deepEqual(blocksOf(id).map(k => [k.source, k.state, k.from_date]), [["airbnb", "mirror", day(10)], ["manual", "active", day(20)], ["airbnb", "mirror", day(20)]]);
    assert.equal(await feedBody(id), feedText, "copies do not go back out");
    assert.equal((await sync(id)).added, 0); assert.equal(blocksOf(id).length, 3, "read again: nothing new");
    // the copy on a booking's nights is shown to the host (it could be a reservation made there); the copy of a block is not
    assert.deepEqual(mine().map(o => [o.from_date, o.to_date, o.mirror]), [[day(10), day(14), true]]);

    // 3. the block is lifted: the nights open, although the portal still shows its copy (it has not read our calendar yet)
    assert.equal((await call("DELETE", `/api/owner/blocks/${own}`, null, { as: hostId })).status, 200);
    await sync(id);
    assert.deepEqual(events(await feedBody(id)), [[day(10), day(14), "Reserved"]], "a copy cannot keep nights closed on its own");
    assert.deepEqual(blocksOf(id).map(k => [k.state, k.from_date]), [["mirror", day(10)], ["mirror", day(20)]]);
    // … and when the portal has read it and dropped its copy, the memory of it goes as well
    portals.set(url, ics([ev("c1@airbnb.com", day(10), day(14), "Airbnb (Not available)")]));
    await sync(id);
    assert.deepEqual(blocksOf(id).map(k => [k.state, k.from_date]), [["mirror", day(10)]]);

    // 4. the apartment's own address pasted as a calendar to read: refused without a request
    setUrls(id, (await dashApt(id)).feed_url); fetched = [];
    out = await sync(id);
    assert.equal(out.errors.length, 1); assert.match(out.errors[0], /own calendar address/); assert.deepEqual(fetched, []);
    assert.deepEqual(blocksOf(id), [], "closed ranges of a calendar that is no longer read go with it");
    assert.deepEqual(bookingsOf(id).map(b => b.id), [stay]);
    // and an address that is no web address is not fetched either
    setUrls(id, "file:///etc/passwd", "ftp://example.org/x.ics"); fetched = [];
    out = await sync(id);
    assert.equal(out.errors.length, 2); assert.deepEqual(fetched, []);
  } finally { setUrls(id); }
});

test("import: a portal's bookings arrive once and move with the portal, a closed range closes the nights without becoming a guest", async () => {
  const id = newApt("Casa Import"), air = "https://www.airbnb.com/calendar/ical/imp.ics?s=secret-imp", hol = "https://api.holidu.com/rest/v6/ical/secret-hol.ics";
  try {
    setUrls(id, air, hol);
    portals.set(air, ics([ev("a1@airbnb.com", day(10), day(14)), ev("a2@airbnb.com", day(30), day(33), "Airbnb (Not available)"), ev("old@airbnb.com", day(-90), day(-80)), ev("oldclosed@airbnb.com", day(-9), day(-3), "Airbnb (Not available)")]));
    portals.set(hol, ics([ev("h1@holidu.com", day(40), day(47), "Reserved")]));
    const t0 = Date.now();
    let out = await sync(id, t0);
    assert.deepEqual([out.added, out.updated, out.cancelled, out.missing, out.skipped, out.errors], [3, 0, 0, 0, 2, []]);
    assert.deepEqual(bookingsOf(id).map(b => [b.guest_name, b.source, b.from_date, b.to_date, b.status, b.email]),
      [["Airbnb guest", "airbnb", day(10), day(14), "confirmed", ""], ["Holidu guest", "holidu", day(40), day(47), "confirmed", ""]]);
    assert.deepEqual(blocksOf(id).map(k => [k.source, k.state, k.from_date, k.to_date]), [["airbnb", "active", day(30), day(33)]]);
    // what Airbnb closed is closed for Holidu too (through the feed), as dates and nothing more
    assert.deepEqual(events(await feedBody(id)), [[day(10), day(14), "Reserved"], [day(30), day(33), "Not available"], [day(40), day(47), "Reserved"]]);
    assert.deepEqual(openDeadlines(hostId).filter(d => d.apartment_id === id), []);

    out = await sync(id, t0 + 60e3);
    assert.deepEqual([out.added, out.updated, out.cancelled, out.missing], [0, 0, 0, 0], "read again: nothing new");
    assert.equal(bookingsOf(id).length, 2); assert.equal(blocksOf(id).length, 1);

    // the guest moves the stay on Airbnb; Holidu numbers its events anew
    portals.set(air, ics([ev("a1@airbnb.com", day(11), day(15)), ev("a2@airbnb.com", day(30), day(33), "Airbnb (Not available)")]));
    portals.set(hol, ics([ev("h1-renumbered@holidu.com", day(40), day(47), "Reserved")]));
    out = await sync(id, t0 + 120e3);
    assert.deepEqual([out.added, out.updated, out.cancelled, out.missing], [0, 1, 0, 0]);
    assert.deepEqual(bookingsOf(id).map(b => [b.source, b.from_date, b.to_date]), [["airbnb", day(11), day(15)], ["holidu", day(40), day(47)]]);

    // the dashboard: per calendar what the last reading found, by portal and host name; the address with its secret is not repeated
    const shown = await dashApt(id);
    assert.deepEqual(shown.feeds.map(f => [f.source, f.host, f.ok, f.error, f.bookings, f.closed]), [["airbnb", "www.airbnb.com", true, null, 1, 1], ["holidu", "api.holidu.com", true, null, 1, 0]]);
    assert.ok(!JSON.stringify(shown.feeds).includes("secret")); assert.ok(shown.feeds.every(f => !Number.isNaN(Date.parse(f.at))));
    assert.deepEqual(shown.blocks.map(k => [k.source, k.state]), [["airbnb", "active"]]);
    // "read now" in the dashboard gives the same counts
    const r = await call("POST", `/api/owner/apartments/${id}/ical-sync`, null, { as: hostId });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { added: 0, updated: 0, skipped: 0, cancelled: 0, restored: 0, missing: 0, errors: [] });
    assert.equal((await call("POST", `/api/owner/apartments/${id}/ical-sync`, null, { as: otherId })).status, 404);

    // Airbnb opens the closed range again: gone here after a second reading, not on the first (a calendar can be incomplete)
    portals.set(air, ics([ev("a1@airbnb.com", day(11), day(15))]));
    const t1 = t0 + 3600e3;
    await sync(id, t1);
    assert.equal(blocksOf(id).length, 1);
    await sync(id, t1 + I.MISSING_GRACE_MS + 1000);
    assert.deepEqual(blocksOf(id), []);
    assert.deepEqual(events(await feedBody(id)), [[day(11), day(15), "Reserved"], [day(40), day(47), "Reserved"]]);

    // the job that runs every 15 minutes reads every apartment that has calendars, and one that fails does not stop it
    portals.set(hol, { status: 502 });
    portals.set(air, ics([ev("a1@airbnb.com", day(11), day(15)), ev("a3@airbnb.com", day(50), day(52))]));
    const job = await calendarSync();
    assert.equal(job.ical, 1); assert.deepEqual(job.errors, ["Casa Import: api.holidu.com: HTTP 502"]);
    assert.deepEqual((await dashApt(id)).feeds.map(f => [f.source, f.ok, f.error]), [["airbnb", true, null], ["holidu", false, "HTTP 502"]]);
  } finally { setUrls(id); }
});

test("a future booking that left its portal's calendar is cancelled only after a second complete reading, and never with registered guests", async () => {
  const id = newApt("Casa Disdetta"), air = "https://www.airbnb.com/calendar/ical/dis.ics?s=secret-dis", bkg = "https://ical.booking.com/v1/export?t=secret-bkg";
  try {
    setUrls(id, air, bkg);
    const full = [ev("gone@airbnb.com", day(20), day(24)), ev("stays@airbnb.com", day(30), day(34)), ev("registered@airbnb.com", day(40), day(44)), ev("begun@airbnb.com", day(-2), day(3))];
    portals.set(air, ics(full)); portals.set(bkg, ics([ev("b1@booking.com", day(50), day(55), "Reserved")]));
    const t0 = Date.now();
    assert.equal((await sync(id, t0)).added, 5);
    const byUid = uid => db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND external_uid=?").get(id, uid);
    const status = () => Object.fromEntries(bookingsOf(id).map(b => [b.external_uid ? b.external_uid.split(":")[1].split("@")[0] : b.guest_name, b.status]));
    const manual = newBooking(id, day(60), day(63), { name: "Diretta" });
    db.prepare("INSERT INTO guests (booking_id,surname,name) VALUES (?,?,?)").run(byUid("airbnb:registered@airbnb.com").id, "Rossi", "Anna");
    const all = { begun: "confirmed", gone: "confirmed", stays: "confirmed", registered: "confirmed", b1: "confirmed", Diretta: "confirmed" };

    // Readings that are not one whole calendar take nothing away, however often and however much later they come.
    const half = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:stays@airbnb.com\r\nDTSTART;VALUE=DATE:20270101\r\nEND:VCALENDAR\r\n";
    for (const [answer, why] of [[{ status: 500 }, /HTTP 500/], [{ status: 404 }, /HTTP 404/], [{ status: 200, body: "<html><body>Please log in</body></html>" }, /not a complete calendar/],
      [ics([full[1]], { whole: false }), /not a complete calendar/], [half, /not a complete calendar/], ["", /not a complete calendar/], [new Error("socket hang up"), /socket hang up/]]) {
      portals.set(air, answer);
      for (const minutes of [1, 30, 600]) {
        const out = await sync(id, t0 + minutes * 60e3);
        assert.deepEqual([out.cancelled, out.missing, out.errors.length], [0, 0, 1]);
        assert.match(out.errors[0], why); assert.ok(out.errors[0].startsWith("www.airbnb.com: ")); assert.ok(!out.errors[0].includes("secret"), "the address stays out of the message");
      }
    }
    assert.deepEqual(status(), all);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings WHERE apartment_id=? AND feed_missing_at IS NOT NULL").get(id).c, 0);

    // A whole calendar that lists only one of them. First reading: noted, nothing cancelled.
    const t1 = t0 + 24 * 3600e3;
    portals.set(air, ics([full[1]]));
    let out = await sync(id, t1);
    assert.deepEqual([out.cancelled, out.missing, out.errors], [0, 1, []]);
    assert.deepEqual(status(), all);
    // a second reading too soon after it: still nothing
    out = await sync(id, t1 + I.MISSING_GRACE_MS - 1000);
    assert.deepEqual([out.cancelled, out.missing], [0, 1]); assert.deepEqual(status(), all);
    // a failed reading in between is no second reading
    portals.set(air, { status: 503 });
    out = await sync(id, t1 + I.MISSING_GRACE_MS + 1000);
    assert.equal(out.cancelled, 0); assert.deepEqual(status(), all);
    // the second whole reading, later than the grace: cancelled
    portals.set(air, ics([full[1]]));
    out = await sync(id, t1 + I.MISSING_GRACE_MS + 2000);
    assert.deepEqual([out.cancelled, out.missing, out.errors], [1, 0, []]);
    // Only the future stay without guests. Untouched: the one still listed, the one whose guests are registered, the
    // stay that has begun, the other portal's booking (it is in its own calendar) and the host's own booking.
    assert.deepEqual(status(), { ...all, gone: "cancelled" });
    assert.equal(byUid("airbnb:gone@airbnb.com").cancelled_by, "feed");
    out = await sync(id, t1 + 30 * 24 * 3600e3);
    assert.equal(out.cancelled, 0); assert.deepEqual(status(), { ...all, gone: "cancelled" }, "and it stays that way");

    // the cancelled stay frees its nights everywhere, and is nobody's guest
    assert.ok(!events(await feedBody(id)).some(e => e[0] === day(20)));
    assert.ok(!C.takenRanges(id).some(([f, t]) => f < day(24) && day(20) < t));
    assert.equal((await dashApt(id)).bookings.find(b => b.from_date === day(20)).status, "cancelled");

    // the portal lists it again (its calendar was incomplete, or the guest was put back): restored
    portals.set(air, ics([full[0], full[1]]));
    out = await sync(id, t1 + 3600e3);
    assert.deepEqual([out.restored, out.cancelled, out.added], [1, 0, 0]);
    const back = byUid("airbnb:gone@airbnb.com");
    assert.deepEqual([back.status, back.cancelled_by, back.feed_missing_at], ["confirmed", null, null]);
    assert.ok(events(await feedBody(id)).some(e => e[0] === day(20)));

    // a booking that is already filed with the police is never cancelled by an import
    db.prepare("UPDATE bookings SET status='filed' WHERE id=?").run(byUid("airbnb:stays@airbnb.com").id);
    portals.set(air, ics([]));
    const t2 = t1 + 48 * 3600e3;
    out = await sync(id, t2); assert.deepEqual([out.cancelled, out.missing], [0, 1]);
    out = await sync(id, t2 + I.MISSING_GRACE_MS + 1000); assert.deepEqual([out.cancelled, out.missing], [1, 0]);
    assert.deepEqual(status(), { ...all, gone: "cancelled", stays: "filed" });

    // The host puts the cancelled booking back by hand: it is the host's from then on, and the next readings leave it alone.
    const goneId = byUid("airbnb:gone@airbnb.com").id;
    assert.equal((await call("PUT", `/api/owner/bookings/${goneId}`, { status: "confirmed" }, { as: otherId })).status, 404);
    assert.equal((await call("PUT", `/api/owner/bookings/${goneId}`, { status: "confirmed" }, { as: hostId })).status, 200);
    await sync(id, t2 + 3600e3); out = await sync(id, t2 + 2 * 3600e3);
    assert.equal(out.cancelled, 0);
    assert.deepEqual(status(), { ...all, stays: "filed" });
    assert.equal(db.prepare("SELECT status FROM bookings WHERE id=?").get(manual).status, "confirmed");
  } finally { setUrls(id); }
});

/* ---------- overlaps ---------- */

test("entries of one apartment that share a night are reported to the host; stays that follow each other are not", async () => {
  const id = newApt("Casa Doppia"), air = "https://www.airbnb.com/calendar/ical/dop.ics?s=1", bkg = "https://ical.booking.com/v1/export?t=dop";
  const mine = (list, apt = id) => list.filter(o => o.apartment_id === apt);
  try {
    const direct = newBooking(id, day(10), day(15), { name: "Diretta Uno" });
    const next = newBooking(id, day(15), day(18), { name: "Subito Dopo" }); // arrives on the day the first one leaves: no overlap
    newBooking(id, day(12), day(13), { name: "Annullata", status: "cancelled" });
    newBooking(id, day(-20), day(-15), { name: "Passato Uno" }); newBooking(id, day(-18), day(-14), { name: "Passato Due" }); // over: nothing to sort out any more
    assert.deepEqual(mine(C.overlaps(hostId)), []);

    // a booking made on Airbnb in the hours before it read our calendar
    setUrls(id, air, bkg);
    portals.set(air, ics([ev("x1@airbnb.com", day(13), day(17))])); portals.set(bkg, ics([]));
    await sync(id);
    const x1 = db.prepare("SELECT id FROM bookings WHERE apartment_id=? AND source='airbnb'").get(id).id;
    let list = mine(C.overlaps(hostId));
    assert.deepEqual(list.map(o => [o.apt_name, o.from_date, o.to_date, o.mirror, o.a.kind, o.a.id, o.b.kind, o.b.id]),
      [["Casa Doppia", day(13), day(15), false, "booking", direct, "booking", x1], ["Casa Doppia", day(15), day(17), false, "booking", x1, "booking", next]]);
    assert.deepEqual([list[0].a.guest_name, list[0].b.source], ["Diretta Uno", "airbnb"]);
    // in the dashboard of the host it belongs to, and of nobody else
    const dash = (await call("GET", "/api/owner/dashboard", null, { as: hostId })).body;
    assert.deepEqual(mine(dash.overlaps), list);
    assert.deepEqual(mine((await call("GET", "/api/owner/dashboard", null, { as: otherId })).body.overlaps), []);
    assert.deepEqual(mine(C.overlaps(otherId)), []);

    // sorted out: the host moves one stay and the report is gone
    assert.equal((await call("PUT", `/api/owner/bookings/${direct}`, { from_date: day(8), to_date: day(13) }, { as: hostId })).status, 200);
    assert.equal((await call("PUT", `/api/owner/bookings/${next}`, { from_date: day(17), to_date: day(19) }, { as: hostId })).status, 200);
    assert.deepEqual(mine(C.overlaps(hostId)), []);

    // a range Booking.com closed, and a booking the host then enters into it: reported (a block and a booking)
    portals.set(bkg, ics([ev("k1@booking.com", day(40), day(45), "CLOSED - Not available")]));
    await sync(id);
    const closed = blocksOf(id)[0];
    assert.deepEqual([closed.source, closed.state], ["booking", "active"]);
    const r = await call("POST", `/api/owner/apartments/${id}/bookings`, { guest_name: "Dentro Al Blocco", from_date: day(42), to_date: day(44) }, { as: hostId });
    assert.equal(r.status, 200);
    list = mine(C.overlaps(hostId));
    assert.deepEqual(list.map(o => [o.from_date, o.to_date, o.mirror, o.a.kind, o.b.kind]), [[day(42), day(44), false, "block", "booking"]]);
    // two blocks on the same nights are no problem and no report
    assert.equal((await block(id, day(60), day(65))).status, 200);
    portals.set(bkg, ics([ev("k1@booking.com", day(40), day(45), "CLOSED - Not available"), ev("k2@booking.com", day(62), day(67), "CLOSED - Not available")]));
    await sync(id);
    assert.equal(blocksOf(id).filter(k => k.state === "active").length, 3);
    assert.equal(mine(C.overlaps(hostId)).length, 1);
  } finally { setUrls(id); }

  // A range a portal shows as closed on nights that are already booked here: the portal's copy of our calendar, or a
  // reservation made there. Only the host can tell, so it is shown, and both answers have a way out.
  const m = newApt("Casa Specchio"), url = "https://ical.booking.com/v1/export?t=mir";
  try {
    const stay = newBooking(m, day(10), day(15), { name: "Già Prenotato" });
    setUrls(m, url);
    const cal = ics([ev("m1@booking.com", day(10), day(15), "CLOSED - Not available"), ev("m2@booking.com", day(30), day(34), "CLOSED - Not available")]);
    portals.set(url, cal);
    await sync(m);
    const [copy, real] = blocksOf(m);
    assert.deepEqual([copy.state, real.state], ["mirror", "active"]);
    assert.deepEqual(mine(C.overlaps(hostId), m).map(o => [o.from_date, o.to_date, o.mirror]), [[day(10), day(15), true]]);
    const feedBefore = await feedBody(m);
    assert.deepEqual(events(feedBefore), [[day(10), day(15), "Reserved"], [day(30), day(34), "Not available"]]);

    // "only a copy": set aside; it stays aside for as long as the portal lists it
    assert.equal((await call("DELETE", `/api/owner/blocks/${copy.id}`, null, { as: otherId })).status, 404);
    assert.equal((await call("DELETE", `/api/owner/blocks/${copy.id}`, null, { as: hostId })).status, 200);
    assert.deepEqual(mine(C.overlaps(hostId), m), []);
    await sync(m); await sync(m);
    assert.deepEqual(blocksOf(m).map(k => k.state), ["dismissed", "active"]);
    assert.deepEqual(mine(C.overlaps(hostId), m), []); assert.equal(await feedBody(m), feedBefore);
    assert.deepEqual((await dashApt(m)).blocks.map(k => k.id), [real.id], "what was set aside is not shown as a block");

    // "a reservation": the closed range becomes a booking, which keeps following the portal's calendar
    assert.equal((await call("POST", `/api/owner/apartments/${m}/bookings`, { guest_name: "X", from_date: day(30), to_date: day(34), block_id: 999999 }, { as: hostId })).status, 409);
    const elsewhere = newApt("Casa Altra");
    assert.equal((await call("POST", `/api/owner/apartments/${elsewhere}/bookings`, { guest_name: "X", from_date: day(30), to_date: day(34), block_id: real.id }, { as: hostId })).status, 409, "a block of another apartment");
    const own = (await block(m, day(50), day(52))).body.id;
    assert.equal((await call("POST", `/api/owner/apartments/${m}/bookings`, { guest_name: "X", from_date: day(50), to_date: day(52), block_id: own }, { as: hostId })).status, 409, "the host's own block is no reservation");
    const made = await call("POST", `/api/owner/apartments/${m}/bookings`, { guest_name: "Ospite Booking", from_date: day(30), to_date: day(34), pax: 2, block_id: real.id }, { as: hostId });
    assert.equal(made.status, 200);
    const bk = db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND guest_name='Ospite Booking'").get(m);
    assert.deepEqual([bk.source, bk.external_uid, bk.feed_key, bk.status], ["booking", "booking:m2@booking.com", I.feedKey(url), "confirmed"]);
    assert.equal(blocksOf(m).some(k => k.id === real.id), false);
    assert.deepEqual(events(await feedBody(m)).filter(e => e[0] === day(30)), [[day(30), day(34), "Reserved"]]);
    let out = await sync(m);
    assert.deepEqual([out.added, out.updated, out.cancelled], [0, 0, 0], "the next reading finds the booking, not a new closed range");
    assert.equal(bookingsOf(m).length, 2); assert.equal(blocksOf(m).filter(k => k.source !== "manual").length, 1);
    // the portal moves it: the booking moves; the portal drops it: cancelled after the second reading
    portals.set(url, ics([ev("m1@booking.com", day(10), day(15), "CLOSED - Not available"), ev("m2@booking.com", day(31), day(35), "CLOSED - Not available")]));
    out = await sync(m); assert.equal(out.updated, 1);
    assert.deepEqual([bookingsOf(m)[1].from_date, bookingsOf(m)[1].to_date], [day(31), day(35)]);
    portals.set(url, ics([ev("m1@booking.com", day(10), day(15), "CLOSED - Not available")]));
    const t = Date.now() + 3600e3;
    await sync(m, t); out = await sync(m, t + I.MISSING_GRACE_MS + 1000);
    assert.equal(out.cancelled, 1);
    assert.deepEqual(bookingsOf(m).map(b => [b.id === stay, b.status]), [[true, "confirmed"], [false, "cancelled"]]);
  } finally { setUrls(m); }
});

/* ---------- the public page: dates that are taken ---------- */

test("a booking request for dates that are taken is refused, and the page can ask which dates are taken, dates only", async () => {
  const id = newApt("Casa Richiesta"), today = C.todayInTown();
  newBooking(id, day(-2), day(3), { name: "In Casa Ora" });
  newBooking(id, day(40), day(45), { name: "Segreta Persona", email: "segreta@example.org" });
  newBooking(id, day(45), day(47), { name: "Subito Dopo" }); // no free night between the two: one range
  newBooking(id, day(60), day(62), { name: "Annullata", status: "cancelled" });
  assert.equal((await block(id, day(70), day(75), "privato")).status, 200);
  const K = db.prepare("INSERT INTO blocks (apartment_id,from_date,to_date,source,state,external_uid) VALUES (?,?,?,?,?,?)");
  K.run(id, day(80), day(83), "airbnb", "mirror", "airbnb:r1"); K.run(id, day(90), day(93), "airbnb", "dismissed", "airbnb:r2");
  const body = (from, to, patch = {}) => ({ apartment_id: id, name: "Greta Sommer", email: "greta@example.org", phone: "", from_date: from, to_date: to, pax: 2, message: "", lang: "de", consent: true, website: "", ...patch });
  const ask = (from, to, patch) => call("POST", "/api/public/enquiries", body(from, to, patch));
  const stored = () => db.prepare("SELECT COUNT(*) c FROM enquiries WHERE apartment_id=?").get(id).c, mails = () => db.prepare("SELECT COUNT(*) c FROM outbox").get().c, mailsBefore = mails();

  for (const [f, t] of [[day(38), day(41)], [day(44), day(46)], [day(41), day(43)], [day(46), day(50)], [day(39), day(48)], [day(74), day(76)], [day(69), day(71)], [day(1), day(5)]]) {
    const r = await ask(f, t);
    assert.equal(r.status, 400, `${f} → ${t}`); assert.deepEqual(r.body, { error: "taken" });
  }
  assert.equal(stored(), 0, "a refused request is not stored and not mailed");
  assert.equal(mails(), mailsBefore, "no mail to the host about a request that was refused");
  // the order of the answers: what is wrong with the dates themselves comes first, "taken" before guests and consent
  assert.deepEqual((await ask(day(44), day(43))).body, { error: "order" });
  assert.deepEqual((await ask(day(44), day(46), { pax: 99, consent: false })).body, { error: "taken" });
  assert.deepEqual((await ask(day(50), day(53), { pax: 99 })).body, { error: "pax" });

  // free: up to an arrival, from a departure on, the nights of the cancelled stay, beside the block, and where a portal only shows a copy
  for (const [f, t] of [[day(36), day(40)], [day(47), day(50)], [day(60), day(62)], [day(75), day(78)], [day(80), day(83)], [day(3), day(6)]]) assert.equal((await ask(f, t)).status, 200, `${f} → ${t}`);
  assert.equal(stored(), 6);

  // the check itself (src/listing.js): the ranges are handed in, none means no check
  const row = aptRow(id);
  assert.deepEqual(L.validateEnquiry(body(day(44), day(46)), row, today, [[day(40), day(47)]]), { ok: false, error: "taken" });
  assert.equal(L.validateEnquiry(body(day(47), day(49)), row, today, [[day(40), day(47)], [day(49), day(52)]]).ok, true, "between two stays, arriving and leaving on their days");
  assert.equal(L.validateEnquiry(body(day(44), day(46)), row, today, []).ok, true);
  assert.equal(L.validateEnquiry(body(day(44), day(46)), row, today).ok, true);

  // what the page may know: merged ranges from today on. A request is not a booking, so the six above changed nothing.
  const r = await call("GET", `/api/public/apartments/${id}/taken`);
  assert.equal(r.status, 200); assert.match(r.headers.get("cache-control"), /max-age=60/);
  assert.deepEqual(r.body, { taken: [[today, day(3)], [day(40), day(47)], [day(70), day(75)]] });
  assert.deepEqual(C.takenRanges(id, today), r.body.taken);
  for (const secret of ["Segreta", "segreta@", "privato", "airbnb", "Subito", "In Casa", "booking", "block", "guest"]) assert.ok(!JSON.stringify(r.body).includes(secret), secret);
  // only for apartments that take requests on the page
  const withPage = newApt("Casa Con Pagina", { listing: { ...LISTING, booking_id: 52103290 } }); newBooking(withPage, day(10), day(12));
  const hidden = newApt("Casa Nascosta", { listed: 0 }); newBooking(hidden, day(10), day(12));
  const farAway = newApt("Casa Altrove", { city: "Monterosso al Mare" }), longTerm = newApt("Affitto Lungo Tre", { type: "LT" });
  for (const bad of [withPage, hidden, farAway, longTerm, 999999, "abc", "1e3", `${id}x`]) {
    const no = await call("GET", `/api/public/apartments/${bad}/taken`);
    assert.equal(no.status, 404, String(bad)); assert.deepEqual(no.body, { error: "apartment" });
  }
});

test("the page says in all four languages that dates are taken, and shows them in the request form", () => {
  const box = {}; vm.runInNewContext(fs.readFileSync("public/levanto-i18n.js", "utf8"), box);
  const T = box.LEVANTO_I18N;
  assert.deepEqual(Object.keys(T).sort(), ["de", "en", "fr", "it"]);
  for (const lang of Object.keys(T)) {
    for (const key of ["e_taken", "rq_taken", "rq_taken_note", "rq_taken_more_one", "rq_taken_more_other"]) assert.ok(typeof T[lang][key] === "string" && T[lang][key].trim().length > 3, `${lang}.${key}`);
    assert.notEqual(T[lang].e_taken, T[lang].e_generic); assert.notEqual(T[lang].e_taken, T[lang].e_dates);
    if (lang !== "en") assert.notEqual(T[lang].e_taken, T.en.e_taken, lang + " is not translated");
    assert.ok(T[lang].rq_taken_more_one.includes("{n}") && T[lang].rq_taken_more_other.includes("{n}"));
  }
  const script = fs.readFileSync("public/levanto.js", "utf8"), html = fs.readFileSync("public/levanto.html", "utf8");
  assert.ok(/CODES = \[[^\]]*"taken"/.test(script), "the page knows the answer \"taken\"");
  assert.ok(script.includes("/taken`"), "the page asks which dates are taken");
  assert.ok(/id="rqTaken"[^>]*hidden/.test(html) && html.includes('id="rqTakenList"'));
  assert.ok(html.includes(`data-i18n="rq_taken">${T.en.rq_taken}<`) && html.includes(`data-i18n="rq_taken_note">${T.en.rq_taken_note}<`));
  assert.ok(!/style=/.test(html.slice(html.indexOf('id="rqTaken"'), html.indexOf('id="rqPax"'))), "no inline style: the page's policy forbids it");
});
