/** Creates a demo owner with sample apartments on first start (empty database). Login: demo@soggiorno.test / demo1234 */
import bcrypt from "bcryptjs";
import { db, token, encrypt } from "./db.js";
import { cfg } from "./config.js";
import { DEFAULT_STEPS } from "./jobs/reminders.js";
import fs from "node:fs";
import { TOWN, cleanListing } from "./listing.js";
import { LEVANTO_APARTMENTS, LEVANTO_TAX, OLD_SAMPLE_CIN, FIRST_SET } from "./levantoDemo.js";

export function seedIfEmpty() {
  if (db.prepare("SELECT COUNT(*) c FROM owners").get().c) { backfillDemoPhotos(); backfillLevanto(); updateLevantoSamples(); addLevantoBooking(); addLevantoPlaces(); return; }
  const o = db.prepare("INSERT INTO owners (name,email,password_hash) VALUES (?,?,?)").run("Demo Host", "demo@soggiorno.test", bcrypt.hashSync("demo1234", 10)).lastInsertRowid;
  db.prepare("INSERT INTO reminder_settings (owner_id,enabled,steps_json) VALUES (?,1,?)").run(o, JSON.stringify(DEFAULT_STEPS));
  const A = db.prepare("INSERT INTO apartments (owner_id,type,name,city,address,checkin,checkout,access_notes,rent,utilities,deposit,due_day) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  const st1 = A.run(o, "ST", "Casa Lumière", "Florence", "Via dei Serragli 14", "15:00", "10:30", "Green door, ring “Lumière”. Key box left of the door, code 4821.", 0, 0, 0, 1).lastInsertRowid;
  const st2 = A.run(o, "ST", "Loft Navigli", "Milan", "Ripa di Porta Ticinese 55", "16:00", "11:00", "Gate code 1177#, lift to 4th floor.", 0, 0, 0, 1).lastInsertRowid;
  const lt1 = A.run(o, "LT", "Via Pastrengo 8", "Turin", "Via Pastrengo 8, 3rd floor", "", "", "", 850, 120, 2550, 5).lastInsertRowid;
  const lt2 = A.run(o, "LT", "Corso Garibaldi 21", "Milan", "Corso Garibaldi 21", "", "", "", 1450, 180, 4350, 1).lastInsertRowid;
  const P = db.prepare("UPDATE apartments SET photo=? WHERE id=?");
  P.run("/img/apt-balcony.jpg", st1); P.run("/img/apt-lounge.jpg", st2); P.run("/img/apt-living.jpg", lt1);
  const B = db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token,status) VALUES (?,?,?,?,?,?,?,?)");
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  B.run(st1, "M. Weber", "weber@example.com", d(2), d(5), 2, token(), "confirmed");
  B.run(st1, "A. Novak", "novak@example.com", d(-9), d(-4), 2, token(), "filed");
  B.run(st2, "S. Dupont", "dupont@example.com", d(-3), d(1), 1, token(), "confirmed");
  const T = db.prepare("INSERT INTO tenants (apartment_id,name,email,phone,since,token) VALUES (?,?,?,?,?,?)");
  T.run(lt1, "Elena Conti", "elena.conti@example.com", "+39 333 0000000", "2025-03-01", token());
  T.run(lt2, "P. Bianchi", "p.bianchi@example.com", "", "2024-09-01", token());
  const p = new Date().toISOString().slice(0, 7);
  const prev = new Date(new Date().setMonth(new Date().getMonth() - 1)).toISOString().slice(0, 7);
  db.prepare("INSERT INTO invoices (tenant_id,period,amount,due_date,status,paid_at,paid_via) VALUES (1,?,970,?,'paid',?,'bank transfer')").run(prev, prev + "-05", prev + "-03T10:00:00Z");
  db.prepare("INSERT INTO invoices (tenant_id,period,amount,due_date,status) VALUES (1,?,970,?,'overdue')").run(p, p + "-05");
  db.prepare("INSERT INTO invoices (tenant_id,period,amount,due_date,status,paid_at,paid_via) VALUES (2,?,1630,?,'paid',?,'stripe')").run(p, p + "-01", p + "-01T09:00:00Z");
  for (const [m, amt] of [["-09", 318], ["-08", 489], ["-07", 441], ["-06", 372]]) {
    const yr = new Date().getFullYear();
    db.prepare("INSERT INTO tax_payments (apartment_id,period,amount,paid_at,reference) VALUES (?,?,?,?,?)").run(st1, `${yr}${m}`, amt, `${yr}${m}-28T12:00:00Z`, "F24");
  }
  db.prepare("INSERT INTO portals (owner_id,type,name,url,mode) VALUES (?,?,?,?,?)").run(o, "alloggiati", "Polizia di Stato · Alloggiati Web", "https://alloggiatiweb.poliziadistato.it", "api");
  const demoRecipe = fs.readFileSync(new URL("../recipes/demo-portal.json", import.meta.url), "utf8");
  db.prepare("INSERT INTO portals (owner_id,type,name,url,mode,recipe,credentials_enc) VALUES (?,?,?,?,?,?,?)").run(o, "comune", "Comune di Esempio · demo portal", "http://localhost:3000/demo-portal", "recipe", demoRecipe, encrypt({ user: "demo", password: "demo" }));
  seedLevanto(o); markLevanto();
  console.log(cfg.demoLogin ? "Seeded demo data. Login: demo@soggiorno.test / demo1234" : "Seeded demo data. The demo account cannot log in on this installation (DEMO_LOGIN).");
}
if (process.argv[1] && process.argv[1].endsWith("seed.js")) seedIfEmpty();

/** Databases created before 0.3.1 have no photos: give the untouched demo apartments their example pictures once. */
function backfillDemoPhotos() {
  const demo = db.prepare("SELECT id FROM owners WHERE email='demo@soggiorno.test'").get(); if (!demo) return;
  const P = db.prepare("UPDATE apartments SET photo=? WHERE owner_id=? AND name=? AND photo IS NULL");
  P.run("/img/apt-balcony.jpg", demo.id, "Casa Lumière"); P.run("/img/apt-lounge.jpg", demo.id, "Loft Navigli"); P.run("/img/apt-living.jpg", demo.id, "Via Pastrengo 8");
}

/**
 * One sample of levantoDemo.js for the demo account, listed on the start page: in Levanto with the town's tax rule,
 * or in the town the sample names, without a rule (`tax: false`: Levanto's rule is not that town's).
 */
const insertSample = (ownerId, a) => {
  const town = a.city || TOWN, tax = a.tax === false ? null : LEVANTO_TAX;
  return db.prepare("INSERT INTO apartments (owner_id,type,name,city,address,comune_name,checkin,checkout,access_notes,photo,cin,cir,tax_rules,tax_per_night,tax_min_age,listed,listing) VALUES (?,'ST',?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)")
    .run(ownerId, a.name, town, a.address, town, a.checkin, a.checkout, a.access_notes, a.photo, a.cin, a.cir,
      tax ? JSON.stringify(tax) : null, tax ? tax.rate : 0, tax ? tax.exempt_under_age - 1 : 0, JSON.stringify(cleanListing(a.listing))).lastInsertRowid;
};
const MARKS = ["levanto-demo", "levanto-demo-2", "levanto-demo-3", "levanto-demo-4"];
/** The samples are in, as they are now: none of the one-time steps below (new set, photos and booking pages, villas) runs for them. */
const markLevanto = () => { const now = new Date().toISOString(); for (const k of MARKS) db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)").run(k, now); };

/** The sample apartments in Levanto, shown on the start page, with two bookings and one open booking request. */
export function seedLevanto(ownerId) {
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const ids = LEVANTO_APARTMENTS.map(a => insertSample(ownerId, a));
  const B = db.prepare("INSERT INTO bookings (apartment_id,guest_name,email,from_date,to_date,pax,token,status) VALUES (?,?,?,?,?,?,?,'confirmed')");
  B.run(ids[0], "K. Lindqvist", "lindqvist@example.com", d(6), d(11), 2, token());
  B.run(ids[2], "Fam. Brunner", "brunner@example.com", d(14), d(21), 4, token());
  db.prepare("INSERT INTO enquiries (apartment_id,name,email,phone,from_date,to_date,pax,message,lang) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(ids[3], "Anna Keller", "anna.keller@example.com", "", d(30), d(35), 3, "Guten Tag, ist der Garten für ein Kleinkind sicher, und gibt es ein Kinderbett? Vielen Dank!", "de");
  return ids.length;
}
/** Databases that already hold the demo account get the sample Levanto apartments once; deleting them is final. */
function backfillLevanto() {
  const demo = db.prepare("SELECT id FROM owners WHERE email='demo@soggiorno.test'").get(); if (!demo) return;
  if (db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo'").get()) return;
  // all or nothing: the marker is only stored together with the samples, so a run that fails is tried again at the next start
  db.exec("BEGIN");
  try {
    const n = seedLevanto(demo.id);
    markLevanto();
    db.exec("COMMIT");
    console.log(`Added ${n} sample Levanto apartments to the demo account (once). Delete them under Short-term if you do not want them.`);
  } catch (e) { db.exec("ROLLBACK"); console.error("Sample Levanto apartments not added:", e.message); }
}

/**
 * Up to 0.4.4 the demo account had five invented Levanto apartments. They become the hosts' own apartments of
 * levantoDemo.js, once: each invented one still there under its name and CIN is changed in place (its bookings and
 * requests stay), one the host renamed is left alone, and the apartments beyond the first five are added only if any
 * invented one was still there, so that samples the host deleted stay deleted.
 */
const OLD_SAMPLES = ["Il Poggiolo", "Persiane Verdi", "Casa Gattafin", "Le Fasce", "Onda Lunga"];
export function updateLevantoSamples() {
  const demo = db.prepare("SELECT id FROM owners WHERE email='demo@soggiorno.test'").get(); if (!demo) return;
  if (!db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo'").get()) return; // never had samples: backfillLevanto adds them
  if (db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-2'").get()) return;
  db.exec("BEGIN");
  try {
    const find = db.prepare("SELECT id FROM apartments WHERE owner_id=? AND name=? AND cin=?");
    const U = db.prepare("UPDATE apartments SET name=?, address=?, checkin=?, checkout=?, access_notes=?, photo=?, cin=?, cir=?, listing=? WHERE id=?");
    let changed = 0;
    OLD_SAMPLES.forEach((name, i) => {
      const old = find.get(demo.id, name, OLD_SAMPLE_CIN(i)), a = LEVANTO_APARTMENTS[i];
      if (old && a) { U.run(a.name, a.address, a.checkin, a.checkout, a.access_notes, a.photo, a.cin, a.cir, JSON.stringify(cleanListing(a.listing)), old.id); changed++; }
    });
    const added = changed ? LEVANTO_APARTMENTS.slice(OLD_SAMPLES.length).map(a => insertSample(demo.id, a)).length : 0;
    // what this step writes is the set as it is now, photos, booking pages and the later places included: the steps below have nothing to add
    for (const k of MARKS.slice(1)) db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)").run(k, new Date().toISOString());
    db.exec("COMMIT");
    if (changed) console.log(`The sample Levanto apartments are now the hosts' own: ${changed} changed, ${added} added.`);
  } catch (e) { db.exec("ROLLBACK"); console.error("Sample Levanto apartments not updated:", e.message); }
}

/**
 * At first the hosts' apartments had one photo each, a placeholder for the CIN and no booking page. Each of them
 * still there under its name and that placeholder is brought up to date, once: the hosts' CIN and CITRA, the photos
 * of the gallery, the number of its booking page and the public details as levantoDemo.js has them now. An apartment
 * the host renamed or gave a CIN of their own is left alone, except that a cover picture of the earlier set, which
 * is no longer among the site's files, becomes the new one.
 */
export function addLevantoBooking() {
  const demo = db.prepare("SELECT id FROM owners WHERE email='demo@soggiorno.test'").get(); if (!demo) return;
  if (!db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-2'").get()) return; // not the hosts' apartments yet: the steps above bring them
  if (db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-3'").get()) return;
  const oldCover = a => a.photo.replace(/-1\.webp$/, ".webp"); // /img/levanto/apts/napoleone.webp
  db.exec("BEGIN");
  try {
    const find = db.prepare("SELECT id FROM apartments WHERE owner_id=? AND name=? AND cin=?");
    const U = db.prepare("UPDATE apartments SET cin=?, cir=?, photo=?, listing=? WHERE id=?");
    let changed = 0;
    const first = LEVANTO_APARTMENTS.slice(0, FIRST_SET); // only these ever had a placeholder
    first.forEach((a, i) => {
      const old = find.get(demo.id, a.name, OLD_SAMPLE_CIN(i));
      if (old) { U.run(a.cin, a.cir, a.photo, JSON.stringify(cleanListing(a.listing)), old.id); changed++; }
    });
    for (const a of first) db.prepare("UPDATE apartments SET photo=? WHERE owner_id=? AND photo=?").run(a.photo, demo.id, oldCover(a));
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('levanto-demo-3',?)").run(new Date().toISOString());
    db.exec("COMMIT");
    if (changed) console.log(`The sample Levanto apartments have their photos, registration codes and booking pages now: ${changed} changed.`);
  } catch (e) { db.exec("ROLLBACK"); console.error("Sample Levanto apartments not brought up to date:", e.message); }
}

/**
 * The hosts' two villas and their flat in Bonassola came after the six apartments in the centre. A database that
 * still has one of those six as the samples brought it (its name with the hosts' CIN) gets the later places once,
 * each unless an apartment of that name is already there; where the host removed or changed all six, nothing is added.
 */
export function addLevantoPlaces() {
  const demo = db.prepare("SELECT id FROM owners WHERE email='demo@soggiorno.test'").get(); if (!demo) return;
  if (!db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-3'").get()) return; // the steps above come first
  if (db.prepare("SELECT 1 FROM meta WHERE key='levanto-demo-4'").get()) return;
  db.exec("BEGIN");
  try {
    const sample = db.prepare("SELECT 1 FROM apartments WHERE owner_id=? AND name=? AND cin=?"), named = db.prepare("SELECT 1 FROM apartments WHERE owner_id=? AND name=?");
    const still = LEVANTO_APARTMENTS.slice(0, FIRST_SET).some(a => sample.get(demo.id, a.name, a.cin));
    const added = still ? LEVANTO_APARTMENTS.slice(FIRST_SET).filter(a => !named.get(demo.id, a.name)).map(a => insertSample(demo.id, a)).length : 0;
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('levanto-demo-4',?)").run(new Date().toISOString());
    db.exec("COMMIT");
    if (added) console.log(`Added the hosts' villas and their flat in Bonassola to the sample apartments: ${added} added (once).`);
  } catch (e) { db.exec("ROLLBACK"); console.error("The hosts' villas and their flat in Bonassola not added:", e.message); }
}
