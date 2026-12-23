/**
 * All recurring automation. Hourly and daily entry points are called by cron in server.js, or by
 * `npm run jobs -- hourly|daily`. Every job is idempotent: alerts are recorded in the alerts table so a
 * host is told once, and filings are only attempted when everything is ready.
 * The portals' calendars are read more often than the rest: every 15 minutes (calendarSync; server.js runs it at
 * 7, 22, 37 and 52 minutes past the hour, the first of them as part of the hourly jobs). A portal re-reads our feed
 * only every one to several hours, so that side sets the pace of the whole sync; our side should not add to it. A
 * request per calendar every quarter of an hour is far below what the portals' export addresses are made for, and it
 * means a new booking on one portal is in our feed, ready for the others, within 15 minutes.
 */
import fs from "node:fs";
import path from "node:path";
import { db, nowIso } from "../db.js";
import { cfg } from "../config.js";
import { sendMail } from "../integrations/email.js";
import { syncApartment } from "../integrations/ical.js";
import { chargeInvoiceOffSession } from "../integrations/stripe.js";
import { fileAlloggiati, alloggiatiReadiness, runPortalFiling } from "../filing.js";
import { runReminders, ensureInvoices } from "./reminders.js";
import { emptyTrash, purgeGenerated } from "../files.js";
import { purgeLogins } from "../logins.js";

const today = () => new Date().toISOString().slice(0, 10);
const once = (ownerId, kind, ref) => { try { db.prepare("INSERT INTO alerts (owner_id, kind, ref) VALUES (?,?,?)").run(ownerId, kind, String(ref)); return true; } catch { return false; } };
const owners = () => db.prepare("SELECT * FROM owners").all();
const dash = `${cfg.baseUrl}/host`;

/* ---------- hourly ---------- */
export async function hourly() {
  const report = { ical: 0, nudges: 0, deadlineAlerts: 0, autoFiled: 0, autopay: 0, errors: [] };
  for (const job of [icalSync, nudgeGuests, deadlineAlerts, autoFile, autopayCharges]) {
    try { Object.assign(report, await job(report)); } catch (e) { report.errors.push(`${job.name}: ${e.message}`); console.error(job.name, e); }
  }
  return report;
}
let syncing = false;
async function icalSync(r) {
  if (syncing) return r; // the run before is still waiting for a slow portal: the next one does the work
  syncing = true;
  try {
    for (const a of db.prepare("SELECT * FROM apartments WHERE type='ST' AND ical_urls IS NOT NULL AND ical_urls<>''").all()) {
      // one apartment that cannot be read must not keep the others from being read
      try {
        const out = await syncApartment(a); r.ical += out.added + out.updated + out.cancelled + out.restored;
        if (out.errors.length) r.errors.push(...out.errors.map(e => `${a.name}: ${e}`));
      } catch (e) { r.errors.push(`${a.name}: ${e.message}`); console.error("calendar import", a.id, e); }
    }
  } finally { syncing = false; }
  return r;
}
/** The calendar import on its own, between the hourly runs. */
export const calendarSync = () => icalSync({ ical: 0, errors: [] });
/** Remind guests who have not completed check-in: 3 days before arrival, 1 day before, and on arrival day. */
async function nudgeGuests(r) {
  const rows = db.prepare(`SELECT b.*, a.name apt, a.owner_id FROM bookings b JOIN apartments a ON a.id=b.apartment_id
    WHERE b.email<>'' AND b.status NOT IN ('filed','cancelled') AND b.from_date BETWEEN ? AND ? AND (SELECT COUNT(*) FROM guests g WHERE g.booking_id=b.id) < b.pax`).all(today(), new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10));
  for (const b of rows) {
    const daysLeft = Math.round((Date.parse(b.from_date) - Date.parse(today())) / 864e5);
    const key = daysLeft <= 0 ? "d0" : daysLeft === 1 ? "d1" : daysLeft === 3 ? "d3" : null;
    if (!key || !once(0, "nudge-" + key, b.id)) continue;
    await sendMail({ ownerId: b.owner_id, to: b.email, subject: `${b.apt}: please complete your check-in`, text: `Hello ${b.guest_name},\n\nyour stay at ${b.apt} starts ${b.from_date}. Italian law requires us to register every guest with the police within 24 hours of arrival, so please upload your ID documents before you arrive:\n${cfg.baseUrl}/g/${b.token}\n\nIt takes two minutes. Thank you!` });
    db.prepare("UPDATE bookings SET nudged_at=? WHERE id=?").run(nowIso(), b.id); r.nudges++;
  }
  return r;
}
/** Tell the host about arrivals that are not filed: on the day of arrival, and again (URGENT) with 6 hours left, which for a stay of not more than 24 hours is the arrival itself. */
async function deadlineAlerts(r) {
  for (const o of owners()) {
    const items = openDeadlines(o.id);
    for (const it of items) {
      const key = it.hoursLeft <= 6 ? "deadline-6h" : "deadline-24h";
      if (!once(o.id, key, it.id)) continue;
      await sendMail({ ownerId: o.id, to: o.email, subject: `${it.hoursLeft <= 6 ? "URGENT: " : ""}${it.guest_name} at ${it.apt} not yet filed with the police`, text: `${it.guest_name} arrived ${it.from_date} at ${it.apt}. ${Math.max(0, it.hoursLeft)} hours left for the Alloggiati filing${it.limitHours === 6 ? " (a stay of not more than 24 hours has to be reported within six hours of arrival)" : ""}.\nBlocking: ${it.problems.join("; ") || "nothing, filing is possible now"}\n\n${dash}` });
      r.deadlineAlerts++;
    }
  }
  return r;
}
/**
 * Hours the law gives for the police report, counted from arrival: 24, or six when the stay lasts no longer than
 * 24 hours, which is every ordinary one-night stay (art. 109 para 3 TULPS).
 */
export const reportLimitHours = (arrival, departure) => (departure - arrival <= 24 * 3600e3 ? 6 : 24);
/**
 * A check-in or check-out time as hosts type it ("15:00", "9:00", "10.00", "15h30", "15") as "HH:MM", or `fallback`
 * when it cannot be read ("ore 15", "15-19"). The field is free text, and a time that cannot be read must not cost a
 * one-night stay its six-hour limit.
 */
export const clockTime = (s, fallback) => {
  const m = /^\s*(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?\s*h?\s*$/i.exec(String(s ?? ""));
  return m && +m[1] < 24 && +(m[2] || 0) < 60 ? `${m[1].padStart(2, "0")}:${m[2] || "00"}` : fallback;
};
/**
 * The moment a date and clock time in the time zone `tz` stand for, in milliseconds, whatever time zone the process
 * runs in (a server in UTC would otherwise count the deadline one or two hours late). NaN for a date it cannot read.
 */
export function zonedTime(date, time, tz = cfg.tz) {
  const [y, mo, d] = String(date).split("-").map(Number), [h, mi] = String(time).split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (!Number.isFinite(wall)) return NaN;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const offset = at => { const p = Object.fromEntries(fmt.formatToParts(at).map(x => [x.type, x.value])); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at; };
  // twice: the offset at the first guess can differ from the one at the result when a clock change lies between them
  return wall - offset(wall - offset(wall));
}
/** Arrivals in the last 24h (plus today) without a police filing, with what is blocking them. */
export function openDeadlines(ownerId) {
  const rows = db.prepare(`SELECT b.*, a.name apt, a.checkin, a.checkout FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE a.owner_id=? AND b.status NOT IN ('filed','cancelled') AND b.from_date<=? AND b.to_date>=? ORDER BY b.from_date`)
    .all(ownerId, today(), new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  return rows.map(b => {
    const arrival = zonedTime(b.from_date, clockTime(b.checkin, "15:00"));
    const limitHours = reportLimitHours(arrival, zonedTime(b.to_date, clockTime(b.checkout, "10:00")));
    const hoursLeft = Math.round((arrival + limitHours * 3600e3 - Date.now()) / 3600e3);
    return { ...b, hoursLeft, limitHours, problems: alloggiatiReadiness(b).problems };
  });
}
/** File automatically when everything is ready and the host has auto-filing on. */
async function autoFile(r) {
  const rows = db.prepare(`SELECT b.id, b.guest_name, a.name apt, o.email, o.id owner_id FROM bookings b JOIN apartments a ON a.id=b.apartment_id JOIN owners o ON o.id=a.owner_id
    WHERE o.auto_file=1 AND b.status NOT IN ('filed','cancelled') AND b.from_date<=? AND b.to_date>=? AND NOT EXISTS (SELECT 1 FROM filings f WHERE f.booking_id=b.id AND f.status IN ('sent','tested','queued'))`).all(today(), new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  for (const b of rows) {
    const bk = db.prepare("SELECT * FROM bookings WHERE id=?").get(b.id);
    if (!alloggiatiReadiness(bk).ready) continue;
    const res = await fileAlloggiati(b.id, { auto: true }); r.autoFiled++;
    await sendMail({ ownerId: b.owner_id, to: b.email, subject: `Police filing ${res.status}: ${b.guest_name} at ${b.apt}`, text: `Automatic Alloggiati filing for ${b.guest_name} (${b.apt}) finished with status "${res.status}".${res.error ? "\nError: " + res.error : ""}\n\n${dash}` });
  }
  return r;
}
/** Charge autopay tenants 3 days before the due date (once per invoice). */
async function autopayCharges(r) {
  ensureInvoices();
  const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT i.*, t.name tname, t.email, t.token, t.autopay, t.stripe_customer_id, t.stripe_payment_method, t.id tid, a.name apt, a.owner_id FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id
    WHERE i.status<>'paid' AND i.autopay_attempted_at IS NULL AND t.autopay=1 AND i.due_date<=?`).all(soon);
  for (const inv of rows) {
    db.prepare("UPDATE invoices SET autopay_attempted_at=? WHERE id=?").run(nowIso(), inv.id);
    const result = await chargeInvoiceOffSession(inv, { stripe_customer_id: inv.stripe_customer_id, stripe_payment_method: inv.stripe_payment_method });
    r.autopay++;
    if (result !== "paid" && inv.email) await sendMail({ ownerId: inv.owner_id, to: inv.email, subject: `Rent ${inv.period}: automatic payment did not go through`, text: `We could not charge your saved payment method for ${inv.apt} (${inv.period}). Please pay here: ${cfg.baseUrl}/t/${inv.token}` });
  }
  return r;
}

/* ---------- daily ---------- */
export async function daily() {
  const report = { reminders: 0, backup: null, monthlyFilings: 0, enquiriesPurged: 0, outboxPurged: 0, generatedPurged: 0, loginsPurged: 0, errors: [] };
  try { report.reminders = (await runReminders()).length; } catch (e) { report.errors.push("reminders: " + e.message); }
  try { report.enquiriesPurged = purgeEnquiries(); } catch (e) { report.errors.push("enquiries: " + e.message); }
  try { report.outboxPurged = purgeOutbox(); } catch (e) { report.errors.push("outbox: " + e.message); }
  try { emptyTrash(); report.generatedPurged = purgeGenerated(); } catch (e) { report.errors.push("files: " + e.message); }
  try { report.loginsPurged = purgeLogins(); } catch (e) { report.errors.push("logins: " + e.message); }
  try { report.backup = backup(); } catch (e) { report.errors.push("backup: " + e.message); }
  try { report.monthlyFilings = await monthlyPortalFilings(); } catch (e) { report.errors.push("monthly: " + e.message); }
  if (cfg.adminEmail && report.errors.length) await sendMail({ to: cfg.adminEmail, subject: "Soggiorno daily job errors", text: report.errors.join("\n") });
  return report;
}
/**
 * Booking requests from the town page are deleted once the requested stay lies this many days in the past, and a
 * declined one as soon as the host's answer is that old (its purpose ended with the answer, the stay may be far ahead).
 */
export const ENQUIRY_RETENTION_DAYS = 90;
export function purgeEnquiries() {
  const cut = new Date(Date.now() - ENQUIRY_RETENTION_DAYS * 864e5).toISOString();
  return Number(db.prepare("DELETE FROM enquiries WHERE to_date < ? OR (status='declined' AND answered_at IS NOT NULL AND answered_at < ?)")
    .run(cut.slice(0, 10), cut.slice(0, 19).replace("T", " ")).changes);
}
/** The copies of sent e-mails and SMS are kept for twelve months (legal/retention.md). */
export const OUTBOX_RETENTION_DAYS = 365;
export function purgeOutbox() {
  return Number(db.prepare("DELETE FROM outbox WHERE created_at < datetime('now', ?)").run(`-${OUTBOX_RETENTION_DAYS} days`).changes);
}
/** On the 3rd of each month, run the previous month's comune/ISTAT recipes in supervised mode for apartments that opted in. */
async function monthlyPortalFilings() {
  if (new Date().getDate() !== 3) return 0;
  const period = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 7);
  let n = 0;
  for (const a of db.prepare("SELECT a.*, o.email FROM apartments a JOIN owners o ON o.id=a.owner_id WHERE a.type='ST' AND a.auto_portal_filing=1").all()) {
    for (const kind of ["comune", "istat"]) {
      if (!a[kind + "_portal_id"] || !once(a.owner_id, `monthly-${kind}-${period}`, a.id)) continue;
      try {
        const out = await runPortalFiling(a, kind, { period, supervised: true }); n++;
        await sendMail({ ownerId: a.owner_id, to: a.email, subject: `${kind} filing for ${a.name}, ${period}: ${out.status}`, text: `The ${kind} declaration for ${a.name} (${period}) was prepared${out.stoppedBeforeSubmit ? " and is waiting for your review before submission" : ""}.\nStatus: ${out.status}${out.error ? "\nError: " + out.error : ""}\n\n${dash}` });
      } catch (e) { console.error("monthly", e.message); }
    }
  }
  return n;
}
/** SQLite online backup via VACUUM INTO; keeps BACKUP_KEEP_DAYS days. Copy BACKUP_DIR off the server (rclone, scp, …). */
export function backup() {
  fs.mkdirSync(cfg.backupDir, { recursive: true });
  const file = path.join(cfg.backupDir, `soggiorno-${new Date().toISOString().slice(0, 10)}.db`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const cutoff = Date.now() - cfg.backupKeepDays * 864e5;
  for (const f of fs.readdirSync(cfg.backupDir)) { const p = path.join(cfg.backupDir, f); if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p); }
  return file;
}

if (process.argv[1] && process.argv[1].endsWith("scheduler.js")) {
  const which = process.argv[2] === "daily" ? daily : process.argv[2] === "calendar" ? calendarSync : hourly;
  which().then(r => { console.log(r); process.exit(0); });
}
