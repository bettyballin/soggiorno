#!/usr/bin/env node
/**
 * Record a portal recipe by clicking through the site once.
 *
 *   npm run record -- https://portal.example.it/login [recipes/my-portal.json]
 *
 * Opens Playwright's recorder (a real browser window). Do the filing once:
 *  - where you would type a credential or a number, type the PLACEHOLDER instead:
 *    {{user}} {{password}} {{period}} {{amount}} {{taxable_nights}} {{arrivals}} {{guests}}
 *  - stop right after the final "submit" click and close the browser window.
 * The recorded actions are converted to recipe JSON. A "pause" step is inserted before the last
 * click so the first real runs stop for review before anything is submitted.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { convert } from "../src/integrations/recordConvert.js";

const [url, outArg] = process.argv.slice(2);
if (!url) { console.error("usage: npm run record -- <start-url> [output.json]"); process.exit(1); }
const out = outArg || `recipes/recorded-${Date.now()}.json`;
const tmp = path.join(process.cwd(), ".codegen.tmp.js");

console.log("Opening the recorder… do the filing once, then close the browser window.");
const r = spawnSync("npx", ["playwright", "codegen", "--target=javascript", "-o", tmp, url], { stdio: "inherit", shell: process.platform === "win32" });
if (r.status !== 0 || !fs.existsSync(tmp)) { console.error("Recorder did not produce output. Is Playwright installed? (npm i playwright && npx playwright install chromium)"); process.exit(1); }

const recipe = convert(fs.readFileSync(tmp, "utf8"), url);
fs.unlinkSync(tmp);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(recipe, null, 2));
console.log(`\nRecipe with ${recipe.steps.length} steps written to ${out}`);
console.log("Review it, then paste it into Portals → + Portal in the app.");

