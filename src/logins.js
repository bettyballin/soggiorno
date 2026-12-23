/**
 * Who is logged in as a host. The browser's cookie holds a random number; which account it stands for, and until
 * when, is written here in the database (as a hash, so that a copy of the database logs nobody in).
 * A cookie alone cannot be taken back: a copied one would open the account until it expires, whatever the host does.
 * With the row gone it opens nothing: logging out deletes the row of that browser, and a new password deletes all rows
 * of the account.
 */
import crypto from "node:crypto";
import { db, nowIso } from "./db.js";

/** As long as the cookie itself lasts (server.js). */
export const LOGIN_DAYS = 14;
const hash = sid => crypto.createHash("sha256").update(sid).digest("hex");
const sidOf = req => (typeof req.session?.sid === "string" && req.session.sid ? req.session.sid : null);

/** Logs this browser in to the account; a login it had before ends. */
export function signIn(req, ownerId) {
  const old = sidOf(req), sid = crypto.randomBytes(24).toString("base64url");
  if (old) db.prepare("DELETE FROM logins WHERE sid_hash=?").run(hash(old));
  db.prepare("INSERT INTO logins (sid_hash, owner_id, expires_at) VALUES (?,?,?)").run(hash(sid), ownerId, new Date(Date.now() + LOGIN_DAYS * 864e5).toISOString());
  req.session.sid = sid;
}
/** The id of the host account this request belongs to, or null. */
export function signedIn(req) {
  const sid = sidOf(req); if (!sid) return null;
  return db.prepare("SELECT owner_id FROM logins WHERE sid_hash=? AND expires_at>?").get(hash(sid), nowIso())?.owner_id ?? null;
}
/** Logs this browser out, here and in its cookie. */
export function signOut(req) {
  const sid = sidOf(req);
  if (sid) db.prepare("DELETE FROM logins WHERE sid_hash=?").run(hash(sid));
  req.session = null;
}
/** Ends every login of an account, on every device. */
export const signOutEverywhere = ownerId => Number(db.prepare("DELETE FROM logins WHERE owner_id=?").run(ownerId).changes);
/** Rows whose time is over; run daily. */
export const purgeLogins = () => Number(db.prepare("DELETE FROM logins WHERE expires_at<=?").run(nowIso()).changes);
