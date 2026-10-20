import { Router } from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { db, token, nowIso, encrypt, decrypt, nights } from "../db.js";
import { requireOwner } from "./auth.js";
import { cfg, mocks } from "../config.js";
import { sendMail } from "../integrations/email.js";
import { runReminders, ensureInvoices, reminderText, DEFAULT_STEPS } from "../jobs/reminders.js";
import { openDeadlines, hourly } from "../jobs/scheduler.js";
import { syncApartment } from "../integrations/ical.js";
import { syncTables, search as codeSearch, tablesLoaded, TABLES } from "../integrations/allogCodes.js";
import { discoverRecipe, PLACEHOLDERS, PLACEHOLDER_LABELS, FILE_PLACEHOLDERS } from "../integrations/recipes.js";
import { startBuilder, applyBuilder, suggestBuilder, restartBuilder, backBuilder, finishBuilder, abortBuilder, storeFixedFile } from "../integrations/builder.js";
import { aiEnabled, aiStatus } from "../integrations/ai.js";
import { subscribeUrl, billingPortalUrl } from "../integrations/stripe.js";
import { fileAlloggiati, alloggiatiReadiness, runPortalFiling, portalData, fileResolver } from "../filing.js";
import { taxBreakdown, rulesOf } from "../tax.js";
import { istatSummary, istatCsv } from "../istat.js";
import { receiptHtml, noticeLetterHtml } from "../documents.js";

const r = Router();
r.use(requireOwner);

const apt = (req, id) => db.prepare("SELECT * FROM apartments WHERE id=? AND owner_id=?").get(id, req.ownerId);
const notFound = res => res.status(404).json({ error: "not found" });
const owner = req => db.prepare("SELECT * FROM owners WHERE id=?").get(req.ownerId);
const csvOut = (res, name, rows) => { res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", `attachment; filename="${name}"`); res.send("﻿" + rows.map(r => r.map(x => `"${String(x ?? "").replace(/"/g, '""')}"`).join(";")).join("\n")); };

/** Plan gate: with Stripe Billing configured, lapsed accounts can read but not add. */
export function planInfo(o) {
  if (mocks.billing) return { plan: "free", status: "active", ok: true, trialEnds: null };
  const trialEnds = o.trial_ends || new Date(Date.parse(o.created_at) + cfg.trialDays * 864e5).toISOString().slice(0, 10);
  const trialOk = o.plan_status === "trialing" && trialEnds >= new Date().toISOString().slice(0, 10);
  return { plan: o.plan, status: o.plan_status, trialEnds, ok: o.plan_status === "active" || trialOk };
}
const requirePlan = (req, res, next) => planInfo(owner(req)).ok ? next() : res.status(402).json({ error: "your trial has ended: choose a plan under Account to keep adding apartments and bookings" });

/* ---------- dashboard ---------- */
r.get("/dashboard", async (req, res) => {
  ensureInvoices();
  const ai = await aiStatus();
  const o = owner(req);
  const apts = db.prepare("SELECT * FROM apartments WHERE owner_id=? ORDER BY type, name").all(req.ownerId);
  const p = new Date().toISOString().slice(0, 7);
  const out = apts.map(a => {
    if (a.type === "ST") {
      const bookings = db.prepare("SELECT * FROM bookings WHERE apartment_id=? ORDER BY from_date DESC LIMIT 100").all(a.id).map(b => {
        const guests = db.prepare("SELECT * FROM guests WHERE booking_id=?").all(b.id);
        const bd = taxBreakdown(b, a, guests);
        return { ...b, nights: bd.nights, tax: bd.total, guests: guests.length, filings: db.prepare("SELECT kind,status,sent_at,receipt,error FROM filings WHERE booking_id=? ORDER BY id DESC").all(b.id), readiness: b.status === "filed" ? [] : alloggiatiReadiness(b).problems };
      });
      return { ...a, rules: rulesOf(a), bookings, taxPaid: db.prepare("SELECT id, period, amount, paid_at, reference, receipt_file IS NOT NULL AS has_receipt FROM tax_payments WHERE apartment_id=? ORDER BY period").all(a.id) };
    }
    const tenant = db.prepare("SELECT * FROM tenants WHERE apartment_id=? AND active=1").get(a.id);
    const invoices = tenant ? db.prepare("SELECT * FROM invoices WHERE tenant_id=? ORDER BY period DESC").all(tenant.id) : [];
    const current = invoices.find(i => i.period === p);
    const reminders = tenant ? db.prepare("SELECT r.* FROM reminders r JOIN invoices i ON i.id=r.invoice_id WHERE i.tenant_id=? ORDER BY sent_at DESC").all(tenant.id) : [];
    const docs = tenant ? db.prepare("SELECT id,kind,original_name,uploaded_at,status,note FROM documents WHERE tenant_id=?").all(tenant.id) : [];
    const light = !tenant ? "none" : !current ? "g" : current.status === "paid" ? "g" : current.status === "overdue" ? "r" : "y";
    return { ...a, tenant, invoices, current, reminders, docs, light };
  });
  const settings = db.prepare("SELECT * FROM reminder_settings WHERE owner_id=?").get(req.ownerId);
  const portals = db.prepare("SELECT id,type,name,url,mode,recipe,created_at, credentials_enc IS NOT NULL AS has_creds FROM portals WHERE owner_id=?").all(req.ownerId);
  const taxHistory = db.prepare(`SELECT tp.period, SUM(tp.amount) paid FROM tax_payments tp JOIN apartments a ON a.id=tp.apartment_id WHERE a.owner_id=? GROUP BY tp.period ORDER BY tp.period`).all(req.ownerId);
  res.json({
    apartments: out, settings: { enabled: settings?.enabled ?? 1, steps: settings ? JSON.parse(settings.steps_json) : DEFAULT_STEPS, auto_file: o.auto_file, lang: o.lang },
    portals, taxHistory, baseUrl: cfg.baseUrl, deadlines: openDeadlines(req.ownerId), plan: planInfo(o), owner: { id: o.id, name: o.name, email: o.email },
    features: { ai: ai.enabled && ai.ok, aiStatus: ai, codeTables: tablesLoaded(), stripe: !mocks.stripe, email: !mocks.email, placeholders: PLACEHOLDERS, placeholderLabels: PLACEHOLDER_LABELS, filePlaceholders: FILE_PLACEHOLDERS },
  });
});
r.put("/settings", (req, res) => {
  const { auto_file, lang } = req.body;
  if (auto_file !== undefined) db.prepare("UPDATE owners SET auto_file=? WHERE id=?").run(auto_file ? 1 : 0, req.ownerId);
  if (lang) db.prepare("UPDATE owners SET lang=? WHERE id=?").run(lang, req.ownerId);
  res.json({ ok: true });
});
r.post("/jobs/run", async (_req, res) => res.json(await hourly()));

/* ---------- apartments ---------- */
const APT_COLS = ["name", "city", "address", "comune_code", "comune_name", "checkin", "checkout", "access_notes", "rent", "utilities", "deposit", "due_day", "tax_per_night", "tax_min_age", "ical_urls", "tax_rules", "comune_portal_id", "istat_portal_id", "auto_portal_filing", "cin", "cir"];
r.post("/apartments", requirePlan, (req, res) => {
  const b = req.body;
  if (!b.name || !["ST", "LT"].includes(b.type)) return res.status(400).json({ error: "name and type (ST/LT) required" });
  if (b.tax_rules) { try { JSON.parse(b.tax_rules); } catch { return res.status(400).json({ error: "tax_rules must be valid JSON" }); } }
  const cols = APT_COLS.filter(c => c in b);
  const info = db.prepare(`INSERT INTO apartments (owner_id, type, ${cols.join(",")}) VALUES (?,?,${cols.map(() => "?").join(",")})`).run(req.ownerId, b.type, ...cols.map(c => b[c] ?? null));
  res.json({ id: info.lastInsertRowid });
});
r.put("/apartments/:id", (req, res) => {
  if (!apt(req, req.params.id)) return notFound(res);
  const b = req.body, set = APT_COLS.filter(c => c in b);
  if (b.tax_rules) { try { JSON.parse(b.tax_rules); } catch { return res.status(400).json({ error: "tax_rules must be valid JSON" }); } }
  if (set.length) db.prepare(`UPDATE apartments SET ${set.map(c => c + "=?").join(",")} WHERE id=?`).run(...set.map(c => b[c] ?? null), req.params.id);
  res.json({ ok: true });
});
const photoDir = path.join(cfg.uploadDir, "photos"); fs.mkdirSync(photoDir, { recursive: true });
const photoUpload = multer({
  storage: multer.diskStorage({ destination: photoDir, filename: (_, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + (f.mimetype === "image/png" ? ".png" : f.mimetype === "image/webp" ? ".webp" : ".jpg")) }),
  limits: { fileSize: 8 * 1024 * 1024 }, fileFilter: (_, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
});
const dropPhoto = a => { if (a?.photo?.startsWith("/photos/")) { try { fs.unlinkSync(path.join(photoDir, path.basename(a.photo))); } catch {} } };
r.post("/apartments/:id/photo", photoUpload.single("file"), (req, res) => {
  const a = apt(req, req.params.id); if (!a) return notFound(res); if (!req.file) return res.status(400).json({ error: "JPEG, PNG or WebP up to 8 MB" });
  dropPhoto(a); const photo = "/photos/" + req.file.filename;
  db.prepare("UPDATE apartments SET photo=? WHERE id=?").run(photo, a.id); res.json({ ok: true, photo });
});
r.delete("/apartments/:id/photo", (req, res) => { const a = apt(req, req.params.id); if (!a) return notFound(res); dropPhoto(a); db.prepare("UPDATE apartments SET photo=NULL WHERE id=?").run(a.id); res.json({ ok: true }); });
r.delete("/apartments/:id", (req, res) => { if (!apt(req, req.params.id)) return notFound(res); db.prepare("DELETE FROM apartments WHERE id=?").run(req.params.id); res.json({ ok: true }); });
r.post("/apartments/:id/ical-sync", async (req, res) => { const a = apt(req, req.params.id); if (!a) return notFound(res); res.json(await syncApartment(a)); });
r.get("/apartments/:id/istat.csv", (req, res) => { const a = apt(req, req.params.id); if (!a) return notFound(res); const s = istatSummary(a, req.query.period || new Date().toISOString().slice(0, 7)); res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", `attachment; filename="istat-${a.name}-${s.period}.csv"`); res.send("﻿" + istatCsv(s)); });
r.get("/apartments/:id/istat", (req, res) => { const a = apt(req, req.params.id); if (!a) return notFound(res); res.json(istatSummary(a, req.query.period || new Date().toISOString().slice(0, 7))); });

/* ---------- bookings (ST) ---------- */
r.post("/apartments/:id/bookings", requirePlan, async (req, res) => {
  const a = apt(req, req.params.id); if (!a || a.type !== "ST") return notFound(res);
  const b = req.body;
  if (!b.guest_name || !b.from_date || !b.to_date) return res.status(400).json({ error: "guest_name, from_date, to_date required" });
  const t = token();
  const info = db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token,lang) VALUES (?,?,?,?,?,?,?,?)").run(a.id, b.guest_name, b.email || "", b.from_date, b.to_date, +b.pax || 1, t, b.lang || null);
  const link = `${cfg.baseUrl}/g/${t}`;
  if (b.email && b.send_link) await sendMail({ to: b.email, subject: `Check-in for ${a.name}: your documents`, text: `Hello ${b.guest_name},\n\nplease complete your check-in before arrival: ${link}\n\nYou will upload an ID and confirm your arrival time. Italian law requires guest registration with the police within 24 hours of arrival.` });
  res.json({ id: info.lastInsertRowid, link });
});
r.put("/bookings/:id", (req, res) => {
  const bk = db.prepare("SELECT b.* FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res);
  const b = req.body, cols = ["guest_name", "email", "from_date", "to_date", "pax", "status", "lang"], set = cols.filter(c => c in b);
  if (set.length) db.prepare(`UPDATE bookings SET ${set.map(c => c + "=?").join(",")} WHERE id=?`).run(...set.map(c => b[c]), bk.id);
  res.json({ ok: true });
});
r.post("/bookings/:id/verify", (req, res) => {
  const bk = db.prepare("SELECT b.id FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res);
  const method = ["video", "in_person", "video_intercom"].includes(req.body.method) ? req.body.method : "in_person";
  db.prepare("UPDATE bookings SET id_verified=1, id_verified_at=?, id_verified_method=? WHERE id=?").run(nowIso(), method, bk.id);
  res.json({ ok: true });
});
r.post("/bookings/:id/send-link", async (req, res) => {
  const bk = db.prepare("SELECT b.*, a.name apt FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res);
  const email = req.body.email || bk.email; if (!email) return res.status(400).json({ error: "no e-mail" });
  if (req.body.email) db.prepare("UPDATE bookings SET email=? WHERE id=?").run(email, bk.id);
  await sendMail({ to: email, subject: `Check-in for ${bk.apt}: your documents`, text: `Hello ${bk.guest_name},\n\nplease complete your check-in before arrival: ${cfg.baseUrl}/g/${bk.token}` });
  res.json({ ok: true });
});
r.delete("/bookings/:id", (req, res) => {
  const bk = db.prepare("SELECT b.id FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res); db.prepare("DELETE FROM bookings WHERE id=?").run(bk.id); res.json({ ok: true });
});
r.get("/bookings/:id", (req, res) => {
  const bk = db.prepare("SELECT b.*, a.name apt_name, a.id apt_id FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res);
  const a = apt(req, bk.apt_id);
  const rd = alloggiatiReadiness(bk);
  res.json({ ...bk, guests: rd.resolved.map(x => ({ ...x.g, resolved: x.codes, missing: x.missing, labels: x.labels })), readiness: rd.problems, ready: rd.ready,
    tax: taxBreakdown(bk, a, rd.guests), videoUrl: bk.video_room ? `${cfg.videoBase}/${bk.video_room}` : null,
    documents: db.prepare("SELECT id,kind,original_name,uploaded_at,delete_after FROM documents WHERE booking_id=?").all(bk.id),
    filings: db.prepare("SELECT * FROM filings WHERE booking_id=? ORDER BY created_at DESC").all(bk.id) });
});
r.put("/guests/:id", (req, res) => {
  const g = db.prepare("SELECT g.* FROM guests g JOIN bookings b ON b.id=g.booking_id JOIN apartments a ON a.id=b.apartment_id WHERE g.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!g) return notFound(res);
  const b = req.body, cols = ["surname", "name", "sex", "birth_date", "birth_place", "citizenship", "doc_type", "doc_number", "doc_issuer", "exemption", "is_main"], set = cols.filter(c => c in b);
  if (set.length) db.prepare(`UPDATE guests SET ${set.map(c => c + "=?").join(",")} WHERE id=?`).run(...set.map(c => b[c]), g.id);
  if (b.codes) db.prepare("UPDATE guests SET codes=? WHERE id=?").run(JSON.stringify({ ...(g.codes ? JSON.parse(g.codes) : {}), ...b.codes }), g.id);
  res.json({ ok: true });
});
r.delete("/guests/:id", (req, res) => {
  const g = db.prepare("SELECT g.id FROM guests g JOIN bookings b ON b.id=g.booking_id JOIN apartments a ON a.id=b.apartment_id WHERE g.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!g) return notFound(res); db.prepare("DELETE FROM guests WHERE id=?").run(g.id); res.json({ ok: true });
});
r.post("/bookings/:id/file/alloggiati", async (req, res) => {
  const bk = db.prepare("SELECT b.id FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE b.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!bk) return notFound(res);
  res.json(await fileAlloggiati(bk.id));
});

/* ---------- Alloggiati code tables ---------- */
r.post("/codes/sync", async (req, res) => {
  const portal = db.prepare("SELECT * FROM portals WHERE owner_id=? AND type='alloggiati'").get(req.ownerId);
  if (!portal) return res.status(400).json({ error: "add the Alloggiati portal with credentials first" });
  try { res.json({ ok: true, counts: await syncTables(portal) }); } catch (e) { res.status(502).json({ error: e.message }); }
});
r.get("/codes/search", (req, res) => { if (!TABLES.includes(req.query.tipo)) return res.status(400).json({ error: "tipo" }); res.json(codeSearch(req.query.tipo, req.query.q || "")); });

/* ---------- tourist tax ---------- */
const receiptDir = path.join(cfg.uploadDir, "receipts"); fs.mkdirSync(receiptDir, { recursive: true });
const receiptUpload = multer({ storage: multer.diskStorage({ destination: receiptDir, filename: (_, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + path.extname(f.originalname).toLowerCase().slice(0, 8)) }), limits: { fileSize: 15 * 1024 * 1024 } });
r.post("/tax-payments/:id/receipt", receiptUpload.single("file"), (req, res) => {
  const tp = db.prepare("SELECT tp.* FROM tax_payments tp JOIN apartments a ON a.id=tp.apartment_id WHERE tp.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!tp) return notFound(res); if (!req.file) return res.status(400).json({ error: "file required" });
  if (tp.receipt_file) { try { fs.unlinkSync(path.join(receiptDir, tp.receipt_file)); } catch {} }
  db.prepare("UPDATE tax_payments SET receipt_file=? WHERE id=?").run(req.file.filename, tp.id); res.json({ ok: true });
});
r.get("/tax-payments/:id/receipt", (req, res) => {
  const tp = db.prepare("SELECT tp.* FROM tax_payments tp JOIN apartments a ON a.id=tp.apartment_id WHERE tp.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!tp?.receipt_file) return notFound(res); res.sendFile(path.resolve(receiptDir, tp.receipt_file));
});
r.post("/apartments/:id/tax-payments", (req, res) => {
  const a = apt(req, req.params.id); if (!a) return notFound(res);
  const { period, amount, reference } = req.body;
  db.prepare("INSERT INTO tax_payments (apartment_id,period,amount,paid_at,reference) VALUES (?,?,?,?,?) ON CONFLICT(apartment_id,period) DO UPDATE SET amount=excluded.amount, paid_at=excluded.paid_at, reference=excluded.reference").run(a.id, period, +amount, nowIso(), reference || "");
  res.json({ ok: true, id: db.prepare("SELECT id FROM tax_payments WHERE apartment_id=? AND period=?").get(a.id, period).id });
});

/* ---------- tenants (LT) ---------- */
r.post("/apartments/:id/tenant", requirePlan, async (req, res) => {
  const a = apt(req, req.params.id); if (!a || a.type !== "LT") return notFound(res);
  const b = req.body; if (!b.name) return res.status(400).json({ error: "name required" });
  db.prepare("UPDATE tenants SET active=0 WHERE apartment_id=?").run(a.id);
  const t = token();
  const info = db.prepare("INSERT INTO tenants (apartment_id,name,email,phone,since,token,deposit_received_at,lang) VALUES (?,?,?,?,?,?,?,?)").run(a.id, b.name, b.email || "", b.phone || "", b.since || new Date().toISOString().slice(0, 10), t, b.deposit_received_at || null, b.lang || null);
  ensureInvoices();
  const link = `${cfg.baseUrl}/t/${t}`;
  if (b.email && b.send_link) await sendMail({ to: b.email, subject: `Your tenant portal for ${a.name}`, text: `Hello ${b.name},\n\nhere is your portal to pay rent and upload the documents for the lease: ${link}` });
  res.json({ id: info.lastInsertRowid, link });
});
r.put("/tenants/:id", (req, res) => {
  const t = db.prepare("SELECT t.* FROM tenants t JOIN apartments a ON a.id=t.apartment_id WHERE t.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!t) return notFound(res);
  const b = req.body, cols = ["name", "email", "phone", "since", "deposit_received_at", "deposit_returned_at", "deposit_deductions", "lang"], set = cols.filter(c => c in b);
  if (set.length) db.prepare(`UPDATE tenants SET ${set.map(c => c + "=?").join(",")} WHERE id=?`).run(...set.map(c => b[c] ?? null), t.id);
  res.json({ ok: true });
});
r.post("/invoices/:id/mark-paid", (req, res) => {
  const inv = db.prepare("SELECT i.id FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id WHERE i.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!inv) return notFound(res);
  db.prepare("UPDATE invoices SET status='paid', paid_at=?, paid_via=? WHERE id=?").run(nowIso(), req.body.via || "bank transfer", inv.id);
  res.json({ ok: true });
});
const invoiceFull = (req, id) => db.prepare(`SELECT i.*, t.name tenant, t.email, t.token, t.phone, t.since, t.id tenant_id, a.name apt, a.address, a.city, a.rent, a.utilities, a.deposit, o.name owner_name, o.email owner_email FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id JOIN owners o ON o.id=a.owner_id WHERE i.id=? AND a.owner_id=?`).get(id, req.ownerId);
r.post("/invoices/:id/remind", async (req, res) => {
  const row = invoiceFull(req, req.params.id); if (!row) return notFound(res);
  const daysLate = Math.max(0, Math.floor((Date.now() - Date.parse(row.due_date)) / 864e5));
  if (row.email) await sendMail({ to: row.email, subject: `Rent reminder – ${row.apt}, ${row.period}`, text: reminderText(row, { label: "Reminder from your landlord" }, daysLate) });
  db.prepare("INSERT INTO reminders (invoice_id, step, channel, manual) VALUES (?,?,?,1)").run(row.id, 0, "email");
  res.json({ ok: true, sentTo: row.email });
});
r.get("/invoices/:id/receipt", (req, res) => { const row = invoiceFull(req, req.params.id); if (!row) return notFound(res); res.send(receiptHtml(row)); });
r.get("/invoices/:id/notice", (req, res) => { const row = invoiceFull(req, req.params.id); if (!row) return notFound(res); res.send(noticeLetterHtml(row, req.query.lang || "it")); });
r.put("/reminder-settings", (req, res) => {
  const { enabled, steps } = req.body;
  db.prepare("INSERT INTO reminder_settings (owner_id,enabled,steps_json) VALUES (?,?,?) ON CONFLICT(owner_id) DO UPDATE SET enabled=excluded.enabled, steps_json=excluded.steps_json").run(req.ownerId, enabled ? 1 : 0, JSON.stringify(steps || DEFAULT_STEPS));
  res.json({ ok: true });
});
r.post("/reminders/run", async (req, res) => res.json({ sent: await runReminders({ ownerId: req.ownerId }) }));

/* ---------- documents ---------- */
const ownDoc = (req, id) => db.prepare(`SELECT d.* FROM documents d LEFT JOIN tenants t ON t.id=d.tenant_id LEFT JOIN bookings b ON b.id=d.booking_id JOIN apartments a ON a.id=COALESCE(t.apartment_id,b.apartment_id) WHERE d.id=? AND a.owner_id=?`).get(id, req.ownerId);
r.get("/documents/:id", (req, res) => { const d = ownDoc(req, req.params.id); if (!d) return notFound(res); res.setHeader("Content-Disposition", `inline; filename="${d.original_name}"`); res.sendFile(path.resolve(cfg.uploadDir, d.stored_name)); });
r.put("/documents/:id/status", async (req, res) => {
  const d = ownDoc(req, req.params.id); if (!d) return notFound(res);
  const status = ["accepted", "rejected", "pending"].includes(req.body.status) ? req.body.status : "pending";
  db.prepare("UPDATE documents SET status=?, note=? WHERE id=?").run(status, req.body.note || null, d.id);
  if (status === "rejected" && d.tenant_id) { const t = db.prepare("SELECT * FROM tenants WHERE id=?").get(d.tenant_id); if (t?.email) await sendMail({ to: t.email, subject: "A document needs to be uploaded again", text: `Your landlord could not accept "${d.original_name}" (${d.kind}). ${req.body.note || ""}\nPlease upload it again: ${cfg.baseUrl}/t/${t.token}` }); }
  res.json({ ok: true });
});

/* ---------- portals ---------- */
r.post("/portals", (req, res) => {
  const b = req.body;
  if (!["alloggiati", "istat", "comune"].includes(b.type) || !b.name) return res.status(400).json({ error: "type and name required" });
  let recipe = null;
  if (b.recipe) { try { JSON.parse(b.recipe); recipe = b.recipe; } catch { return res.status(400).json({ error: "recipe must be valid JSON" }); } }
  const info = db.prepare("INSERT INTO portals (owner_id,type,name,url,mode,recipe,credentials_enc) VALUES (?,?,?,?,?,?,?)").run(req.ownerId, b.type, b.name, b.url || "", b.type === "alloggiati" ? "api" : "recipe", recipe, b.credentials ? encrypt(b.credentials) : null);
  res.json({ id: info.lastInsertRowid });
});
r.put("/portals/:id", (req, res) => {
  const p = db.prepare("SELECT * FROM portals WHERE id=? AND owner_id=?").get(req.params.id, req.ownerId); if (!p) return notFound(res);
  const b = req.body;
  if (b.recipe !== undefined) { try { if (b.recipe) JSON.parse(b.recipe); } catch { return res.status(400).json({ error: "recipe must be valid JSON" }); } db.prepare("UPDATE portals SET recipe=? WHERE id=?").run(b.recipe || null, p.id); }
  if (b.name) db.prepare("UPDATE portals SET name=? WHERE id=?").run(b.name, p.id);
  if (b.url !== undefined) db.prepare("UPDATE portals SET url=? WHERE id=?").run(b.url, p.id);
  if (b.credentials) db.prepare("UPDATE portals SET credentials_enc=? WHERE id=?").run(encrypt(b.credentials), p.id);
  res.json({ ok: true });
});
r.delete("/portals/:id", (req, res) => { db.prepare("DELETE FROM portals WHERE id=? AND owner_id=?").run(req.params.id, req.ownerId); res.json({ ok: true }); });
/** AI recipe discovery: give a URL + login, get a draft recipe (never submits). */
r.post("/portals/discover", async (req, res) => {
  if (!aiEnabled()) return res.status(400).json({ error: "AI is not configured (AI_PROVIDER / AI_API_KEY in .env)" });
  const { url, goal, credentials, type } = req.body; if (!url) return res.status(400).json({ error: "url required" });
  try {
    const out = await discoverRecipe({ url, goal: goal || (type === "istat" ? "file the monthly ISTAT tourist-flow declaration (arrivals and presences) for one accommodation" : "file the monthly tourist-tax (imposta di soggiorno) declaration for one accommodation and reach the final submit button"), data: { user: credentials?.user || "{{user}}", password: credentials?.password || "{{password}}", period: new Date().toISOString().slice(0, 7), amount: "1.00", taxable_nights: "1", arrivals: "1", guests: "1", presences: "1", apartment: "Test" } });
    res.json({ recipe: JSON.stringify(out.recipe, null, 2), complete: out.complete, note: out.note, shots: out.shots.map(s => path.basename(s)) });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

/* ---------- visual recipe builder ---------- */
const builderErr = (res, e) => res.status(/expired/.test(e.message) ? 410 : 502).json({ error: e.message });
r.post("/portals/builder/start", async (req, res) => {
  const { url, type, credentials, apartment_id, portal_id } = req.body; if (!/^https?:\/\//.test(url || "")) return res.status(400).json({ error: "portal URL required" });
  const portal = portal_id ? db.prepare("SELECT * FROM portals WHERE id=? AND owner_id=?").get(portal_id, req.ownerId) : null;
  const creds = credentials?.user ? credentials : (portal && decrypt(portal.credentials_enc)) || {};
  if (portal?.credentials_enc && !creds.user) return res.status(400).json({ error: "The stored login for this portal cannot be read (APP_SECRET in .env changed since it was saved). Open Settings and enter username and password again." });
  const a = apartment_id ? apt(req, apartment_id) : db.prepare("SELECT * FROM apartments WHERE owner_id=? AND type='ST' ORDER BY id").get(req.ownerId);
  const period = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 7);
  const data = { ...(a ? portalData(a, period) : { period, amount: "1.00", taxable_nights: 1, arrivals: 1, guests: 1, presences: 1, apartment: "Test" }), user: creds.user || "", password: creds.password || "" };
  const resolveFile = a ? fileResolver(a, period) : async () => [];
  try { res.json(await startBuilder({ ownerId: req.ownerId, url, type: type || "comune", data, portalId: portal?.id, resolveFile })); } catch (e) { builderErr(res, e); }
});
r.post("/portals/builder/:id/back", async (req, res) => { try { res.json(await backBuilder(req.params.id, req.ownerId)); } catch (e) { builderErr(res, e); } });
const fixedUpload = multer({ dest: path.join(cfg.uploadDir, "tmp"), limits: { fileSize: 15 * 1024 * 1024 } });
r.post("/portals/builder/:id/file", fixedUpload.single("file"), (req, res) => { if (!req.file) return res.status(400).json({ error: "file required" }); res.json({ value: storeFixedFile(req.file) }); });
r.get("/portals/known", (_req, res) => { try { res.json(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "recipes", "portals-it.json"), "utf8"))); } catch (e) { res.json({ portals: [], error: e.message }); } });
r.post("/portals/builder/:id/apply", async (req, res) => { try { res.json(await applyBuilder(req.params.id, req.ownerId, req.body.steps || [])); } catch (e) { builderErr(res, e); } });
r.post("/portals/builder/:id/suggest", async (req, res) => { try { res.json(await suggestBuilder(req.params.id, req.ownerId, req.body.feedback || "")); } catch (e) { builderErr(res, e); } });
r.post("/portals/builder/:id/restart", async (req, res) => { try { res.json(await restartBuilder(req.params.id, req.ownerId)); } catch (e) { builderErr(res, e); } });
r.post("/portals/builder/:id/finish", async (req, res) => { try { res.json({ recipe: await finishBuilder(req.params.id, req.ownerId) }); } catch (e) { builderErr(res, e); } });
r.delete("/portals/builder/:id", async (req, res) => { await abortBuilder(req.params.id); res.json({ ok: true }); });
r.get("/portals/placeholders", (_req, res) => res.json(PLACEHOLDER_LABELS));

/* ---------- filings ---------- */
r.post("/apartments/:id/file/:kind", async (req, res) => {
  const a = apt(req, req.params.id); if (!a) return notFound(res);
  if (!["comune", "istat"].includes(req.params.kind)) return notFound(res);
  try { res.json(await runPortalFiling(a, req.params.kind, { period: req.body.period, portalId: req.body.portal_id, supervised: req.body.supervised !== false })); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
/** Approve a supervised run: re-run the same filing unsupervised. */
r.post("/filings/:id/submit", async (req, res) => {
  const f = db.prepare("SELECT f.*, a.owner_id FROM filings f JOIN apartments a ON a.id=f.apartment_id WHERE f.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!f || f.status !== "awaiting-review") return res.status(400).json({ error: "only filings awaiting review can be submitted" });
  const a = apt(req, f.apartment_id); const payload = JSON.parse(f.payload || "{}");
  try { const out = await runPortalFiling(a, f.kind, { period: payload.period, portalId: f.portal_id, supervised: false }); db.prepare("UPDATE filings SET status='superseded' WHERE id=?").run(f.id); res.json(out); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
r.get("/filings", (req, res) => res.json(db.prepare(`SELECT f.*, a.name apt_name, b.guest_name FROM filings f JOIN apartments a ON a.id=f.apartment_id LEFT JOIN bookings b ON b.id=f.booking_id WHERE a.owner_id=? ORDER BY f.created_at DESC LIMIT 200`).all(req.ownerId)));
r.get("/filings/:id/screenshot", (req, res) => {
  const f = db.prepare("SELECT f.screenshot FROM filings f JOIN apartments a ON a.id=f.apartment_id WHERE f.id=? AND a.owner_id=?").get(req.params.id, req.ownerId);
  if (!f?.screenshot || !fs.existsSync(f.screenshot)) return notFound(res);
  res.sendFile(path.resolve(f.screenshot));
});
r.get("/shots/:name", (req, res) => { const p = path.join(cfg.uploadDir, "shots", path.basename(req.params.name)); if (!fs.existsSync(p)) return notFound(res); res.sendFile(path.resolve(p)); });
r.get("/outbox", (req, res) => res.json(db.prepare("SELECT * FROM outbox ORDER BY id DESC LIMIT 50").all()));

/* ---------- billing ---------- */
r.get("/billing", (req, res) => res.json(planInfo(owner(req))));
r.post("/billing/subscribe", async (req, res) => res.json({ url: await subscribeUrl({ owner: owner(req), returnTo: cfg.baseUrl + "/" }) }));
r.post("/billing/portal", async (req, res) => res.json({ url: await billingPortalUrl(owner(req), cfg.baseUrl + "/") }));

/* ---------- exports ---------- */
r.get("/export/bookings.csv", (req, res) => {
  const rows = db.prepare(`SELECT a.name apt, b.guest_name, b.email, b.from_date, b.to_date, b.pax, b.status, b.source, b.tax_paid, b.id_verified_method FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE a.owner_id=? ORDER BY b.from_date DESC`).all(req.ownerId);
  csvOut(res, "bookings.csv", [["apartment", "guest", "email", "from", "to", "pax", "status", "source", "tax_paid", "verified"], ...rows.map(r => Object.values(r))]);
});
r.get("/export/invoices.csv", (req, res) => {
  const rows = db.prepare(`SELECT a.name apt, t.name tenant, i.period, i.amount, i.due_date, i.status, i.paid_at, i.paid_via FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id WHERE a.owner_id=? ORDER BY i.period DESC`).all(req.ownerId);
  csvOut(res, "rent.csv", [["apartment", "tenant", "period", "amount", "due", "status", "paid_at", "via"], ...rows.map(r => Object.values(r))]);
});

export default r;
