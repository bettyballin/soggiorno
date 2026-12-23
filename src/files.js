/**
 * Deleting stored files together with the rows that name them (ID photos, tenants' documents, receipts, photos).
 *
 * The database notes the name of a file in `file_trash` whenever a row that names one is deleted (triggers in
 * db.js). They also fire for rows that go with their booking, tenant, apartment or account, so no way of deleting can
 * forget the file. The note is part of the same transaction: if the deletion is undone, the file stays. emptyTrash()
 * then deletes the files. What cannot be deleted at that moment stays noted, and the daily job tries again.
 * Only noted files are ever deleted: a file the database does not know is left alone.
 */
import fs from "node:fs";
import path from "node:path";
import { cfg } from "./config.js";
import { db } from "./db.js";

const DIRS = { documents: "", photos: "photos", receipts: "receipts", shots: "shots" };

/** Deletes the files whose rows are gone. Returns how many were deleted. */
export function emptyTrash() {
  let deleted = 0;
  for (const t of db.prepare("SELECT id, dir, name FROM file_trash ORDER BY id").all()) {
    const name = path.basename(String(t.name));
    if (t.dir in DIRS && name && name !== "." && name !== "..") {
      try { fs.unlinkSync(path.join(cfg.uploadDir, DIRS[t.dir], name)); deleted++; }
      catch (e) { if (e.code !== "ENOENT") { console.error("file not deleted, trying again tomorrow:", e.code || e.message); continue; } }
    }
    db.prepare("DELETE FROM file_trash WHERE id=?").run(t.id);
  }
  return deleted;
}

/**
 * The guest lists and ISTAT files made for a portal upload (filing.js, fileResolver) hold names and document numbers
 * and are written anew for every run, which takes minutes: hours later they are only a copy that would outlive the
 * booking. Half a day and not a whole one, so that what the daily job itself has made is gone with its next run.
 */
export function purgeGenerated(now = Date.now()) {
  const dir = path.join(cfg.uploadDir, "tmp"); let deleted = 0;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!/^(guests|istat)-\d+-\d{4}-\d{2}\.csv$/.test(f)) continue;
    const p = path.join(dir, f);
    try { if (now - fs.statSync(p).mtimeMs > 432e5) { fs.unlinkSync(p); deleted++; } } catch (e) { if (e.code !== "ENOENT") console.error("generated file not deleted:", e.code || e.message); }
  }
  return deleted;
}

const NAMED = ["SELECT 1 FROM documents WHERE stored_name=?", "SELECT 1 FROM tax_payments WHERE receipt_file=?", "SELECT 1 FROM apartments WHERE photo='/photos/'||?"];
/**
 * Goes right after multer. An upload is on the disk before its request is answered. If the answer is a refusal, or the
 * booking was deleted while a slow phone was still sending, no row names the file and nothing would ever delete it:
 * once the request is over, a file that no row names is deleted.
 */
export function dropUnnamed(req, res, next) {
  const check = () => {
    const f = req.file; if (!f?.path || NAMED.some(q => db.prepare(q).get(f.filename))) return;
    try { fs.unlinkSync(f.path); } catch (e) { if (e.code !== "ENOENT") console.error("refused upload not deleted:", e.code || e.message); }
  };
  if (res.closed) setTimeout(check, 1000).unref(); else res.once("close", check); // closed: the sender hung up right after the last byte
  next();
}

/** When a guest's ID photo is deleted, and the same for the photos of a booking whose departure has moved. */
export const idDeleteAfter = to => new Date(Date.parse(to) + cfg.idRetentionDays * 864e5).toISOString();
export const moveIdDeletion = (bookingId, to) => db.prepare("UPDATE documents SET delete_after=? WHERE booking_id=? AND delete_after IS NOT NULL").run(idDeleteAfter(to), bookingId);
