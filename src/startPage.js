/**
 * The pages of the town site as the server sends them: the start page for guests (public/levanto.html) and the page
 * for hosts (public/levanto-hosts.html). The texts of the visitor's language are written into the HTML before it
 * leaves, so the page reads right before any script runs: no flash of English, and search engines and link
 * previews see each language under its own address (/?lang=it, /for-hosts?lang=fr, ...). public/levanto.js does the
 * same replacement in the browser when the visitor switches language on the start page; the page for hosts has no
 * script, its language links load the page again.
 * The apartments are in the page as well when it leaves: as cards, and as data for the script. Each has an address of
 * its own (/apartments/12-its-name?lang=fr): the start page with that apartment open, and with its name, its text
 * and its picture in the head, so that a link passed on shows the apartment and not just the site.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { PAGE_LANGS } from "./listing.js";

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
/** The two pages: the file, the address on the server, and the keys of the title and the description. */
export const PAGES = {
  start: { file: "levanto.html", path: "/", title: "title", desc: "meta_desc" },
  hosts: { file: "levanto-hosts.html", path: "/for-hosts", title: "hp_title", desc: "hp_desc" },
};
const TEXTS = path.join(pub, "levanto-i18n.js"), CARDS = path.join(pub, "levanto-cards.js");
const LOCALE = { it: "it_IT", en: "en_GB", fr: "fr_FR" };
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The dictionary, read from the file the browser loads too. */
export function readTexts(file = TEXTS) {
  const box = {};
  vm.runInNewContext(fs.readFileSync(file, "utf8"), box, { filename: file });
  return box.LEVANTO_I18N;
}
/** What writes an apartment as HTML, read from the file the browser loads too. */
export function readCards(file = CARDS) {
  const box = {};
  vm.runInNewContext(fs.readFileSync(file, "utf8"), box, { filename: file });
  return box.LEVANTO_CARDS;
}

/** The number in the last part of an apartment's address ("12-villa-mesco"), or 0. The name is for the reader: only the number counts. */
export const aptNumber = part => { const m = /^([1-9]\d{0,8})(?:-|$)/.exec(String(part)); return m ? +m[1] : 0; };

/**
 * The picture a link preview shows for an apartment: a copy of its first photo in the shape previews want (1200 x 630,
 * JPEG, which every service reads) where there is one in img/levanto/share, else the photo as it is.
 */
export function shareImage(photo) {
  const own = /^\/img\/levanto\/apts\/([\w-]+)\.webp$/.exec(photo || "");
  if (own && fs.existsSync(path.join(pub, "img", "levanto", "share", own[1] + ".jpg"))) return { src: `/img/levanto/share/${own[1]}.jpg`, width: 1200, height: 630 };
  return photo ? { src: photo } : null;
}

/**
 * The language to send, chosen the way the page's script chooses it: ?lang= when it names one of ours, else the
 * language the visitor chose here before (`saved`, from the cookie the script sets), else the first of the browser's
 * languages that we have, else English.
 */
export function pageLang(query, acceptLanguage, saved) {
  // ?lang[toString]=x arrives as an object, and String() of that throws: only a plain string can name a language
  const q = typeof query === "string" ? query.toLowerCase() : "";
  if (PAGE_LANGS.includes(q)) return q;
  if (PAGE_LANGS.includes(saved)) return saved;
  const wanted = String(acceptLanguage ?? "").split(",").map((part, i) => {
    const [tag, ...params] = part.split(";");
    const weight = params.map(p => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(p)).find(Boolean);
    return { code: tag.trim().slice(0, 2).toLowerCase(), q: weight ? Number(weight[1]) : 1, i };
  }).filter(w => w.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  return wanted.find(w => PAGE_LANGS.includes(w.code))?.code || "en";
}

/**
 * A page (`page`: "start" or "hosts") with the texts of one language written in, and the head completed with what
 * needs the site's address. `address(l)` is the address of the page in language l and `home` the address without a
 * language (x-default); the static copy (scripts/build-pages.js) has a folder per language instead of the server's
 * ?lang=xx.
 * `apt` (start page only): an apartment as the page gets it (publicApartment in src/listing.js), with `cards` from
 * readCards(): the head is then about that apartment; `address` and `home` are those of its own address.
 */
export function renderStartPage(html, texts, lang, baseUrl, { address: addressOf, home, page = "start", apt = null, cards = null } = {}) {
  const P = PAGES[page] || PAGES.start;
  const t = key => (texts[lang] || {})[key] ?? texts.en[key];
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const C = apt && cards ? cardsFor(cards, texts, lang) : null, own = C && C.headOf(apt), pathOf = C ? `/apartments/${C.slug(apt)}` : P.path;
  const address = addressOf || (l => `${base}${pathOf}?lang=${l}`);
  const title = own ? own.title : t(P.title), desc = own ? own.desc : t(P.desc);
  const picture = (own && shareImage(own.photo)) || { src: "/img/levanto/share.jpg", width: 1200, height: 630 }, pictureAlt = own && own.photo ? own.alt : t("hero_alt");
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
    ...PAGE_LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${esc(address(l))}">`),
    `<link rel="alternate" hreflang="x-default" href="${esc(home ?? base + pathOf)}">`,
    `<meta property="og:url" content="${esc(address(lang))}">`,
    `<meta property="og:locale" content="${LOCALE[lang] || LOCALE.en}">`,
    `<meta property="og:image" content="${esc(base + picture.src)}">` + (picture.width ? `<meta property="og:image:width" content="${picture.width}"><meta property="og:image:height" content="${picture.height}">` : ""),
    `<meta property="og:image:alt" content="${esc(pictureAlt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
  // the language switch is a row of links (/?lang=xx), so it also works before or without the script: mark the current one
  out = out.replace(new RegExp(`(<a\\b[^>]*\\sdata-lang="${lang}"[^>]*)>`), (_, open) => `${open} aria-current="true">`);
  // at an apartment's address they lead to the same apartment in the other language
  if (own) out = out.replace(/(<a\b[^>]*\shref=")\/(\?lang=[a-z]{2}"[^>]*\sdata-lang=")/g, (_, start, rest) => start + pathOf + rest);
  // the privacy notice opens in the same language, and so does the other page of the site (links marked data-lang-link)
  out = out.replaceAll('href="/legal/privacy-guest.html"', `href="/legal/privacy-guest.html?lang=${lang}"`);
  out = out.replace(/<a\b[^>]*\sdata-lang-link\b[^>]*>/g, tag => tag.replace(/(\shref=")([^"#?]*)(#[^"]*)?"/, (_, start, to, hash = "") => `${start}${to}?lang=${lang}${hash}"`));
  return out
    .replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, tag => setAttr(tag, "content", desc))
    .replace(/<meta property="og:title"[^>]*>/, tag => setAttr(tag, "content", title))
    .replace(/<meta property="og:description"[^>]*>/, tag => setAttr(tag, "content", desc))
    .replace("</head>", () => head + "\n</head>");
}

const cardsFor = (cards, texts, lang, sampleRequests = false) => cards({ texts, lang: () => lang, sampleRequests: () => sampleRequests, href: a => `/apartments/${cards.slug(a)}?lang=${lang}` });
/** Data inside a page: "<" is written as its number, so that nothing in it can end the element or begin a comment. */
const inPage = data => JSON.stringify(data).replace(/</g, "\\u003c");

/**
 * Puts the apartments into a rendered start page: the cards in the place of the loading placeholders, the list as data
 * for the script, and `apt`, if given, opened in the dialog. `list` is the answer of /api/public/apartments; `data` is
 * the list for the script where its addresses differ (the static copy). An apartment that cannot be written is left
 * out and noted in the log; the others and the data go out all the same.
 */
export function putApartments(page, cards, texts, lang, list, { apt = null, data = list } = {}) {
  const C = cardsFor(cards, texts, lang, list.sample_requests);
  const failed = (a, e) => console.error("start page, apartment", a.id, e);
  let out = page.replace(/<div class="apts" id="apts"><!--apts-->[\s\S]*?<!--\/apts--><\/div>/, () => `<div class="apts" id="apts" data-lang="${lang}">${C.cardsOf(list.apartments, failed)}</div>`), open = "";
  if (apt) try { open = C.details(apt); } catch (e) { failed(apt, e); }
  if (open) {
    out = out.replace(/<dialog class="req" id="req"/, tag => `${tag} open data-served`)
      .replace('<div class="req-apt" id="reqApt"></div>', () => `<div class="req-apt" id="reqApt">${open}</div>`);
  }
  return out.replace(/<script src="[^"]*levanto-i18n\.js"><\/script>/, tag => `<script type="application/json" id="aptsData">${inPage(data)}</script>\n${tag}`);
}

let cache = { stamp: "" };
/**
 * A rendered page for one language. The texts are written in once per language, and again when one of the files changes;
 * the apartments (`list`, see putApartments) every time, as a host may have changed them since. `apt`: the one whose
 * address was asked for.
 */
export function sitePage(page, lang, baseUrl, { list = null, apt = null } = {}) {
  const files = [...Object.values(PAGES).map(p => path.join(pub, p.file)), TEXTS, CARDS];
  const stamp = files.map(f => fs.statSync(f).mtimeMs).join("|") + "|" + baseUrl;
  if (cache.stamp !== stamp) cache = { stamp, html: {}, texts: readTexts(), cards: readCards(), pages: {} };
  cache.html[page] ??= fs.readFileSync(path.join(pub, PAGES[page].file), "utf8");
  // the page itself never depends on what a host has written: where an apartment's head cannot be written it has the
  // general one, and without the cards its script fetches the list
  let out;
  if (apt) try { out = renderStartPage(cache.html[page], cache.texts, lang, baseUrl, { page, apt, cards: cache.cards }); } catch (e) { console.error("start page, head:", apt.id, e); }
  out ??= (cache.pages[page + ":" + lang] ??= renderStartPage(cache.html[page], cache.texts, lang, baseUrl, { page }));
  if (!list) return out;
  try { return putApartments(out, cache.cards, cache.texts, lang, list, { apt }); } catch (e) { console.error("start page, cards:", e); return out; }
}
export const startPage = (lang, baseUrl) => sitePage("start", lang, baseUrl);
