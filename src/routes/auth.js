import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { db } from "../db.js";
import { cfg, canonicalEmail } from "../config.js";
import { DEFAULT_STEPS } from "../jobs/reminders.js";
import { sendMail } from "../integrations/email.js";
import { SAMPLE_OWNER, EMAIL } from "../listing.js";

const r = Router();

/** The account of an address as typed: its exact spelling first (accounts older than the canonical spelling keep theirs), then the canonical one. */
const ownerByEmail = typed => {
  const s = typeof typed === "string" ? typed : "";
  return (s && db.prepare("SELECT * FROM owners WHERE email=?").get(s)) || db.prepare("SELECT * FROM owners WHERE email=?").get(canonicalEmail(s));
};

/**
 * The demo account's password is public (seed.js, README). Where cfg.demoLogin is off, which is the default on every
 * installation that is not local, nobody gets into it: no login, no session from before the switch, no password reset.
 * The account itself stays, with the sample apartments the start page shows.
 */
export const demoLocked = o => !cfg.demoLogin && !!o && o.email === SAMPLE_OWNER;
const DEMO_OFF = "the demo account is switched off on this installation";

r.post("/register", (req, res) => {
  if (!cfg.registration) return res.status(403).json({ error: "new host accounts are switched off on this installation" });
  const { name, password } = req.body || {};
  // stored in one spelling only, so that "Anna@…" and "anna@…" cannot be two accounts (LISTING_HOSTS relies on it)
  const email = typeof req.body?.email === "string" ? canonicalEmail(req.body.email) : "";
  if (!name || !email || !password || password.length < 8) return res.status(400).json({ error: "name, email and a password of 8+ characters are required" });
  // one plain address: this is where the password reset goes, and "a@x.org, b@y.org" would reach two people
  if (!EMAIL.test(email)) return res.status(400).json({ error: "enter one valid e-mail address" });
  if (db.prepare("SELECT 1 FROM owners WHERE email=? OR lower(trim(email))=?").get(email, email)) return res.status(409).json({ error: "e-mail already registered" });
  const trialEnds = new Date(Date.now() + cfg.trialDays * 864e5).toISOString().slice(0, 10);
  const info = db.prepare("INSERT INTO owners (name,email,password_hash,plan,plan_status,trial_ends) VALUES (?,?,?,'trial','trialing',?)").run(name, email, bcrypt.hashSync(password, 10), trialEnds);
  db.prepare("INSERT INTO reminder_settings (owner_id, enabled, steps_json) VALUES (?,1,?)").run(info.lastInsertRowid, JSON.stringify(DEFAULT_STEPS));
  req.session.ownerId = info.lastInsertRowid;
  res.json({ ok: true, owner: { id: info.lastInsertRowid, name, email } });
});

r.post("/login", (req, res) => {
  const { email, password } = req.body || {};
  const o = ownerByEmail(email);
  if (demoLocked(o)) return res.status(403).json({ error: DEMO_OFF }); // its address is public, so saying so gives nothing away
  if (!o || !bcrypt.compareSync(password || "", o.password_hash)) return res.status(401).json({ error: "wrong e-mail or password" });
  req.session.ownerId = o.id;
  res.json({ ok: true, owner: { id: o.id, name: o.name, email: o.email } });
});

/** Password reset: a one-hour token by e-mail. Always answers ok so e-mail addresses cannot be probed. */
r.post("/forgot", async (req, res) => {
  const o = ownerByEmail(req.body?.email);
  if (o && !demoLocked(o)) {
    const t = crypto.randomBytes(24).toString("base64url");
    db.prepare("UPDATE owners SET reset_token=?, reset_expires=? WHERE id=?").run(t, new Date(Date.now() + 3600e3).toISOString(), o.id);
    await sendMail({ ownerId: o.id, to: o.email, subject: "Reset your Soggiorno password", text: `Open this link within one hour to set a new password:\n${cfg.baseUrl}/reset/${t}\n\nIf you did not ask for this, ignore the e-mail.` });
  }
  res.json({ ok: true });
});
r.post("/reset", (req, res) => {
  const { token, password } = req.body || {};
  const o = db.prepare("SELECT * FROM owners WHERE reset_token=? AND reset_expires>?").get(token || "", new Date().toISOString());
  if (!o || demoLocked(o)) return res.status(400).json({ error: "link invalid or expired" });
  if (!password || password.length < 8) return res.status(400).json({ error: "password of 8+ characters required" });
  db.prepare("UPDATE owners SET password_hash=?, reset_token=NULL, reset_expires=NULL WHERE id=?").run(bcrypt.hashSync(password, 10), o.id);
  req.session.ownerId = o.id;
  res.json({ ok: true });
});
r.post("/change-password", (req, res) => {
  if (!req.session?.ownerId) return res.status(401).json({ error: "login required" });
  const o = db.prepare("SELECT * FROM owners WHERE id=?").get(req.session.ownerId);
  if (!o || demoLocked(o)) { req.session = null; return res.status(401).json({ error: "login required" }); }
  const { current, password } = req.body || {};
  if (!bcrypt.compareSync(current || "", o.password_hash)) return res.status(400).json({ error: "current password is wrong" });
  if (!password || password.length < 8) return res.status(400).json({ error: "password of 8+ characters required" });
  db.prepare("UPDATE owners SET password_hash=? WHERE id=?").run(bcrypt.hashSync(password, 10), o.id);
  res.json({ ok: true });
});

// tenant login: e-mail + password → redirect to the tenant's portal link
r.post("/tenant-login", (req, res) => {
  const { email, password } = req.body || {};
  const t = db.prepare("SELECT * FROM tenants WHERE email=? AND active=1 AND password_hash IS NOT NULL").get(email || "");
  if (!t || !bcrypt.compareSync(password || "", t.password_hash)) return res.status(401).json({ error: "wrong e-mail or password, or no password set yet (use the link from your landlord once)" });
  req.session.tenantId = t.id;
  res.json({ ok: true, url: `/t/${t.token}` });
});

r.post("/logout", (req, res) => { req.session = null; res.json({ ok: true }); });
r.get("/me", (req, res) => {
  let o = req.session.ownerId && db.prepare("SELECT id,name,email,lang FROM owners WHERE id=?").get(req.session.ownerId);
  if (demoLocked(o)) { req.session = null; o = null; } // a session from before the switch, or from a copied cookie
  // demo: the login form may offer the demo account; register: it may offer a new host account
  res.json({ owner: o || null, demo: cfg.demoLogin, register: cfg.registration });
});

export const requireOwner = (req, res, next) => {
  if (!req.session?.ownerId) return res.status(401).json({ error: "login required" });
  // the one account that can be switched off: asked for only where it is, so that a local installation reads nothing more
  if (!cfg.demoLogin && demoLocked(db.prepare("SELECT email FROM owners WHERE id=?").get(req.session.ownerId))) { req.session = null; return res.status(401).json({ error: "login required" }); }
  req.ownerId = req.session.ownerId; next();
};
export default r;
