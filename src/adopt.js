/**
 * Handing the hosts' apartments over to their own account.
 *
 * The apartments of levantoDemo.js start as samples of the demo account (seed.js): on a new installation they are what
 * the start page shows. The demo account's password is public, so on a public installation nobody can log in to it
 * (cfg.demoLogin), and the host who really lets these places needs them in an account of their own. `adoptSamples`
 * moves them there, once that account exists (the host creates it on the login page, with a password only they know):
 *
 *  - Each apartment moves as it is: name, address, CIN and CITRA, photos, the public details, the tax rule, the
 *    booking page and the address of its calendar feed (so a feed a portal already reads keeps working).
 *  - It arrives empty. The demo's invented bookings, booking requests, blocked dates, filings and tax payments of
 *    these apartments are deleted, with their uploaded files: a real calendar must not start with guests who do not
 *    exist, and nothing of theirs may reach the police or the tax figures. The demo account's portals stay with the
 *    demo account, so the apartments' links to them are cleared.
 *  - Entries the samples do not come with (somebody worked in the demo account: a portal's calendar, a typed booking,
 *    a blocked range) would be deleted too, so the takeover stops and names them; `force` deletes them knowingly.
 *  - From then on they are that host's own listings: no "preview" mark on the page, booking requests reach the host,
 *    and the hosts' contact page (listing.js, HOSTS_CONTACT) stays theirs: the account is remembered as the hosts'
 *    account (meta key `levanto-hosts`).
 *
 * An apartment whose name the account already has is left where it is, so a second run changes nothing.
 * Run it with `npm run adopt -- <e-mail> [--dry-run] [--force]`.
 */
import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";
import { cfg, canonicalEmail } from "./config.js";
import { SAMPLE_OWNER, hostMayList } from "./listing.js";
import { LEVANTO_APARTMENTS } from "./levantoDemo.js";

/** The account that took the hosts' apartments over (its id), or null while they are still the demo account's samples. */
export const hostsAccount = () => {
  const r = db.prepare("SELECT value FROM meta WHERE key='levanto-hosts'").get(), id = r ? Number(r.value) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
};

/** What hangs on an apartment and is the demo's own invention: [table, what the report calls it]. */
const EMPTIED = [["bookings", "bookings"], ["enquiries", "requests"], ["blocks", "blocks"], ["filings", "filings"], ["tax_payments", "taxPayments"]];

/** Every host account, oldest first: after a time with open registration, the place to see who else made one. */
export const hostAccounts = () => db.prepare("SELECT id, name, email, created_at FROM owners ORDER BY id").all()
  .map(o => ({ ...o, demo: o.email === SAMPLE_OWNER, apartments: db.prepare("SELECT COUNT(*) c FROM apartments WHERE owner_id=?").get(o.id).c }));

/**
 * What the samples do not come with (seed.js gives them two bookings and one request, all at example.com): counts of
 * entries that somebody must have made or imported, per kind. All zero on an installation where nobody used the demo account.
 */
function ownEntries(ids) {
  const marks = ids.map(() => "?").join(",") || "NULL", n = sql => db.prepare(sql).get(...ids).c;
  return {
    calendars: n(`SELECT COUNT(*) c FROM apartments WHERE id IN (${marks}) AND TRIM(COALESCE(ical_urls,'')) NOT IN ('', '[]')`),
    bookings: n(`SELECT COUNT(*) c FROM bookings b WHERE b.apartment_id IN (${marks}) AND (COALESCE(b.source,'manual')<>'manual' OR b.external_uid IS NOT NULL OR COALESCE(b.email,'') NOT LIKE '%@example.com'
      OR EXISTS (SELECT 1 FROM guests g WHERE g.booking_id=b.id) OR EXISTS (SELECT 1 FROM documents d WHERE d.booking_id=b.id))`),
    requests: n(`SELECT COUNT(*) c FROM enquiries WHERE apartment_id IN (${marks}) AND COALESCE(email,'') NOT LIKE '%@example.com'`),
    blocks: n(`SELECT COUNT(*) c FROM blocks WHERE apartment_id IN (${marks})`),
    filings: n(`SELECT COUNT(*) c FROM filings WHERE apartment_id IN (${marks})`),
    taxPayments: n(`SELECT COUNT(*) c FROM tax_payments WHERE apartment_id IN (${marks})`),
  };
}
const OWN_WORDS = { calendars: "portal calendar(s)", bookings: "booking(s)", requests: "request(s)", blocks: "blocked range(s)", filings: "filing(s)", taxPayments: "tax payment(s)" };
/** "2 booking(s), 1 blocked range(s)", or "" when there is nothing of the kind. */
export const ownEntriesText = own => Object.entries(own).filter(([, n]) => n).map(([k, n]) => `${n} ${OWN_WORDS[k]}`).join(", ");

/**
 * Moves the demo account's sample apartments (those of levantoDemo.js, by name) to the host account with this e-mail
 * address. With `dryRun` nothing is changed; `force` goes ahead although the apartments hold entries that are not the
 * samples' own. Returns what was moved, left and deleted, or throws with the reason.
 */
export function adoptSamples(email, { dryRun = false, force = false } = {}) {
  const addr = typeof email === "string" ? canonicalEmail(email) : "";
  if (!addr) throw new Error("name the e-mail address of the host account that takes the apartments over");
  if (addr === SAMPLE_OWNER) throw new Error("the demo account cannot take over its own samples");
  const host = db.prepare("SELECT id, name, email FROM owners WHERE email=?").get(addr);
  if (!host) {
    const old = db.prepare("SELECT email FROM owners WHERE lower(trim(email))=?").get(addr);
    if (old) throw new Error(`the account is stored as "${old.email}", a spelling from an older version that the start page cannot list: correct the address in the database first`);
    throw new Error(`there is no host account with the address ${addr}: create it first (login page, "Create a host account")`);
  }
  const before = hostsAccount();
  if (before && before !== host.id) throw new Error("the apartments were already taken over by another account");
  const demo = db.prepare("SELECT id FROM owners WHERE email=?").get(SAMPLE_OWNER);
  const names = LEVANTO_APARTMENTS.map(a => a.name);
  const samples = demo ? db.prepare(`SELECT id, name FROM apartments WHERE owner_id=? AND type='ST' AND name IN (${names.map(() => "?").join(",")}) ORDER BY id`).all(demo.id, ...names) : [];
  const has = new Set(db.prepare("SELECT name FROM apartments WHERE owner_id=?").all(host.id).map(r => r.name));
  const move = samples.filter(a => !has.has(a.name)), left = samples.filter(a => has.has(a.name));
  const ids = move.map(a => a.id), marks = ids.map(() => "?").join(",") || "NULL";

  const removed = Object.fromEntries(EMPTIED.map(([table, key]) => [key, db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE apartment_id IN (${marks})`).get(...ids).c]));
  // the files that go with them: guests' documents of these bookings and the receipts of these tax payments
  const files = [
    ...db.prepare(`SELECT d.stored_name f FROM documents d JOIN bookings b ON b.id=d.booking_id WHERE b.apartment_id IN (${marks}) AND d.stored_name IS NOT NULL`).all(...ids).map(r => path.join(cfg.uploadDir, path.basename(r.f))),
    ...db.prepare(`SELECT receipt_file f FROM tax_payments WHERE apartment_id IN (${marks}) AND receipt_file IS NOT NULL`).all(...ids).map(r => path.join(cfg.uploadDir, "receipts", path.basename(r.f))),
  ];
  const own = ownEntries(ids);
  const report = { host: { id: host.id, name: host.name, email: host.email }, moved: move.map(a => a.name), left: left.map(a => a.name), removed, files: files.length, own, dryRun, listed: hostMayList(host.email) };
  if (dryRun || !move.length) return report;
  if (!force && ownEntriesText(own)) throw new Error(`these apartments hold entries that the samples do not come with (${ownEntriesText(own)}): the takeover deletes all entries of the moved apartments. Back the database up and remove or note them, then run again with --force`);

  db.exec("BEGIN IMMEDIATE");
  try {
    // the marks "this guest was reminded" go with the bookings: a later booking that gets one of these numbers must not count as reminded
    db.prepare(`DELETE FROM alerts WHERE owner_id=0 AND kind LIKE 'nudge-%' AND ref IN (SELECT CAST(id AS TEXT) FROM bookings WHERE apartment_id IN (${marks}))`).run(...ids);
    for (const [table] of EMPTIED) db.prepare(`DELETE FROM ${table} WHERE apartment_id IN (${marks})`).run(...ids);
    db.prepare(`UPDATE apartments SET owner_id=?, comune_portal_id=NULL, istat_portal_id=NULL, auto_portal_filing=0, ical_state=NULL WHERE id IN (${marks})`).run(host.id, ...ids);
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('levanto-hosts',?)").run(String(host.id));
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  // only now, so that a failed run leaves every file where its row still points
  for (const f of files) { try { fs.unlinkSync(f); } catch {} }
  return report;
}
