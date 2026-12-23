#!/usr/bin/env node
/**
 * A static copy of the Levanto pages, for GitHub Pages or any other static host:
 *
 *   node scripts/build-pages.js --base https://<user>.github.io/<repo>/ [--out _site] [--app https://<where the app runs>]
 *
 * What goes in: the start page for guests in its four languages, one folder each (it/, en/, de/, fr/), the page for
 * hosts below each (it/for-hosts/, ...) and one page per sample apartment (it/apartments/9-name/, ...), written the way
 * the server writes them (src/startPage.js); the site's own address as an English page that sends visitors on to their
 * language; the sample apartments as apartments.json instead of the API; the stylesheets, scripts, pictures and the
 * font; and the privacy notice for guests.
 * Nothing else: the source code, the tests, the legal records and the data stay out.
 *
 * What a static copy can and cannot do: booking works, as it only opens the hosts' booking page with the dates and
 * the guests. There is no server behind the copy, so nothing is stored or sent: an apartment without a booking page
 * shows "Preview" instead of the request form. The host app is linked only when --app (or APP_URL) names the
 * address where the app runs; without it those links are left out.
 * Like the page itself, the copy loads nothing from other sites: the start page uses the fonts on the visitor's device,
 * the privacy notice the one in fonts/.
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
const { PAGES, readTexts, readCards, renderStartPage, putApartments } = await import("../src/startPage.js");

const log = console.log; console.log = () => {}; // seeding announces the demo login, which means nothing here
try { seedIfEmpty(); } finally { console.log = log; }
const local = p => (typeof p === "string" && p.startsWith("/") && !p.startsWith("//") ? SITE + p.slice(1) : p);
const shown = listedApartments().filter(a => a.sample).map(publicApartment);
const apartments = shown
  .map(a => ({ ...a, photo: local(a.photo), ...(a.photos ? { photos: a.photos.map(ph => ({ ...ph, src: local(ph.src) })) } : {}) }));
db.close();
fs.rmSync(tmp, { recursive: true, force: true });
const { LEVANTO_APARTMENTS } = await import("../src/levantoDemo.js");
if (apartments.length !== LEVANTO_APARTMENTS.length) throw new Error(`expected the ${LEVANTO_APARTMENTS.length} sample apartments, found ${apartments.length}`);

/** One rendered page made static: links below the site's path, one folder per language. */
function staticPage(html, lang, isRoot) {
  let s = html
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STATIC_CSP}"><meta name="referrer" content="same-origin">`)
    .replace(/<html lang="([a-z]{2})"/, m => `${m} data-static="${SITE}"${isRoot ? " data-static-root" : ""}`)
    // the host app: where it runs, or left out (links do not nest, so each ends at the next </a>)
    .replace(/<a\b[^>]*\shref="\/(host|tenant-login)"[^>]*>[\s\S]*?<\/a>/g, (tag, to) => (APP ? tag.replace(`href="/${to}"`, `href="${APP}/${to}"`) : ""));
  // every other address on this site: the pages to the folder of their language (/?lang=de#apartments becomes
  // de/#apartments, /for-hosts?lang=de becomes de/for-hosts/, /apartments/9-name?lang=de becomes de/apartments/9-name/),
  // the rest below the site's own path (data-src: the photos of a gallery that are fetched later)
  s = s.replace(/(\s(?:href|src|data-src))="(\/(?!\/)[^"]*)"/g, (_, attr, p) => {
    const page = /^\/(for-hosts|apartments\/[\w-]+)?(?:\?lang=([a-z]{2}))?(#[^"]*)?$/.exec(p);
    if (page) return `${attr}="${SITE}${page[2] || lang}/${page[1] ? page[1] + "/" : ""}${page[3] || ""}"`;
    return `${attr}="${SITE}${p.slice(1)}"`;
  });
  // a picture in several sizes names them in one attribute: "/a.webp 1500w, /b.webp 2700w"
  s = s.replace(/(\ssrcset=")([^"]*)"/g, (_, start, list) => `${start}${list.split(",").map(c => c.trim().replace(/^\/(?!\/)/, SITE)).join(", ")}"`);
  const left = [...s.matchAll(/\s(?:href|src|data-src)="(\/[^"]*)"/g)].map(m => m[1])
    .concat([...s.matchAll(/\ssrcset="([^"]*)"/g)].flatMap(m => m[1].split(",").map(c => c.trim().split(/\s+/)[0]))).filter(p => !p.startsWith(SITE));
  if (left.length) throw new Error(`${lang}: addresses outside the site: ${left.join(", ")}`);
  if (/fonts\.googleapis|fonts\.gstatic|\/api\//.test(s)) throw new Error(`${lang}: the page still calls a server`);
  return s;
}

const write = (rel, data) => { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const copy = rel => {
  const from = path.join(PUB, rel);
  if (fs.statSync(from).isDirectory()) { for (const name of fs.readdirSync(from)) copy(path.join(rel, name)); return; }
  fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true }); fs.copyFileSync(from, path.join(OUT, rel));
};

fs.rmSync(OUT, { recursive: true, force: true });
const template = fs.readFileSync(path.join(PUB, PAGES.start.file), "utf8"), hostsTemplate = fs.readFileSync(path.join(PUB, PAGES.hosts.file), "utf8");
const texts = readTexts(), cards = readCards(), list = { town: TOWN, sample_requests: false, apartments: shown }, data = { ...list, apartments };
/** The start page in one language with the apartments in it; `apt`: at that apartment's own address. */
const startIn = (lang, apt, isRoot) => {
  const options = apt ? { apt, cards, address: l => `${BASE}${l}/apartments/${cards.slug(apt)}/`, home: `${BASE}en/apartments/${cards.slug(apt)}/` } : pageOptions;
  return staticPage(putApartments(renderStartPage(template, texts, lang, BASE, options), cards, texts, lang, list, { apt, data }), lang, isRoot);
};
const pageOptions = { address: l => `${BASE}${l}/`, home: BASE };
// the page for hosts has no address without a language: search engines are given the English one as the default
const hostsOptions = { page: "hosts", address: l => `${BASE}${l}/for-hosts/`, home: `${BASE}en/for-hosts/` };
for (const lang of LANGS) {
  write(`${lang}/index.html`, startIn(lang, null, false));
  for (const apt of shown) write(`${lang}/apartments/${cards.slug(apt)}/index.html`, startIn(lang, apt, false));
  write(`${lang}/for-hosts/index.html`, staticPage(renderStartPage(hostsTemplate, texts, lang, BASE, hostsOptions), lang, false));
}
write("index.html", startIn("en", null, true));
write("apartments.json", JSON.stringify(data)); // the pages carry the list themselves; the file is what they ask for if that cannot be read
for (const f of ["app.css", "levanto.css", "levanto.js", "levanto-cards.js", "levanto-i18n.js", "img/levanto", "legal/privacy-guest.html", "fonts"]) copy(f);
write(".nojekyll", ""); // serve the files as they are

// every file the pages and the list point to is in the copy
const missing = new Set();
for (const page of ["index.html", ...LANGS.flatMap(l => [`${l}/index.html`, `${l}/for-hosts/index.html`, ...shown.map(a => `${l}/apartments/${cards.slug(a)}/index.html`)])]) {
  const html = fs.readFileSync(path.join(OUT, page), "utf8");
  const used = [...html.matchAll(/\s(?:href|src|data-src)="([^"#?]*)(?:[?#][^"]*)?"/g)].map(m => m[1])
    .concat([...html.matchAll(/\ssrcset="([^"]*)"/g)].flatMap(m => m[1].split(",").map(c => c.trim().split(/\s+/)[0])));
  for (const address of used) {
    if (!address.startsWith(SITE)) continue;
    const rel = decodeURIComponent(address.slice(SITE.length));
    if (!fs.existsSync(path.join(OUT, rel.endsWith("/") || rel === "" ? rel + "index.html" : rel))) missing.add(address);
  }
}
for (const a of apartments) for (const src of [a.photo, ...(a.photos || []).map(ph => ph.src)]) {
  if (src && src.startsWith(SITE) && !fs.existsSync(path.join(OUT, src.slice(SITE.length)))) missing.add(src);
}
if (missing.size) throw new Error(`missing in the copy: ${[...missing].join(", ")}`);

const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
walk(OUT);
const kb = Math.round(files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1024);
console.log(`Static copy of the Levanto pages for ${BASE}: ${files.length} files, ${kb} KB, in ${path.relative(process.cwd(), OUT) || "."}${APP ? `; host app at ${APP}` : "; no host app linked"}`);
