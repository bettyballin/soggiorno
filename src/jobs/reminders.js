/**
 * Daily job: create this month's rent invoices, mark overdue ones, send reminder steps,
 * delete ID scans past retention. Run by cron inside the server, or `npm run reminders`.
 */
import { db, nowIso } from "../db.js";
import { cfg } from "../config.js";
import { sendMail, sendSms } from "../integrations/email.js";
import { emptyTrash } from "../files.js";

export const DEFAULT_STEPS = [
  { days: 1, channel: "email", label: "Friendly reminder" },
  { days: 4, channel: "email+sms", label: "Second notice" },
  { days: 10, channel: "manual", label: "Formal notice (PEC) – prepared for you, sent by hand" },
];

const today = () => new Date().toISOString().slice(0, 10);
const period = () => today().slice(0, 7);

export function ensureInvoices() {
  const p = period();
  const tenants = db.prepare(`SELECT t.*, a.rent, a.utilities, a.due_day FROM tenants t JOIN apartments a ON a.id=t.apartment_id WHERE t.active=1`).all();
  const ins = db.prepare("INSERT OR IGNORE INTO invoices (tenant_id, period, amount, due_date) VALUES (?,?,?,?)");
  // a due day the month does not have (31 in February, or 0 from an emptied field) would be no date, and count as overdue at once
  const last = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5), 0)).getUTCDate(), dueDay = d => Math.min(Math.max(1, Math.trunc(+d) || 1), last);
  for (const t of tenants) ins.run(t.id, p, +(t.rent + t.utilities).toFixed(2), `${p}-${String(dueDay(t.due_day)).padStart(2, "0")}`);
}

export async function runReminders({ ownerId = null, dryRun = false } = {}) {
  ensureInvoices();
  db.prepare("UPDATE invoices SET status='overdue' WHERE status='open' AND due_date < ?").run(today());
  const rows = db.prepare(`
    SELECT i.*, t.name AS tenant, t.email, t.phone, t.token, a.name AS apt, a.owner_id, o.email AS owner_email, o.name AS owner_name,
           rs.enabled, rs.steps_json
    FROM invoices i JOIN tenants t ON t.id=i.tenant_id JOIN apartments a ON a.id=t.apartment_id JOIN owners o ON o.id=a.owner_id
    LEFT JOIN reminder_settings rs ON rs.owner_id=a.owner_id
    WHERE i.status='overdue' ${ownerId ? "AND a.owner_id=" + (+ownerId) : ""}`).all();
  const sent = [];
  for (const r of rows) try {
    if (r.enabled === 0) continue;
    const steps = r.steps_json ? JSON.parse(r.steps_json) : DEFAULT_STEPS;
    const daysLate = Math.floor((Date.parse(today()) - Date.parse(r.due_date)) / 864e5);
    const done = db.prepare("SELECT step FROM reminders WHERE invoice_id=? AND manual=0").all(r.id).map(x => x.step);
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (daysLate < s.days || done.includes(i + 1)) continue;
      if (s.channel === "manual") { // prepare only
        db.prepare("INSERT INTO reminders (invoice_id, step, channel) VALUES (?,?,?)").run(r.id, i + 1, "prepared:" + s.label);
        if (!dryRun) await sendMail({ ownerId: r.owner_id, to: r.owner_email, subject: `Formal notice ready: ${r.tenant}, ${r.apt}`, text: `Rent for ${r.period} (${eur(r.amount)}) is ${daysLate} days overdue. The formal notice template is ready in your dashboard; send it by PEC.` });
        sent.push({ invoice: r.id, step: i + 1, prepared: true }); break;
      }
      const text = reminderText(r, s, daysLate);
      if (!dryRun) {
        if (r.email) await sendMail({ ownerId: r.owner_id, to: r.email, subject: `Rent reminder – ${r.apt}, ${r.period}`, text });
        if (s.channel.includes("sms") && r.phone) await sendSms({ ownerId: r.owner_id, to: r.phone, text: `Rent for ${r.apt} (${eur(r.amount)}) is overdue. Pay: ${cfg.baseUrl}/t/${r.token}` });
      }
      db.prepare("INSERT INTO reminders (invoice_id, step, channel) VALUES (?,?,?)").run(r.id, i + 1, s.channel);
      sent.push({ invoice: r.id, step: i + 1 });
      // the host's copy comes after the step is recorded: if it cannot be delivered, the tenant is not reminded again tomorrow
      if (!dryRun) await sendMail({ ownerId: r.owner_id, to: r.owner_email, subject: `Copy: reminder ${i + 1} sent to ${r.tenant}`, text });
      break; // one step per run
    }
  } catch (e) { console.error(`[reminders] invoice ${r.id}: ${e.message}`); } // one refused address must not stop the others, nor the clean-up below
  purgeIdScans();
  return sent;
}

export function reminderText(r, s, daysLate) {
  return `Dear ${r.tenant},

the rent for ${r.apt} for ${r.period} (${eur(r.amount)}) was due on ${r.due_date} and is ${daysLate} day(s) overdue.
${s.label}. You can pay online here: ${cfg.baseUrl}/t/${r.token}

If you have already paid, please ignore this message.
Kind regards, ${r.owner_name}`;
}

export function purgeIdScans() {
  const n = Number(db.prepare("DELETE FROM documents WHERE booking_id IS NOT NULL AND delete_after IS NOT NULL AND delete_after < ?").run(nowIso()).changes);
  emptyTrash(); // their files, and any that could not be deleted earlier
  return n;
}

const eur = n => n.toLocaleString("en-IE", { style: "currency", currency: "EUR" });

if (process.argv[1] && process.argv[1].endsWith("reminders.js")) {
  runReminders().then(s => { console.log("reminders:", s); process.exit(0); });
}
