import nodemailer from "nodemailer";
import { cfg, mocks } from "../config.js";
import { db } from "../db.js";
import { SAMPLE_OWNER } from "../listing.js";

const transport = mocks.email ? null : nodemailer.createTransport(cfg.smtpUrl);

/**
 * Where the demo account cannot log in, it does not write to anybody either. Its invented tenants and guests stay in
 * the database and the jobs keep running for them, but their addresses may be somebody's, the mails carry links
 * into the account, and nobody could switch them off. This is the one place every mail and SMS passes.
 */
const held = ownerId => !cfg.demoLogin && ownerId != null && !!db.prepare("SELECT 1 FROM owners WHERE id=? AND email=?").get(Number(ownerId), SAMPLE_OWNER);

/**
 * Send an e-mail. Without SMTP_URL it is stored in the outbox table and printed to the console. replyTo is optional.
 * ownerId: the host the mail belongs to (their own notifications, and what their account sends to guests and tenants).
 *   A host's outbox shows only the rows with their id; a mail without one (admin alerts) is shown to nobody.
 * logText: kept in the outbox and printed instead of the full text. Used for mails that carry a third person's
 *   details (booking requests), so that the copy does not outlive the request it came from.
 */
export async function sendMail({ to, subject, text, html, replyTo, ownerId = null, logText }) {
  if (held(ownerId)) return { held: true };
  const kept = logText ?? text, owner = ownerId == null ? null : Number(ownerId);
  const ins = db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status, owner_id) VALUES (?,?,?,?,?,?)");
  if (!transport) {
    ins.run(to, subject, kept, "email", "mock", owner);
    console.log(`\n[mail → ${to}] ${subject}\n${kept}\n`);
    return { mocked: true };
  }
  try {
    const info = await transport.sendMail({ from: cfg.mailFrom, to, subject, text, html, replyTo });
    ins.run(to, subject, kept, "email", "sent", owner);
    return { id: info.messageId };
  } catch (e) {
    ins.run(to, subject, kept, "email", "error: " + e.message, owner);
    throw e;
  }
}

/** SMS is a stub: plug in Twilio/Brevo/… here. */
export async function sendSms({ to, text, ownerId = null }) {
  if (held(ownerId)) return { held: true };
  db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status, owner_id) VALUES (?,?,?,?,?,?)").run(to, "", text, "sms", "mock", ownerId == null ? null : Number(ownerId));
  console.log(`[sms → ${to}] ${text}`);
  return { mocked: true };
}
