import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { cfg } from "./config.js";

fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
export const db = new DatabaseSync(cfg.dbPath);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");
// wait for another process that is writing (jobs, seed, a second instance) instead of failing at once with "database is locked"
db.exec("PRAGMA busy_timeout = 5000");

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

// Town site (levanto branch): public listing opt-in, booking requests from the start page, one-time markers.
// Applied by checking what exists instead of through the numbered list above, so that a database file can be
// used by both lines of development without their migration numbers colliding.
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
if (!hasColumn("apartments", "listed")) db.exec("ALTER TABLE apartments ADD COLUMN listed INTEGER DEFAULT 0");
if (!hasColumn("apartments", "listing")) db.exec("ALTER TABLE apartments ADD COLUMN listing TEXT");
db.exec(`
CREATE TABLE IF NOT EXISTS enquiries (
  id INTEGER PRIMARY KEY, apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, from_date TEXT NOT NULL, to_date TEXT NOT NULL,
  pax INTEGER DEFAULT 1, message TEXT, lang TEXT,
  status TEXT DEFAULT 'new' CHECK(status IN ('new','accepted','declined')),
  booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL, created_at TEXT DEFAULT (datetime('now')),
  answered_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_enquiries_apt ON enquiries(apartment_id, status);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`);
// when the host accepted or declined a request: declined ones are deleted 90 days later (jobs/scheduler.js)
if (!hasColumn("enquiries", "answered_at")) db.exec("ALTER TABLE enquiries ADD COLUMN answered_at TEXT");
// Each outbox row belongs to one host, and a host's outbox shows only their own rows (routes/owner.js). Rows written
// before this column existed are matched once: by the host's own address, then by the address of a guest or tenant
// that belongs to exactly one host. What cannot be matched is no longer shown to anybody.
if (!hasColumn("outbox", "owner_id")) {
  db.exec("ALTER TABLE outbox ADD COLUMN owner_id INTEGER");
  db.exec(`UPDATE outbox SET owner_id=(SELECT id FROM owners WHERE lower(owners.email)=lower(outbox.to_addr)) WHERE owner_id IS NULL`);
  db.exec(`UPDATE outbox SET owner_id=(SELECT CASE WHEN COUNT(DISTINCT a.owner_id)=1 THEN MIN(a.owner_id) END FROM bookings b JOIN apartments a ON a.id=b.apartment_id
    WHERE b.email<>'' AND lower(b.email)=lower(outbox.to_addr)) WHERE owner_id IS NULL`);
  db.exec(`UPDATE outbox SET owner_id=(SELECT CASE WHEN COUNT(DISTINCT a.owner_id)=1 THEN MIN(a.owner_id) END FROM tenants t JOIN apartments a ON a.id=t.apartment_id
    WHERE (t.email<>'' AND lower(t.email)=lower(outbox.to_addr)) OR (t.phone<>'' AND t.phone=outbox.to_addr)) WHERE owner_id IS NULL`);
}

// The apartment's own calendar (src/calendar.js), applied like the town site above: by checking what exists.
//  - apartments.feed_token: the secret in the address of the apartment's iCal feed (/cal/<token>.ics). Replacing it
//    cuts off everybody who has the old address. ical_state: what the last import of each portal calendar brought.
//  - bookings.feed_key: which imported calendar a booking came from (a short hash of its address, never the address);
//    feed_missing_at: when an import first found it gone from that calendar; cancelled_by: 'feed' when the importer
//    cancelled it, so that it comes back if the portal lists it again.
//  - blocks: date ranges that are not available without being a stay.
//    Why a table of their own and not a booking with a status "blocked": every reader of `bookings` takes a row for
//    guests who arrive: the police deadlines and the automatic filing, the reminders to guests, the tourist tax, the
//    ISTAT figures, the guest lists for the portals, the exports and the dashboard's counts. A status would have to be
//    filtered out in each of them, and one reader forgotten (or written later) would report a guest who does not
//    exist to the police or count tax for nobody. A block also has no guest name and no check-in link, which a
//    booking must have. In a table of their own, blocks cannot be mistaken for guests anywhere.
//    source: 'manual' for the host's own blocks, else the portal whose calendar marks the dates as closed.
//    state: 'active' (the dates are closed: in the month view and in the feed), 'mirror' (a portal's closed range
//    that lay entirely inside dates already taken here when it first came: most likely the portal's copy of this
//    calendar, so it is kept out of the feed and only remembered) or 'dismissed' (the host said it does not count).
if (!hasColumn("apartments", "feed_token")) db.exec("ALTER TABLE apartments ADD COLUMN feed_token TEXT");
if (!hasColumn("apartments", "ical_state")) db.exec("ALTER TABLE apartments ADD COLUMN ical_state TEXT");
if (!hasColumn("bookings", "feed_key")) db.exec("ALTER TABLE bookings ADD COLUMN feed_key TEXT");
if (!hasColumn("bookings", "feed_missing_at")) db.exec("ALTER TABLE bookings ADD COLUMN feed_missing_at TEXT");
if (!hasColumn("bookings", "cancelled_by")) db.exec("ALTER TABLE bookings ADD COLUMN cancelled_by TEXT");
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS ux_apartments_feed ON apartments(feed_token) WHERE feed_token IS NOT NULL;
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY, apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
  from_date TEXT NOT NULL, to_date TEXT NOT NULL, note TEXT,
  source TEXT NOT NULL DEFAULT 'manual', state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','mirror','dismissed')),
  external_uid TEXT, feed_key TEXT, feed_missing_at TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_blocks_apt ON blocks(apartment_id, from_date);
`);

// Host logins (src/logins.js): one row per browser that is logged in, so that a login can be ended from this side.
db.exec(`
CREATE TABLE IF NOT EXISTS logins (
  sid_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now')), expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_logins_owner ON logins(owner_id);
`);

// Check-in links (src/checkin.js): the dates as the host or the portal entered them, kept once a guest corrects the
// dates on the check-in page (NULL = no guest has changed them). A guest's corrections are measured against these.
if (!hasColumn("bookings", "booked_from")) db.exec("ALTER TABLE bookings ADD COLUMN booked_from TEXT");
if (!hasColumn("bookings", "booked_to")) db.exec("ALTER TABLE bookings ADD COLUMN booked_to TEXT");
// Did the last import find the booking in the calendar it came from (feed_key)? 0: the portal no longer supplies its dates, the host may.
if (!hasColumn("bookings", "feed_listed")) db.exec("ALTER TABLE bookings ADD COLUMN feed_listed INTEGER NOT NULL DEFAULT 1");

// Stored files whose row is gone (src/files.js). SQLite fires these triggers for rows deleted by a foreign key as
// well, so a file is noted whether its own row, its booking, its tenant, its apartment or its host's account is deleted.
db.exec(`
CREATE TABLE IF NOT EXISTS file_trash (id INTEGER PRIMARY KEY, dir TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TRIGGER IF NOT EXISTS trash_document AFTER DELETE ON documents WHEN OLD.stored_name<>'' BEGIN INSERT INTO file_trash (dir,name) VALUES ('documents',OLD.stored_name); END;
CREATE TRIGGER IF NOT EXISTS trash_receipt AFTER DELETE ON tax_payments WHEN OLD.receipt_file<>'' BEGIN INSERT INTO file_trash (dir,name) VALUES ('receipts',OLD.receipt_file); END;
CREATE TRIGGER IF NOT EXISTS trash_photo AFTER DELETE ON apartments WHEN OLD.photo LIKE '/photos/%' BEGIN INSERT INTO file_trash (dir,name) VALUES ('photos',OLD.photo); END;
CREATE TRIGGER IF NOT EXISTS trash_shot AFTER DELETE ON filings WHEN OLD.screenshot<>'' BEGIN INSERT INTO file_trash (dir,name) VALUES ('shots',OLD.screenshot); END;
`);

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
