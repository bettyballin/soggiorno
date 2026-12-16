#!/usr/bin/env node
/**
 * A static copy of the Levanto start page, for GitHub Pages or any other static host:
 *
 *   node scripts/build-pages.js --base https://<user>.github.io/<repo>/ [--out _site] [--app https://<where the app runs>]
 *
 * What goes in: the page in its four languages, one folder each (it/, en/, de/, fr/), written the way the server
 * writes them (src/startPage.js); the site's own address as an English page that sends visitors on to their language;
 * the sample apartments as apartments.json instead of the API; the stylesheets, scripts and pictures; and the
 * privacy notice for guests. Nothing else: the source code, the tests, the legal records and the data stay out.
 *
 * What a static copy cannot do: there is no server behind it, so nothing is stored or sent. The sample apartments
 * show "This is an example" instead of the request form, and a note above the list says so. The host app is linked
 * only when --app (or APP_URL) names the address where the app runs; without it those links are left out.
 * Like the page itself, the copy loads nothing from other sites (no fonts either: it uses those on the visitor's
 * device). Where an older page still names the Google fonts (the privacy notice), they are taken out.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");
/** The policy the server sends as a header (START_CSP in src/server.js), as a meta tag; a copy sends no form. */
export const STATIC_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

function readArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(base|out|app)(?:=(.*))?$/.exec(argv[i]);
    if (!m) throw new Error(`unknown argument: ${argv[i]}`);
    out[m[1]] = m[2] ?? argv[++i];
  }
  return out;
}

const args = readArgs(process.argv.slice(2));
const baseArg = args.base || process.env.PAGES_BASE_URL;
if (!baseArg) {
  console.error("usage: node scripts/build-pages.js --base https://<user>.github.io/<repo>/ [--out _site] [--app https://...]");
  process.exit(2);
}
const base = new URL(baseArg.endsWith("/") ? baseArg : baseArg + "/");
if (!/^https?:$/.test(base.protocol) || base.search || base.hash) throw new Error("--base must be a plain http(s) address");
const BASE = base.href;        // https://user.github.io/repo/
const SITE = base.pathname;    // /repo/
const OUT = path.resolve(args.out || "_site");
const appArg = args.app ?? process.env.APP_URL ?? "";
const APP = appArg ? new URL(appArg).href.replace(/\/+$/, "") : "";
if (APP && !/^https?:\/\//.test(APP)) throw new Error("--app must be an http(s) address");
// the folder is emptied first: only a new one, an empty one or an earlier copy, never the project or anything above it
const isCopy = d => fs.existsSync(path.join(d, ".nojekyll")) && fs.existsSync(path.join(d, "apartments.json"));
if (ROOT === OUT || ROOT.startsWith(OUT + path.sep) || (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !isCopy(OUT)))
  throw new Error(`--out ${OUT}: give a new or empty folder (or an earlier copy), not one with other files in it`);

// A database of its own in the temp folder, with nothing but the demo data, read through the same code as the API.
// Set before anything imports src/config.js (dotenv never overrides what is already set, so .env changes nothing here).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "soggiorno-pages-"));
Object.assign(process.env, { DB_PATH: path.join(tmp, "pages.db"), SMTP_URL: "", LISTING_HOSTS: "", BASE_URL: BASE.replace(/\/$/, "") });

const { LANGS, TOWN, publicApartment } = await import("../src/listing.js");
const { seedIfEmpty } = await import("../src/seed.js");
const { listedApartments } = await import("../src/routes/public.js");
const { db } = await import("../src/db.js");
const { readTexts, renderStartPage } = await import("../src/startPage.js");

const log = console.log; console.log = () => {}; // seeding announces the demo login, which means nothing here
try { seedIfEmpty(); } finally { console.log = log; }
const local = p => (typeof p === "string" && p.startsWith("/") && !p.startsWith("//") ? SITE + p.slice(1) : p);
const apartments = listedApartments().filter(a => a.sample).map(publicApartment).map(a => ({ ...a, photo: local(a.photo) }));
db.close();
fs.rmSync(tmp, { recursive: true, force: true });
const { LEVANTO_APARTMENTS } = await import("../src/levantoDemo.js");
if (apartments.length !== LEVANTO_APARTMENTS.length) throw new Error(`expected the ${LEVANTO_APARTMENTS.length} sample apartments, found ${apartments.length}`);

/** One rendered page made static: no fonts from elsewhere, links below the site's path, one folder per language. */
function staticPage(html, lang, isRoot) {
  let s = html
    .replace(/<link rel="preconnect" href="https:\/\/fonts\.(?:googleapis|gstatic)\.com"[^>]*>/g, "")
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]*">/g, "")
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STATIC_CSP}"><meta name="referrer" content="same-origin">`)
    .replace(/<html lang="([a-z]{2})"/, m => `${m} data-static="${SITE}"${isRoot ? " data-static-root" : ""}`)
    // the host app: where it runs, or left out (links do not nest, so each ends at the next </a>)
    .replace(/<a\b[^>]*\shref="\/(host|tenant-login)"[^>]*>[\s\S]*?<\/a>/g, (tag, to) => (APP ? tag.replace(`href="/${to}"`, `href="${APP}/${to}"`) : ""))
    .replace(' data-i18n="static_note" hidden>', ' data-i18n="static_note">');
  // every other address on this site: the language switch to its folders, the rest below the site's own path
  s = s.replace(/(\s(?:href|src))="(\/(?!\/)[^"]*)"/g, (_, attr, p) => {
    const l = /^\/\?lang=([a-z]{2})$/.exec(p);
    if (l) return `${attr}="${SITE}${l[1]}/"`;
    if (p === "/") return `${attr}="${SITE}${lang}/"`;
    return `${attr}="${SITE}${p.slice(1)}"`;
  });
  const left = [...s.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)].map(m => m[1]).filter(p => !p.startsWith(SITE));
  if (left.length) throw new Error(`${lang}: addresses outside the site: ${left.join(", ")}`);
  if (/fonts\.googleapis|fonts\.gstatic|\/api\//.test(s)) throw new Error(`${lang}: the page still calls a server`);
  if (s.includes('data-i18n="static_note" hidden')) throw new Error("the note about the static copy was not shown");
  return s;
}

const write = (rel, data) => { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const copy = (rel, change) => {
  const from = path.join(PUB, rel);
  if (fs.statSync(from).isDirectory()) { for (const name of fs.readdirSync(from)) copy(path.join(rel, name), change); return; }
  if (change) write(rel, change(fs.readFileSync(from, "utf8"))); else { fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true }); fs.copyFileSync(from, path.join(OUT, rel)); }
};

fs.rmSync(OUT, { recursive: true, force: true });
const template = fs.readFileSync(path.join(PUB, "levanto.html"), "utf8");
const texts = readTexts();
const pageOptions = { address: l => `${BASE}${l}/`, home: BASE };
for (const lang of LANGS) write(`${lang}/index.html`, staticPage(renderStartPage(template, texts, lang, BASE, pageOptions), lang, false));
write("index.html", staticPage(renderStartPage(template, texts, "en", BASE, pageOptions), "en", true));
write("apartments.json", JSON.stringify({ town: TOWN, sample_requests: false, apartments }));
for (const f of ["app.css", "levanto.css", "levanto.js", "levanto-i18n.js", "img/levanto"]) copy(f);
copy("legal/privacy-guest.html", s => s.replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]*">/g, ""));
write(".nojekyll", ""); // serve the files as they are

// every file the pages and the list point to is in the copy
const missing = new Set();
for (const page of ["index.html", ...LANGS.map(l => `${l}/index.html`)]) {
  const html = fs.readFileSync(path.join(OUT, page), "utf8");
  for (const m of html.matchAll(/\s(?:href|src)="([^"#?]*)(?:[?#][^"]*)?"/g)) {
    if (!m[1].startsWith(SITE)) continue;
    const rel = decodeURIComponent(m[1].slice(SITE.length));
    if (!fs.existsSync(path.join(OUT, rel.endsWith("/") || rel === "" ? rel + "index.html" : rel))) missing.add(m[1]);
  }
}
for (const a of apartments) if (a.photo && a.photo.startsWith(SITE) && !fs.existsSync(path.join(OUT, a.photo.slice(SITE.length)))) missing.add(a.photo);
if (missing.size) throw new Error(`missing in the copy: ${[...missing].join(", ")}`);

const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
walk(OUT);
const kb = Math.round(files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1024);
console.log(`Static copy of the Levanto page for ${BASE}: ${files.length} files, ${kb} KB, in ${path.relative(process.cwd(), OUT) || "."}${APP ? `; host app at ${APP}` : "; no host app linked"}`);
