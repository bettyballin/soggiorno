import express from "express";
import cookieSession from "cookie-session";
import cron from "node-cron";
import path from "node:path";
import { ocrWarmUp } from "./integrations/ocr.js";
import fs from "node:fs";
import { cfg, mocks } from "./config.js";
import { webhookHandler } from "./integrations/stripe.js";
import { hourly, daily, calendarSync } from "./jobs/scheduler.js";
import { sendMail } from "./integrations/email.js";
import auth from "./routes/auth.js";
import owner from "./routes/owner.js";
import guest from "./routes/guest.js";
import tenant from "./routes/tenant.js";
import pay from "./routes/pay.js";
import demoPortal from "./routes/demoPortal.js";
import site from "./routes/public.js";
import calendar from "./routes/calendar.js";
import { seedIfEmpty } from "./seed.js";
import { rateLimit } from "./ratelimit.js";
import { sitePage, pageLang } from "./startPage.js";

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
fs.mkdirSync(cfg.uploadDir, { recursive: true });

// Stripe webhook needs the raw body, so it is mounted before the JSON parser
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), webhookHandler);

app.use(express.json({ limit: "1mb" }));
app.use(cookieSession({ name: "sg", secret: cfg.appSecret, maxAge: 14 * 864e5, sameSite: "lax", httpOnly: true, secure: cfg.baseUrl.startsWith("https://") }));
app.use((_, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); res.setHeader("X-Frame-Options", "DENY"); next(); });

// public, token-addressed endpoints get a per-IP limiter; login/reset endpoints a stricter one
app.use("/api/auth", rateLimit({ windowMs: 15 * 60e3, max: 30 }), auth);
app.use("/api/owner", owner);
app.use("/api/guest", rateLimit({ windowMs: 60e3, max: 60 }), guest);
app.use("/api/tenant", rateLimit({ windowMs: 60e3, max: 60 }), tenant);
app.use("/api/pay", pay);
app.use("/api/public", rateLimit({ windowMs: 60e3, max: 120 }), site);
// each apartment's calendar as an iCal feed for the portals; the limit makes guessing an address pointless
app.use("/cal", rateLimit({ windowMs: 60e3, max: 120 }), calendar);
// the practice portal for the recorder (login demo/demo): a local installation only
if (cfg.local) app.use("/demo-portal", demoPortal);
app.get("/api/health", (_, res) => res.json({ ok: true, mocks, version: "0.4.1" }));

// pages: the town start page for guests (Levanto) is served at /, its page for hosts at /for-hosts, the host app at /host
const pub = path.resolve("public");
// one address for each page: the names of the files lead there (the query, e.g. ?lang=de, is kept)
app.get(["/levanto", "/levanto.html"], (req, res) => res.redirect(302, "/" + req.url.slice(req.path.length)));
app.get(["/levanto-hosts", "/levanto-hosts.html"], (req, res) => res.redirect(302, "/for-hosts" + req.url.slice(req.path.length)));
app.use(express.static(pub, { extensions: ["html"], index: false }));
// apartment photos uploaded by hosts: random file names, shown on the guest and tenant pages
app.get("/photos/:name", (req, res) => { const p = path.join(cfg.uploadDir, "photos", path.basename(req.params.name)); if (!fs.existsSync(p)) return res.status(404).end(); res.setHeader("Cache-Control", "public, max-age=86400"); res.sendFile(path.resolve(p)); });
app.get("/g/:token", (_, res) => res.sendFile(path.join(pub, "guest.html")));
app.get("/t/:token", (_, res) => res.sendFile(path.join(pub, "tenant.html")));
app.get("/tenant-login", (_, res) => res.sendFile(path.join(pub, "tenant-login.html")));
app.get("/reset/:token", (_, res) => res.sendFile(path.join(pub, "reset.html")));
// The start page and the page for hosts leave the server with the texts of the visitor's language already in them
// (src/startPage.js): the language named in the address, else the one chosen earlier on this site (cookie sg_lang,
// set by the start page's script), else the browser's. The pages need no inline script or style, and they use the
// fonts already on the visitor's device, so they get a strict content-security policy that allows nothing from other
// sites. (Booking opens the hosts' booking page in a new tab: a link, which the policy does not restrict.)
const START_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const savedLang = req => /(?:^|;\s*)sg_lang=([a-z]{2})(?:;|$)/.exec(req.headers.cookie || "")?.[1];
const sendPage = page => (req, res) => {
  const lang = pageLang(req.query.lang, req.headers["accept-language"], savedLang(req));
  res.set({ "Content-Language": lang, Vary: "Accept-Language, Cookie", "Cache-Control": "no-cache", "Content-Security-Policy": START_CSP });
  res.type("html").send(sitePage(page, lang, cfg.baseUrl));
};
app.get("/", sendPage("start"));
app.get("/for-hosts", sendPage("hosts"));
app.get("/host", (_, res) => res.sendFile(path.join(pub, "index.html")));

// Express 4 does not catch a promise that an async route handler rejects, and Node then ends the whole process: one
// failing mail server or one unexpected value would take the site down. Every route handler is wrapped once here,
// after all routes are mounted, so that such an error reaches the error handler below like any other.
const guard = fn => (fn.length > 3 ? fn : function (req, res, next) {
  try { const p = fn.call(this, req, res, next); if (p && typeof p.catch === "function") p.catch(next); } catch (e) { next(e); }
});
const guardRoutes = stack => {
  for (const layer of stack || []) {
    if (layer.route) for (const l of layer.route.stack) l.handle = guard(l.handle);
    else if (layer.handle && layer.handle.stack) guardRoutes(layer.handle.stack);
  }
};
guardRoutes((app._router || app.router || {}).stack);

// The admin hears about server errors, not about every malformed request a visitor sends, and at most ten times an
// hour: the public pages are open to anyone, and a loop of bad requests must not fill the mailbox or the mail quota.
const adminMails = { n: 0, until: 0 };
app.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return;
  const serverError = !(err.status >= 400 && err.status < 500);
  if (Date.now() > adminMails.until) Object.assign(adminMails, { n: 0, until: Date.now() + 3600e3 });
  if (cfg.adminEmail && serverError && !/validation|bad request/i.test(err.message) && adminMails.n++ < 10) sendMail({ to: cfg.adminEmail, subject: "Soggiorno error: " + String(err.message).slice(0, 80), text: err.stack || String(err) }).catch(() => {});
  res.status(err.status || 500).json({ error: err.message });
});

// A public address with a secret everybody can read would let anybody sign a login cookie for any host.
if (!cfg.local && cfg.publicSecret) {
  console.error(`APP_SECRET is not set, or is the example value, and BASE_URL (${cfg.baseUrl}) is not this computer.\nSet a long random APP_SECRET (openssl rand -hex 32) and start again.`);
  process.exit(1);
}
seedIfEmpty();
cron.schedule("7 * * * *", () => hourly().then(r => console.log("[hourly]", JSON.stringify(r))), { timezone: cfg.tz });
// the portals' calendars every 15 minutes: the run at :07 is part of the hourly jobs (see jobs/scheduler.js)
cron.schedule("22,37,52 * * * *", () => calendarSync().then(r => { if (r.ical || r.errors.length) console.log("[calendar]", JSON.stringify(r)); }).catch(e => console.error("[calendar]", e)), { timezone: cfg.tz });
cron.schedule(cfg.reminderCron, () => daily().then(r => console.log("[daily]", JSON.stringify(r))), { timezone: cfg.tz });

ocrWarmUp();
app.listen(cfg.port, () => {
  console.log(`Soggiorno on ${cfg.baseUrl}  (stripe ${mocks.stripe ? "MOCK" : "live"}, email ${mocks.email ? "MOCK" : "smtp"}, ai ${mocks.ai ? "off" : cfg.aiProvider}, billing ${mocks.billing ? "free" : "stripe"}, alloggiati ${cfg.alloggiatiLive ? "LIVE" : "test-only"}, demo login ${cfg.demoLogin ? "ON" : "off"}, new accounts ${cfg.registration ? "open" : "closed"})`);
});
