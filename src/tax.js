/**
 * Tourist-tax rules engine. Each apartment carries a `tax_rules` JSON; missing parts fall back to the
 * legacy columns tax_per_night / tax_min_age. Shape:
 * {
 *   "rate": 1.5,                    // € per guest per night (default)
 *   "seasons": [{ "from": "06-01", "to": "09-30", "rate": 2.0 }],   // optional, by month-day, overrides rate
 *   "exempt_under_age": 15,         // guests younger than this pay nothing (0 = none)
 *   "max_nights": 7,                // only the first N nights per stay are taxed (0 = all)
 *   "exemptions": ["resident", "disabled", "carer", "student", "worker", "police", "patient"]  // reasons a guest may select
 * }
 * Guests carry `exemption` (one of the reasons) and are then untaxed.
 */
import { db, nights, age } from "./db.js";

const num = v => +v || 0;
export function rulesOf(apt) {
  let r = {};
  try { r = apt.tax_rules ? JSON.parse(apt.tax_rules) : {}; } catch {}
  if (!r || typeof r !== "object" || Array.isArray(r)) r = {};
  return {
    rate: num(r.rate ?? apt.tax_per_night ?? 1.5),
    seasons: Array.isArray(r.seasons) ? r.seasons.filter(s => s && typeof s === "object") : [],
    exempt_under_age: num(r.exempt_under_age ?? num(apt.tax_min_age ?? 15) + 1),
    max_nights: num(r.max_nights),
    exemptions: Array.isArray(r.exemptions) ? r.exemptions : ["resident", "disabled", "carer", "student", "worker", "patient"],
  };
}
const md = d => d.slice(5, 10);
function rateOn(rules, isoDate) {
  const m = md(isoDate);
  for (const s of rules.seasons) {
    if (typeof s.from !== "string" || typeof s.to !== "string" || !s.from || !s.to) continue;
    const inSeason = s.from <= s.to ? m >= s.from && m <= s.to : m >= s.from || m <= s.to;
    if (inSeason) return +s.rate;
  }
  return +rules.rate;
}
/** Per-guest, per-night breakdown. guests = rows from the guests table (may be empty → assume pax adults). */
export function taxBreakdown(booking, apt, guests) {
  const rules = rulesOf(apt);
  const n = nights(booking.from_date, booking.to_date);
  const taxedNights = rules.max_nights ? Math.min(n, rules.max_nights) : n;
  const persons = guests.length ? guests : Array.from({ length: booking.pax || 1 }, () => ({}));
  const lines = persons.map(g => {
    const a = g.birth_date ? age(g.birth_date, new Date(booking.from_date)) : null;
    let reason = null;
    if (g.exemption) reason = g.exemption;
    else if (a != null && rules.exempt_under_age && a < rules.exempt_under_age) reason = `under ${rules.exempt_under_age}`;
    let amount = 0;
    if (!reason) for (let i = 0; i < taxedNights; i++) amount += rateOn(rules, new Date(Date.parse(booking.from_date) + i * 864e5).toISOString().slice(0, 10));
    return { guest: g.surname ? `${g.surname} ${g.name}` : "guest", nights: reason ? 0 : taxedNights, reason, amount: +amount.toFixed(2) };
  });
  return { nights: n, taxedNights, lines, total: +lines.reduce((s, l) => s + l.amount, 0).toFixed(2), taxableNights: lines.reduce((s, l) => s + l.nights, 0) };
}
export function taxForBooking(booking, apt) {
  const guests = db.prepare("SELECT * FROM guests WHERE booking_id=?").all(booking.id);
  return taxBreakdown(booking, apt, guests).total;
}
