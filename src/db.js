import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { cfg } from "./config.js";

fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
export const db = new DatabaseSync(cfg.dbPath);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS owners (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS apartments (
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK(type IN ('ST','LT')),
  name TEXT NOT NULL, city TEXT, address TEXT, comune_code TEXT,
  checkin TEXT, checkout TEXT, access_notes TEXT,
  rent REAL DEFAULT 0, utilities REAL DEFAULT 0, deposit REAL DEFAULT 0, due_day INTEGER DEFAULT 1,
  tax_per_night REAL DEFAULT 1.5, tax_min_age INTEGER DEFAULT 15,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY, apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL, email TEXT, from_date TEXT NOT NULL, to_date TEXT NOT NULL,
  pax INTEGER DEFAULT 1, status TEXT DEFAULT 'confirmed',
  token TEXT UNIQUE NOT NULL, id_verified INTEGER DEFAULT 0,
  tax_paid INTEGER DEFAULT 0, tax_paid_at TEXT, stripe_session_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  surname TEXT, name TEXT, sex TEXT, birth_date TEXT, birth_place TEXT, citizenship TEXT,
  doc_type TEXT, doc_number TEXT, doc_issuer TEXT, is_main INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY, apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
  name TEXT NOT NULL, email TEXT, phone TEXT, since TEXT, token TEXT UNIQUE NOT NULL,
  stripe_customer_id TEXT, autopay INTEGER DEFAULT 0, active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period TEXT NOT NULL, amount REAL NOT NULL, due_date TEXT NOT NULL,
  status TEXT DEFAULT 'open' CHECK(status IN ('open','overdue','paid')),
  paid_at TEXT, paid_via TEXT, stripe_session_id TEXT, UNIQUE(tenant_id, period)
);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  step INTEGER, channel TEXT, manual INTEGER DEFAULT 0, sent_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reminder_settings (
  owner_id INTEGER PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
  enabled INTEGER DEFAULT 1, steps_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  booking_id INTEGER REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, original_name TEXT, stored_name TEXT, mime TEXT, size INTEGER,
  uploaded_at TEXT DEFAULT (datetime('now')), delete_after TEXT
);
CREATE TABLE IF NOT EXISTS portals (
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK(type IN ('alloggiati','istat','comune')),
  name TEXT NOT NULL, url TEXT, mode TEXT DEFAULT 'api', recipe TEXT,
  credentials_enc TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS filings (
  id INTEGER PRIMARY KEY, booking_id INTEGER REFERENCES bookings(id) ON DELETE CASCADE,
  apartment_id INTEGER REFERENCES apartments(id) ON DELETE CASCADE,
  portal_id INTEGER REFERENCES portals(id) ON DELETE SET NULL,
  kind TEXT NOT NULL, status TEXT DEFAULT 'queued', payload TEXT, receipt TEXT, error TEXT,
  screenshot TEXT, created_at TEXT DEFAULT (datetime('now')), sent_at TEXT
);
CREATE TABLE IF NOT EXISTS tax_payments (
  id INTEGER PRIMARY KEY, apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
  period TEXT NOT NULL, amount REAL NOT NULL, paid_at TEXT, reference TEXT, UNIQUE(apartment_id, period)
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, to_addr TEXT, subject TEXT, body TEXT, channel TEXT DEFAULT 'email',
  status TEXT DEFAULT 'mock', created_at TEXT DEFAULT (datetime('now'))
);
`);

// versioned migrations: add new entries at the end, never edit old ones
db.exec("CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, applied_at TEXT DEFAULT (datetime('now')))");
const MIGRATIONS = [
  `ALTER TABLE tenants ADD COLUMN password_hash TEXT`,
  // v2: automation + compliance fields
  `ALTER TABLE owners ADD COLUMN plan TEXT DEFAULT 'trial'`,
  `ALTER TABLE owners ADD COLUMN plan_status TEXT DEFAULT 'trialing'`,
  `ALTER TABLE owners ADD COLUMN trial_ends TEXT`,
  `ALTER TABLE owners ADD COLUMN stripe_customer_id TEXT`,
  `ALTER TABLE owners ADD COLUMN auto_file INTEGER DEFAULT 1`,
  `ALTER TABLE owners ADD COLUMN reset_token TEXT`,
  `ALTER TABLE owners ADD COLUMN reset_expires TEXT`,
  `ALTER TABLE owners ADD COLUMN lang TEXT DEFAULT 'en'`,
  `ALTER TABLE apartments ADD COLUMN ical_urls TEXT`,
  `ALTER TABLE apartments ADD COLUMN tax_rules TEXT`,
  `ALTER TABLE apartments ADD COLUMN comune_name TEXT`,
  `ALTER TABLE bookings ADD COLUMN id_verified_at TEXT`,
  `ALTER TABLE bookings ADD COLUMN id_verified_method TEXT`,
  `ALTER TABLE bookings ADD COLUMN video_room TEXT`,
  `ALTER TABLE bookings ADD COLUMN source TEXT DEFAULT 'manual'`,
  `ALTER TABLE bookings ADD COLUMN external_uid TEXT`,
  `ALTER TABLE bookings ADD COLUMN lang TEXT`,
  `ALTER TABLE bookings ADD COLUMN nudged_at TEXT`,
  `ALTER TABLE guests ADD COLUMN exemption TEXT`,
  `ALTER TABLE guests ADD COLUMN codes TEXT`,
  `ALTER TABLE tenants ADD COLUMN stripe_payment_method TEXT`,
  `ALTER TABLE tenants ADD COLUMN deposit_received_at TEXT`,
  `ALTER TABLE tenants ADD COLUMN deposit_returned_at TEXT`,
  `ALTER TABLE tenants ADD COLUMN deposit_deductions TEXT`,
  `ALTER TABLE tenants ADD COLUMN lang TEXT`,
  `ALTER TABLE documents ADD COLUMN status TEXT DEFAULT 'pending'`,
  `ALTER TABLE documents ADD COLUMN note TEXT`,
  `ALTER TABLE invoices ADD COLUMN autopay_attempted_at TEXT`,
  `CREATE TABLE IF NOT EXISTS allog_codes (owner_id INTEGER, tipo TEXT, code TEXT, label TEXT, extra TEXT, PRIMARY KEY (owner_id, tipo, code))`,
  `CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY, owner_id INTEGER, kind TEXT, ref TEXT, sent_at TEXT DEFAULT (datetime('now')), UNIQUE(owner_id, kind, ref))`,
  `CREATE INDEX IF NOT EXISTS ix_bookings_ext ON bookings(apartment_id, external_uid)`,
  `ALTER TABLE apartments ADD COLUMN comune_portal_id INTEGER`,
  `ALTER TABLE apartments ADD COLUMN istat_portal_id INTEGER`,
  `ALTER TABLE apartments ADD COLUMN auto_portal_filing INTEGER DEFAULT 0`,
  // v3: apartment photo (public path: /img/… for examples, /photos/… for uploads)
  `ALTER TABLE apartments ADD COLUMN photo TEXT`,
  // v4: payment receipts for portal uploads, CIN/CIR codes for portal forms
  `ALTER TABLE tax_payments ADD COLUMN receipt_file TEXT`,
  `ALTER TABLE apartments ADD COLUMN cin TEXT`,
  `ALTER TABLE apartments ADD COLUMN cir TEXT`,
];
const applied = new Set(db.prepare("SELECT id FROM migrations").all().map(r => r.id));
MIGRATIONS.forEach((sql, i) => {
  if (applied.has(i + 1)) return;
  try { db.exec(sql); } catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  db.prepare("INSERT INTO migrations (id) VALUES (?)").run(i + 1);
});

export const token = () => crypto.randomBytes(18).toString("base64url");
export const nowIso = () => new Date().toISOString();

// credential encryption at rest (AES-256-GCM, key derived from APP_SECRET)
const key = crypto.createHash("sha256").update(cfg.appSecret).digest();
export function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
/** Returns null when the value was encrypted with a different APP_SECRET (the host then re-enters the credentials). */
export function decrypt(b64) {
  if (!b64) return null;
  try {
    const buf = Buffer.from(b64, "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
  } catch { console.error("decrypt: stored credentials do not match APP_SECRET — re-enter them"); return null; }
}

export const nights = (from, to) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 864e5));
export const age = (birth, at = new Date()) => {
  if (!birth) return null;
  const b = new Date(birth); let a = at.getFullYear() - b.getFullYear();
  if (at < new Date(at.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
};
export { taxForBooking, taxBreakdown } from "./tax.js";
