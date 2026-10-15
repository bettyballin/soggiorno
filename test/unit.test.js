import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DB_PATH = "./data/test.db";
const { parseMrz } = await import("../src/mrz.js");
const { convert } = await import("../src/integrations/recordConvert.js");
const { parseIcs } = await import("../src/integrations/ical.js");
const { parseTable } = await import("../src/integrations/allogCodes.js");
const { schedina } = await import("../src/integrations/alloggiati.js");
const { taxBreakdown } = await import("../src/tax.js");

test("MRZ TD3 passport", () => {
  const p = parseMrz("P<D<<MUSTERMANN<<ERIKA<<<<<<<<<<<<<<<<<<<<<<<<\nC01X00T478D<<6408125F2702283<<<<<<<<<<<<<<<4");
  assert.equal(p.surname, "MUSTERMANN"); assert.equal(p.name, "ERIKA"); assert.equal(p.birth_date, "1964-08-12"); assert.equal(p.sex, "F"); assert.equal(p.citizenship, "D");
  assert.equal(p.expiry, "2027-02-28"); assert.equal(p.mrz_valid, true);
});
test("MRZ TD1 id card", () => {
  const p = parseMrz("IDITACA00000AA4<<<<<<<<<<<<<<<\n8001014M3001019ITA<<<<<<<<<<<6\nROSSI<<MARIO<<<<<<<<<<<<<<<<<<");
  assert.equal(p.doc_type, "id_card"); assert.equal(p.surname, "ROSSI"); assert.equal(p.name, "MARIO"); assert.equal(p.birth_date, "1980-01-01"); assert.equal(p.citizenship, "ITA");
  assert.equal(p.doc_number, "CA00000AA"); assert.equal(p.expiry, "2030-01-01"); assert.equal(p.mrz_valid, true);
});
test("MRZ tolerates OCR O/0 confusion in dates and flags a wrong check digit", () => {
  const p = parseMrz("IDITACA00000AA4<<<<<<<<<<<<<<<\n8OO1O14M3OO1O19ITA<<<<<<<<<<<6\nROSSI<<MARIO<<<<<<<<<<<<<<<<<<");
  assert.equal(p.birth_date, "1980-01-01"); assert.equal(p.mrz_valid, true);
  const q = parseMrz("IDITACA00000AA1<<<<<<<<<<<<<<<\n8001014M3001019ITA<<<<<<<<<<<6\nROSSI<<MARIO<<<<<<<<<<<<<<<<<<");
  assert.equal(q.mrz_valid, false); assert.equal(q.surname, "ROSSI");
});
test("MRZ rejects text that only looks like an MRZ", () => {
  assert.equal(parseMrz("P<ITAROSSI<<MARIO<<<<<<<<<<<<<<<<<<<<<<<<<<<<<\nYA1234567<8ITA8001011M3001011<<<<<<<<<<<<<<04"), null);
  assert.equal(parseMrz("hello world this is not an mrz at all\nsecond line of nonsense text here!!"), null);
  assert.equal(parseMrz(""), null); assert.equal(parseMrz(null), null);
});
test("recorder conversion inserts pause before submit and keeps getBy locators", () => {
  const js = `await page.goto('https://x/login');\nawait page.locator('#u').fill('{{user}}');\nawait page.getByLabel('Password').fill('{{password}}');\nawait page.getByRole('button', { name: 'Go' }).click();`;
  const r = convert(js, "https://x/login");
  assert.deepEqual(r.steps.map(s => s.action), ["fill", "fill", "pause", "click"]);
  assert.equal(r.steps[1].selector, "getByLabel('Password')");
});
test("iCal parsing with folded lines and blocks", () => {
  const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nDTSTART;VALUE=DATE:20261101\r\nDTEND;VALUE=DATE:20261104\r\nSUMMARY:Reserved\r\nDESCRIPTION:Reservation URL: https://airbnb.com/x\r\n  continued\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b2\r\nDTSTART:20261110T000000Z\r\nDTEND:20261112T000000Z\r\nSUMMARY:Not available\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const ev = parseIcs(ics);
  assert.equal(ev.length, 2); assert.equal(ev[0].DTSTART, "2026-11-01"); assert.equal(ev[0].DTEND, "2026-11-04"); assert.ok(ev[0].DESCRIPTION.includes("continued"));
});
test("Alloggiati table parsing", () => {
  const rows = parseTable("<TabellaResult><CSV>Codice;Descrizione;Provincia\n408015146;MILANO;MI\n100000100;ITALIA;ES</CSV></TabellaResult>");
  assert.equal(rows.length, 2); assert.equal(rows[1].code, "100000100"); assert.equal(rows[1].extra, "ES");
});
test("schedina is exactly 168 characters", () => {
  const line = schedina({ surname: "Mustermann", name: "Erika", sex: "F", birth_date: "1964-08-12", doc_number: "C01X00T478", is_main: 1 }, { from_date: "2026-10-14", to_date: "2026-10-17" }, { comuneNascita: "", provNascita: "", statoNascita: "100000110", cittadinanza: "100000110", tipoDoc: "PASOR", luogoRilascio: "100000110" });
  assert.equal(line.length, 168); assert.ok(line.startsWith("1614/10/202603MUSTERMANN"));
});
test("tax rules: exemptions, age, max nights, season", () => {
  const apt = { tax_rules: JSON.stringify({ rate: 2, exempt_under_age: 14, max_nights: 2, seasons: [{ from: "07-01", to: "08-31", rate: 3 }] }) };
  const b = { from_date: "2026-07-10", to_date: "2026-07-14", pax: 3 };
  const guests = [{ birth_date: "1990-01-01" }, { birth_date: "2020-01-01" }, { birth_date: "1985-05-05", exemption: "resident" }];
  const r = taxBreakdown(b, apt, guests);
  assert.equal(r.nights, 4); assert.equal(r.taxedNights, 2); assert.equal(r.total, 6); // one adult × 2 nights × €3 high season
  assert.equal(r.lines[1].reason, "under 14"); assert.equal(r.lines[2].reason, "resident");
  const noGuests = taxBreakdown({ from_date: "2026-01-01", to_date: "2026-01-03", pax: 2 }, apt, []);
  assert.equal(noGuests.total, 8); // 2 adults × 2 nights × €2 low season
});

test("local MRZ OCR reads synthetic ID-card and passport photos (check digits verified)", async () => {
  const { readMrz, ocrShutdown } = await import("../src/integrations/ocr.js");
  const fs = await import("node:fs");
  const it = await readMrz(fs.readFileSync(new URL("./fixtures/cie-back.jpg", import.meta.url)));
  assert.equal(it.parsed?.surname, "ROSSI"); assert.equal(it.parsed?.doc_number, "CA00000AA"); assert.equal(it.parsed?.birth_date, "1980-01-01"); assert.equal(it.parsed?.mrz_valid, true);
  const de = await readMrz(fs.readFileSync(new URL("./fixtures/passport-page.jpg", import.meta.url)));
  assert.equal(de.parsed?.surname, "MUSTERMANN"); assert.equal(de.parsed?.doc_type, "passport"); assert.equal(de.parsed?.expiry, "2027-02-28"); assert.equal(de.parsed?.mrz_valid, true);
  const at = await readMrz(fs.readFileSync(new URL("./fixtures/aut-back.jpg", import.meta.url)));
  assert.equal(at.parsed?.doc_number, "12345678"); assert.equal(at.parsed?.citizenship, "AUT"); assert.equal(at.parsed?.sex, "F");
  const none = await readMrz(fs.readFileSync(new URL("../public/img/apt-lounge.jpg", import.meta.url)));
  assert.equal(none.parsed, null);
  await ocrShutdown();
});
