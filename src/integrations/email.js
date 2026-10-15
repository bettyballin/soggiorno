import nodemailer from "nodemailer";
import { cfg, mocks } from "../config.js";
import { db } from "../db.js";

const transport = mocks.email ? null : nodemailer.createTransport(cfg.smtpUrl);

/** Send an e-mail. Without SMTP_URL it is stored in the outbox table and printed to the console. */
export async function sendMail({ to, subject, text, html }) {
  const ins = db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status) VALUES (?,?,?,?,?)");
  if (!transport) {
    ins.run(to, subject, text, "email", "mock");
    console.log(`\n[mail → ${to}] ${subject}\n${text}\n`);
    return { mocked: true };
  }
  try {
    const info = await transport.sendMail({ from: cfg.mailFrom, to, subject, text, html });
    ins.run(to, subject, text, "email", "sent");
    return { id: info.messageId };
  } catch (e) {
    ins.run(to, subject, text, "email", "error: " + e.message);
    throw e;
  }
}

/** SMS is a stub: plug in Twilio/Brevo/… here. */
export async function sendSms({ to, text }) {
  db.prepare("INSERT INTO outbox (to_addr, subject, body, channel, status) VALUES (?,?,?,?,?)").run(to, "", text, "sms", "mock");
  console.log(`[sms → ${to}] ${text}`);
  return { mocked: true };
}
