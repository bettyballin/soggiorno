/**
 * Recipe runner for portals without an API (comune tourist-tax sites, regional ISTAT portals).
 * A recipe is JSON: { "start": "https://…", "steps": [ {action, selector, value?} … ] }.
 * Actions: goto, fill, select, click, press, upload, wait, screenshot, pause (= stop before submit in
 * supervised mode). Values may use {{placeholders}} filled from the payload.
 * A selector is CSS, or a Playwright locator expression as the recorder writes it (getByLabel('…')).
 *
 * Self-repair: when a step's selector no longer matches and AI is configured, the runner summarises the
 * page's controls, asks for the replacement selector, retries once and, if that works, returns the
 * repaired recipe so the caller can save it.
 *
 * Playwright is optional. Without it the runner returns a dry-run log.
 */
import fs from "node:fs";
import path from "node:path";
import { cfg } from "../config.js";
import { aiEnabled, repairSelector, proposeSteps } from "./ai.js";

const fill = (s, data) => String(s ?? "").replace(/\{\{(\w+)\}\}/g, (_, k) => data[k] ?? "");
export const PLACEHOLDERS = ["{{user}}", "{{password}}", "{{period}}", "{{period_month}}", "{{period_year}}", "{{period_mm}}", "{{period_mm_yyyy}}", "{{period_name_it}}", "{{period_first_day}}", "{{period_last_day}}", "{{period_first_day_it}}", "{{period_last_day_it}}", "{{today}}", "{{today_it}}", "{{amount}}", "{{amount_comma}}", "{{taxable_nights}}", "{{nights}}", "{{arrivals}}", "{{guests}}", "{{presences}}", "{{arrivals_it}}", "{{arrivals_foreign}}", "{{apartment}}", "{{address}}", "{{city}}", "{{owner_name}}", "{{owner_email}}", "{{cin}}", "{{cir}}", "{{empty}}"];
/** Files a form may ask for; resolved per apartment and month at run time (see filing.js fileResolver). */
export const FILE_PLACEHOLDERS = { istat_csv: "ISTAT summary of the month (CSV, generated)", guest_list_csv: "Guest list of the month (CSV, generated)", guest_ids: "ID scans of the month's guests", receipt: "Payment receipt recorded for the month (Record tax payment)", fixed: "A fixed file you upload now" };
/** What each placeholder means, for the visual builder's menus. */
export const PLACEHOLDER_LABELS = { user: "Portal username", password: "Portal password", period: "Month as YYYY-MM", period_month: "Month number (1–12)", period_year: "Year", period_mm: "Month as MM", period_mm_yyyy: "Month as MM/YYYY", period_name_it: "Month name in Italian", amount: "Tourist tax due (12.50)", amount_comma: "Tourist tax due (12,50)", taxable_nights: "Taxable guest-nights", nights: "All guest-nights", arrivals: "Arrivals (bookings)", guests: "Guests", presences: "Presences (ISTAT)", arrivals_it: "Italian arrivals", arrivals_foreign: "Foreign arrivals", apartment: "Apartment name", address: "Apartment address", city: "City", period_first_day: "First day of the month (YYYY-MM-DD)", period_last_day: "Last day of the month (YYYY-MM-DD)", period_first_day_it: "First day of the month (DD/MM/YYYY)", period_last_day_it: "Last day of the month (DD/MM/YYYY)", today: "Today (YYYY-MM-DD)", today_it: "Today (DD/MM/YYYY)", owner_name: "Host name", owner_email: "Host e-mail", cin: "CIN of the apartment", cir: "CIR of the apartment", empty: "Nothing (clear the field)" };

async function launch() {
  let pw; try { pw = await import("playwright"); } catch { return { pw: null }; }
  try { return { pw, browser: await pw.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }) }; }
  catch (e) { return { pw, error: "browser not available: " + e.message.split("\n")[0] + " (run: npx playwright install chromium)" }; }
}
const loc = (page, s) => /^getBy\w+\(/.test(s) ? new Function("page", "return page." + s)(page) : page.locator(s);

/** Summarise the interactive controls on a page as "selector → description" lines (for AI repair/discovery). */
export async function summarizeControls(page, max = 80) {
  const items = await page.evaluate(() => {
    const out = []; const seen = new Set();
    const label = el => { const l = el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.placeholder || el.closest("label")?.innerText || ""; return l.trim().replace(/\s+/g, " ").slice(0, 60); };
    const sel = el => { if (el.id) return "#" + CSS.escape(el.id); if (el.name) return `${el.tagName.toLowerCase()}[name="${el.name}"]`; const t = el.innerText?.trim().slice(0, 30); return t ? `text=${t}` : null; };
    for (const el of document.querySelectorAll("input, select, textarea, button, a[href], [role=button]")) {
      if (el.type === "hidden" || !(el.offsetWidth || el.offsetHeight)) continue;
      const s = sel(el); if (!s || seen.has(s)) continue; seen.add(s);
      const kind = el.tagName.toLowerCase() + (el.type ? ":" + el.type : "");
      const opts = el.tagName === "SELECT" ? " options=" + [...el.options].slice(0, 8).map(o => o.value).join("|") : "";
      out.push(`${s} → ${kind} "${label(el) || el.innerText?.trim().slice(0, 40) || el.value || ""}"${opts}`);
    }
    return out;
  });
  return items.slice(0, max).join("\n");
}

export async function runRecipe(recipe, data, { supervised = true, shotDir = path.join(cfg.uploadDir, "shots"), portal, resolveFile } = {}) {
  const log = [];
  const { pw, browser, error } = await launch();
  if (!pw) { for (const st of recipe.steps) log.push({ step: st.action, selector: st.selector, value: fill(st.value, data), dry: true }); return { ok: true, dryRun: true, log, note: "playwright not installed: dry run" }; }
  if (error) return { ok: false, log, error };
  fs.mkdirSync(shotDir, { recursive: true });
  const page = await browser.newPage();
  let screenshot = null, stoppedBeforeSubmit = false, repaired = false;
  const steps = structuredClone(recipe.steps);
  try {
    await page.goto(fill(recipe.start, data), { waitUntil: "domcontentloaded" });
    for (const st of steps) {
      const v = fill(st.value, data);
      const exec = async () => {
        switch (st.action) {
          case "goto": return page.goto(v, { waitUntil: "domcontentloaded" });
          case "fill": return loc(page, st.selector).fill(v, { timeout: 8000 });
          case "select": return loc(page, st.selector).selectOption(v, { timeout: 8000 });
          case "click": return loc(page, st.selector).click({ timeout: 8000 });
          case "press": return loc(page, st.selector).press(v || "Enter", { timeout: 8000 });
          case "check": return loc(page, st.selector).setChecked(v !== "false" && v !== "0", { timeout: 8000 });
          case "upload": {
            const files = /\{\{file:/.test(st.value || "") ? await (resolveFile ? resolveFile(st.value, {}) : []) : [v];
            if (!files.length) throw new Error(`nothing to upload for ${st.value}`);
            const multiple = await loc(page, st.selector).evaluate(el => !!el.multiple).catch(() => false);
            return loc(page, st.selector).setInputFiles(multiple ? files : files[0], { timeout: 8000 });
          }
          case "wait": return page.waitForTimeout(+v || 1000);
          case "screenshot": screenshot = path.join(shotDir, `${Date.now()}.png`); return page.screenshot({ path: screenshot, fullPage: true });
          case "pause": if (supervised) { screenshot = path.join(shotDir, `${Date.now()}-review.png`); await page.screenshot({ path: screenshot, fullPage: true }); stoppedBeforeSubmit = true; } return;
        }
      };
      try { await exec(); }
      catch (e) {
        // only a control that can no longer be found is worth an AI repair; missing files, bad values etc. are not
        if (!st.selector || !aiEnabled() || !/Timeout|waiting for|strict mode|resolved to|not found|No element|not visible|not an <input>|not a <select>/i.test(e.message)) throw e;
        console.error(`step ${st.action} ${st.selector} failed: ${e.message.split("\n")[0]} — asking the AI for a new selector`);
        let fix = null;
        try { fix = await repairSelector({ action: st.action, selector: st.selector, value: st.value }, await summarizeControls(page)); } catch (ai) { console.error("ai repair", ai.message); }
        if (!fix) throw e;
        log.push({ step: st.action, selector: st.selector, repaired: fix });
        st.selector = fix; repaired = true;
        await exec();
      }
      log.push({ step: st.action, selector: st.selector, ok: true });
      if (stoppedBeforeSubmit) break;
    }
    let receipt = null;
    if (!stoppedBeforeSubmit) {
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      receipt = (await page.locator("body").innerText()).replace(/\s+/g, " ").trim().slice(0, 600);
      screenshot = path.join(shotDir, `${Date.now()}-done.png`); await page.screenshot({ path: screenshot, fullPage: true });
    }
    return { ok: true, log, screenshot, stoppedBeforeSubmit, receipt, repairedRecipe: repaired ? { ...recipe, steps } : null };
  } catch (e) {
    screenshot = path.join(shotDir, `${Date.now()}-error.png`);
    try { await page.screenshot({ path: screenshot, fullPage: true }); } catch {}
    return { ok: false, log, screenshot, error: e.message.split("\n")[0] };
  } finally { await browser.close(); }
}

/**
 * AI recipe discovery: open the portal, let the model propose the steps page by page using only
 * placeholders for values, execute them, and stop before the final submit. Returns a recipe draft with
 * a `pause` before the last step, plus a screenshot per page. Bounded to `maxPages` pages.
 */
export async function discoverRecipe({ url, goal, data, maxPages = 6, shotDir = path.join(cfg.uploadDir, "shots") }) {
  if (!aiEnabled()) throw new Error("AI not configured");
  const { pw, browser, error } = await launch();
  if (!pw) throw new Error("playwright not installed"); if (error) throw new Error(error);
  fs.mkdirSync(shotDir, { recursive: true });
  const page = await browser.newPage(); const steps = [], history = [], shots = [];
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    for (let i = 0; i < maxPages; i++) {
      const controls = await summarizeControls(page);
      const prop = await proposeSteps({ goal, url: page.url(), controls, history });
      const batch = (prop.steps || []).filter(s => s.action && (s.selector || s.action === "goto"));
      if (!batch.length) break;
      const last = prop.done ? batch.pop() : null;      // never execute the final submit
      for (const st of batch) {
        const v = fill(st.value, data);
        try {
          if (st.action === "goto") await page.goto(v, { waitUntil: "domcontentloaded" });
          else if (st.action === "fill") await loc(page, st.selector).fill(v, { timeout: 8000 });
          else if (st.action === "select") await loc(page, st.selector).selectOption(v, { timeout: 8000 });
          else if (st.action === "click") { await loc(page, st.selector).click({ timeout: 8000 }); await page.waitForLoadState("domcontentloaded").catch(() => {}); }
          steps.push(st); history.push(`${st.action} ${st.selector || st.value}`);
        } catch (e) { history.push(`FAILED ${st.action} ${st.selector}: ${e.message.split("\n")[0]}`); }
      }
      const shot = path.join(shotDir, `${Date.now()}-discover-${i}.png`); await page.screenshot({ path: shot, fullPage: true }); shots.push(shot);
      if (last) { steps.push({ action: "pause" }, last); return { recipe: { name: `AI draft ${new Date().toISOString().slice(0, 10)}`, start: url, steps }, note: prop.note, shots, complete: true }; }
    }
    return { recipe: { name: "AI draft (incomplete)", start: url, steps: [...steps, { action: "pause" }] }, shots, complete: false, note: "reached page limit before the submit step; finish the recipe by hand" };
  } finally { await browser.close(); }
}
