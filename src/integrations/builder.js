/**
 * Visual recipe builder: the host never sees recipe JSON. The server keeps a real browser open on the
 * portal, sends back a screenshot plus the position of every form control, the host (or the AI) says
 * what goes into which field, the server applies it, takes the next page, and at the end compiles the
 * recipe that the scheduler will run every month.
 *
 * Supported controls: text/number/date/email/password inputs and textareas (fill), drop-downs (select),
 * checkboxes and radio buttons (check), file inputs (upload: generated CSVs, the month's guest IDs, the
 * recorded payment receipt, or a fixed file the host uploads during set-up), buttons and links (click).
 * "Back" replays the recorded steps from the start up to the previous page, so a multi-page form can be
 * corrected without starting over. A session lives in memory for 20 minutes of inactivity.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { cfg } from "../config.js";
import { aiEnabled, proposeSteps } from "./ai.js";
import { PLACEHOLDERS, FILE_PLACEHOLDERS } from "./recipes.js";

const sessions = new Map();
const TTL = 20 * 60e3;
const fill = (s, data) => String(s ?? "").replace(/\{\{(\w+)\}\}/g, (_, k) => data[k] ?? "");
const loc = (page, s) => /^getBy\w+\(/.test(s) ? new Function("page", "return page." + s)(page) : page.locator(s);
const GOALS = {
  comune: "file the monthly tourist-tax (imposta di soggiorno) declaration for one accommodation and reach the final submit button",
  istat: "file the monthly ISTAT tourist-flow declaration (arrivals and presences) for one accommodation and reach the final submit button",
};
export const FIXED_DIR = path.join(cfg.uploadDir, "recipe-files");

setInterval(() => { for (const [id, s] of sessions) if (Date.now() - s.lastUsed > TTL) abortBuilder(id); }, 60e3).unref();

async function launch() {
  let pw; try { pw = await import("playwright"); } catch { throw new Error("Playwright is not installed on this server (npm i playwright && npx playwright install chromium)"); }
  try { return await pw.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }); }
  catch (e) { throw new Error("browser not available: " + e.message.split("\n")[0]); }
}

/** Every visible control on the page with a stable selector, a human label and its box on the full-page screenshot. */
async function controlsOf(page) {
  return page.evaluate(() => {
    const out = []; const seen = new Set();
    const clean = s => String(s || "").trim().replace(/\s+/g, " ");
    const label = el => clean(el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.placeholder || el.closest("label")?.innerText || el.title || "").slice(0, 70);
    const sel = el => {
      const tag = el.tagName.toLowerCase(), type = (el.type || "").toLowerCase();
      if (el.id) return "#" + CSS.escape(el.id);
      if (el.name && (type === "radio" || type === "checkbox")) return `${tag}[name="${el.name}"][value="${(el.value || "").replace(/"/g, '\\\\"')}"]`;
      if (el.name) return `${tag}[name="${el.name}"]`;
      const t = clean(el.innerText).slice(0, 30); return t ? `text=${t}` : null;
    };
    for (const el of document.querySelectorAll("input, select, textarea, button, a[href], [role=button], [contenteditable=true]")) {
      const type = (el.type || "").toLowerCase();
      if (type === "hidden" || !(el.offsetWidth || el.offsetHeight)) continue;
      const s = sel(el); if (!s || seen.has(s)) continue; seen.add(s);
      const r = el.getBoundingClientRect();
      const tag = el.tagName.toLowerCase();
      const kind = tag === "select" ? "select" : tag === "textarea" || el.isContentEditable ? "text" : tag === "input" ? (["submit", "button", "image", "reset"].includes(type) ? "button" : ["checkbox", "radio"].includes(type) ? "check" : type === "file" ? "file" : "text") : "button";
      const text = clean(el.innerText || el.value).slice(0, 50);
      const lab = label(el) || (kind === "check" ? clean(el.value) : "") || text;
      out.push({ selector: s, kind, type, label: lab, text, multiple: !!el.multiple, accept: el.accept || "",
        options: tag === "select" ? [...el.options].slice(0, 60).map(o => ({ value: o.value, label: clean(o.label).slice(0, 50) })) : undefined,
        box: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) } });
    }
    return out.slice(0, 120).map((c, i) => ({ id: i + 1, ...c }));
  });
}
const summary = controls => controls.map(c => `${c.selector} → ${c.kind}${c.type ? ":" + c.type : ""} "${c.label}"${c.options ? " options=" + c.options.slice(0, 8).map(o => o.value).join("|") : ""}`).join("\n");

async function snapshot(s) {
  const page = s.page;
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
  const controls = await controlsOf(page);
  const name = `builder-${s.id}-${s.pages.length + 1}-${Date.now()}.png`;
  await page.screenshot({ path: path.join(s.shotDir, name), fullPage: true });
  const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  const view = { n: s.pages.length + 1, url: page.url(), title: await page.title(), shot: name, size, controls };
  s.pages.push(view); s.lastUsed = Date.now();
  return view;
}

/** AI proposal for the current page, mapped onto the page's control ids. */
async function suggest(s, feedback) {
  if (!aiEnabled()) return null;
  const view = s.pages[s.pages.length - 1];
  const history = [...s.history, ...(feedback ? [`Host feedback for this page: ${feedback}`] : [])];
  try {
    const prop = await proposeSteps(GOALS[s.type] || GOALS.comune, view.url, summary(view.controls), [...PLACEHOLDERS, ...Object.keys(FILE_PLACEHOLDERS).map(k => `{{file:${k}}}`)], history);
    const steps = (prop.steps || []).map(st => { const c = view.controls.find(x => x.selector === st.selector); return c ? { control: c.id, action: c.kind === "file" ? "upload" : c.kind === "check" ? "check" : st.action, value: st.value ?? "" } : null; }).filter(Boolean);
    if (prop.done && steps.length) steps[steps.length - 1].submit = true;
    return { steps, note: prop.note || "", done: !!prop.done };
  } catch (e) { return { steps: [], note: "AI could not help: " + e.message, done: false }; }
}

/** Map previously applied steps of a page back onto its (re-captured) controls, so the host can edit them. */
const choicesFor = (view, steps) => steps.map(st => { const c = view.controls.find(x => x.selector === st.selector); return c ? { control: c.id, action: st.action, value: st.value || "", submit: !!st.submit } : null; }).filter(Boolean);

export async function startBuilder({ ownerId, url, type, data, portalId, resolveFile }) {
  const browser = await launch();
  const id = crypto.randomBytes(8).toString("hex");
  const shotDir = path.join(cfg.uploadDir, "shots"); fs.mkdirSync(shotDir, { recursive: true }); fs.mkdirSync(FIXED_DIR, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const s = { id, ownerId, type, data, resolveFile, portalId: portalId || null, browser, page, start: url, pageSteps: [], history: [], pages: [], shotDir, lastUsed: Date.now() };
  sessions.set(id, s);
  try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }); }
  catch (e) { await abortBuilder(id); throw new Error("could not open the portal: " + e.message.split("\n")[0]); }
  const view = await snapshot(s);
  return { session: id, page: view, ai: aiEnabled(), suggestion: await suggest(s) };
}

const get = (id, ownerId) => { const s = sessions.get(id); if (!s || s.ownerId !== ownerId) throw new Error("builder session expired – start again"); s.lastUsed = Date.now(); return s; };

/** Execute one recorded step on the live page (used by apply and by the replay after "back"). */
async function exec(s, st) {
  const v = fill(st.value, s.data);
  const l = loc(s.page, st.selector);
  if (st.action === "fill") await l.fill(v, { timeout: 8000 });
  else if (st.action === "select") await l.selectOption(v, { timeout: 8000 });
  else if (st.action === "check") await l.setChecked(v !== "false" && v !== "0", { timeout: 8000 });
  else if (st.action === "upload") {
    let files = await s.resolveFile(st.value, { sample: true });
    if (!files.length) throw new Error("no file available for " + st.value);
    const multiple = await l.evaluate(el => !!el.multiple).catch(() => false);
    await l.setInputFiles(multiple ? files : files[0], { timeout: 8000 });
  }
  else if (st.action === "click") { await l.click({ timeout: 8000 }); await s.page.waitForLoadState("domcontentloaded").catch(() => {}); }
}

/**
 * Apply the host's choices for the current page: [{control, action: fill|select|check|upload|click, value, submit}].
 * A step marked `submit` is recorded (with a pause before it) but never executed; it ends the recipe.
 */
export async function applyBuilder(id, ownerId, steps) {
  const s = get(id, ownerId);
  const view = s.pages[s.pages.length - 1];
  const applied = [], failed = [];
  let finished = false;
  for (const st of steps) {
    const c = view.controls.find(x => x.id === +st.control); if (!c) continue;
    const rec = { action: st.action, selector: c.selector, value: st.value ?? "", label: c.label };
    if (st.submit) { applied.push({ action: "pause" }, { ...rec, action: "click", submit: true }); s.history.push(`SUBMIT (not executed): ${c.label}`); finished = true; break; }
    try { await exec(s, rec); applied.push(rec); s.history.push(`${st.action} ${c.selector}${rec.value ? " = " + rec.value : ""}`); }
    catch (e) { failed.push({ control: c.id, label: c.label, error: e.message.split("\n")[0] }); s.history.push(`FAILED ${st.action} ${c.selector}: ${e.message.split("\n")[0]}`); }
  }
  s.pageSteps.push(applied);
  if (finished) { const recipe = compile(s); await abortBuilder(id); return { finished: true, failed, recipe }; }
  const next = await snapshot(s);
  return { finished: false, failed, page: next, ai: aiEnabled(), suggestion: await suggest(s) };
}

export async function suggestBuilder(id, ownerId, feedback) { const s = get(id, ownerId); return suggest(s, feedback); }

/** One page back: replay everything up to the previous page and hand back that page's own choices for editing. */
export async function backBuilder(id, ownerId) {
  const s = get(id, ownerId);
  if (s.pageSteps.length === 0) throw new Error("already on the first page");
  const previous = s.pageSteps.pop();                 // the steps that were applied on the page we return to
  s.pages.pop(); s.history = s.history.slice(0, Math.max(0, s.history.length - previous.length));
  await s.page.goto(s.start, { waitUntil: "domcontentloaded", timeout: 30000 });
  for (const pageSteps of s.pageSteps) for (const st of pageSteps) { if (st.action === "pause" || st.submit) continue; try { await exec(s, st); } catch (e) { throw new Error(`could not replay “${st.label || st.selector}”: ${e.message.split("\n")[0]}`); } }
  s.pages.pop();                                      // snapshot() re-captures the page we return to
  const view = await snapshot(s);
  return { page: view, ai: aiEnabled(), choices: choicesFor(view, previous), suggestion: null };
}

/** Go back to the start page, forgetting every step. */
export async function restartBuilder(id, ownerId) {
  const s = get(id, ownerId); s.pageSteps = []; s.history = []; s.pages = [];
  await s.page.goto(s.start, { waitUntil: "domcontentloaded", timeout: 30000 });
  const view = await snapshot(s);
  return { page: view, ai: aiEnabled(), suggestion: await suggest(s) };
}

/** Store a file the host uploads during set-up (a form that always wants the same attachment). Returns the value token. */
export function storeFixedFile(file) {
  fs.mkdirSync(FIXED_DIR, { recursive: true });
  const name = crypto.randomBytes(8).toString("hex") + path.extname(file.originalname || "").toLowerCase().slice(0, 8);
  fs.renameSync(file.path, path.join(FIXED_DIR, name));
  return `{{file:fixed:${name}:${(file.originalname || "file").replace(/[^\w.\-]+/g, "_").slice(0, 60)}}}`;
}

const compile = s => {
  const steps = s.pageSteps.flat();
  return { name: `${s.type} recipe ${new Date().toISOString().slice(0, 10)}`, start: s.start, pages: s.pages.map(p => ({ title: p.title, url: p.url })),
    steps: steps.map(({ label, submit, ...st }) => st), labels: steps.filter(x => x.label).map(x => ({ selector: x.selector, label: x.label })) };
};

/** Finish without a submit step (the host could not find one): the recipe ends with a pause for review. */
export async function finishBuilder(id, ownerId) { const s = get(id, ownerId); if (!s.pageSteps.flat().some(x => x.action === "pause")) s.pageSteps.push([{ action: "pause" }]); const r = compile(s); await abortBuilder(id); return r; }

export async function abortBuilder(id) { const s = sessions.get(id); if (!s) return; sessions.delete(id); try { await s.browser.close(); } catch {} }
export const builderSessions = () => sessions.size;
