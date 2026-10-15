/** Convert Playwright codegen JavaScript into recipe steps. Exported for tests. */
export function convert(js, startUrl) {
  const steps = [];
  const unq = s => s.replace(/^['"`]|['"`]$/g, "").replace(/\\'/g, "'");
  for (const raw of js.split("\n")) {
    const line = raw.trim().replace(/^await\s+/, "").replace(/;$/, "");
    let m;
    if ((m = line.match(/^page\.goto\((['"`].*?['"`])\)/))) { const u = unq(m[1]); if (u !== startUrl) steps.push({ action: "goto", value: u }); continue; }
    if ((m = line.match(/^page\.(.*)\.fill\((['"`].*['"`])\)$/))) { steps.push({ action: "fill", selector: sel(m[1]), value: unq(m[2]) }); continue; }
    if ((m = line.match(/^page\.(.*)\.selectOption\((['"`].*['"`])\)$/))) { steps.push({ action: "select", selector: sel(m[1]), value: unq(m[2]) }); continue; }
    if ((m = line.match(/^page\.(.*)\.setInputFiles\((['"`].*['"`])\)$/))) { steps.push({ action: "upload", selector: sel(m[1]), value: unq(m[2]) }); continue; }
    if ((m = line.match(/^page\.(.*)\.check\(\)$/))) { steps.push({ action: "click", selector: sel(m[1]) }); continue; }
    if ((m = line.match(/^page\.(.*)\.click\((.*)\)$/))) { steps.push({ action: "click", selector: sel(m[1]) }); continue; }
    if ((m = line.match(/^page\.(.*)\.press\((['"`].*['"`])\)$/))) { steps.push({ action: "press", selector: sel(m[1]), value: unq(m[2]) }); continue; }
  }
  // insert the review pause before the last click/press (the submit)
  const last = Math.max(steps.map(s => s.action).lastIndexOf("click"), steps.map(s => s.action).lastIndexOf("press"));
  if (last > 0) steps.splice(last, 0, { action: "pause" });
  return { name: `Recorded ${new Date().toISOString().slice(0, 10)}`, start: startUrl, steps };
}
/** `locator('#x')` → "#x";  `getByLabel('User')` → "getByLabel('User')" (runner evaluates getBy* expressions) */
function sel(expr) {
  const m = expr.match(/^locator\((['"`])(.*)\1\)$/);
  return m ? m[2] : expr;
}
