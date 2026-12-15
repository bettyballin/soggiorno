import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { db, nights } from "../db.js";
import { cfg } from "../config.js";
import { checkoutUrl } from "../integrations/stripe.js";
import { parseMrz } from "../mrz.js";
import { aiStatus, extractIdDocument, warmUp } from "../integrations/ai.js";
import { readMrz } from "../integrations/ocr.js";
import { sendMail } from "../integrations/email.js";
import { taxBreakdown, rulesOf } from "../tax.js";

const r = Router();
const upload = multer({
  storage: multer.diskStorage({ destination: cfg.uploadDir, filename: (_, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + path.extname(f.originalname).toLowerCase()) }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_, f, cb) => cb(null, /^(image\/|application\/pdf)/.test(f.mimetype)),
});

const load = token => db.prepare("SELECT b.*, a.name apt_name, a.city, a.address, a.photo, a.checkin, a.checkout, a.access_notes, a.tax_per_night, a.tax_min_age, a.tax_rules, a.id apt_id, o.name owner_name, o.email owner_email FROM bookings b JOIN apartments a ON a.id=b.apartment_id JOIN owners o ON o.id=a.owner_id WHERE b.token=?").get(token);
r.use("/:token", (req, res, next) => { req.booking = load(req.params.token); if (!req.booking) return res.status(404).json({ error: "booking not found" }); next(); });

r.get("/:token", async (req, res) => {
  const b = req.booking; const ai = await aiStatus(); if (ai.ok) warmUp(); // load the model while the guest takes the photo
  const guests = db.prepare("SELECT id,surname,name,birth_date,citizenship,doc_type,is_main,exemption FROM guests WHERE booking_id=?").all(b.id);
  const { access_notes, owner_email, ...pub } = b;
  res.json({ ...pub, access_notes: b.id_verified ? access_notes : null, nights: nights(b.from_date, b.to_date), tax: taxBreakdown(b, b, db.prepare("SELECT * FROM guests WHERE booking_id=?").all(b.id)),
    exemptions: rulesOf(b).exemptions, guests, documents: db.prepare("SELECT id,kind,original_name,uploaded_at FROM documents WHERE booking_id=?").all(b.id),
    videoUrl: b.video_room ? `${cfg.videoBase}/${b.video_room}` : null, ai: ai.enabled && ai.ok, aiLocal: ai.local, deleteAfterDays: cfg.idRetentionDays });
});

r.put("/:token/times", (req, res) => {
  const { from_date, to_date, pax, lang } = req.body;
  db.prepare("UPDATE bookings SET from_date=COALESCE(?,from_date), to_date=COALESCE(?,to_date), pax=COALESCE(?,pax), lang=COALESCE(?,lang) WHERE id=?").run(from_date || null, to_date || null, pax ? +pax : null, lang || null, req.booking.id);
  res.json({ ok: true });
});

/**
 * ID upload. Stored with a delete-after date. Reading order:
 *   1. MRZ typed/pasted by the guest, 2. local OCR of the machine-readable zone (1–4 s, verified by check digits),
 *   3. AI reading of the printed side if an AI is configured and reachable (seconds with a hosted model, a minute with Ollama on a laptop).
 */
r.post("/:token/id", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "image or PDF required" });
  const del = new Date(Date.parse(req.booking.to_date) + cfg.idRetentionDays * 864e5).toISOString();
  db.prepare("INSERT INTO documents (booking_id,kind,original_name,stored_name,mime,size,delete_after) VALUES (?,?,?,?,?,?,?)").run(req.booking.id, "id", req.file.originalname, req.file.filename, req.file.mimetype, req.file.size, del);
  let parsed = null, source = null, reason = null;
  if (req.body.mrz) { parsed = parseMrz(req.body.mrz); source = parsed && "mrz"; }
  const isImage = req.file.mimetype.startsWith("image/");
  const buffer = isImage ? fs.readFileSync(req.file.path) : null;
  if (!parsed && isImage) {
    const o = await readMrz(buffer);
    console.log(`id ocr: ${o.parsed ? (o.parsed.mrz_valid ? "ok" : "unverified") : "no mrz"} in ${o.ms} ms`);
    if (o.parsed) { parsed = { ...o.parsed, mrz: o.mrz }; source = "ocr"; }
  }
  if (!parsed && isImage) {
    const ai = await aiStatus();
    if (ai.ok) {
      const r = await extractIdDocument(buffer, req.file.mimetype);
      if (r.fields) {
        parsed = r.fields; source = "ai";
        const m = parsed.mrz ? parseMrz(parsed.mrz) : null;
        if (m) {
          // a verified MRZ (check digits pass) beats the printed-text reading; an unverified one only fills gaps
          const mrzFields = Object.fromEntries(Object.entries(m).filter(([k, v]) => v && k !== "mrz_valid"));
          parsed = m.mrz_valid ? { ...parsed, ...mrzFields } : { ...mrzFields, ...Object.fromEntries(Object.entries(parsed).filter(([, v]) => v)) };
        }
        delete parsed.transcript;
      } else { reason = r.reason; console.error("id extract:", reason); }
    } else { reason = ai.enabled ? "ai_unreachable" : "no_mrz"; if (ai.enabled) console.error("id extract:", reason, ai.detail || ""); }
  } else if (!parsed) reason = "not_an_image";
  res.json({ ok: true, parsed, source, reason, deleteAfter: del });
});
r.post("/:token/mrz", (req, res) => res.json({ parsed: parseMrz(req.body.mrz || "") }));

r.post("/:token/guests", async (req, res) => {
  const g = req.body;
  if (!g.surname || !g.name || !g.birth_date) return res.status(400).json({ error: "surname, name and birth date required" });
  const count = db.prepare("SELECT COUNT(*) c FROM guests WHERE booking_id=?").get(req.booking.id).c;
  db.prepare("INSERT INTO guests (booking_id,surname,name,sex,birth_date,birth_place,citizenship,doc_type,doc_number,doc_issuer,is_main,exemption) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(req.booking.id, g.surname, g.name, g.sex || "", g.birth_date, g.birth_place || "", g.citizenship || "", g.doc_type || "", g.doc_number || "", g.doc_issuer || "", count === 0 ? 1 : 0, g.exemption || null);
  // all guests in → create the video room and tell the host
  if (count + 1 >= req.booking.pax && !req.booking.video_room) {
    const room = "soggiorno-" + crypto.randomBytes(6).toString("hex");
    db.prepare("UPDATE bookings SET video_room=? WHERE id=?").run(room, req.booking.id);
    await sendMail({ ownerId: db.prepare("SELECT owner_id FROM apartments WHERE id=?").get(req.booking.apt_id)?.owner_id, to: req.booking.owner_email, subject: `${req.booking.guest_name} completed check-in for ${req.booking.apt_name}`, text: `All ${req.booking.pax} guests have registered. Next step: identify them de visu before handing over access.\nVideo room (open it at the agreed time): ${cfg.videoBase}/${room}\nThen mark the booking as verified in your dashboard: ${cfg.baseUrl}/host` });
  }
  res.json({ ok: true });
});
r.delete("/:token/guests/:gid", (req, res) => { db.prepare("DELETE FROM guests WHERE id=? AND booking_id=?").run(req.params.gid, req.booking.id); res.json({ ok: true }); });

r.post("/:token/pay", async (req, res) => {
  const b = req.booking; const amount = taxBreakdown(b, b, db.prepare("SELECT * FROM guests WHERE booking_id=?").all(b.id)).total;
  if (b.tax_paid) return res.json({ paid: true });
  if (amount <= 0) return res.json({ paid: false, amount: 0 });
  const url = await checkoutUrl({ kind: "booking", id: b.id, amount, description: `Tourist tax ${b.apt_name} ${b.from_date}–${b.to_date}`, email: b.email, returnTo: `${cfg.baseUrl}/g/${b.token}` });
  res.json({ url });
});
export default r;
