import express from "express";
import cookieSession from "cookie-session";
import cron from "node-cron";
import path from "node:path";
import { ocrWarmUp } from "./integrations/ocr.js";
import fs from "node:fs";
import { cfg, mocks } from "./config.js";
import { webhookHandler } from "./integrations/stripe.js";
import { hourly, daily } from "./jobs/scheduler.js";
import { sendMail } from "./integrations/email.js";
import auth from "./routes/auth.js";
import owner from "./routes/owner.js";
import guest from "./routes/guest.js";
import tenant from "./routes/tenant.js";
import pay from "./routes/pay.js";
import demoPortal from "./routes/demoPortal.js";
import { seedIfEmpty } from "./seed.js";
import { rateLimit } from "./ratelimit.js";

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
app.use("/demo-portal", demoPortal);
app.get("/api/health", (_, res) => res.json({ ok: true, mocks, version: "0.4.1" }));

// pages
const pub = path.resolve("public");
app.use(express.static(pub, { extensions: ["html"] }));
// apartment photos uploaded by hosts: random file names, shown on the guest and tenant pages
app.get("/photos/:name", (req, res) => { const p = path.join(cfg.uploadDir, "photos", path.basename(req.params.name)); if (!fs.existsSync(p)) return res.status(404).end(); res.setHeader("Cache-Control", "public, max-age=86400"); res.sendFile(path.resolve(p)); });
app.get("/g/:token", (_, res) => res.sendFile(path.join(pub, "guest.html")));
app.get("/t/:token", (_, res) => res.sendFile(path.join(pub, "tenant.html")));
app.get("/tenant-login", (_, res) => res.sendFile(path.join(pub, "tenant-login.html")));
app.get("/reset/:token", (_, res) => res.sendFile(path.join(pub, "reset.html")));
app.get("/", (_, res) => res.sendFile(path.join(pub, "index.html")));

app.use((err, _req, res, _next) => {
  console.error(err);
  if (cfg.adminEmail && !/validation|bad request/i.test(err.message)) sendMail({ to: cfg.adminEmail, subject: "Soggiorno error: " + err.message.slice(0, 80), text: err.stack || String(err) }).catch(() => {});
  res.status(err.status || 500).json({ error: err.message });
});

seedIfEmpty();
cron.schedule("7 * * * *", () => hourly().then(r => console.log("[hourly]", JSON.stringify(r))), { timezone: cfg.tz });
cron.schedule(cfg.reminderCron, () => daily().then(r => console.log("[daily]", JSON.stringify(r))), { timezone: cfg.tz });

ocrWarmUp();
app.listen(cfg.port, () => {
  console.log(`Soggiorno on ${cfg.baseUrl}  (stripe ${mocks.stripe ? "MOCK" : "live"}, email ${mocks.email ? "MOCK" : "smtp"}, ai ${mocks.ai ? "off" : cfg.aiProvider}, billing ${mocks.billing ? "free" : "stripe"}, alloggiati ${cfg.alloggiatiLive ? "LIVE" : "test-only"})`);
});
