/**
 * Who gets in, for how long, and what is left behind: the check-in link (what a guest may store with it, when it
 * ends), the hosts' logins (a new password and logging out end them), and the files that go with deleted rows.
 * Runs on its own database with mock e-mail.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import express from "express";
import cookieSession from "cookie-session";

process.env.DB_PATH = "./data/test-access.db";
process.env.UPLOAD_DIR = "./data/test-access-uploads";
process.env.BASE_URL = "https://stay.example.test";
process.env.BACKUP_DIR = "./data/test-access-backups";
for (const k of ["DEMO_LOGIN", "DEMO_REQUESTS", "REGISTRATION", "LISTING_HOSTS", "SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "ADMIN_EMAIL", "AI_PROVIDER", "GUEST_LINK_DAYS", "ID_RETENTION_DAYS"]) process.env[k] = "";
for (const ext of ["", "-wal", "-shm"]) fs.rmSync(process.env.DB_PATH + ext, { force: true });
for (const d of [process.env.UPLOAD_DIR, process.env.BACKUP_DIR]) fs.rmSync(d, { recursive: true, force: true });

const { db } = await import("../src/db.js");
const { cfg } = await import("../src/config.js");
const { addDays, todayInTown } = await import("../src/calendar.js");
const C = await import("../src/checkin.js");
const { purgeLogins } = await import("../src/logins.js");
const { emptyTrash, purgeGenerated } = await import("../src/files.js");
const { purgeIdScans } = await import("../src/jobs/reminders.js");
const { daily } = await import("../src/jobs/scheduler.js");
const { syncApartment } = await import("../src/integrations/ical.js");
const { default: guest } = await import("../src/routes/guest.js");
const { default: tenant } = await import("../src/routes/tenant.js");
const { default: owner } = await import("../src/routes/owner.js");
const { default: auth } = await import("../src/routes/auth.js");

const app = express();
app.use(express.json());
app.use(cookieSession({ name: "sg", secret: "test-secret", maxAge: 864e5, sameSite: "lax", httpOnly: true }));
app.use("/api/auth", auth); app.use("/api/owner", owner); app.use("/api/guest", guest); app.use("/api/tenant", tenant);
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
const server = app.listen(0);
await new Promise(resolve => server.once("listening", resolve));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
/** A browser of its own, which keeps its cookies; `copy` is a second one with the same cookies (a stolen cookie). */
const browser = (jar = new Map()) => {
  const call = async (method, url, body) => {
    const form = body instanceof FormData;
    const r = await fetch(base + url, { method, body: body == null ? undefined : form ? body : JSON.stringify(body), headers: { ...(form ? {} : { "Content-Type": "application/json" }), ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}) } });
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(";"), i = pair.indexOf("="), k = pair.slice(0, i), v = pair.slice(i + 1); if (v) jar.set(k, v); else jar.delete(k); }
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  call.copy = () => browser(new Map(jar));
  return call;
};
const PASS = "a-long-password", day = n => addDays(todayInTown(), n);
const host = browser();
assert.equal((await host("POST", "/api/auth/register", { name: "Anna", email: "anna@example.org", password: PASS })).status, 200);
const newApt = async (type = "ST") => (await host("POST", "/api/owner/apartments", { type, name: "Casa " + type, city: "Levanto", access_notes: "Code 4711" })).body.id;
const aptId = await newApt();
const newBooking = async (from = day(-1), to = day(2), extra = {}) => { const r = await host("POST", `/api/owner/apartments/${aptId}/bookings`, { guest_name: "Gast", from_date: from, to_date: to, pax: 2, ...extra }); assert.equal(r.status, 200, JSON.stringify(r.body)); return { id: r.body.id, token: r.body.link.split("/").pop() }; };
const row = id => db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
const visitor = browser();
const G = { surname: "Rossi", name: "Mario", birth_date: "1980-05-06", citizenship: "ITA", doc_type: "passport", doc_number: "YA1234567" };

/* ---------- the check-in link: what a guest may store ---------- */

test("a guest cannot store anything but real dates, a number of guests and a language of the page", async () => {
  const b = await newBooking(day(10), day(14)), put = body => visitor("PUT", `/api/guest/${b.token}/times`, body);
  const before = row(b.id);
  const script = "<img src=x onerror=alert(1)>";
  for (const [body, code] of [
    [{ from_date: day(10) + script }, "dates"], [{ to_date: script }, "dates"], [{ from_date: "2026-02-30" }, "dates"], [{ from_date: ["2027-01-01"] }, "dates"], [{ from_date: { a: 1 } }, "dates"],
    [{ from_date: day(14), to_date: day(14) }, "dates"], [{ from_date: day(15), to_date: day(12) }, "dates"],
    [{ pax: 0 }, "pax"], [{ pax: -3 }, "pax"], [{ pax: 2.5 }, "pax"], [{ pax: 1000 }, "pax"], [{ pax: script }, "pax"], [{ pax: [3] }, "pax"],
    [{ lang: script }, "lang"], [{ lang: "constructor" }, "lang"], [{ lang: ["de"] }, "lang"],
  ]) { const r = await put(body); assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.body.code, code, JSON.stringify(body)); }
  assert.deepEqual(row(b.id), before, "nothing of it is stored");

  // what the page itself sends
  assert.equal((await put({ lang: "de" })).status, 200);
  assert.equal((await put({ from_date: day(11), to_date: day(14), pax: "3" })).status, 200);
  assert.equal((await put({ from_date: "", to_date: null, pax: "" })).status, 200, "empty means unchanged, as before");
  const after = row(b.id);
  assert.deepEqual([after.from_date, after.to_date, after.pax, after.lang], [day(11), day(14), 3, "de"]);
});

test("a guest's corrections of the dates stay near what the host or the portal entered, however often they are made", async () => {
  const b = await newBooking(day(10), day(14)), put = (from_date, to_date) => visitor("PUT", `/api/guest/${b.token}/times`, { from_date, to_date });
  assert.equal((await put(day(10), day(14 + C.GUEST_SHIFT_DAYS + 1))).body.code, "dates_far");
  assert.equal((await put(day(10), day(14 + C.GUEST_SHIFT_DAYS))).status, 200);
  assert.equal((await put(day(10), day(14 + C.GUEST_SHIFT_DAYS + 1))).body.code, "dates_far", "a second step does not reach further than the first");
  assert.equal((await put(day(10 - C.GUEST_SHIFT_DAYS - 1), day(14))).body.code, "dates_far");
  assert.equal((await put(day(10 - C.GUEST_SHIFT_DAYS), day(14))).status, 200); assert.equal((await put(day(10 - C.GUEST_SHIFT_DAYS - 1), day(14))).body.code, "dates_far", "nor does a second step of the arrival");
  assert.deepEqual([row(b.id).booked_from, row(b.id).booked_to], [day(10), day(14)]);
  assert.equal((await put(day(10), day(14))).status, 200); assert.deepEqual([row(b.id).booked_from, row(b.id).booked_to], [null, null], "put back: nothing is changed any more");
  assert.equal((await put(day(10), day(15))).status, 200);
  // dates the host enters are the new measure
  assert.equal((await host("PUT", `/api/owner/bookings/${b.id}`, { from_date: day(40), to_date: day(44) })).status, 200);
  assert.deepEqual([row(b.id).booked_from, row(b.id).booked_to], [null, null]);
  assert.equal((await put(day(41), day(45))).status, 200);
  assert.equal((await put(day(10), day(14))).body.code, "dates_far");
  // and so are dates that a portal's calendar brings
  const url = "https://www.airbnb.com/calendar/ical/1.ics", ymd = d => d.replace(/-/g, "");
  const ics = (from, to) => async () => ({ ok: true, status: 200, text: async () => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a1@airbnb.com\r\nDTSTART;VALUE=DATE:${ymd(from)}\r\nDTEND;VALUE=DATE:${ymd(to)}\r\nSUMMARY:Reserved\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n` });
  const second = await newApt(); db.prepare("UPDATE apartments SET ical_urls=? WHERE id=?").run(url, second);
  const apt = () => db.prepare("SELECT * FROM apartments WHERE id=?").get(second), imported = () => db.prepare("SELECT * FROM bookings WHERE apartment_id=?").get(second);
  await syncApartment(apt(), { fetchImpl: ics(day(20), day(25)) });
  assert.equal((await visitor("PUT", `/api/guest/${imported().token}/times`, { to_date: day(26) })).status, 200); assert.equal(imported().booked_to, day(25));
  await syncApartment(apt(), { fetchImpl: ics(day(60), day(65)) });
  assert.deepEqual([imported().from_date, imported().to_date, imported().booked_from, imported().booked_to], [day(60), day(65), null, null]);
  await host("DELETE", `/api/owner/apartments/${second}`);
});

test("a registered guest: plain text of a sensible length, a real birth date, an exemption the apartment has", async () => {
  const b = await newBooking(day(1), day(3)), post = body => visitor("POST", `/api/guest/${b.token}/guests`, body), count = () => db.prepare("SELECT COUNT(*) c FROM guests WHERE booking_id=?").get(b.id).c;
  for (const [patch, code] of [
    [{ birth_date: "1980-05-06<img src=x onerror=alert(1)>" }, "birth"], [{ birth_date: "1980-02-31" }, "birth"], [{ birth_date: day(1) }, "birth"], [{ birth_date: "0980-05-06" }, "birth"], [{ birth_date: 19800506 }, "birth"], [{ birth_date: "" }, "required"],
    [{ surname: "" }, "required"], [{ name: " \n " }, "required"], [{ surname: "x".repeat(101) }, "text"], [{ surname: { a: 1 } }, "text"], [{ doc_number: "9".repeat(41) }, "text"], [{ exemption: "<b>free</b>" }, "exemption"], [{ exemption: "police" }, "exemption"],
  ]) { const r = await post({ ...G, ...patch }); assert.equal(r.status, 400, JSON.stringify(patch)); assert.equal(r.body.code, code, JSON.stringify(patch)); }
  assert.equal(count(), 0);
  assert.equal((await post({ ...G, surname: "D'Angelo\r\n  Müller", sex: "X<", doc_type: "<i>", doc_number: 1234567, exemption: "resident" })).status, 200);
  const g = db.prepare("SELECT * FROM guests WHERE booking_id=?").get(b.id);
  assert.deepEqual([g.surname, g.sex, g.doc_type, g.doc_number, g.exemption, g.birth_date], ["D'Angelo   Müller", "", "", "1234567", "resident", "1980-05-06"], "a line break would start a new record in the police file");
  assert.equal((await host("PUT", `/api/owner/guests/${g.id}`, { birth_date: "<b>" })).status, 400);
  assert.equal((await host("PUT", `/api/owner/guests/${g.id}`, { birth_date: "1981-05-06" })).status, 200);
});

test("the host's own bookings are checked too, and what the forms send still works", async () => {
  const post = body => host("POST", `/api/owner/apartments/${aptId}/bookings`, { guest_name: "G", from_date: day(1), to_date: day(2), ...body });
  for (const bad of [{ from_date: "<b>" }, { to_date: "31.12.2026" }, { to_date: day(1) }, { to_date: day(0) }, { pax: "many" }, { pax: 99 }, { lang: "<b>" }]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
  for (const ok of [{ pax: "2" }, {}, { pax: "", lang: "" }, { lang: "fr" }, { lang: null }]) assert.equal((await post(ok)).status, 200, JSON.stringify(ok));
  const b = await newBooking(), put = body => host("PUT", `/api/owner/bookings/${b.id}`, body);
  for (const bad of [{ from_date: "x" }, { to_date: day(-5) }, { pax: "x" }, { pax: null }, { status: "<b>" }, { lang: "xx" }]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  for (const ok of [{ status: "cancelled" }, { status: "confirmed" }, { to_date: day(4) }, { pax: "4" }, { email: "g@example.org", lang: null }]) assert.equal((await put(ok)).status, 200, JSON.stringify(ok));
  assert.deepEqual([row(b.id).to_date, row(b.id).pax, row(b.id).status, row(b.id).email], [day(4), 4, "confirmed", "g@example.org"]);
});

/** The page scripts, run against a bare stand-in for the browser: enough to build their HTML. */
const pageContext = files => {
  const el = () => ({ innerHTML: "", textContent: "", value: "", hidden: false, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], appendChild() {} });
  const els = {}, c = { console, URLSearchParams, URL, Intl, Date, JSON, Math, setTimeout, clearTimeout, setInterval, clearInterval, FormData, navigator: { language: "de" }, localStorage: { getItem: () => null, setItem() {} }, location: { pathname: "/g/x", search: "" }, history: { replaceState() {} },
    document: { documentElement: {}, body: el(), activeElement: null, getElementById: id => (els[id] ||= el()), querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {} }, addEventListener() {}, MutationObserver: class { observe() {} disconnect() {} }, fetch: () => new Promise(() => {}) };
  c.window = c; vm.createContext(c);
  for (const f of files) vm.runInContext(f.endsWith(".js") ? fs.readFileSync(f, "utf8") : [...fs.readFileSync(f, "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join("\n"), c);
  c.els = els; return c;
};
/** What a browser makes of an attribute's text: the entities decoded once. */
const decoded = s => s.replace(/&(quot|lt|gt|#39|amp);/g, (_, e) => ({ quot: '"', lt: "<", gt: ">", "#39": "'", amp: "&" })[e]);
const EVIL = `<img src=x onerror=boom()>`, QUOTE = `x&quot;});boom();({y:&quot;`;

test("every view and dialog of the dashboard shows stored values as text, whatever they are (all but the assistant that sets up a portal)", async () => {
  // such values can no longer be stored through the app; the pages must not depend on that
  const c = pageContext(["public/shared.js", "public/i18n.js", "public/owner-i18n.js", "public/owner.js"]);
  const D8 = day(2), E8 = day(5), T8 = "2026-12-23T10:00:00.000Z", evil = (...keys) => Object.fromEntries(keys.map(k => [k, EVIL]));
  const guestRow = { id: 7, booking_id: 1, ...evil("name", "birth_date", "citizenship", "doc_type", "doc_number", "doc_issuer", "birth_place", "exemption"), surname: QUOTE, is_main: 1, missing: [], resolved: { comuneNascita: EVIL, cittadinanza: EVIL }, labels: { cittadinanza: EVIL } };
  const booking = { id: 1, ...evil("guest_name", "apt_name", "email", "from_date", "to_date", "booked_from", "booked_to", "source", "feed_key", "id_verified_method", "pax"), status: "confirmed", token: "t", tax: { total: 1, lines: [{ guest: EVIL, reason: EVIL, amount: 1 }] }, readiness: [EVIL], not_filed: [EVIL], guests: [guestRow, { ...guestRow, id: 8, surname: EVIL }], documents: [{ id: 1, original_name: EVIL, delete_after: T8 }], filings: [{ id: 1, kind: "alloggiati", status: "prepared", created_at: T8, payload: JSON.stringify([EVIL]), error: EVIL, receipt: EVIL }] };
  const listed = { ...booking, tax: 1, nights: 1, guests: 1, readiness: [], not_filed: [] }, dated = { ...listed, from_date: D8, to_date: E8 };
  const enquiry = { id: 1, apartment_id: 1, ...evil("name", "email", "phone", "message", "apt_name", "lang", "pax"), from_date: D8, to_date: E8, created_at: T8 };
  const st = { id: 1, type: "ST", ...evil("name", "city", "address", "checkin", "checkout", "cin", "cir", "access_notes", "ical_urls", "comune_portal_id", "istat_portal_id", "not_shown"), listed: 1, listing: JSON.stringify({ desc: { de: EVIL } }), feeds: [{ key: "k", source: EVIL, host: EVIL, at: T8, ok: false, error: EVIL }], blocks: [{ id: 1, from_date: D8, to_date: E8, note: EVIL, source: "manual", state: "active" }, { id: 2, from_date: EVIL, to_date: EVIL, note: EVIL, source: EVIL, state: "active" }], feed_url: "https://stay.example.test/cal/x.ics", rules: { rate: EVIL, exempt_under_age: EVIL, max_nights: EVIL, seasons: [{ from: EVIL, to: EVIL, rate: EVIL }] }, taxPaid: [{ id: 1, period: EVIL, amount: 1, paid_at: T8, reference: EVIL, has_receipt: 1 }], bookings: [listed, dated] };
  const invoice = { id: 1, ...evil("period", "due_date", "paid_via"), amount: 1, status: "overdue", paid_at: T8 };
  const lt = { id: 2, type: "LT", ...evil("name", "city", "address", "due_day", "rent", "utilities", "deposit"), light: "r", tenant: { id: 3, ...evil("name", "email", "phone", "since", "deposit_received_at", "deposit_returned_at"), token: "t", deposit_deductions: JSON.stringify([{ what: EVIL, amount: EVIL }]) }, invoices: [invoice], current: invoice, reminders: [{ sent_at: T8, step: 1, channel: EVIL }], docs: [{ id: 1, kind: EVIL, original_name: EVIL, uploaded_at: T8, status: "pending", note: EVIL }] };
  const portal = { id: 1, type: "comune", ...evil("name", "url"), has_creds: 1, recipe: JSON.stringify({ name: EVIL, steps: [{ action: "fill", selector: EVIL, value: EVIL }] }) };
  c.__evil = evil("surname", "name", "sex", "birth_date", "birth_place", "citizenship", "doc_type", "doc_number", "doc_issuer", "exemption");
  c.__D = { apartments: [st, lt], enquiries: [enquiry], settings: { enabled: 1, steps: [{ days: EVIL, channel: "email", label: EVIL }], auto_file: 1, lang: "de" }, portals: [portal], taxHistory: [{ period: EVIL, paid: 5 }], baseUrl: "https://stay.example.test", town: { name: "Levanto", tax: {} }, pageRequests: true,
    deadlines: [{ ...dated, apt: EVIL, hoursLeft: 3, limitHours: 24, problems: [EVIL] }], overlaps: [{ apartment_id: 1, apt_name: EVIL, a: { kind: "booking", id: 1, guest_name: EVIL, source: EVIL, from_date: D8, to_date: E8 }, b: { kind: "block", id: 1, note: EVIL, source: EVIL, from_date: D8, to_date: E8 }, from_date: D8, to_date: E8 }], plan: { plan: "free", status: "active", ok: true }, owner: evil("name", "email"), features: { ai: false, aiStatus: { enabled: true, detail: EVIL }, placeholders: {}, placeholderLabels: {}, filePlaceholders: {} } };
  const shown = [], keep = (what, html) => { shown.push(what); assert.equal(/<img src=x/i.test(html), false, `${what}: …${html.slice(Math.max(0, html.indexOf("<img src=x") - 90), html.indexOf("<img src=x") + 30)}`); return html; };
  let html = ""; const opened = []; c.modal = h => { html = h; opened.push(h); return { remove() {}, querySelector: () => null }; };
  const answers = { "/owner/bookings/1": booking, "/owner/filings": ["awaiting-review", "sent", EVIL].map((status, id) => ({ id, ...evil("kind", "apt_name", "guest_name", "error", "receipt"), status, payload: JSON.stringify({ period: EVIL }), created_at: T8, screenshot: "x" })), "/owner/outbox": [{ id: 1, ...evil("to_addr", "subject", "body", "channel", "status"), created_at: T8 }], "/owner/billing": { plan: "free", status: "active", ok: true }, "/owner/portals/known": { portals: [] } };
  c.api = async url => { assert.ok(url in answers, url); return answers[url]; };
  const run = code => vm.runInContext(code, c), pageHtml = () => Object.values(c.els).map(e => e.innerHTML).join("\n");
  run("D = __D; setLang('en');");

  for (const [name, code] of [["today", "tab = 'today'; view = {}; renderToday()"], ["short-term list", "tab = 'st'; view = {}; renderST()"], ["short-term apartment", "view = { apt: 1 }; renderSTDetail(1)"], ["long-term list", "tab = 'lt'; view = {}; renderLT()"], ["long-term apartment", "view = { apt: 2 }; renderLTDetail(2)"], ["portals", "tab = 'portals'; view = {}; renderPortals()"], ["account", "renderAccount()"], ["tax chart", "document.getElementById('chart').innerHTML = taxChart()"]]) {
    for (const e of Object.values(c.els)) e.innerHTML = "";
    await run(code); const out = keep(name, pageHtml()); assert.ok(out.includes("&lt;img"), name + ": the values are on the page");
  }
  for (const [name, code] of [["booking", "bookingDetail(1)"], ["dates of a booking", "stayForm(1, { from: __D.apartments[0].name, to: __D.apartments[0].name, pax: __D.apartments[0].name, portal: __D.apartments[0].name })"], ["request", "requestDetail(1)"], ["calendar day", `calDay(1, '${day(3)}')`], ["deposit", "depositForm(3, { r: __D.apartments[0].name, b: __D.apartments[0].name, d: [{ what: __D.apartments[0].name, amount: __D.apartments[0].name }] })"], ["short-term form", "aptForm('ST', 1)"], ["long-term form", "aptForm('LT', 2)"], ["portal form", "portalForm(D.portals[0])"], ["guest form", "guestEdit(7, __evil)"], ["booking from a request", "bookingForm(1, D.enquiries[0])"], ["filing form", "runFiling(1, 'comune')"]]) {
    html = ""; await run(code); assert.ok(keep(name, html).includes("&lt;img"), name + ": the values are in the dialog");
  }
  assert.equal(shown.length, 19);
  // the search in the police's code table: what it finds goes into the page and into an onclick
  { const field = { value: "x" }, res = { innerHTML: "" }, other = {}; const modal = c.modal, timer = c.setTimeout; c.modal = (_h, on) => on({ querySelector: s => (s === "#q" ? field : s === "#res" ? res : other) }); let typed; c.setTimeout = f => { typed = f; };
    answers["/owner/codes/search?tipo=Luoghi&q=x"] = [{ code: "l'" + QUOTE, label: EVIL, extra: EVIL }]; run("fixCode(7, 'cittadinanza', 'Luoghi')"); field.oninput(); await typed(); c.modal = modal; c.setTimeout = timer;
    keep("code search", res.innerHTML); assert.ok(res.innerHTML.includes("&lt;img")); let code; vm.runInNewContext(decoded(/onclick="([^"]*)"/.exec(res.innerHTML)[1]), { saveCode: (_g, _f, v) => { code = v; } }); assert.equal(code, "l'" + QUOTE); }
  // the same tenant before the deposit went back and before the rent was paid, a paid plan, a photo
  Object.assign(lt.tenant, { deposit_returned_at: null }); invoice.paid_at = null; lt.photo = st.photo = `"${EVIL}`; Object.assign(c.__D.plan, { plan: EVIL, status: EVIL, trialEnds: null });
  for (const code of ["view = { apt: 2 }; renderLTDetail(2)", "renderAccount()", "view = {}; renderST()", "view = {}; renderLT()", "view = { apt: 1 }; renderSTDetail(1)"]) { for (const e of Object.values(c.els)) e.innerHTML = ""; await run(code); keep(code, pageHtml()); }

  // the edit buttons carry their data inside an onclick: decoded once, it must be one call with the data in it
  await run("bookingDetail(1)");
  const booked = opened.at(-1), call = name => decoded(new RegExp(`onclick="(${name}\\([^"]*\\))"`).exec(booked)[1]);
  let got = null, boom = false; const world = { guestEdit: (_id, g) => { got = g; }, stayForm: (_id, s) => { got = s; }, boom: () => { boom = true; } };
  vm.runInNewContext(/onclick="(guestEdit\(7[^"]*\))"/.exec(booked)[1].replace(/&(quot|lt|gt|amp);/g, m => decoded(m)), world); assert.equal(got.surname, QUOTE); assert.equal(got.birth_date, EVIL);
  vm.runInNewContext(call("stayForm"), world); assert.equal(got.from, EVIL); assert.equal(boom, false);
});

test("the check-in page shows stored values as text, and says in every language why a link is closed or a value refused", () => {
  const c = pageContext(["public/shared.js", "public/i18n.js", "public/guest.html"]);
  c.__b = { apt_name: EVIL, address: EVIL, city: EVIL, from_date: EVIL, to_date: EVIL, checkin: EVIL, checkout: EVIL, pax: 2, nights: 1, guests: [{ id: 1, surname: EVIL, name: EVIL, birth_date: EVIL, citizenship: EVIL, doc_type: EVIL, exemption: EVIL }], tax: { total: 1, lines: [] }, exemptions: [EVIL], access_notes: null, access_ended: true };
  vm.runInContext(`B = __b; setLang("de"); render();`, c);
  const html = c.els.main.innerHTML;
  assert.ok(html.includes("&lt;img")); assert.equal(html.includes("<img src=x"), false); assert.ok(html.includes("Nach der Abreise nicht mehr sichtbar"));
  vm.runInContext(`B = { ...__b, access_notes: "Code 4711 " + __b.city, access_ended: false }; render();`, c); assert.ok(c.els.main.innerHTML.includes("Code 4711 &lt;img")); assert.equal(c.els.main.innerHTML.includes("<img src=x"), false);
  assert.equal(+/id="npax"[^>]*max="(\d+)"/.exec(c.els.main.innerHTML)[1], C.MAX_PAX, "the page takes as many guests as the server");
  let form = ""; c.modal = h => { form = h; }; vm.runInContext(`guestForm({})`, c); assert.equal(form.includes("<img src=x"), false);
  for (const l of ["it", "en", "de", "fr"]) {
    vm.runInContext(`setLang("${l}")`, c);
    for (const k of ["link_over", "link_cancelled", "link_unknown", "link_closed_hint", "link_unknown_hint", "access_ended", "err_dates", "err_dates_far", "err_dates_late", "err_pax", "err_required", "err_birth", "err_text", "err_exemption"]) {
      const s = vm.runInContext(`T["${l}"]["${k}"]`, c); assert.ok(s, `${l} ${k}`);
      if (k === "err_dates_far") assert.match(s, new RegExp(`\\b${C.GUEST_SHIFT_DAYS}\\b`));
    }
  }
});

test("the tenant's page shows stored values as text", () => {
  const c = pageContext(["public/shared.js", "public/i18n.js", "public/tenant.html"]), T8 = "2026-12-23T10:00:00.000Z", evil = (...keys) => Object.fromEntries(keys.map(k => [k, EVIL]));
  const inv = { id: 1, ...evil("period", "due_date"), amount: 1, status: "open", paid_at: T8 };
  c.__t = { tenant: { ...evil("name", "email", "since"), hasPassword: true, lang: "de" }, apartment: { ...evil("name", "city", "address", "due_day", "rent", "utilities"), photo: `"${EVIL}` }, deposit: { amount: 1, ...evil("received_at", "returned_at"), deductions: [evil("what", "amount")] }, owner: evil("name", "email"), invoices: [inv], documents: [{ kind: "id", uploaded: { original_name: EVIL, note: EVIL, uploaded_at: T8, status: "rejected" } }], lastReminder: { sent_at: T8 }, payOnline: true };
  vm.runInContext(`T0 = __t; setLang("de"); render();`, c);
  const html = c.els.main.innerHTML; assert.ok(html.split("&lt;img").length > 15); assert.equal(/<img src=x/i.test(html), false);
});

/* ---------- the check-in link: how long it works ---------- */

test("the check-in link ends some days after departure and with a cancellation; the door code is shown until the day of departure", async () => {
  const at = (from, to, extra = {}) => ({ status: "confirmed", id_verified: 1, from_date: from, to_date: to, ...extra });
  assert.equal(cfg.guestLinkDays, 7);
  assert.equal(C.linkClosed(at("2026-07-01", "2026-07-08"), "2026-07-15"), null); assert.equal(C.linkClosed(at("2026-07-01", "2026-07-08"), "2026-07-16"), "over");
  assert.equal(C.linkClosed(at("2027-07-01", "2027-07-08", { status: "cancelled" }), "2026-07-15"), "cancelled");
  assert.equal(C.linkClosed(at("2026-07-01", "x"), "2026-07-02"), "over"); assert.equal(C.linkClosed(at("2026-07-01", "2026-07-08", { status: "filed" }), "2026-07-02"), null, "filed with the police: the guest still pays the tax here");
  assert.equal(C.accessOpen(at("2026-07-01", "2026-07-08"), "2026-07-08"), true); assert.equal(C.accessOpen(at("2026-07-01", "2026-07-08"), "2026-07-09"), false); assert.equal(C.accessOpen(at("2026-07-01", "2026-07-08", { id_verified: 0 }), "2026-07-02"), false);

  const now = await newBooking(day(-1), day(2)), get = b => visitor("GET", `/api/guest/${b.token}`);
  assert.equal((await get(now)).body.access_notes, null); await host("POST", `/api/owner/bookings/${now.id}/verify`, { method: "in_person" });
  assert.equal((await get(now)).body.access_notes, "Code 4711"); assert.equal((await get(now)).body.access_ended, false);
  const left = await newBooking(day(-5), day(-1)); await host("POST", `/api/owner/bookings/${left.id}/verify`, { method: "in_person" });
  const l = await get(left); assert.equal(l.status, 200); assert.equal(l.body.access_notes, null); assert.equal(l.body.access_ended, true);

  const old = await newBooking("2020-06-01", "2020-06-08"); await host("POST", `/api/owner/bookings/${old.id}/verify`, { method: "in_person" });
  const files = () => fs.readdirSync(cfg.uploadDir).filter(f => /\.(jpg|png|pdf)$/.test(f)).length, n = files(), photo = new FormData(); photo.append("file", new Blob(["x"], { type: "image/jpeg" }), "a.jpg");
  for (const [method, url, body] of [["GET", ""], ["PUT", "/times", { to_date: day(300) }], ["POST", "/id", photo], ["POST", "/mrz", { mrz: "" }], ["POST", "/guests", G], ["DELETE", "/guests/1"], ["POST", "/pay"]]) {
    const r = await visitor(method, `/api/guest/${old.token}${url}`, body); assert.equal(r.status, 410, method + url); assert.deepEqual(Object.keys(r.body).sort(), ["code", "error"], "and nothing about the stay"); assert.equal(r.body.code, "over");
  }
  assert.equal(files(), n, "an upload to a closed link is not stored"); assert.equal(row(old.id).to_date, "2020-06-08");
  assert.equal((await host("GET", `/api/owner/bookings/${old.id}`)).body.link_closed, "over"); assert.equal((await host("GET", `/api/owner/bookings/${now.id}`)).body.link_closed, null);
  assert.equal((await host("POST", `/api/owner/bookings/${old.id}/send-link`, { email: "g@example.org" })).status, 409); assert.equal(row(old.id).email, "");
  assert.equal((await host("POST", `/api/owner/bookings/${now.id}/send-link`, { email: "g@example.org" })).status, 200);

  await host("PUT", `/api/owner/bookings/${now.id}`, { status: "cancelled" }); assert.equal((await get(now)).body.code, "cancelled");
  await host("PUT", `/api/owner/bookings/${now.id}`, { status: "confirmed" }); assert.equal((await get(now)).status, 200, "restored: the same link works again");
  assert.deepEqual(await visitor("GET", "/api/guest/nobody"), { status: 404, body: { error: "booking not found", code: "unknown" } });
});

test("a guest who moves the departure neither gets the next guests' door code nor locks themselves out", async () => {
  const b = await newBooking(day(-6), day(-2)), get = () => visitor("GET", `/api/guest/${b.token}`), put = body => visitor("PUT", `/api/guest/${b.token}/times`, body);
  await host("POST", `/api/owner/bookings/${b.id}/verify`, { method: "in_person" });
  assert.equal((await put({ to_date: day(3) })).body.code, "dates_late", "a stay that is over is not made longer"); assert.equal(row(b.id).to_date, day(-2));
  // a day longer than booked, corrected afterwards: allowed, and it opens nothing
  assert.equal((await put({ to_date: day(-1) })).status, 200); assert.equal((await get()).body.access_notes, null);
  // moved before leaving
  const c = await newBooking(day(-4), day(0)), getC = () => visitor("GET", `/api/guest/${c.token}`); await host("POST", `/api/owner/bookings/${c.id}/verify`, { method: "in_person" });
  assert.equal((await visitor("PUT", `/api/guest/${c.token}/times`, { to_date: day(6) })).status, 200); assert.equal((await getC()).body.access_notes, "Code 4711");
  assert.equal(C.accessOpen(row(c.id), day(1)), false, "the day after the booked departure"); assert.equal(C.linkClosed(row(c.id), day(7)), null); assert.equal(C.linkClosed(row(c.id), day(8)), "over");
  // the host agrees and enters the dates: they count
  assert.equal((await host("PUT", `/api/owner/bookings/${c.id}`, { from_date: day(-4), to_date: day(6) })).status, 200); assert.equal(C.accessOpen(row(c.id), day(1)), true);
  // an earlier departure entered after the stay: the page stays open for the tax, and the entry can be undone
  const d = await newBooking(day(-14), day(-2)); assert.equal((await visitor("PUT", `/api/guest/${d.token}/times`, { to_date: day(-8) })).status, 200);
  assert.equal((await visitor("GET", `/api/guest/${d.token}`)).status, 200); assert.equal((await visitor("PUT", `/api/guest/${d.token}/times`, { to_date: day(-2) })).status, 200);
});

test("the host corrects dates by more than a guest may, adds a guest after the link has ended, and nobody gets a dead link", async () => {
  const b = await newBooking(day(-20), day(-12)), add = body => host("POST", `/api/owner/bookings/${b.id}/guests`, body), guests = () => db.prepare("SELECT * FROM guests WHERE booking_id=? ORDER BY id").all(b.id);
  assert.equal((await visitor("POST", `/api/guest/${b.token}/guests`, G)).status, 410);
  assert.equal((await add({ ...G, exemption: "guide" })).status, 200); assert.equal(row(b.id).video_room, null);
  assert.equal((await add({ ...G, name: "Anna" })).status, 200); assert.ok(row(b.id).video_room, "all are in");
  assert.deepEqual(guests().map(g => [g.name, g.is_main, g.exemption]), [["Mario", 1, "guide"], ["Anna", 0, null]]);
  assert.equal((await add({ ...G, birth_date: "x" })).body.error, "The birth date is not valid"); assert.equal((await add({ surname: "A" })).body.error, "Enter surname, given names and birth date"); assert.equal((await add({ ...G, exemption: "x".repeat(61) })).body.error, "One of the entries is too long", "not dropped without a word: the guest would be taxed"); assert.equal(guests().length, 2);
  assert.equal((await browser()("POST", `/api/owner/bookings/${b.id}/guests`, G)).status, 401);
  const other = browser(); await other("POST", "/api/auth/register", { name: "Berta", email: "berta@example.org", password: PASS }); assert.equal((await other("POST", `/api/owner/bookings/${b.id}/guests`, G)).status, 404);
  // the wrong month
  addDoc(b.id, "month.jpg", new Date().toISOString()); assert.equal((await host("PUT", `/api/owner/bookings/${b.id}`, { from_date: day(20), to_date: day(28), pax: "2" })).status, 200);
  assert.equal((await visitor("GET", `/api/guest/${b.token}`)).status, 200); assert.equal(db.prepare("SELECT delete_after d FROM documents WHERE stored_name='month.jpg'").get().d.slice(0, 10), day(28 + cfg.idRetentionDays), "the ID photo goes after the new departure");
  // a stay entered afterwards, for the records
  const mails = () => db.prepare("SELECT COUNT(*) c FROM outbox WHERE to_addr='late@example.org'").get().c, enter = (from, to) => host("POST", `/api/owner/apartments/${aptId}/bookings`, { guest_name: "Spät", email: "late@example.org", send_link: true, from_date: from, to_date: to });
  const late = await enter(day(-30), day(-25)); assert.equal(late.body.link_closed, "over"); assert.equal(mails(), 0);
  assert.equal("link_closed" in (await enter(day(30), day(35))).body, false); assert.equal(mails(), 1);
});

test("a booking whose dates a guest corrected is still found in a calendar that numbers its events anew", async () => {
  const a = await newApt(); db.prepare("UPDATE apartments SET ical_urls='https://www.airbnb.com/calendar/ical/9.ics' WHERE id=?").run(a);
  const apt = () => db.prepare("SELECT * FROM apartments WHERE id=?").get(a), all = () => db.prepare("SELECT * FROM bookings WHERE apartment_id=?").all(a), ymd = d => d.replace(/-/g, ""); let n = 0;
  const sync = min => syncApartment(apt(), { now: Date.now() + min * 6e4, fetchImpl: async () => ({ ok: true, status: 200, text: async () => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:new-${++n}@airbnb.com\r\nDTSTART;VALUE=DATE:${ymd(day(20))}\r\nDTEND;VALUE=DATE:${ymd(day(25))}\r\nSUMMARY:Reserved\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n` }) });
  await sync(0); assert.equal((await visitor("PUT", `/api/guest/${all()[0].token}/times`, { to_date: day(24) })).status, 200);
  await sync(15); await sync(40); assert.deepEqual(all().map(b => [b.status, b.to_date]), [["confirmed", day(25)]]);
  await host("DELETE", `/api/owner/apartments/${a}`);
});

test("a booking the portal has dropped is cancelled even if the guest moves the arrival to today; its dates are the host's as soon as the calendar no longer supplies them", async () => {
  const url = "https://www.airbnb.com/calendar/ical/12.ics", ymd = d => d.replace(/-/g, ""), event = (uid, from, to) => `BEGIN:VEVENT\r\nUID:${uid}@airbnb.com\r\nDTSTART;VALUE=DATE:${ymd(from)}\r\nDTEND;VALUE=DATE:${ymd(to)}\r\nSUMMARY:Reserved\r\nEND:VEVENT\r\n`;
  const a = await newApt(); db.prepare("UPDATE apartments SET ical_urls=? WHERE id=?").run(url, a);
  const sync = (min, ...events) => syncApartment(db.prepare("SELECT * FROM apartments WHERE id=?").get(a), { now: Date.now() + min * 6e4, fetchImpl: async () => ({ ok: true, status: 200, text: async () => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("")}END:VCALENDAR\r\n` }) });
  const of = uid => db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND external_uid LIKE ?").get(a, `%${uid}%`), follows = async uid => (await host("GET", `/api/owner/bookings/${of(uid).id}`)).body.follows_calendar;
  const soon = event("soon", day(3), day(6)), now = event("now", day(-3), day(2));
  await sync(0, soon, now); assert.deepEqual([await follows("soon"), await follows("now")], [true, true]);
  assert.equal((await visitor("PUT", `/api/guest/${of("soon").token}/times`, { from_date: day(0) })).status, 200);
  await sync(15); await sync(30); assert.equal(of("soon").status, "cancelled"); assert.equal(of("now").status, "confirmed", "a guest who is there stays");
  assert.equal(await follows("now"), false, "the calendar no longer lists it"); await sync(45, now); assert.equal(await follows("now"), true);
  await host("PUT", `/api/owner/apartments/${a}`, { ical_urls: "" }); assert.equal(await follows("now"), false, "the host removed the calendar");
  await host("DELETE", `/api/owner/apartments/${a}`);
});

test("changing only the number of guests does not accept the dates a guest entered; the form says so to the server", async () => {
  const b = await newBooking(day(-4), day(0)); await host("POST", `/api/owner/bookings/${b.id}/verify`, { method: "in_person" }); await visitor("PUT", `/api/guest/${b.token}/times`, { to_date: day(7) });
  // the form itself, with the page's code: what it sends for "one guest more", for a new date, and on a double click
  const c = pageContext(["public/shared.js", "public/i18n.js", "public/owner-i18n.js", "public/owner.js"]), sent = [];
  const form = (code, typed) => { const els = {}; c.modal = (_h, on) => on({ querySelector: s => (els[s] ||= { value: typed[s] ?? "" }), remove() {} }); vm.runInContext(code, c); return els["#go"]; };
  let answer; c.api = (url, o) => { sent.push([o.method, url, o.body]); return new Promise(r => { answer = r; }); }; c.reload = c.bookingDetail = c.toast = () => {}; c.closeModals = () => {};
  const stay = `stayForm(${b.id}, { from: "${day(-4)}", to: "${day(7)}", pax: 2, portal: "" })`;
  const go = form(stay, { "#sF": day(-4), "#sT": day(7), "#sP": "3" }), first = go.onclick(); go.onclick(); assert.equal(sent.length, 1, "a double click sends once"); answer({}); await first;
  assert.deepEqual(Object.keys(sent[0][2]), ["pax"]); assert.equal((await host("PUT", `/api/owner/bookings/${b.id}`, sent[0][2])).status, 200);
  assert.deepEqual([row(b.id).pax, row(b.id).booked_to], [3, day(0)]); assert.equal(C.accessOpen(row(b.id), day(1)), false, "the door code still ends on the booked day");
  const moved = form(stay, { "#sF": day(-4), "#sT": day(8), "#sP": "3" }).onclick(); answer({}); await moved; assert.equal(sent[1][2].to_date, day(8));
  const add = form(`guestEdit(0, { booking_id: ${b.id} })`, { "#gS": "Rossi", "#gN": "Mario", "#gB": "1980-05-06" }), one = add.onclick(); add.onclick(); answer({}); await one; assert.equal(sent.length, 3, "a guest is stored once"); assert.equal(sent[2][1], `/owner/bookings/${b.id}/guests`);
  // 40,50 is a number here; what is none is left to the server to refuse
  const dep = form(`depositForm(3, { r: "", b: "", d: [] })`, { "#dd": "Lampada; 40,50\nVetro; € 12.5\nPorta" }).onclick(); answer({}); await dep; assert.deepEqual(JSON.parse(sent[3][2].deposit_deductions), [{ what: "Lampada", amount: 40.5 }, { what: "Vetro", amount: 12.5 }, { what: "Porta", amount: 0 }]);
  const bad = form(`depositForm(3, { r: "", b: "", d: [] })`, { "#dd": "Lampada; vierzig" }).onclick(); answer({}); await bad; assert.equal(JSON.parse(sent[4][2].deposit_deductions)[0].amount, null);
  // the button beside the hint
  const yes = vm.runInContext(`acceptDates(${b.id}, { from_date: "${day(-4)}", to_date: "${day(7)}" })`, c); answer({}); await yes; await host("PUT", `/api/owner/bookings/${b.id}`, sent[5][2]); assert.equal(row(b.id).booked_to, null); assert.equal(C.accessOpen(row(b.id), day(1)), true);
});

test("a guest who is in no report to the police is named, however they got into the booking", async () => {
  const { schedina } = await import("../src/integrations/alloggiati.js"), b = await newBooking(day(-1), day(2)), get = async () => (await host("GET", `/api/owner/bookings/${b.id}`)).body.not_filed;
  await visitor("POST", `/api/guest/${b.token}/guests`, { ...G, surname: "Müller-Größe" }); assert.deepEqual(await get(), []);
  const g = db.prepare("SELECT * FROM guests WHERE booking_id=?").get(b.id); db.prepare("UPDATE bookings SET status='filed' WHERE id=?").run(b.id); assert.deepEqual(await get(), [], "reported by hand: not known here");
  db.prepare("INSERT INTO filings (booking_id, apartment_id, kind, status, payload) VALUES (?,?,'alloggiati','sent',?)").run(b.id, aptId, JSON.stringify([schedina(g, row(b.id), { cittadinanza: "100000100" })])); assert.deepEqual(await get(), []);
  await host("POST", `/api/owner/bookings/${b.id}/guests`, { ...G, name: "Anna" }); assert.deepEqual(await get(), ["Rossi Anna"]);
  const listed = (await host("GET", "/api/owner/dashboard")).body.apartments.find(a => a.id === aptId).bookings.find(x => x.id === b.id); assert.deepEqual(listed.not_filed, ["Rossi Anna"]);
});

test("a booking without a name or a date is refused with a sentence, not with field names", async () => {
  const add = body => host("POST", `/api/owner/apartments/${aptId}/bookings`, { guest_name: "A", from_date: day(1), to_date: day(2), ...body });
  assert.equal((await add({ guest_name: " " })).body.error, "Enter the guest's name"); assert.equal((await add({ from_date: "" })).body.error, "Choose the day of arrival and the day of departure"); assert.equal((await add({ to_date: undefined })).body.error, "Choose the day of arrival and the day of departure");
  const b = await newBooking(); assert.equal((await host("PUT", `/api/owner/bookings/${b.id}`, { guest_name: null })).status, 400);
  // every sentence the host can meet is there in the other languages
  const c = pageContext(["public/shared.js", "public/i18n.js", "public/owner-i18n.js"]);
  for (const l of ["it", "de", "fr"]) for (const k of ["Enter the guest's name", "Choose the day of arrival and the day of departure", "The departure must be after the arrival", "The number of guests is not valid", "Enter surname, given names and birth date", "The birth date is not valid", "One of the entries is too long", "The due day must be a whole number from 1 to 28", "Write each deduction as: description; amount"]) {
    vm.runInContext(`setLang("${l}")`, c); assert.notEqual(vm.runInContext(`_(${JSON.stringify(k)})`, c), k, `${l}: ${k}`);
  }
});

test("columns and rules that hold numbers take nothing else", async () => {
  const lt = await newApt("LT"), put = (id, body) => host("PUT", `/api/owner/apartments/${id}`, body), col = c => db.prepare(`SELECT ${c} v FROM apartments WHERE id=?`).get(lt).v;
  for (const v of [0, 29, -3, 1.5]) assert.equal((await put(lt, { due_day: v })).body.error, "The due day must be a whole number from 1 to 28");
  for (const c of ["due_day", "rent", "utilities", "deposit", "tax_per_night", "tax_min_age"]) { assert.equal((await put(lt, { [c]: EVIL })).status, 400, c); assert.equal((await put(lt, { [c]: "12" })).status, 200, c); assert.equal(col(c), 12); }
  assert.equal((await host("POST", "/api/owner/apartments", { type: "LT", name: "X", due_day: EVIL })).status, 400); assert.equal((await put(lt, { comune_portal_id: "", rent: null })).status, 200); assert.equal(col("comune_portal_id"), null);
  await host("POST", `/api/owner/apartments/${lt}/tenant`, { name: "T" }); const t = db.prepare("SELECT id FROM tenants WHERE apartment_id=?").get(lt).id;
  assert.equal((await host("PUT", `/api/owner/tenants/${t}`, { deposit_deductions: "{" })).status, 400);
  await host("PUT", `/api/owner/tenants/${t}`, { deposit_deductions: JSON.stringify([{ what: "Lampe", amount: "40.5" }]) }); const kept = () => JSON.parse(db.prepare("SELECT deposit_deductions d FROM tenants WHERE id=?").get(t).d); assert.deepEqual(kept(), [{ what: "Lampe", amount: 40.5 }]);
  for (const d of [{ what: "x", amount: EVIL }, { what: "x", amount: null }, { what: "x" }, 5]) assert.equal((await host("PUT", `/api/owner/tenants/${t}`, { deposit_deductions: JSON.stringify([d]) })).status, 400); assert.deepEqual(kept(), [{ what: "Lampe", amount: 40.5 }], "no amount is taken as 0 without a word");
  // a due day stored before it was checked
  const { ensureInvoices } = await import("../src/jobs/reminders.js"), month = new Date().toISOString().slice(0, 7), due = d => { db.prepare("DELETE FROM invoices WHERE tenant_id=?").run(t); db.prepare("UPDATE apartments SET due_day=? WHERE id=?").run(d, lt); ensureInvoices(); return db.prepare("SELECT due_date v FROM invoices WHERE tenant_id=?").get(t).v; };
  assert.equal(due(0), month + "-01"); assert.equal(due(null), month + "-01"); assert.equal(due(12), month + "-12"); assert.equal(Number.isNaN(Date.parse(due(45))), false);
  await host("PUT", "/api/owner/reminder-settings", { enabled: 1, steps: [{ days: EVIL, channel: EVIL, label: "a" }, { days: "3", channel: "manual", label: "b" }] });
  assert.deepEqual((await host("GET", "/api/owner/dashboard")).body.settings.steps, [{ days: 0, channel: "email", label: "a" }, { days: 3, channel: "manual", label: "b" }]);
  const { rulesOf } = await import("../src/tax.js"), r = rulesOf({ tax_rules: JSON.stringify({ rate: EVIL, max_nights: EVIL, exempt_under_age: "14" }) }); assert.deepEqual([r.rate, r.max_nights, r.exempt_under_age], [0, 0, 14]);
  await host("DELETE", `/api/owner/apartments/${lt}`);
  // a guest's citizenship ends up in a table that the host opens in a spreadsheet
  const { istatCsv } = await import("../src/istat.js"); assert.ok(istatCsv({ period: "2026-12", apartment: "Casa", byCountry: { '=HYPERLINK("x")': { arrivals: 1, presences: 2 } }, arrivals: 1, presences: 2 }).includes(`"'=HYPERLINK(""x"")";"1";"2"`));
});

/* ---------- logins ---------- */

const login = async (password = PASS) => { const b = browser(), r = await b("POST", "/api/auth/login", { email: "anna@example.org", password }); return { b, status: r.status }; };
const inside = async b => (await b("GET", "/api/owner/billing")).status === 200;

test("logging out ends that browser's login, also for a copy of its cookie, and no other", async () => {
  const one = (await login()).b, two = (await login()).b, stolen = one.copy();
  assert.equal(await inside(one) && await inside(two) && await inside(stolen), true);
  await one("POST", "/api/auth/logout");
  assert.equal(await inside(one), false); assert.equal(await inside(stolen), false); assert.equal((await stolen("GET", "/api/auth/me")).body.owner, null);
  assert.equal(await inside(two), true, "the phone stays logged in when the laptop logs out");
});

test("a new password ends every other login and every reset link", async () => {
  const mine = (await login()).b, other = (await login()).b, stolen = mine.copy();
  await browser()("POST", "/api/auth/forgot", { email: "anna@example.org" });
  const reset = db.prepare("SELECT reset_token t FROM owners WHERE email='anna@example.org'").get().t; assert.ok(reset);
  assert.equal((await mine("POST", "/api/auth/change-password", { current: "wrong", password: "another-password" })).status, 400); assert.equal(await inside(other), true, "a failed try changes nothing");
  assert.equal((await mine("POST", "/api/auth/change-password", { current: PASS, password: "another-password" })).status, 200);
  assert.equal(await inside(mine), true, "the browser that changed it stays in"); assert.equal(await inside(other), false); assert.equal(await inside(stolen), false); assert.equal(await inside(host), false);
  assert.equal((await browser()("POST", "/api/auth/reset", { token: reset, password: "a-third-password" })).status, 400);
  assert.equal((await login(PASS)).status, 401);

  // the forgotten password: the reset ends every login as well
  await browser()("POST", "/api/auth/forgot", { email: "anna@example.org" });
  const t = db.prepare("SELECT reset_token t FROM owners WHERE email='anna@example.org'").get().t, fresh = browser();
  assert.equal((await fresh("POST", "/api/auth/reset", { token: t, password: PASS })).status, 200);
  assert.equal(await inside(fresh), true); assert.equal(await inside(mine), false);
  assert.equal((await host("POST", "/api/auth/login", { email: "anna@example.org", password: PASS })).status, 200);
});

test("the reset link is not readable from inside the account", async () => {
  const inn = (await login()).b; await browser()("POST", "/api/auth/forgot", { email: "anna@example.org" });
  const t = db.prepare("SELECT reset_token t FROM owners WHERE email='anna@example.org'").get().t, box = await inn("GET", "/api/owner/outbox");
  assert.match(box.body[0].subject, /password/); assert.equal(JSON.stringify(box.body).includes(t), false); assert.equal(JSON.stringify(db.prepare("SELECT * FROM outbox").all()).includes("/reset/"), false);
  db.prepare("UPDATE owners SET reset_token=NULL, reset_expires=NULL").run();
});

test("a login ends by itself after its time, is kept as a hash only, and a cookie of the old kind opens nothing", async () => {
  const b = (await login()).b, last = () => db.prepare("SELECT * FROM logins ORDER BY rowid DESC LIMIT 1").get();
  const l = last(); assert.match(l.sid_hash, /^[0-9a-f]{64}$/); assert.ok(Math.abs(Date.parse(l.expires_at) - Date.now() - 14 * 864e5) < 60e3);
  db.prepare("UPDATE logins SET expires_at=? WHERE sid_hash=?").run(new Date(Date.now() - 1000).toISOString(), l.sid_hash);
  assert.equal(await inside(b), false); assert.equal(purgeLogins(), 1); assert.equal(await inside(host), true);
  const { signedIn } = await import("../src/logins.js"), id = db.prepare("SELECT id FROM owners WHERE email='anna@example.org'").get().id;
  for (const session of [{ ownerId: id }, { sid: id }, { sid: "" }, { sid: { a: 1 } }, null, undefined]) assert.equal(signedIn({ session }), null);
  // logging in again in the same browser leaves no second login behind
  const n = () => db.prepare("SELECT COUNT(*) c FROM logins").get().c, before = n(); await host("POST", "/api/auth/login", { email: "anna@example.org", password: PASS }); assert.equal(n(), before);
});

/* ---------- files ---------- */

const onDisk = (name, dir = "") => fs.existsSync(path.join(cfg.uploadDir, dir, name));
const put = (name, dir = "") => { fs.mkdirSync(path.join(cfg.uploadDir, dir), { recursive: true }); fs.writeFileSync(path.join(cfg.uploadDir, dir, name), "x"); return name; };
const addDoc = (bookingId, name, deleteAfter = null) => { put(name); db.prepare("INSERT INTO documents (booking_id,kind,original_name,stored_name,mime,delete_after) VALUES (?,'id','a.jpg',?,'image/jpeg',?)").run(bookingId, name, deleteAfter); return name; };
const trash = () => db.prepare("SELECT COUNT(*) c FROM file_trash").get().c;

test("deleting a booking or an apartment deletes the files that belonged to it, and no other", async () => {
  const keep = await newBooking(), gone = await newBooking(), kept = addDoc(keep.id, "keep.jpg"), id = addDoc(gone.id, "gone.jpg"); put("stranger.jpg");
  // uploaded by the guest through the page
  const photo = new FormData(); photo.append("file", new Blob(["%PDF-1.4"], { type: "application/pdf" }), "pass.pdf");
  assert.equal((await visitor("POST", `/api/guest/${gone.token}/id`, photo)).status, 200);
  const up = db.prepare("SELECT stored_name n FROM documents WHERE booking_id=? AND mime='application/pdf'").get(gone.id).n; assert.equal(onDisk(up), true);
  assert.equal((await host("DELETE", `/api/owner/bookings/${gone.id}`)).status, 200);
  assert.deepEqual([onDisk(id), onDisk(up), onDisk(kept), onDisk("stranger.jpg"), trash()], [false, false, true, true, 0]);

  // an apartment with everything that can hang on it
  const st = await newApt(), lt = await newApt("LT");
  const bk = Number(db.prepare("INSERT INTO bookings (apartment_id,guest_name,from_date,to_date,token) VALUES (?,?,?,?,'tok-files')").run(st, "G", day(1), day(2)).lastInsertRowid); addDoc(bk, "st-id.jpg");
  put("photo.jpg", "photos"); put("rec.pdf", "receipts"); put("shot.png", "shots");
  db.prepare("UPDATE apartments SET photo='/photos/photo.jpg' WHERE id=?").run(st); db.prepare("INSERT INTO tax_payments (apartment_id,period,amount,receipt_file) VALUES (?,'2026-11',1,'rec.pdf')").run(st); db.prepare("INSERT INTO filings (apartment_id,kind,screenshot) VALUES (?,'comune',?)").run(st, path.join(cfg.uploadDir, "shots", "shot.png"));
  const t = Number(db.prepare("INSERT INTO tenants (apartment_id,name,token) VALUES (?,'T','tok-tenant')").run(lt).lastInsertRowid); put("lease.pdf"); db.prepare("INSERT INTO documents (tenant_id,kind,stored_name) VALUES (?,'id','lease.pdf')").run(t);
  assert.equal((await browser()("DELETE", `/api/owner/apartments/${st}`)).status, 401); assert.equal(onDisk("st-id.jpg"), true);
  await host("DELETE", `/api/owner/apartments/${st}`); assert.deepEqual([onDisk("st-id.jpg"), onDisk("photo.jpg", "photos"), onDisk("rec.pdf", "receipts"), onDisk("shot.png", "shots"), onDisk("lease.pdf")], [false, false, false, false, true]);
  await host("DELETE", `/api/owner/apartments/${lt}`); assert.equal(onDisk("lease.pdf"), false);
  // an example picture of the app itself is not an upload
  const demo = await newApt(); db.prepare("UPDATE apartments SET photo='/img/building.png' WHERE id=?").run(demo); await host("DELETE", `/api/owner/apartments/${demo}`); assert.equal(trash(), 0); assert.equal(onDisk(kept), true);
});

test("a tenant's new upload replaces the old file; a refused one leaves nothing", async () => {
  const lt = await newApt("LT"); await host("POST", `/api/owner/apartments/${lt}/tenant`, { name: "T" });
  const tok = db.prepare("SELECT token FROM tenants WHERE apartment_id=?").get(lt).token, names = () => db.prepare("SELECT d.stored_name n FROM documents d JOIN tenants t ON t.id=d.tenant_id WHERE t.apartment_id=?").all(lt).map(r => r.n);
  const send = kind => { const f = new FormData(); f.append("file", new Blob(["%PDF-1.4"], { type: "application/pdf" }), "a.pdf"); return visitor("POST", `/api/tenant/${tok}/documents/${kind}`, f); };
  await send("id"); const [first] = names(); assert.equal(onDisk(first), true);
  await send("id"); const [second, more] = names(); assert.equal(more, undefined); assert.notEqual(second, first); assert.deepEqual([onDisk(first), onDisk(second)], [false, true]);
  const n = fs.readdirSync(cfg.uploadDir).length; assert.equal((await send("nonsense")).status, 400); assert.equal(fs.readdirSync(cfg.uploadDir).length, n);
  await visitor("PUT", `/api/tenant/${tok}/lang`, { lang: "<b>" }); assert.equal(db.prepare("SELECT lang FROM tenants WHERE token=?").get(tok).lang, null);
});

test("an undone deletion keeps the file, a file that cannot be deleted is tried again, and old ID photos still go on their day", async () => {
  const b = await newBooking(), f = addDoc(b.id, "undone.jpg");
  db.exec("BEGIN"); db.prepare("DELETE FROM bookings WHERE id=?").run(b.id); db.exec("ROLLBACK"); assert.equal(emptyTrash(), 0); assert.equal(onDisk(f), true);
  // something that is not a file stands in for one the system refuses to delete
  fs.mkdirSync(path.join(cfg.uploadDir, "stuck.jpg")); db.prepare("INSERT INTO file_trash (dir,name) VALUES ('documents','stuck.jpg')").run();
  const error = console.error; console.error = () => {}; try { emptyTrash(); } finally { console.error = error; } assert.equal(trash(), 1);
  fs.rmdirSync(path.join(cfg.uploadDir, "stuck.jpg")); put("stuck.jpg"); assert.equal(emptyTrash(), 1); assert.equal(trash(), 0);
  // names from the database never reach outside the upload folder
  const outside = path.join(cfg.uploadDir, "..", "test-access-outside.txt"); fs.writeFileSync(outside, "x");
  for (const n of ["../test-access-outside.txt", "..", ".", "/"]) db.prepare("INSERT INTO file_trash (dir,name) VALUES ('documents',?)").run(n);
  db.prepare("INSERT INTO file_trash (dir,name) VALUES ('nowhere','a.jpg')").run(); emptyTrash(); assert.equal(fs.existsSync(outside), true); assert.equal(trash(), 0); fs.rmSync(outside);
  const due = addDoc(b.id, "due.jpg", new Date(Date.now() - 1000).toISOString()), later = addDoc(b.id, "later.jpg", new Date(Date.now() + 864e5).toISOString());
  assert.equal(purgeIdScans(), 1); assert.deepEqual([onDisk(due), onDisk(later), onDisk(f)], [false, true, true]);
  // guest lists made for a portal
  put("guests-1-2026-11.csv", "tmp"); put("istat-1-2026-11.csv", "tmp"); put("sample.pdf", "tmp"); assert.equal(purgeGenerated(), 0); assert.equal(purgeGenerated(Date.now() + 2 * 864e5), 2); assert.equal(onDisk("sample.pdf", "tmp"), true);
});

test("an upload that no booking, tenant, apartment or payment keeps is deleted", async () => {
  const count = () => ["", "photos", "receipts"].flatMap(d => { const p = path.join(cfg.uploadDir, d); return fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }).filter(f => f.isFile()) : []; }).length;
  const file = type => { const f = new FormData(); f.append("file", new Blob(["x"], { type }), "a.jpg"); return f; }, soon = () => new Promise(r => setTimeout(r, 60)), before = count();
  assert.equal((await host("POST", "/api/owner/apartments/99999/photo", file("image/jpeg"))).status, 404); assert.equal((await host("POST", "/api/owner/tax-payments/99999/receipt", file("image/jpeg"))).status, 404); await soon(); assert.equal(count(), before);
  // the booking, or the tenant's apartment, is deleted while a slow phone is still sending
  const slow = async (url, meanwhile) => {
    const http = await import("node:http"), B = "xxBOUNDARYxx";
    const answer = new Promise((resolve, reject) => { const r = http.request(base + url, { method: "POST", headers: { "Content-Type": `multipart/form-data; boundary=${B}` } }, res => { res.resume(); res.on("end", () => resolve(res.statusCode)); }); r.on("error", reject);
      r.write(`--${B}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\nPART1`); setTimeout(async () => { await meanwhile(); r.end(`PART2\r\n--${B}--\r\n`); }, 80); });
    return answer;
  };
  const b = await newBooking(); assert.equal(await slow(`/api/guest/${b.token}/id`, () => host("DELETE", `/api/owner/bookings/${b.id}`)), 404); await soon(); assert.equal(count(), before);
  const c = await newBooking(); assert.equal(await slow(`/api/guest/${c.token}/id`, () => host("PUT", `/api/owner/bookings/${c.id}`, { status: "cancelled" })), 410); await soon(); assert.equal(count(), before);
  const lt = await newApt("LT"); await host("POST", `/api/owner/apartments/${lt}/tenant`, { name: "T" }); const tok = db.prepare("SELECT token FROM tenants WHERE apartment_id=?").get(lt).token;
  assert.equal(await slow(`/api/tenant/${tok}/documents/id`, () => host("DELETE", `/api/owner/apartments/${lt}`)), 404); await soon(); assert.equal(count(), before);
  // what is kept stays: photo, receipt, ID
  const st = await newApt(); assert.equal((await host("POST", `/api/owner/apartments/${st}/photo`, file("image/jpeg"))).status, 200); const pay = (await host("POST", `/api/owner/apartments/${st}/tax-payments`, { period: "2026-11", amount: 5 })).body.id;
  assert.equal((await host("POST", `/api/owner/tax-payments/${pay}/receipt`, file("image/jpeg"))).status, 200); await soon(); assert.equal(count(), before + 2);
  await host("DELETE", `/api/owner/apartments/${st}`); assert.equal(count(), before);
});

test("the daily job does all of it: ID photos, noted files, generated guest lists, ended logins", async () => {
  const b = await newBooking(), due = addDoc(b.id, "daily-due.jpg", new Date(Date.now() - 1000).toISOString()); put("noted.jpg"); db.prepare("INSERT INTO file_trash (dir,name) VALUES ('documents','noted.jpg')").run();
  const list = path.join(cfg.uploadDir, "tmp", put("guests-9-2026-10.csv", "tmp")), old = new Date(Date.now() - 23 * 36e5); fs.utimesSync(list, old, old); put("guests-9-2026-11.csv", "tmp");
  db.prepare("INSERT INTO logins (sid_hash, owner_id, expires_at) VALUES ('ended', (SELECT id FROM owners WHERE email='anna@example.org'), '2020-01-01')").run();
  const report = await daily(); assert.deepEqual(report.errors, []);
  assert.deepEqual([onDisk(due), onDisk("noted.jpg"), fs.existsSync(list), onDisk("guests-9-2026-11.csv", "tmp"), trash()], [false, false, false, true, 0]); assert.equal(db.prepare("SELECT 1 FROM logins WHERE sid_hash='ended'").get(), undefined); assert.equal(await inside(host), true);
});

test("a run on a portal leaves one picture, the one its filing names", async () => {
  const src = fs.readFileSync("src/integrations/recipes.js", "utf8"), body = /const shoot = async[\s\S]*?\n  \};/.exec(src)[0];
  const dir = path.join(cfg.uploadDir, "shots-test"); fs.mkdirSync(dir, { recursive: true });
  const shot = await new Function("fs", "path", "shotDir", "page", `let screenshot = null; ${body} return (async () => { await shoot(); await new Promise(r => setTimeout(r, 3)); await shoot("-review"); return screenshot; })();`)(fs, path, dir, { screenshot: async ({ path: p }) => fs.writeFileSync(p, "x") });
  assert.deepEqual(fs.readdirSync(dir), [path.basename(shot)]); assert.match(shot, /-review\.png$/);
  assert.equal(src.split("page.screenshot(").length - 1, 2, "one in shoot(), one in the set-up assistant");
});

test("a number of days that is none does not stop the check-in", async () => {
  const { execFileSync } = await import("node:child_process"), days = v => execFileSync(process.execPath, ["-e", "import('./src/config.js').then(({ cfg }) => console.log(cfg.guestLinkDays, cfg.idRetentionDays))"], { env: { ...process.env, GUEST_LINK_DAYS: v, ID_RETENTION_DAYS: v }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").at(-1);
  assert.equal(days("7 days"), "7 3"); assert.equal(days("-1"), "7 3"); assert.equal(days("0"), "0 0"); assert.equal(days("30"), "30 30"); assert.equal(days(""), "7 3");
});

test("the versions: Node in the container and on GitHub is the same, and the container's browser fits the package", () => {
  const docker = fs.readFileSync("Dockerfile", "utf8"), lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
  assert.equal(/FROM node:(\d+)-/.exec(docker)[1], /node-version: (\d+)/.exec(fs.readFileSync(".github/workflows/pages.yml", "utf8"))[1]);
  assert.equal(/playwright:v([\d.]+)-/.exec(docker)[1], lock.packages["node_modules/playwright"].version);
});
