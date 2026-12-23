/**
 * Public, unauthenticated endpoints behind the town start page: the listed apartments and the booking-request form.
 * server.js mounts them with a per-IP rate limit; the request form has stricter ones of its own.
 * Nothing here may throw to the visitor: errors are logged and answered with a plain code, never with internals.
 */
import { Router } from "express";
import { db } from "../db.js";
import { cfg } from "../config.js";
import { sendMail } from "../integrations/email.js";
import { rateLimit } from "../ratelimit.js";
import { TOWN, SAMPLE_OWNER, publicApartment, notShownBecause, validateEnquiry, enquiryMail, wayOf, MAX_AHEAD_DAYS } from "../listing.js";
import { takenRanges, todayInTown } from "../calendar.js";

const r = Router();
/** Rows with the box ticked; notShownBecause() then decides which of them are public (short-term, in the town, with a CIN). */
// sample: a row of the demo account; hosts: a row of the account that took the hosts' apartments over (src/adopt.js)
const TICKED = "SELECT a.*, o.email owner_email, (o.email = ?) AS sample, (o.id = (SELECT CAST(value AS INTEGER) FROM meta WHERE key='levanto-hosts')) AS hosts FROM apartments a JOIN owners o ON o.id=a.owner_id WHERE a.listed=1";
export const listedApartments = () => db.prepare(`${TICKED} ORDER BY a.id`).all(SAMPLE_OWNER).filter(a => !notShownBecause(a));
/** At most this many unanswered requests of one day are kept per apartment: a cap against floods, far above real demand. */
export const DAILY_CAP = 40;
/** At most this many requests of one visitor (address) are stored per day, so that one visitor cannot fill the cap. */
export const DAILY_PER_VISITOR = 12;
/** Counts what was stored per address in a rolling day (in memory, like the limiter in ratelimit.js; addresses are not kept anywhere else). */
export const perVisitor = (() => {
  const DAY = 24 * 3600e3, seen = new Map(); // address → { n, reset }
  setInterval(() => { const now = Date.now(); for (const [k, v] of seen) if (v.reset < now) seen.delete(k); }, 3600e3).unref();
  const current = ip => { const h = seen.get(ip); return h && h.reset > Date.now() ? h : null; };
  return {
    /** Seconds until this address may send again, or 0 while it is under the limit. */
    wait: ip => { const h = current(ip); return h && h.n >= DAILY_PER_VISITOR ? Math.ceil((h.reset - Date.now()) / 1000) : 0; },
    add: ip => { const h = current(ip); if (h) h.n++; else seen.set(ip, { n: 1, reset: Date.now() + DAY }); },
  };
})();
const tooMany = (res, seconds, error) => { res.setHeader("Retry-After", String(Math.max(1, Math.ceil(seconds)))); return res.status(429).json({ error }); };

/** The apartments as the page gets them, in the page itself (server.js) and from the address below. */
export function publicList() {
  const apartments = [];
  // one row that cannot be shown must never hide the others
  for (const a of listedApartments()) { try { apartments.push(publicApartment(a)); } catch (e) { console.error("listing", a.id, e.message); } }
  // sample_requests: whether a request to an apartment marked `sample` is passed on at all (see cfg.demoRequests)
  return { town: TOWN, sample_requests: cfg.demoRequests, apartments };
}

r.get("/apartments", (_req, res) => {
  try {
    const list = publicList();
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json(list);
  } catch (e) { console.error("public apartments:", e); res.status(500).json({ error: "server" }); }
});

/**
 * The nights of an apartment that are no longer free, for the request form: dates only, as merged ranges, from today
 * to as far ahead as a request can reach. Nothing says who booked, through which portal, how many stays a range is
 * made of, or whether it is a stay or a block. Only for apartments that take requests on this page (wayOf in
 * src/listing.js: no booking page, or the host switched it to requests): one that is booked on the hosts' booking
 * page (or asked for on their contact page) shows its availability there, and this page gives none out for it.
 */
r.get("/apartments/:id/taken", (req, res) => {
  try {
    const id = /^\d{1,12}$/.test(req.params.id) ? +req.params.id : 0;
    const apt = db.prepare(`${TICKED} AND a.id=?`).get(SAMPLE_OWNER, id);
    if (!apt || notShownBecause(apt) || wayOf(apt) !== "ask" || (apt.sample && !cfg.demoRequests)) return res.status(404).json({ error: "apartment" });
    const today = todayInTown(), last = new Date(Date.parse(today + "T00:00:00Z") + (MAX_AHEAD_DAYS + 366) * 864e5).toISOString().slice(0, 10);
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({ taken: takenRanges(apt.id, today).filter(([f]) => f <= last).map(([f, t]) => [f, t > last ? last : t]) });
  } catch (e) { console.error("public taken:", e); res.status(500).json({ error: "server" }); }
});

// Eight tries in ten minutes: enough to correct a form a few times or ask about two apartments, too few to flood a host.
r.post("/enquiries", rateLimit({ windowMs: 10 * 60e3, max: 8 }), (req, res) => {
  try {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    // Honeypot: a field no person sees. A bot that fills it gets the normal answer and nothing is stored.
    if (typeof b.website === "string" && b.website.trim()) return res.json({ ok: true });
    const id = Number.isInteger(+b.apartment_id) ? +b.apartment_id : 0;
    const apt = db.prepare(`${TICKED} AND a.id=?`).get(SAMPLE_OWNER, id);
    if (!apt || notShownBecause(apt)) return res.status(404).json({ error: "apartment" });
    const today = todayInTown();
    const chk = validateEnquiry(b, apt, today, takenRanges(apt.id, today));
    if (!chk.ok) return res.status(400).json({ error: chk.error });
    // A sample apartment belongs to the demo account, whose password is public: outside a local installation a
    // visitor's details must not land there. The page says so instead of showing the form.
    if (apt.sample && !cfg.demoRequests) return res.status(409).json({ error: "sample" });
    const v = chk.value;
    // The same request sent twice (a double click, the form sent again unchanged) is stored and mailed once. One that
    // differs in anything (more guests, a corrected phone number or message) is a new request for the host to see,
    // and the limits below apply to it. Matching every field also keeps the answer from telling anyone whether some
    // address has an open request for some dates.
    if (db.prepare("SELECT 1 FROM enquiries WHERE apartment_id=? AND status='new' AND email=? AND from_date=? AND to_date=? AND name IS ? AND phone IS ? AND pax IS ? AND message IS ?")
      .get(apt.id, v.email, v.from_date, v.to_date, v.name, v.phone, v.pax, v.message)) return res.json({ ok: true });
    const wait = perVisitor.wait(req.ip);
    if (wait) return tooMany(res, wait, "limit");
    // Only unanswered requests count, so a host who answers keeps the form open.
    if (db.prepare("SELECT COUNT(*) c FROM enquiries WHERE apartment_id=? AND status='new' AND created_at > datetime('now','-1 day')").get(apt.id).c >= DAILY_CAP) return tooMany(res, 3600, "busy");
    db.prepare("INSERT INTO enquiries (apartment_id,name,email,phone,from_date,to_date,pax,message,lang) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(apt.id, v.name, v.email, v.phone, v.from_date, v.to_date, v.pax, v.message, v.lang);
    perVisitor.add(req.ip);
    // The request is stored; the visitor does not wait for the mail server. If the mail fails, the host still sees
    // the request under Today in the dashboard.
    sendMail({ to: apt.owner_email, replyTo: v.email, ownerId: apt.owner_id, ...enquiryMail(apt, v, `${cfg.baseUrl}/host`) }).catch(e => console.error("enquiry mail:", e.message));
    res.json({ ok: true });
  } catch (e) { console.error("enquiry:", e); res.status(500).json({ error: "server" }); }
});

export default r;
