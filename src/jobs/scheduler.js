/**
 * All recurring automation. Hourly and daily entry points are called by cron in server.js, or by
 * `npm run jobs -- hourly|daily`. Every job is idempotent: alerts are recorded in the alerts table so a
 * host is told once, and filings are only attempted when everything is ready.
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

const today = () => new Date().toISOString().slice(0, 10);
const once = (ownerId, kind, ref) => { try { db.prepare("INSERT INTO alerts (owner_id, kind, ref) VALUES (?,?,?)").run(ownerId, kind, String(ref)); return true; } catch { return false; } };
const owners = () => db.prepare("SELECT * FROM owners").all();
const dash = `${cfg.baseUrl}/`;

/* ---------- hourly ---------- */
export async function hourly() {
  const report = { ical: 0, nudges: 0, deadlineAlerts: 0, autoFiled: 0, autopay: 0, errors: [] };
  for (const job of [icalSync, nudgeGuests, deadlineAlerts, autoFile, autopayCharges]) {
    try { Object.assign(report, await job(report)); } catch (e) { report.errors.push(`${job.name}: ${e.message}`); console.error(job.name, e); }
  }
  return report;
}
async function icalSync(r) {
  for (const a of db.prepare("SELECT * FROM apartments WHERE type='ST' AND ical_urls IS NOT NULL AND ical_urls<>''").all()) {
    const out = await syncApartment(a); r.ical += out.added + out.updated;
    if (out.errors.length) r.errors.push(...out.errors);
  }
  return r;
}
/** Remind guests who have not completed check-in: 3 days before arrival, 1 day before, and on arrival day. */
async function nudgeGuests(r) {
  const rows = db.prepare(`SELECT b.*, a.name apt FROM bookings b JOIN apartments a ON a.id=b.apartment_id
    WHERE b.email<>'' AND b.status<>'filed' AND b.from_date BETWEEN ? AND ? AND (SELECT COUNT(*) FROM guests g WHERE g.booking_id=b.id) < b.pax`).all(today(), new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10));
  for (const b of rows) {
    const daysLeft = Math.round((Date.parse(b.from_date) - Date.parse(today())) / 864e5);
    const key = daysLeft <= 0 ? "d0" : daysLeft === 1 ? "d1" : daysLeft === 3 ? "d3" : null;
    if (!key || !once(0, "nudge-" + key, b.id)) continue;
    await sendMail({ to: b.email, subject: `${b.apt}: please complete your check-in`, text: `Hello ${b.guest_name},\n\nyour stay at ${b.apt} starts ${b.from_date}. Italian law requires us to register every guest with the police within 24 hours of arrival, so please upload your ID documents before you arrive:\n${cfg.baseUrl}/g/${b.token}\n\nIt takes two minutes. Thank you!` });
    db.prepare("UPDATE bookings SET nudged_at=? WHERE id=?").run(nowIso(), b.id); r.nudges++;
  }
  return r;
}
/** Tell the host about arrivals that are not filed: at arrival, and again with 6 hours left. */
async function deadlineAlerts(r) {
  for (const o of owners()) {
    const items = openDeadlines(o.id);
    for (const it of items) {
      const key = it.hoursLeft <= 6 ? "deadline-6h" : "deadline-24h";
      if (!once(o.id, key, it.id)) continue;
      await sendMail({ to: o.email, subject: `${it.hoursLeft <= 6 ? "URGENT: " : ""}${it.guest_name} at ${it.apt} not yet filed with the police`, text: `${it.guest_name} arrived ${it.from_date} at ${it.apt}. ${Math.max(0, it.hoursLeft)} hours left for the Alloggiati filing.\nBlocking: ${it.problems.join("; ") || "nothing, filing is possible now"}\n\n${dash}` });
      r.deadlineAlerts++;
    }
  }
  return r;
}
/** Arrivals in the last 24h (plus today) without a police filing, with what is blocking them. */
export function openDeadlines(ownerId) {
  const rows = db.prepare(`SELECT b.*, a.name apt, a.checkin FROM bookings b JOIN apartments a ON a.id=b.apartment_id WHERE a.owner_id=? AND b.status<>'filed' AND b.from_date<=? AND b.to_date>=? ORDER BY b.from_date`)
    .all(ownerId, today(), new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  return rows.map(b => {
    const arrival = Date.parse(b.from_date + "T" + (b.checkin || "15:00") + ":00");
    const hoursLeft = Math.round((arrival + 24 * 3600e3 - Date.now()) / 3600e3);
    return { ...b, hoursLeft, problems: alloggiatiReadiness(b).problems };
  });
}
/** File automatically when everything is ready and the host has auto-filing on. */
async function autoFile(r) {
  const rows = db.prepare(`SELECT b.id, b.guest_name, a.name apt, o.email, o.id owner_id FROM bookings b JOIN apartments a ON a.id=b.apartment_id JOIN owners o ON o.id=a.owner_id
    WHERE o.auto_file=1 AND b.status<>'filed' AND b.from_date<=? AND b.to_date>=? AND NOT EXISTS (SELECT 1 FROM filings f WHERE f.booking_id=b.id AND f.status IN ('sent','tested','queued'))`).all(today(), new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  for (const b of rows) {
    const bk = db.prepare("SELECT * FROM bookings WHERE id=?").get(b.id);
    if (!alloggiatiReadiness(bk).ready) continue;
    const res = await fileAlloggiati(b.id, { auto: true }); r.autoFiled++;
    await sendMail({ to: b.email, subject: `Police filing ${res.status}: ${b.guest_name} at ${b.apt}`, text: `Automatic Alloggiati filing for ${b.guest_name} (${b.apt}) finished with status "${res.status}".${res.error ? "\nError: " + res.error : ""}\n\n${dash}` });
  }
  return r;
}
/** Charge autopay tenants 3 days before the due date (once per invoice). */
async function autopayCharges(r) {
  ensureInvoices();
  const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT i.*, t.name tname, t.email, t.token, t.autopay, t.stripe_customer_id, t.stripe_payment_method, t.id tid, a.name apt FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id
    WHERE i.status<>'paid' AND i.autopay_attempted_at IS NULL AND t.autopay=1 AND i.due_date<=?`).all(soon);
  for (const inv of rows) {
    db.prepare("UPDATE invoices SET autopay_attempted_at=? WHERE id=?").run(nowIso(), inv.id);
    const result = await chargeInvoiceOffSession(inv, { stripe_customer_id: inv.stripe_customer_id, stripe_payment_method: inv.stripe_payment_method });
    r.autopay++;
    if (result !== "paid" && inv.email) await sendMail({ to: inv.email, subject: `Rent ${inv.period}: automatic payment did not go through`, text: `We could not charge your saved payment method for ${inv.apt} (${inv.period}). Please pay here: ${cfg.baseUrl}/t/${inv.token}` });
  }
  return r;
}

/* ---------- daily ---------- */
export async function daily() {
  const report = { reminders: 0, backup: null, monthlyFilings: 0, errors: [] };
  try { report.reminders = (await runReminders()).length; } catch (e) { report.errors.push("reminders: " + e.message); }
  try { report.backup = backup(); } catch (e) { report.errors.push("backup: " + e.message); }
  try { report.monthlyFilings = await monthlyPortalFilings(); } catch (e) { report.errors.push("monthly: " + e.message); }
  if (cfg.adminEmail && report.errors.length) await sendMail({ to: cfg.adminEmail, subject: "Soggiorno daily job errors", text: report.errors.join("\n") });
  return report;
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
        await sendMail({ to: a.email, subject: `${kind} filing for ${a.name}, ${period}: ${out.status}`, text: `The ${kind} declaration for ${a.name} (${period}) was prepared${out.stoppedBeforeSubmit ? " and is waiting for your review before submission" : ""}.\nStatus: ${out.status}${out.error ? "\nError: " + out.error : ""}\n\n${dash}` });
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
  const which = process.argv[2] === "daily" ? daily : hourly;
  which().then(r => { console.log(r); process.exit(0); });
}
