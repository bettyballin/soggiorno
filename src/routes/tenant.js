import { Router } from "express";
import bcrypt from "bcryptjs";
import multer from "multer";
import { db } from "../db.js";
import { cfg } from "../config.js";
import { checkoutUrl, setupAutopayUrl, payOnline, PAY_OFF } from "../integrations/stripe.js";
import { ensureInvoices } from "../jobs/reminders.js";
import { sendMail } from "../integrations/email.js";
import { acceptUpload, storedName } from "../uploads.js";
import { receiptHtml } from "../documents.js";
import { emptyTrash, dropUnnamed } from "../files.js";
import { LANGS } from "../checkin.js";

const r = Router();
const upload = multer({
  storage: multer.diskStorage({ destination: cfg.uploadDir, filename: storedName }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: acceptUpload,
});
export const TENANT_DOCS = [
  { kind: "id", name: "Identity document", hint: "Passport or carta d'identità, both sides" },
  { kind: "cf", name: "Codice fiscale", hint: "Tax code card or certificate" },
  { kind: "residence", name: "Citizenship / residence permit", hint: "EU citizens: ID is enough · non-EU: permesso di soggiorno" },
  { kind: "income", name: "Proof of income", hint: "Last 3 payslips or pension statement" },
  { kind: "tax", name: "Tax return", hint: "CU, 730 or Modello Redditi of last year" },
  { kind: "employment", name: "Employment contract", hint: "Or self-employment registration (Partita IVA)" },
];

const load = t => db.prepare("SELECT t.*, a.name apt_name, a.city, a.address, a.photo, a.rent, a.utilities, a.deposit, a.due_day, o.name owner_name, o.email owner_email FROM tenants t JOIN apartments a ON a.id=t.apartment_id JOIN owners o ON o.id=a.owner_id WHERE t.token=? AND t.active=1").get(t);
const openPortal = (req, res, next) => { req.tenant = load(req.params.token); if (!req.tenant) return res.status(404).json({ error: "tenant not found" }); next(); };
r.use("/:token", openPortal);

r.get("/:token", (req, res) => {
  ensureInvoices();
  const t = req.tenant;
  const invoices = db.prepare("SELECT * FROM invoices WHERE tenant_id=? ORDER BY period DESC LIMIT 24").all(t.id);
  const docs = db.prepare("SELECT kind, original_name, uploaded_at, status, note FROM documents WHERE tenant_id=?").all(t.id);
  const lastReminder = db.prepare("SELECT r.*, i.period FROM reminders r JOIN invoices i ON i.id=r.invoice_id WHERE i.tenant_id=? AND i.status!='paid' ORDER BY sent_at DESC LIMIT 1").get(t.id);
  let deductions = []; try { deductions = JSON.parse(t.deposit_deductions || "[]"); } catch {}
  res.json({ tenant: { name: t.name, email: t.email, since: t.since, autopay: t.autopay, hasPassword: !!t.password_hash, lang: t.lang },
    apartment: { name: t.apt_name, city: t.city, address: t.address, photo: t.photo, rent: t.rent, utilities: t.utilities, deposit: t.deposit, due_day: t.due_day },
    deposit: { amount: t.deposit, received_at: t.deposit_received_at, returned_at: t.deposit_returned_at, deductions },
    owner: { name: t.owner_name, email: t.owner_email }, invoices, documents: TENANT_DOCS.map(d => ({ ...d, uploaded: docs.find(x => x.kind === d.kind) || null })), lastReminder: lastReminder || null, payOnline });
});
r.put("/:token/lang", (req, res) => { db.prepare("UPDATE tenants SET lang=? WHERE id=?").run(LANGS.includes(req.body?.lang) ? req.body.lang : null, req.tenant.id); res.json({ ok: true }); });

r.post("/:token/invoices/:id/pay", async (req, res) => {
  const inv = db.prepare("SELECT * FROM invoices WHERE id=? AND tenant_id=?").get(req.params.id, req.tenant.id);
  if (!inv) return res.status(404).json({ error: "invoice not found" });
  if (inv.status === "paid") return res.json({ paid: true });
  if (!payOnline) return res.status(503).json({ error: PAY_OFF });
  res.json({ url: await checkoutUrl({ kind: "invoice", id: inv.id, amount: inv.amount, description: `Rent ${req.tenant.apt_name} ${inv.period}`, email: req.tenant.email, returnTo: `${cfg.baseUrl}/t/${req.tenant.token}` }) });
});
r.get("/:token/invoices/:id/receipt", (req, res) => {
  const row = db.prepare(`SELECT i.*, t.name tenant, t.email, t.token, a.name apt, a.address, a.city, a.rent, a.utilities, o.name owner_name, o.email owner_email FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id JOIN owners o ON o.id=a.owner_id WHERE i.id=? AND i.tenant_id=? AND i.status='paid'`).get(req.params.id, req.tenant.id);
  if (!row) return res.status(404).send("no receipt for this invoice");
  res.send(receiptHtml(row));
});

// the kind is checked before the file is stored, so that a refused upload leaves nothing on the disk
const knownKind = (req, res, next) => (TENANT_DOCS.some(d => d.kind === req.params.kind) ? next() : res.status(400).json({ error: "unknown document kind" }));
r.post("/:token/documents/:kind", knownKind, upload.single("file"), dropUnnamed, openPortal, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "image or PDF required" });
  db.prepare("DELETE FROM documents WHERE tenant_id=? AND kind=?").run(req.tenant.id, req.params.kind);
  db.prepare("INSERT INTO documents (tenant_id,kind,original_name,stored_name,mime,size,status) VALUES (?,?,?,?,?,?,'pending')").run(req.tenant.id, req.params.kind, req.file.originalname, req.file.filename, req.file.mimetype, req.file.size);
  emptyTrash(); // the file this one replaces
  const total = db.prepare("SELECT COUNT(*) c FROM documents WHERE tenant_id=?").get(req.tenant.id).c;
  if (total >= TENANT_DOCS.length) await sendMail({ ownerId: db.prepare("SELECT owner_id FROM apartments WHERE id=?").get(req.tenant.apartment_id)?.owner_id, to: req.tenant.owner_email, subject: `${req.tenant.name} uploaded all tenancy documents`, text: `All ${total} documents for ${req.tenant.apt_name} are in. Review them in your dashboard: ${cfg.baseUrl}/host` });
  res.json({ ok: true });
});

r.put("/:token/password", (req, res) => {
  const { password } = req.body || {};
  if (!password || password.length < 8) return res.status(400).json({ error: "password of 8+ characters required" });
  if (!req.tenant.email) return res.status(400).json({ error: "your landlord has to add your e-mail first" });
  db.prepare("UPDATE tenants SET password_hash=? WHERE id=?").run(bcrypt.hashSync(password, 10), req.tenant.id);
  res.json({ ok: true });
});
/** Autopay: start the card/SEPA setup (Stripe Checkout in setup mode), or switch it off. */
r.post("/:token/autopay", async (req, res) => {
  if (req.body.enabled === false) { db.prepare("UPDATE tenants SET autopay=0 WHERE id=?").run(req.tenant.id); return res.json({ ok: true, autopay: 0 }); }
  if (!payOnline) return res.status(503).json({ error: PAY_OFF });
  res.json({ url: await setupAutopayUrl({ tenant: req.tenant, returnTo: `${cfg.baseUrl}/t/${req.tenant.token}` }) });
});
export default r;
