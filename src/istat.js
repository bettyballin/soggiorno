/**
 * ISTAT "movimento turistico" summary for one apartment and month: arrivals and presences (guest-nights)
 * by country of residence/citizenship, which is what every regional system (Ross1000, Turismo5, Sinfonia,
 * WebTur …) ultimately asks for. The exact upload format differs per region; `istatCsv` produces a generic
 * CSV that maps 1:1 onto those forms, and the recipe runner receives the totals as placeholders.
 */
import { db, nights } from "./db.js";
import { COUNTRIES_IT, COUNTRY_ALIASES } from "./data/countries.js";

const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const countryOf = g => { const u = norm(g.citizenship); return COUNTRIES_IT[u] || COUNTRY_ALIASES[u] || (u || "NON INDICATO"); };

export function istatSummary(apt, period) {
  const bks = db.prepare("SELECT * FROM bookings WHERE apartment_id=? AND substr(from_date,1,7)=? AND status<>'cancelled'").all(apt.id, period);
  const byCountry = {}; let arrivals = 0, presences = 0;
  for (const b of bks) {
    const guests = db.prepare("SELECT * FROM guests WHERE booking_id=?").all(b.id);
    const n = nights(b.from_date, b.to_date);
    const persons = guests.length ? guests : Array.from({ length: b.pax || 1 }, () => ({ citizenship: "" }));
    for (const g of persons) {
      const c = countryOf(g);
      byCountry[c] = byCountry[c] || { arrivals: 0, presences: 0 };
      byCountry[c].arrivals++; byCountry[c].presences += n; arrivals++; presences += n;
    }
  }
  return { period, apartment: apt.name, arrivals, presences, byCountry, bookings: bks.length };
}
/** A value that a spreadsheet would calculate (a guest can write "=…" as citizenship) is marked as text, as in the other exports. */
const cell = x => `"${String(x).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
export function istatCsv(summary) {
  const rows = [["periodo", "struttura", "paese", "arrivi", "presenze"]];
  for (const [c, v] of Object.entries(summary.byCountry).sort()) rows.push([summary.period, summary.apartment, c, v.arrivals, v.presences]);
  rows.push([summary.period, summary.apartment, "TOTALE", summary.arrivals, summary.presences]);
  return rows.map(r => r.map(cell).join(";")).join("\n");
}
