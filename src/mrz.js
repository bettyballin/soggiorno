/**
 * MRZ parser for TD3 (passports, 2×44), TD2 (2×36) and TD1 (ID cards, 3×30).
 * Input: the MRZ lines as text (from OCR on the phone, from the AI reader, or typed). Output: guest fields.
 * Check digits are verified for the document number, birth date and expiry; a text that is not a
 * plausible MRZ (wrong characters, impossible dates, failed checks) yields null instead of garbage.
 */
const VAL = c => (c === "<" ? 0 : c >= "0" && c <= "9" ? +c : c.charCodeAt(0) - 55); // A=10 … Z=35
const check = s => { let sum = 0; const w = [7, 3, 1]; for (let i = 0; i < s.length; i++) sum += VAL(s[i]) * w[i % 3]; return String(sum % 10); };
// OCR confuses letters and digits inside numeric fields
const digits = s => s.replace(/O/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2").replace(/G/g, "6");
const yy = s => {
  s = digits(s); if (!/^\d{6}$/.test(s)) return null;
  const y = +s.slice(0, 2), m = +s.slice(2, 4), d = +s.slice(4, 6);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return (y > new Date().getFullYear() % 100 ? 1900 + y : 2000 + y) + "-" + s.slice(2, 4) + "-" + s.slice(4, 6);
};
const expiry = s => { s = digits(s); if (!/^\d{6}$/.test(s)) return null; const m = +s.slice(2, 4), d = +s.slice(4, 6); if (m < 1 || m > 12 || d < 1 || d > 31) return null; return (2000 + +s.slice(0, 2)) + "-" + s.slice(2, 4) + "-" + s.slice(4, 6); };
// OCR confuses digits and letters; in letters-only fields (names, nationality) a digit is always wrong
const LETTERS = { "0": "O", "1": "I", "2": "Z", "3": "E", "4": "A", "5": "S", "6": "G", "7": "T", "8": "B", "9": "P" };
const letters = s => s.replace(/[0-9]/g, d => LETTERS[d]);
const clean = s => letters(s).replace(/</g, " ").trim().replace(/\s+/g, " ");
const alpha = s => letters(s.replace(/</g, ""));
const sexOf = c => (c === "M" || c === "F" ? c : c === "H" || c === "N" ? "M" : c === "P" || c === "E" ? "F" : "");
// Document-number layouts we know (L = letter, N = digit): lets position decide between look-alikes such as 0/O/D or 1/I.
const NUMBER_LAYOUT = { "ITA/id_card": "LLNNNNNLL", "ITA/passport": "LLNNNNNNN", "AUT/id_card": "NNNNNNNN", "FRA/passport": "NNLLNNNNN", "ESP/passport": "LLLNNNNNN", "GBR/passport": "NNNNNNNNN", "POL/passport": "LLNNNNNNN", "CHE/passport": "LNNNNNNN", "BEL/passport": "LLNNNNNN" };
const TO_DIGIT = { O: "0", D: "0", Q: "0", I: "1", L: "1", T: "7", S: "5", B: "8", Z: "2", G: "6", A: "4", P: "9", E: "3" };
function layoutFix(num, issuer, type, digit) {
  const lay = NUMBER_LAYOUT[`${issuer}/${type}`]; if (!lay || lay.length !== num.length) return num;
  const fixed = [...num].map((c, i) => (lay[i] === "N" ? (/\d/.test(c) ? c : TO_DIGIT[c] || c) : (/[A-Z]/.test(c) ? c : LETTERS[c] || c))).join("");
  if (fixed === num) return num;
  const want = digits(digit);
  return check(fixed) === want || check(num) !== want ? fixed : num;   // only keep the raw read when it alone satisfies its check digit
}

export function parseMrz(text) {
  if (!text) return null;
  const lines = String(text).toUpperCase().replace(/[^A-Z0-9<\n]/g, "").split("\n").map(l => l.trim()).filter(l => l.length >= 25);
  try {
    let out = null, checks = [];
    if (lines.length === 2 && lines[0].length >= 40) {            // TD3 passport
      const [l1, l2] = lines.map(l => l.slice(0, 44).padEnd(44, "<"));
      const [surname, given] = l1.slice(5, 44).split("<<");
      out = { doc_type: "passport", doc_issuer: alpha(l1.slice(2, 5)), surname: clean(surname), name: clean(given || ""),
        doc_number: l2.slice(0, 9).replace(/</g, ""), citizenship: alpha(l2.slice(10, 13)), birth_date: yy(l2.slice(13, 19)), sex: sexOf(l2[20]), expiry: expiry(l2.slice(21, 27)) };
      checks = [[l2.slice(0, 9), l2[9], false], [l2.slice(13, 19), l2[19], true], [l2.slice(21, 27), l2[27], true]];
    } else if (lines.length === 2 && lines[0].length >= 34) {     // TD2
      const [l1, l2] = lines.map(l => l.slice(0, 36).padEnd(36, "<"));
      const [surname, given] = l1.slice(5, 36).split("<<");
      out = { doc_type: /^P/.test(l1) ? "passport" : "id_card", doc_issuer: alpha(l1.slice(2, 5)), surname: clean(surname), name: clean(given || ""),
        doc_number: l2.slice(0, 9).replace(/</g, ""), citizenship: alpha(l2.slice(10, 13)), birth_date: yy(l2.slice(13, 19)), sex: sexOf(l2[20]), expiry: expiry(l2.slice(21, 27)) };
      checks = [[l2.slice(0, 9), l2[9], false], [l2.slice(13, 19), l2[19], true], [l2.slice(21, 27), l2[27], true]];
    } else if (lines.length === 3 && lines[0].length >= 28) {     // TD1 ID card
      const [l1, l2, l3] = lines.map(l => l.slice(0, 30).padEnd(30, "<"));
      const [surname, given] = l3.split("<<");
      out = { doc_type: "id_card", doc_issuer: alpha(l1.slice(2, 5)), doc_number: l1.slice(5, 14).replace(/</g, ""),
        birth_date: yy(l2.slice(0, 6)), sex: sexOf(l2[7]), expiry: expiry(l2.slice(8, 14)), citizenship: alpha(l2.slice(15, 18)), surname: clean(surname), name: clean(given || "") };
      checks = [[l1.slice(5, 14), l1[14], false], [l2.slice(0, 6), l2[6], true], [l2.slice(8, 14), l2[14], true]];
    }
    if (!out) return null;
    // plausibility: a name, a 3-letter nationality and a readable birth date
    if (!out.surname || !/^[A-Z]{1,3}$/.test(out.citizenship) || !out.birth_date) return null;
    const numField = layoutFix(checks[0][0].replace(/</g, ""), out.doc_issuer, out.doc_type, checks[0][1]);
    out.doc_number = numField; checks[0][0] = numField.padEnd(checks[0][0].length, "<");
    const failed = checks.filter(([field, digit, numeric]) => /\d/.test(digits(digit)) && check(numeric ? digits(field) : field) !== digits(digit)).length;
    out.mrz_valid = failed === 0;
    if (failed >= 2) return null;                                   // two or more failed check digits: not a usable MRZ read
    return out;
  } catch { return null; }
}
