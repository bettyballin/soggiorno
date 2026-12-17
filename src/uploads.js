/**
 * Files that guests and tenants send in (ID photos, contracts, payslips). They are strangers' files and the host
 * opens them from the app's own address, so two rules keep a file from acting as a page of this site:
 * the stored name gets its ending from the declared type, never from the file's own name ("passport.html"),
 * and only pictures and PDFs are shown in the browser; everything else is handed over as a download.
 */
import crypto from "node:crypto";
import path from "node:path";

const ENDING = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
  "image/heic": ".heic", "image/heif": ".heif", "image/tiff": ".tif", "image/bmp": ".bmp", "application/pdf": ".pdf",
};
const SHOWN = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf"]);

/** Pictures and PDFs only (multer's fileFilter). */
export const acceptUpload = (_, f, cb) => cb(null, /^image\/|^application\/pdf$/.test(f.mimetype));
/** A random name; a type without an ending of its own (an SVG, say) is kept as plain data. */
export const storedName = (_, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + (ENDING[f.mimetype] || ".bin"));
/** May the browser show this stored file itself? */
export const shownInline = name => SHOWN.has(path.extname(String(name || "")).toLowerCase());
/** A file name that is safe inside a Content-Disposition header. */
export const headerName = name => String(name || "document").replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "document";
