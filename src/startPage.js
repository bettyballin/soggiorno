/**
 * The pages of the town site as the server sends them: the start page for guests (public/levanto.html) and the page
 * for hosts (public/levanto-hosts.html). The texts of the visitor's language are written into the HTML before it
 * leaves, so the page reads right before any script runs: no flash of English, and search engines and link
 * previews see each language under its own address (/?lang=it, /for-hosts?lang=de, ...). public/levanto.js does the
 * same replacement in the browser when the visitor switches language on the start page; the page for hosts has no
 * script, its language links load the page again.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { LANGS } from "./listing.js";

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
/** The two pages: the file, the address on the server, and the keys of the title and the description. */
export const PAGES = {
  start: { file: "levanto.html", path: "/", title: "title", desc: "meta_desc" },
  hosts: { file: "levanto-hosts.html", path: "/for-hosts", title: "hp_title", desc: "hp_desc" },
};
const TEXTS = path.join(pub, "levanto-i18n.js");
const LOCALE = { it: "it_IT", en: "en_GB", de: "de_DE", fr: "fr_FR" };
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The dictionary, read from the file the browser loads too. */
export function readTexts(file = TEXTS) {
  const box = {};
  vm.runInNewContext(fs.readFileSync(file, "utf8"), box, { filename: file });
  return box.LEVANTO_I18N;
}

/**
 * The language to send, chosen the way the page's script chooses it: ?lang= when it names one of ours, else the
 * language the visitor chose here before (`saved`, from the cookie the script sets), else the first of the browser's
 * languages that we have, else English.
 */
export function pageLang(query, acceptLanguage, saved) {
  // ?lang[toString]=x arrives as an object, and String() of that throws: only a plain string can name a language
  const q = typeof query === "string" ? query.toLowerCase() : "";
  if (LANGS.includes(q)) return q;
  if (LANGS.includes(saved)) return saved;
  const wanted = String(acceptLanguage ?? "").split(",").map((part, i) => {
    const [tag, ...params] = part.split(";");
    const weight = params.map(p => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(p)).find(Boolean);
    return { code: tag.trim().slice(0, 2).toLowerCase(), q: weight ? Number(weight[1]) : 1, i };
  }).filter(w => w.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  return wanted.find(w => LANGS.includes(w.code))?.code || "en";
}

/**
 * A page (`page`: "start" or "hosts") with the texts of one language written in, and the head completed with what
 * needs the site's address. `address(l)` is the address of the page in language l and `home` the address without a
 * language (x-default); the static copy (scripts/build-pages.js) has a folder per language instead of the server's
 * ?lang=xx.
 */
export function renderStartPage(html, texts, lang, baseUrl, { address: addressOf, home, page = "start" } = {}) {
  const P = PAGES[page] || PAGES.start;
  const t = key => (texts[lang] || {})[key] ?? texts.en[key];
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const address = addressOf || (l => `${base}${P.path}?lang=${l}`);
  const setAttr = (tag, attr, value) => tag.replace(new RegExp(`(\\s${attr}=")[^"]*"`), (_, start) => `${start}${esc(value)}"`);

  // elements marked data-i18n hold text only (test/levanto.test.js checks that), so the text ends at the next tag
  let out = html.replace(/(<[a-z0-9]+\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>)[^<]*/g, (all, open, key) => (t(key) === undefined ? all : open + esc(t(key))));
  // attributes named in data-i18n-attr="alt:key;aria-label:key"
  out = out.replace(/<[^>]*\sdata-i18n-attr="([^"]+)"[^>]*>/g, (tag, pairs) => {
    for (const pair of pairs.split(";")) {
      const [attr, key] = pair.split(":").map(s => s.trim());
      if (attr && t(key) !== undefined) tag = setAttr(tag, attr, t(key));
    }
    return tag;
  });

  const head = [
    `<link rel="canonical" href="${esc(address(lang))}">`,
    ...LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${esc(address(l))}">`),
    `<link rel="alternate" hreflang="x-default" href="${esc(home ?? base + P.path)}">`,
    `<meta property="og:url" content="${esc(address(lang))}">`,
    `<meta property="og:locale" content="${LOCALE[lang] || LOCALE.en}">`,
    `<meta property="og:image" content="${esc(base)}/img/levanto/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(t("hero_alt"))}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
  // the language switch is a row of links (/?lang=xx), so it also works before or without the script: mark the current one
  out = out.replace(new RegExp(`(<a\\b[^>]*\\sdata-lang="${lang}"[^>]*)>`), (_, open) => `${open} aria-current="true">`);
  // the privacy notice opens in the same language, and so does the other page of the site (links marked data-lang-link)
  out = out.replaceAll('href="/legal/privacy-guest.html"', `href="/legal/privacy-guest.html?lang=${lang}"`);
  out = out.replace(/<a\b[^>]*\sdata-lang-link\b[^>]*>/g, tag => tag.replace(/(\shref=")([^"#?]*)(#[^"]*)?"/, (_, start, to, hash = "") => `${start}${to}?lang=${lang}${hash}"`));
  return out
    .replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(t(P.title))}</title>`)
    .replace(/<meta name="description"[^>]*>/, tag => setAttr(tag, "content", t(P.desc)))
    .replace(/<meta property="og:title"[^>]*>/, tag => setAttr(tag, "content", t(P.title)))
    .replace(/<meta property="og:description"[^>]*>/, tag => setAttr(tag, "content", t(P.desc)))
    .replace("</head>", () => head + "\n</head>");
}

let cache = { stamp: "" };
/** A rendered page for one language. Rendered once per language and again when one of the files changes. */
export function sitePage(page, lang, baseUrl) {
  const files = [...Object.values(PAGES).map(p => path.join(pub, p.file)), TEXTS];
  const stamp = files.map(f => fs.statSync(f).mtimeMs).join("|") + "|" + baseUrl;
  if (cache.stamp !== stamp) cache = { stamp, html: {}, texts: readTexts(), pages: {} };
  cache.html[page] ??= fs.readFileSync(path.join(pub, PAGES[page].file), "utf8");
  return (cache.pages[page + ":" + lang] ??= renderStartPage(cache.html[page], cache.texts, lang, baseUrl, { page }));
}
export const startPage = (lang, baseUrl) => sitePage("start", lang, baseUrl);
