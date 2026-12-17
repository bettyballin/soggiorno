/* Levanto start page, for guests: language switch, the apartments from /api/public/apartments with their photos,
   the booking form, and the dialog with the details of one apartment. An apartment with a booking page of its
   hosts (booking_url) is booked there: the page only asks for dates and guests and opens that page with them.
   An apartment without one, or one its host switched to requests in the dashboard, takes a booking request, sent
   to its host and checked against the apartment's own calendar. Plain browser script: no framework, no build step.
   The texts live in levanto-i18n.js. The server writes those of the visitor's language into the page before it
   sends it (src/startPage.js); levanto.html itself carries the English ones as the fallback.
   The static copy of the page (scripts/build-pages.js, e.g. on GitHub Pages) has no server behind it. It marks <html>
   with data-static="<the site's own path>": the apartments then come from apartments.json, each language is a page of
   its own (it/, en/, de/, fr/), and the site's own address (marked data-static-root) sends visitors on to theirs. */
(() => {
  "use strict";
  const T = window.LEVANTO_I18N || { en: {} };
  const LANGS = ["it", "en", "de", "fr"];
  const LOCALE = { it: "it-IT", en: "en-GB", de: "de-DE", fr: "fr-FR" };
  const MAX_NIGHTS = 90, MAX_AHEAD_DAYS = 730; // the server applies the same limits (src/listing.js)
  /** The longest stay a request can cover: a place with a shortest stay (let by the month) takes requests for a year. */
  const mostNights = a => (a && a.min_nights >= 30 ? 365 : MAX_NIGHTS);
  const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z]{2,}$/i;
  const SITE = document.documentElement.dataset.static ?? null; // the static copy's own path, e.g. "/soggiorno/"; null on the server
  const BOOK_LOCALE = { it: "it_IT", en: "en_GB", de: "de_DE", fr: "fr_FR" }; // the booking page wants the full name, or it picks a language itself
  const calm = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  /**
   * apts: null while loading, then the list. sampleRequests: whether a request to a sample apartment is passed on.
   * open: the apartment shown in the dialog; openSeq counts openings and closings, so that an answer that arrives
   * late knows whether its dialog is still the one on screen. keep: what the visitor typed (dates, guests, name),
   * shared by the booking form, the dialog and the next apartment; drafts: the message written to each apartment.
   * flash: a note above the list.
   */
  const state = { lang: "en", apts: null, failed: false, loading: false, sampleRequests: false, asking: 0, open: null, openSeq: 0, opener: null, keep: {}, drafts: {}, taken: {}, sent: null, busy: false, flash: null };

  /* ---------- language ---------- */
  const t = (key, vars) => {
    const s = (T[state.lang] && T[state.lang][key]) ?? T.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
  };
  /** "1 night" / "3 nights": the dictionary holds key_one and key_other. */
  const tn = (key, n, vars) => t(`${key}_${n === 1 ? "one" : "other"}`, { n, ...vars });
  const money = (n, digits) => new Intl.NumberFormat(LOCALE[state.lang], { style: "currency", currency: "EUR", minimumFractionDigits: digits ?? (Number.isInteger(n) ? 0 : 2), maximumFractionDigits: digits ?? (Number.isInteger(n) ? 0 : 2) }).format(n);
  const longDate = iso => new Date(iso + "T12:00:00").toLocaleDateString(LOCALE[state.lang], { day: "numeric", month: "long", year: "numeric" });

  /** The language chosen on an earlier visit: from the browser's storage (the host app uses the same key) or from the cookie. */
  function savedLang() {
    try { const s = localStorage.getItem("sg_lang"); if (LANGS.includes(s)) return s; } catch { /* storage blocked: try the cookie */ }
    const c = /(?:^|;\s*)sg_lang=([a-z]{2})(?:;|$)/.exec(document.cookie || "");
    return c && LANGS.includes(c[1]) ? c[1] : null;
  }
  /** Keeps the language for the next visit. The cookie is for the server, which then sends the page in that language straight away. */
  function rememberLang(l) {
    try { localStorage.setItem("sg_lang", l); } catch { /* fine without: the address carries the language */ }
    if (SITE !== null) return; // no server to read a cookie
    try { document.cookie = `sg_lang=${l}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* fine without */ }
  }
  /** The first of the browser's languages that the page has, or null. */
  function browserLang() {
    for (const l of navigator.languages || [navigator.language || ""]) { const c = String(l).slice(0, 2).toLowerCase(); if (LANGS.includes(c)) return c; }
    return null;
  }
  /**
   * Same order as pageLang() on the server: the address, the earlier choice, the browser's languages, English.
   * In the static copy a language page is in its language; the site's own address answers null when it sends the
   * visitor on to the page of their language.
   */
  function firstLang() {
    if (SITE !== null) {
      const page = document.documentElement.lang;
      if (!document.documentElement.hasAttribute("data-static-root")) { rememberLang(page); return page; }
      const wanted = savedLang() || browserLang() || "en";
      if (wanted === page) return page;
      location.replace(SITE + wanted + "/" + location.hash);
      return null;
    }
    const q = new URLSearchParams(location.search).get("lang");
    if (LANGS.includes(q)) { rememberLang(q); return q; } // a language in the address also holds for the logo link and the other pages
    const s = savedLang();
    if (s) { rememberLang(s); return s; }
    return browserLang() || "en";
  }
  /** Writes the texts of the current language into the page. On the first run nothing is replaced when the server has already sent this language. */
  function applyLang(first) {
    if (!(first && document.documentElement.lang === state.lang)) {
      document.documentElement.lang = state.lang;
      document.title = t("title");
      document.querySelector('meta[name="description"]')?.setAttribute("content", t("meta_desc"));
      document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
      document.querySelectorAll("[data-i18n-attr]").forEach(el => {
        for (const pair of el.dataset.i18nAttr.split(";")) { const [attr, key] = pair.split(":"); if (attr && key) el.setAttribute(attr.trim(), t(key.trim())); }
      });
    }
    document.querySelectorAll("#langs a[data-lang]").forEach(a => { if (a.dataset.lang === state.lang) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    const privacy = (SITE ?? "/") + "legal/privacy-guest.html?lang=" + state.lang;
    $("privacyLink").href = privacy; $("rqPrivacy").href = privacy;
    $("hostsLink").href = SITE !== null ? `${SITE}${state.lang}/for-hosts/` : `/for-hosts?lang=${state.lang}`;
    for (const f of Object.values(FORMS)) { $(f.done).textContent = ""; bookError(f, null); } // the link there names the old language
    renderApts(); renderFlash();
    if (state.open) { renderDialogApt(true); fillGuests(state.open); updateStay(); renderTaken(); bookStay(FORMS.dlg); if (!$("reqDone").hidden) renderDone(); }
  }
  function chooseLang(l) {
    if (!LANGS.includes(l)) return;
    state.lang = l; rememberLang(l);
    const u = new URL(location.href); u.searchParams.set("lang", l); history.replaceState(history.state, "", u);
    $("aptsStatus").textContent = ""; // it was said in the old language; the list itself is rewritten below
    applyLang();
  }

  /* ---------- apartments ---------- */
  /** The description in the page's language, else in the first language the host wrote; `lang` names that other language. */
  const descOf = a => {
    const d = a.desc || {};
    for (const l of [state.lang, "en", "it", "de", "fr"]) if (d[l]) return { text: d[l], lang: l === state.lang ? "" : l };
    return { text: "", lang: "" };
  };
  const descHtml = a => { const d = descOf(a); return d.text ? `<p class="desc"${d.lang ? ` lang="${d.lang}"` : ""}>${esc(d.text)}</p>` : ""; };
  const areaOf = a => (a.area ? t("area_" + a.area) : "");
  /** Where it is, for the label on the photo: the town next door by name (unless the place is named after it), else the part of Levanto. */
  const placeOf = a => (a.town ? (a.name.toLowerCase().includes(a.town.toLowerCase()) ? "" : a.town) : areaOf(a));
  /** Booked on the hosts' own booking page: the address comes from the server (src/listing.js). */
  const bookable = a => !!a && typeof a.booking_url === "string" && a.booking_url.startsWith("https://");
  /** Asked for on the hosts' own contact page (their flat let by the month): the address comes from the server too. */
  const contactable = a => !!a && !bookable(a) && typeof a.contact_url === "string" && a.contact_url.startsWith("https://");
  /** Without either an apartment takes requests here; a sample one only where the server passes them on (a local installation, see cfg.demoRequests). */
  const canAsk = a => !bookable(a) && !contactable(a) && (!a.sample || state.sampleRequests);
  /** What the booking band offers: an apartment with a booking page, or one that takes requests here. */
  const pickable = a => bookable(a) || canAsk(a);
  /** A sample that is only a preview: nothing can be booked or asked. With a booking or contact page it is the hosts' real offer. */
  const preview = a => !!a.sample && !bookable(a) && !contactable(a);
  /** What the button of a card and the dialog lead to: "book" | "contact" | "ask" | "" (details only). */
  const wayOf = a => (bookable(a) ? "book" : contactable(a) ? "contact" : canAsk(a) ? "ask" : "");
  const facts = a => [
    a.sleeps ? ["users", tn("sleeps", a.sleeps)] : null,
    a.bedrooms != null ? ["bed", a.bedrooms === 0 ? t("studio") : tn("bedrooms", a.bedrooms)] : null,
    a.bathrooms ? ["bath", tn("bathrooms", a.bathrooms)] : null,
    a.sqm ? ["area", `${a.sqm} m²`] : null,
    a.min_nights ? ["cal", t("min_nights", { n: a.min_nights })] : null,
  ].filter(Boolean);
  const dists = a => [
    a.beach_min != null ? ["beach", a.beach_min === 0 ? t("beach_0") : t("beach_min", { n: a.beach_min })] : null,
    a.station_min != null ? ["train", a.station_min === 0 ? t("station_0") : t("station_min", { n: a.station_min })] : null,
  ].filter(Boolean);
  const li = list => list.map(([i, txt]) => `<li>${icon(i)}${esc(txt)}</li>`).join("");
  /**
   * The card shows figures beside their symbols ("4", "2", "1 min") instead of sentences: the words stay for screen
   * readers and appear on hover. Each feature is a symbol of its own (the dialog names them in full).
   */
  const FEATURE_ICON = {"sea_view": "f-sea", "pool": "f-pool", "balcony": "f-balcony", "terrace": "f-terrace", "garden": "f-garden", "wifi": "f-wifi", "ac": "f-ac", "washer": "f-washer", "dishwasher": "f-dish", "parking": "f-parking", "lift": "f-lift", "bike_storage": "bike", "board_storage": "board", "family": "f-family", "pets": "f-pets"};
  const featIcon = f => icon(FEATURE_ICON[f] || "check");
  const near = (min, zero, words) => (min === 0 ? [t(zero), t(zero)] : [t("min_n", { n: min }), t(words, { n: min })]);
  const specs = a => [
    a.sleeps ? ["users", String(a.sleeps), tn("sleeps", a.sleeps)] : null,
    a.bedrooms != null ? ["bed", ...(a.bedrooms === 0 ? [t("studio"), t("studio")] : [String(a.bedrooms), tn("bedrooms", a.bedrooms)])] : null,
    a.bathrooms ? ["bath", String(a.bathrooms), tn("bathrooms", a.bathrooms)] : null,
    a.sqm ? ["area", `${a.sqm} m²`, `${a.sqm} m²`] : null,
    a.beach_min != null ? ["beach", ...near(a.beach_min, "beach_0", "beach_min")] : null,
    a.station_min != null ? ["train", ...near(a.station_min, "station_0", "station_min")] : null,
    a.min_nights ? ["cal", `${a.min_nights}+`, t("min_nights", { n: a.min_nights })] : null,
  ].filter(Boolean);
  const spec = ([i, short, words]) => (short === words ? `<li>${icon(i)}<span>${esc(short)}</span></li>`
    : `<li data-tip="${esc(words)}">${icon(i)}<span aria-hidden="true">${esc(short)}</span><span class="sr-only">${esc(words)}</span></li>`);
  const amenities = feats => `<ul class="amen" aria-label="${esc(t("d_features"))}">${feats.map(f => `<li data-tip="${esc(t("f_" + f))}">${featIcon(f)}<span class="sr-only">${esc(t("f_" + f))}</span></li>`).join("")}</ul>`;
  const price = a => (a.price_from ? `<span class="price">${esc(t("price_from")).replace("{price}", `<b>${esc(money(a.price_from))}</b>`)}</span>` : "");
  const tags = a => `<span class="tags">${placeOf(a) ? `<span class="chip on-photo">${icon("pin", "sm")}${esc(placeOf(a))}</span>` : ""}${a.min_nights ? `<span class="chip on-photo">${icon("cal", "sm")}${esc(t("min_nights", { n: a.min_nights }))}</span>` : ""}${preview(a) ? `<span class="chip sample">${esc(t("example"))}</span>` : ""}</span>`;
  const codes = a => [a.cin ? `<b>CIN</b> <span>${esc(a.cin)}</span>` : "", a.cir ? `<b>CITRA</b> <span>${esc(a.cir)}</span>` : ""].filter(Boolean).join("<br>");

  /* ---------- photos: a strip per apartment that moves photo by photo (swipe, the arrows, the arrow keys) ---------- */
  const shots = a => (Array.isArray(a.photos) && a.photos.length ? a.photos.filter(p => p && typeof p.src === "string" && p.src) : a.photo ? [{ src: a.photo }] : []);
  const shotAlt = (a, p) => (p.kind && T.en["pk_" + p.kind] ? t("ph_alt", { name: a.name, kind: t("pk_" + p.kind) }) : t("photo_alt", { name: a.name }));
  /**
   * The photos with their arrows and count. On a card they are for mouse and touch only, like the card's picture
   * always was: keyboard and screen reader get the same photos in the dialog, where each has its text, the arrows
   * are buttons with names and the strip takes the arrow keys.
   */
  function photos(a, inDialog) {
    const list = shots(a), n = list.length;
    if (!n) return inDialog ? `<div class="ph">${icon("home")}</div>` : `<div class="ph" data-open="${a.id}" aria-hidden="true"><span class="none">${icon("home")}</span></div>`;
    // only the first photo has its address from the start: a browser fetches "lazy" pictures far to the side of the
    // one on screen, which would be all eight of every card; warm() gives the others theirs when they are near
    const imgs = list.map((p, i) => `<img ${i ? "data-src" : "src"}="${esc(p.src)}" alt="${inDialog ? esc(shotAlt(a, p)) : ""}"${i || inDialog ? "" : ' loading="lazy"'} width="1200" height="800">`).join("");
    const arrow = (dir, name) => `<button type="button" class="shot-nav ${dir < 0 ? "prev" : "next"}" data-shot="${dir}"${dir < 0 ? ' aria-disabled="true"' : ""}${inDialog ? ` aria-label="${esc(name)}"` : ' tabindex="-1" aria-hidden="true"'}>${dir < 0 ? icon("chev-l") : icon("chev-r")}</button>`;
    const more = n > 1 ? `${arrow(-1, t("ph_prev"))}${arrow(1, t("ph_next"))}<span class="shot-count" aria-hidden="true">1 / ${n}</span>${inDialog ? '<span class="sr-only" role="status"></span>' : ""}` : "";
    return (inDialog
      ? `<div class="ph shots"${n > 1 ? ` tabindex="0" role="group" aria-label="${esc(t("ph_all", { name: a.name }))}"` : ""}>${imgs}</div>`
      : `<div class="ph shots" data-open="${a.id}" tabindex="-1" aria-hidden="true">${imgs}</div>`) + more;
  }
  const stripOf = el => (el && el.closest(".phw") ? el.closest(".phw").querySelector(".shots") : null);
  const shotAt = strip => Math.round(strip.scrollLeft / (strip.clientWidth || 1));
  /** Where a strip is heading: while it still glides to a photo, the next press of an arrow counts from that photo. */
  const going = new WeakMap();
  const shotAim = strip => (going.has(strip) ? going.get(strip).to : shotAt(strip));
  /** Fetches the photo at i and its neighbours (one back, two ahead), so that the next ones are there before they are shown. */
  function warm(strip, i) { [...strip.children].slice(Math.max(i - 1, 0), i + 3).forEach(im => { if (im.dataset.src) { im.src = im.dataset.src; delete im.dataset.src; } }); }
  function showShot(strip, i, atOnce) {
    i = Math.min(Math.max(i, 0), strip.children.length - 1);
    warm(strip, i);
    if (going.has(strip)) clearTimeout(going.get(strip).timer);
    going.set(strip, { to: i, timer: setTimeout(() => going.delete(strip), 700) });
    strip.scrollTo({ left: i * strip.clientWidth, behavior: atOnce || calm.matches ? "auto" : "smooth" });
  }
  /** After a strip has moved: the count, the arrows and, in the dialog, the line that is read out. */
  function shotMoved(strip) {
    const i = shotAt(strip), n = strip.children.length, box = strip.parentElement;
    if (strip.dataset.at === String(i) || i < 0 || i >= n) return;
    strip.dataset.at = String(i);
    warm(strip, i);
    const count = box.querySelector(".shot-count"); if (count) count.textContent = `${i + 1} / ${n}`;
    box.querySelectorAll(".shot-nav").forEach(b => { if (+b.dataset.shot < 0 ? i === 0 : i === n - 1) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled"); });
    // read out where the strip arrives, not every photo a jump passes on the way
    const said = box.querySelector('[role="status"]'), g = going.get(strip);
    if (said && (!g || g.to === i)) said.textContent = `${t("ph_of", { i: i + 1, n })}. ${strip.children[i].alt}`;
  }
  function onArrow(e) {
    const b = e.target.closest(".shot-nav"); if (!b) return false;
    const strip = stripOf(b);
    if (strip && b.getAttribute("aria-disabled") !== "true") showShot(strip, shotAim(strip) + +b.dataset.shot);
    return true;
  }

  function card(a) {
    const feats = a.features || [];
    // The photos open the dialog for the mouse only; keyboard and screen reader use the button below, which is
    // described by the apartment's name. The labels on the photo stay outside the hidden strip.
    // The description is left to the dialog; the CIN stays on the card, as every advert must show it.
    const way = wayOf(a), label = way === "book" ? t("details_book") : way === "contact" ? t("details_contact") : way === "ask" ? t("details_btn") : t("details_only");
    return `<article class="apt-card" id="apt-${a.id}">
      <div class="phw">${photos(a, false)}${tags(a)}</div>
      <div class="b">
        <div class="head"><h3 id="apt-${a.id}-n">${esc(a.name)}</h3>${price(a)}</div>
        ${(sp => `<ul class="specs${sp.length <= 4 ? " short" : ""}">${sp.map(spec).join("")}</ul>`)(specs(a))}
        ${feats.length ? amenities(feats) : ""}
        <div class="foot"><span class="code">${codes(a)}</span><button type="button" class="btn" data-open="${a.id}" aria-describedby="apt-${a.id}-n">${esc(label)}${icon("next")}</button></div>
      </div>
    </article>`;
  }
  function renderApts() {
    const box = $("apts"), note = $("aptsNote");
    box.setAttribute("aria-busy", String(state.loading));
    if (state.failed) {
      note.hidden = true;
      box.innerHTML = `<div class="apts-msg"><p>${esc(t("apts_error"))}</p><button type="button" class="btn ghost" id="aptsRetry">${esc(t("apts_retry"))}</button></div>`;
      $("aptsRetry").onclick = retry;
      return;
    }
    if (!state.apts) return; // still loading: the placeholders from the HTML stay
    box.innerHTML = state.apts.length
      ? state.apts.map(card).join("")
      : `<div class="apts-msg"><span class="ico">${icon("home", "lg")}</span><p><b>${esc(t("apts_empty_t"))}</b></p></div>`;
    // the note is about previews that cannot be asked for; where requests to them are passed on, the form says where they go
    const samples = state.apts.filter(a => preview(a) && !canAsk(a)).length, all = samples === state.apts.length;
    note.hidden = !samples;
    note.textContent = samples ? t(all ? "apts_sample_all" : "apts_sample_some") : "";
    // the booking form and the links to it are there once an apartment can be booked or asked for
    const any = state.apts.some(pickable);
    $("book").hidden = !any;
    document.querySelectorAll("[data-book-link]").forEach(el => { el.hidden = !any; });
    fillBand(); howToBook();
  }
  /**
   * The guests' section says where a stay is booked: on the hosts' booking page, as the page is written, or by a
   * request to the host where every apartment takes requests here and none has a booking page (any more).
   */
  function howToBook() {
    const list = (state.apts || []).filter(pickable), ask = list.length > 0 && !list.some(bookable);
    // the key goes on the element as well, so that a change of language writes the same text again
    const put = (id, key, text) => { const el = $(id); if (el) { el.dataset.i18n = key; el.textContent = text; } };
    put("g2T", ask ? "g2_t_ask" : "g2_t", t(ask ? "g2_t_ask" : "g2_t"));
    put("g2P", ask ? "g2_p_ask" : "g2_p", t(ask ? "g2_p_ask" : "g2_p"));
    put("a1P", ask ? "a1_ask" : "a1", t(ask ? "a1_ask" : "a1"));
  }
  async function loadApts() {
    state.loading = true; $("apts").setAttribute("aria-busy", "true");
    try {
      // no-cache: the browser asks the server each time (an unchanged list costs only a 304), so a host who has just saved sees the change
      const r = await fetch(SITE !== null ? SITE + "apartments.json" : "/api/public/apartments", { cache: "no-cache", headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      state.apts = (Array.isArray(d.apartments) ? d.apartments : []).filter(a => a && Number.isInteger(a.id) && typeof a.name === "string");
      state.sampleRequests = d.sample_requests === true; state.failed = false;
    } catch { state.failed = true; }
    state.loading = false;
    renderApts();
    // said once, in a line of its own: the list itself is not a live region, or every card would be read out
    const n = state.apts ? state.apts.length : 0;
    $("aptsStatus").textContent = state.failed ? t("apts_error") : n ? tn("apts_count", n) : t("apts_empty_t");
    syncFromHash();
    // a link to the booking form: the form is there only now, so the browser could not go to it by itself
    if (location.hash === "#book" && !$("book").hidden && !state.jumped) $("book").scrollIntoView();
    state.jumped = true;
  }
  /** "Try again": the message stays, with the button switched off, until the answer is there. */
  async function retry() {
    const b = $("aptsRetry"), focused = document.activeElement === b;
    if (b) b.disabled = true;
    $("aptsStatus").textContent = t("apts_loading");
    await loadApts();
    if (focused) ($("aptsRetry") || $("apts").querySelector(".foot [data-open], a.btn"))?.focus();
  }
  /** A note above the list: a link to an apartment that is gone, or the answer to a request whose dialog is closed by now. */
  function flash(f) { state.flash = f; renderFlash(); }
  function renderFlash() {
    const f = state.flash, box = $("aptsFlash");
    box.hidden = !f; if (!f) { box.textContent = ""; return; }
    if (f.kind === "gone") box.textContent = t("e_apartment");
    else if (f.kind === "sent") box.textContent = `${t("rd_title")}. ${summary(f.sent)} ${t("rd_next", { email: f.sent.email })}`;
    else box.textContent = `${f.apt}: ${errorText(f.code, f.of)}`;
  }

  /* ---------- tourist tax, as the host's rule describes it (mirrors src/tax.js) ---------- */
  const rateOn = (x, iso) => {
    const md = iso.slice(5, 10);
    for (const s of x.seasons || []) {
      if (!s.from || !s.to) continue;
      if (s.from <= s.to ? md >= s.from && md <= s.to : md >= s.from || md <= s.to) return +s.rate || 0;
    }
    return +x.rate || 0;
  };
  function taxText(a) {
    const x = a.tax || {};
    const rates = [x.rate, ...(x.seasons || []).filter(s => s.from && s.to).map(s => s.rate)].map(Number).filter(n => Number.isFinite(n) && n >= 0);
    const max = rates.length ? Math.max(...rates) : 0, min = rates.length ? Math.min(...rates) : 0;
    if (max <= 0) return "";
    const parts = [min === max ? t("tax_rate", { rate: money(max, 2) }) : t("tax_range", { min: money(min, 2), max: money(max, 2) })];
    if (x.max_nights > 0) parts.push(tn("tax_cap", x.max_nights));
    if (x.exempt_under_age > 0) parts.push(t("tax_exempt", { age: x.exempt_under_age }));
    return parts.join(" · ");
  }
  /** The most a stay can cost in tourist tax: every guest pays, nobody is exempt. */
  function taxFor(a, from, nights, pax) {
    const x = a.tax || {}, taxed = x.max_nights > 0 ? Math.min(nights, x.max_nights) : nights;
    let sum = 0;
    for (let i = 0; i < taxed; i++) sum += rateOn(x, addDays(from, i));
    return Math.round(sum * pax * 100) / 100;
  }

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, "0");
  /** Today's date in Levanto, which is what the server compares with; the visitor's own date if the browser cannot tell. */
  const todayIso = () => {
    try { const s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date()); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; } catch { /* older browser */ }
    const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const isIso = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
  const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const nightsBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

  /* ---------- dialog: apartment details on the left; on the right the dates for the booking page, or the request form ---------- */
  const PANELS = ["bookForm", "reqForm", "reqAsk", "reqNo", "reqDone"];
  /** The panel beside an apartment: the dates for the booking page, the hosts' contact page, the request form, or the note that it is a preview. */
  const panelOf = a => ({ book: "bookForm", contact: "reqAsk", ask: "reqForm" })[wayOf(a)] || "reqNo";
  const showPanel = id => { for (const p of PANELS) $(p).hidden = p !== id; };
  /** `stay`: the dialog is written again (another language): the photo on screen stays the one shown. */
  function renderDialogApt(stay) {
    const a = state.open; if (!a) return;
    const feats = a.features || [], tax = taxText(a), ask = canAsk(a), way = wayOf(a);
    const jumpText = way === "book" ? t("nav_book") : way === "contact" ? t("ct_title") : t("rq_title");
    const before = stay ? $("reqApt").querySelector(".shots") : null, at = before ? shotAt(before) : 0;
    const row = (ico, label, value, mono) => `<span>${icon(ico)}${esc(label)}</span><span${mono ? ' class="mono"' : ""}>${esc(value)}</span>`;
    const good = [
      a.checkin ? row("clock", t("d_checkin"), a.checkin) : "", a.checkout ? row("clock", t("d_checkout"), a.checkout) : "",
      tax ? row("tax", t("d_tax"), tax) : "", a.cin ? row("shield", "CIN", a.cin, true) : "", a.cir ? row("shield", "CITRA", a.cir, true) : "",
    ].join("");
    $("reqApt").innerHTML = `
      <div class="phw">${photos(a, true)}${tags(a)}</div>
      <div class="b">
        <div class="head"><h2 id="reqName">${esc(a.name)}</h2>${price(a)}</div>
        <ul class="facts">${li(facts(a))}${li(dists(a))}</ul>
        ${way ? `<button type="button" class="btn jump" id="reqJump">${esc(jumpText)}${icon("next")}</button>` : ""}
        ${descHtml(a)}
        ${feats.length ? `<div><h3>${esc(t("d_features"))}</h3><ul class="chips">${feats.map(f => `<li class="chip">${featIcon(f)}${esc(t("f_" + f))}</li>`).join("")}</ul></div>` : ""}
        ${good ? `<div><h3>${esc(t("d_good"))}</h3><div class="kv">${good}</div></div>` : ""}
      </div>`;
    $("reqSample").hidden = !(a.sample && ask);
    // the hosts' contact page: what the visitor asks for there, and the link itself
    $("ctText").textContent = way === "contact" ? [a.min_nights ? t("ct_min", { n: a.min_nights }) : "", t("ct_p")].filter(Boolean).join(" ") : "";
    if (way === "contact") $("ctGo").href = a.contact_url; else $("ctGo").removeAttribute("href");
    const jump = $("reqJump");
    if (jump) jump.onclick = () => { const p = PANELS.map($).find(el => !el.hidden); if (p) p.scrollIntoView({ block: "start" }); };
    const strip = $("reqApt").querySelector(".shots");
    if (strip) { if (at) { showShot(strip, at, true); shotMoved(strip); } else warm(strip, 0); }
  }
  function fillGuests(a) {
    const k = state.keep, sel = $("rqPax"), max = a.sleeps || 16, cur = Math.min(+sel.value || k.pax || (+k.adults || 0) + (+k.children || 0) || Math.min(2, max), max);
    sel.innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}"${i + 1 === cur ? " selected" : ""}>${esc(tn("guests", i + 1))}</option>`).join("");
  }
  function updateStay() {
    const a = state.open, from = $("rqFrom").value, to = $("rqTo").value, box = $("rqStay");
    if (isIso(from)) $("rqTo").min = addDays(from, 1);
    if (!a || !isIso(from) || !isIso(to) || to <= from) { box.hidden = true; return; }
    const n = nightsBetween(from, to), pax = +$("rqPax").value || 1, tax = taxFor(a, from, n, pax);
    box.hidden = false;
    box.innerHTML = `<b>${esc(tn("nights", n))} · ${esc(tn("guests", pax))}</b>${tax > 0 ? `<span>${esc(t("stay_tax", { amount: money(tax, 2) }))}</span>` : ""}`;
  }

  /* ---------- taken dates (request form): the nights that are no longer free. Dates only, nothing about who ---------- */
  const TAKEN_SHOWN = 6, TAKEN_FRESH_MS = 60e3, TAKEN_WAIT_MS = 8e3, ASK_SIGN_MS = 400;
  /** The apartment's taken ranges [from, to), as far as the page knows them; the server checks again when the request is sent. */
  const takenOf = a => (a && state.taken[a.id] && state.taken[a.id].ranges) || [];
  const hitsTaken = (a, from, to) => takenOf(a).some(([f, u]) => f < to && from < u);
  function rangeText(from, to) {
    const f = new Intl.DateTimeFormat(LOCALE[state.lang], { day: "numeric", month: "short", year: "numeric" }), a = new Date(from + "T12:00:00"), b = new Date(to + "T12:00:00");
    return f.formatRange ? f.formatRange(a, b) : `${f.format(a)} – ${f.format(b)}`;
  }
  /** The next taken periods, from the chosen arrival on (or from today), as a short list under the date fields. */
  function renderTaken() {
    const a = state.open, today = todayIso(), from = $("rqFrom").value, start = isIso(from) && from > today ? from : today;
    const all = a && canAsk(a) ? takenOf(a).filter(([, u]) => u > start) : [];
    $("rqTaken").hidden = !all.length;
    $("rqTakenList").innerHTML = all.slice(0, TAKEN_SHOWN).map(([f, u]) => `<li>${esc(rangeText(f, u))}</li>`).join("")
      + (all.length > TAKEN_SHOWN ? `<li class="more">${esc(tn("rq_taken_more", all.length - TAKEN_SHOWN))}</li>` : "");
  }
  /** Chosen dates that overlap a taken period are said at once, under the date fields, without moving the focus. */
  function checkTaken() {
    const a = state.open, from = $("rqFrom").value, to = $("rqTo").value, err = $("rqErr"), shown = err.dataset.code === "taken";
    renderTaken();
    if (a && isIso(from) && isIso(to) && to > from && hitsTaken(a, from, to)) { if (!err.textContent || shown) showError("taken", true); }
    else if (shown) clearError();
  }
  /** Asks the server which dates of an apartment are taken; `force` after the server refused dates the page thought free. */
  async function loadTaken(a, force) {
    if (SITE !== null || !canAsk(a)) return; // the static copy has no server to ask
    const have = state.taken[a.id];
    if (have && !force && Date.now() - have.at < TAKEN_FRESH_MS) return;
    // an answer that does not come is given up: the band's button waits for this (askFor)
    const stop = typeof AbortController === "function" ? new AbortController() : null, timer = stop ? setTimeout(() => stop.abort(), TAKEN_WAIT_MS) : 0;
    try {
      const r = await fetch(`/api/public/apartments/${a.id}/taken`, { cache: force ? "reload" : "default", headers: { Accept: "application/json" }, ...(stop ? { signal: stop.signal } : {}) });
      const data = r.ok ? await r.json() : null;
      if (data && Array.isArray(data.taken)) state.taken[a.id] = { at: Date.now(), ranges: data.taken.filter(x => Array.isArray(x) && isIso(x[0]) && isIso(x[1]) && x[0] < x[1]) };
    } catch { /* without the list the form still works: the server checks the dates of every request */ }
    clearTimeout(timer);
    if (state.open === a && !$("reqForm").hidden) checkTaken();
  }

  /* ---------- booking: dates and guests, then on to the hosts' booking page, or to the request form of an
     apartment that takes requests here (the band only: in the dialog such an apartment shows the request form) ---------- */
  /** The same form twice: the band on the page (with a choice of apartment) and the one in the dialog of an apartment. */
  const FORMS = {
    band: { form: "bkForm", apt: "bkApt", from: "bkFrom", to: "bkTo", adults: "bkAdults", children: "bkChildren", err: "bkErr", done: "bkDone" },
    dlg: { form: "bookForm", from: "bdFrom", to: "bdTo", adults: "bdAdults", children: "bdChildren", stay: "bdStay", err: "bdErr", done: "bdDone" },
  };
  const aptOf = f => (f.apt ? (state.apts || []).find(a => a.id === +$(f.apt).value && pickable(a)) : bookable(state.open) && state.open) || null;
  /** Adults 1 to n and children 0 to n - 1 for an apartment that sleeps n; before one is chosen, for the largest. */
  function fillParty(f) {
    const a = aptOf(f), k = state.keep, max = a ? a.sleeps || 16 : Math.max(2, ...(state.apts || []).filter(pickable).map(x => x.sleeps || 16));
    const opts = (from, to, cur) => Array.from({ length: to - from + 1 }, (_, i) => `<option${from + i === cur ? " selected" : ""}>${from + i}</option>`).join("");
    $(f.adults).innerHTML = opts(1, max, Math.min(Math.max(+k.adults || 2, 1), max));
    $(f.children).innerHTML = opts(0, max - 1, Math.min(Math.max(+k.children || 0, 0), max - 1));
  }
  /** Dates and guests as the visitor last gave them, here or in the other form. */
  function fillBook(f) {
    const k = state.keep, today = todayIso(), from = $(f.from), to = $(f.to);
    from.min = today; from.max = addDays(today, MAX_AHEAD_DAYS);
    // only dates that are dates: a field can hand over a year of five digits, which no calculation takes
    from.value = isIso(k.from_date) && k.from_date >= today ? k.from_date : "";
    to.value = from.value && isIso(k.to_date) ? k.to_date : "";
    to.min = addDays(from.value || today, 1);
    fillParty(f); bookStay(f);
  }
  /** The band's list of apartments, with the one chosen kept. */
  function fillBand() {
    const sel = $("bkApt"), cur = sel.value;
    sel.innerHTML = `<option value="" data-i18n="bk_choose">${esc(t("bk_choose"))}</option>` + (state.apts || []).filter(pickable)
      .map(a => `<option value="${a.id}"${String(a.id) === cur ? " selected" : ""}>${esc(a.name)}${a.sleeps ? ` · ${esc(tn("sleeps", a.sleeps))}` : ""}</option>`).join("");
    fillBook(FORMS.band); bandHint();
  }
  /**
   * The line under the band's button says where the button leads: to the hosts' booking page, or to the request form
   * of an apartment that takes requests here. Before an apartment is chosen it says so only if all lead the same way.
   */
  function bandHint() {
    const el = $("bkHint"), a = aptOf(FORMS.band), list = a ? [a] : (state.apts || []).filter(pickable);
    const ask = list.length > 0 && !list.some(bookable), mixed = !ask && !list.every(bookable);
    el.hidden = mixed;
    if (mixed) { delete el.dataset.i18n; el.textContent = ""; return; }
    // the key stays on the element, so that a change of language writes the same line again
    el.dataset.i18n = ask ? "bk_hint_ask" : "bk_hint"; el.textContent = t(ask ? "bk_hint_ask" : "bk_hint");
  }
  const readBook = f => ({ from: $(f.from).value, to: $(f.to).value, adults: +$(f.adults).value || 0, children: +$(f.children).value || 0 });
  function bookStay(f) {
    if (!f.stay) return;
    const v = readBook(f), box = $(f.stay), ok = isIso(v.from) && isIso(v.to) && v.to > v.from;
    box.hidden = !ok;
    box.innerHTML = ok ? `<b>${esc(tn("nights", nightsBetween(v.from, v.to)))} · ${esc(tn("guests", v.adults + v.children))}</b>` : "";
  }
  /** Marks the field an error is about and says it; without a code, takes the mark and the message away. */
  function bookError(f, code, a) {
    $(f.form).querySelectorAll("[aria-invalid]").forEach(el => { el.removeAttribute("aria-invalid"); el.removeAttribute("aria-describedby"); });
    // the booking form's own limit (checkBook), whatever the place's shortest stay; for a request, the limits of the request form
    $(f.err).textContent = code ? errorText(code, a, a && !bookable(a) ? mostNights(a) : MAX_NIGHTS) : "";
    if (!code) return;
    const v = readBook(f);
    const el = $(code === "choose" ? f.apt : code === "pax" ? f.adults : code === "order" || code === "too_short" || code === "too_long" || (code === "dates" && isIso(v.from) && !isIso(v.to)) ? f.to : f.from);
    el.setAttribute("aria-invalid", "true"); el.setAttribute("aria-describedby", f.err); el.focus();
  }
  /** The checks before the visitor is sent on; returns the error code or "". */
  function checkBook(v, a) {
    const today = todayIso();
    if (!a) return "choose";
    if (!isIso(v.from) || !isIso(v.to)) return "dates";
    if (v.from < today) return "past";
    if (v.to <= v.from) return "order";
    // an apartment that takes requests here: the shortest and the longest stay its request form accepts
    if (!bookable(a) && a.min_nights && v.to < addDays(v.from, a.min_nights)) return "too_short";
    if (v.to > addDays(v.from, bookable(a) ? MAX_NIGHTS : mostNights(a))) return "too_long";
    if (v.from > addDays(today, MAX_AHEAD_DAYS)) return "dates";
    if (v.adults < 1 || v.adults + v.children > (a.sleeps || 16)) return "pax";
    return "";
  }
  /** The apartment's booking page with the language, the dates and the guests in its address. Nothing else is passed on. */
  function bookingUrl(a, v) {
    const u = new URL(a.booking_url);
    for (const [k, val] of [["locale", BOOK_LOCALE[state.lang] || BOOK_LOCALE.en], ["checkin", v.from], ["checkout", v.to], ["adults", v.adults], ["children", v.children]]) u.searchParams.set(k, String(val));
    return u.href;
  }
  /** A change in one form: remembered, and shown by the other form too. */
  function bookChanged(f, e) {
    const v = readBook(f);
    Object.assign(state.keep, { from_date: v.from, to_date: v.to, adults: v.adults, children: v.children });
    if (e.target.id === f.adults || e.target.id === f.children) state.keep.pax = v.adults + v.children; // the request form's "Guests"
    if (isIso(v.from)) $(f.to).min = addDays(v.from, 1);
    if (f.apt && e.target.id === f.apt) { fillParty(f); bandHint(); } // another apartment sleeps another number, and may be booked another way
    bookStay(f); bookError(f, null); $(f.done).textContent = "";
    if (f === FORMS.dlg) fillBook(FORMS.band);
  }
  function book(f, e) {
    e.preventDefault();
    const a = aptOf(f), v = readBook(f), bad = checkBook(v, a);
    if (bad) return bookError(f, bad, a);
    bookError(f, null);
    Object.assign(state.keep, { from_date: v.from, to_date: v.to, adults: v.adults, children: v.children });
    if (!bookable(a)) return askFor(f, a, v);
    const url = bookingUrl(a, v);
    // a new tab, which learns nothing about this page; the line below says so, with the link again in case the browser held the tab back
    window.open(url, "_blank", "noopener,noreferrer");
    $(f.done).innerHTML = `${esc(t("bk_done"))} <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t("bk_again"))}</a>`;
  }

  /**
   * From the band to an apartment that takes requests on this page: its calendar is asked first, and dates that are
   * taken are said in the band. Free dates open the apartment with its request form, the dates and the guests filled in.
   * The latest press counts. An answer does nothing if it comes after another press, after the visitor changed the
   * band, or after a dialog was opened in the meantime: the page has moved on, and the next press asks again.
   */
  async function askFor(f, a, v) {
    const seq = ++state.asking, opened = state.openSeq, done = $(f.done);
    done.textContent = "";
    // the wait is said (role=status) only when the answer takes a moment, not for the blink a quick one takes
    const sign = setTimeout(() => { if (seq === state.asking) done.textContent = t("bk_asking"); }, ASK_SIGN_MS);
    await loadTaken(a);
    clearTimeout(sign);
    if (seq !== state.asking) return; // a later press has taken over, and says its own wait
    done.textContent = "";
    const now = readBook(f);
    if (opened !== state.openSeq || aptOf(f) !== a || ["from", "to", "adults", "children"].some(k => now[k] !== v[k])) return;
    if (hitsTaken(a, v.from, v.to)) return bookError(f, "taken", a);
    state.keep.pax = v.adults + v.children;
    if (openApt(a.id, $("bkGo"))) $("reqForm").scrollIntoView({ block: "start" });
  }

  /* ---------- the request form (for an apartment without a booking page, or one switched to requests) ---------- */
  const FIELD = { name: "rqName", email: "rqEmail", dates: "rqFrom", past: "rqFrom", order: "rqTo", too_short: "rqTo", too_long: "rqTo", taken: "rqFrom", pax: "rqPax", consent: "rqOk" };
  const CODES = ["name", "email", "dates", "past", "order", "too_short", "too_long", "taken", "pax", "consent", "apartment", "slow", "limit", "busy", "network", "choose"];
  /** The text of an error; `a` is the apartment it is about (its beds, its shortest and longest stay). */
  const errorText = (code, a, most = mostNights(a)) => t("e_" + (CODES.includes(code) ? code : "generic"), { n: code === "too_short" ? (a && a.min_nights) || 2 : (a && a.sleeps) || 16, max: most });
  function clearError() {
    $("rqErr").textContent = ""; delete $("rqErr").dataset.code;
    document.querySelectorAll("#reqForm [aria-invalid]").forEach(el => { el.removeAttribute("aria-invalid"); el.removeAttribute("aria-describedby"); });
  }
  /** `quiet`: said where it belongs, but the focus stays where the visitor is (dates that turn out to be taken). */
  function showError(code, quiet) {
    clearError();
    const err = $("rqErr");
    let el = FIELD[code] ? $(FIELD[code]) : null;
    if (code === "dates" && isIso($("rqFrom").value) && !isIso($("rqTo").value)) el = $("rqTo");
    // The message goes right under the field it is about: on a phone the end of the form is far below the screen.
    const at = el && (el.closest(".two") || el.closest("label"));
    if (at) at.after(err); else $("rqSend").before(err);
    err.textContent = errorText(code, state.open); err.dataset.code = code;
    for (const x of code === "taken" ? [$("rqFrom"), $("rqTo")] : el ? [el] : []) { x.setAttribute("aria-invalid", "true"); x.setAttribute("aria-describedby", "rqErr"); }
    if (quiet) return;
    if (el) el.focus();
    err.scrollIntoView({ block: "nearest" });
  }
  function readForm() {
    return {
      name: $("rqName").value.replace(/\s+/g, " ").trim(), email: $("rqEmail").value.trim(), phone: $("rqPhone").value.trim(),
      from_date: $("rqFrom").value, to_date: $("rqTo").value, pax: +$("rqPax").value || 0, message: $("rqMsg").value.trim(),
    };
  }
  /** The checks of validateEnquiry() on the server, in the order of the fields on screen; returns the error code or "". */
  function checkForm(v, a) {
    const today = todayIso();
    if (!isIso(v.from_date) || !isIso(v.to_date)) return "dates";
    if (v.from_date < today) return "past";
    if (v.to_date <= v.from_date) return "order";
    if (a.min_nights && v.to_date < addDays(v.from_date, a.min_nights)) return "too_short";
    if (v.to_date > addDays(v.from_date, mostNights(a))) return "too_long";
    if (v.from_date > addDays(today, MAX_AHEAD_DAYS)) return "dates";
    if (hitsTaken(a, v.from_date, v.to_date)) return "taken";
    if (v.pax < 1 || v.pax > (a.sleeps || 16)) return "pax";
    if (v.name.length < 2) return "name";
    if (!EMAIL.test(v.email)) return "email";
    if (!$("rqOk").checked) return "consent";
    return "";
  }
  function setBusy(on) {
    state.busy = on; $("rqSend").disabled = on;
    $("rqSend").querySelector("span").textContent = t(on ? "rq_sending" : "rq_send");
  }
  /** What the visitor has typed stays for the next apartment; the message belongs to this apartment only. */
  function keepForm() {
    const a = state.open; if (!a || $("reqForm").hidden) return;
    const v = readForm();
    Object.assign(state.keep, { name: v.name, email: v.email, phone: v.phone, from_date: v.from_date, to_date: v.to_date, pax: v.pax });
    if (v.message) state.drafts[a.id] = v.message; else delete state.drafts[a.id];
  }
  async function send(ev) {
    ev.preventDefault();
    const a = state.open; if (!a || state.busy || !canAsk(a)) return;
    const v = readForm(), bad = checkForm(v, a);
    if (bad) return showError(bad);
    clearError(); setBusy(true);
    // The visitor may close the dialog or open another apartment while the answer is on its way.
    const opened = state.openSeq, here = () => state.openSeq === opened;
    let result;
    try {
      const r = await fetch("/api/public/enquiries", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ apartment_id: a.id, ...v, lang: state.lang, consent: true, website: $("rqWeb").value }),
      });
      let data = {}; try { data = await r.json(); } catch { /* not JSON: handled as a general error below */ }
      const code = data && typeof data.error === "string" ? data.error : "";
      if (r.ok && data && data.ok) result = "ok";
      else if (r.status === 404) result = "apartment";
      else if (r.status === 429) result = code === "limit" || code === "busy" ? code : "slow";
      else result = code || "generic";
    } catch { result = "network"; }
    if (here()) setBusy(false);

    if (result === "ok") {
      const sent = { apt: a.name, ...v };
      Object.assign(state.keep, { name: v.name, email: v.email, phone: v.phone, from_date: v.from_date, to_date: v.to_date, pax: v.pax });
      delete state.drafts[a.id];
      if (here()) { state.sent = sent; $("rqMsg").value = ""; showPanel("reqDone"); renderDone(); $("reqDone").focus(); }
      else flash({ kind: "sent", sent });
    } else if (result === "sample") {
      // the server does not pass requests to sample apartments on (any more): say so instead of the form
      state.sampleRequests = false; renderApts();
      if (here()) { renderDialogApt(); showPanel("reqNo"); $("reqNo").focus(); }
    } else {
      if (here()) showError(result);
      else flash({ kind: "error", apt: a.name, code: result, of: { sleeps: a.sleeps, min_nights: a.min_nights } });
      if (result === "taken") loadTaken(a, true); // somebody was faster, or the list on the page was old: show the dates as they are now
    }
  }
  const summary = s => t("rd_summary", { apt: s.apt, from: longDate(s.from_date), to: longDate(s.to_date), guests: tn("guests", s.pax) });
  function renderDone() {
    const s = state.sent; if (!s) return;
    $("rdSummary").textContent = summary(s);
    $("rdNext").textContent = t("rd_next", { email: s.email });
  }

  /* ---------- opening and closing ---------- */
  /** `at`: the photo the apartment's card was showing; the dialog starts with the same one. */
  function openApt(id, opener, at) {
    const a = (state.apts || []).find(x => x.id === id); if (!a) return false;
    const dlg = $("req"), today = todayIso();
    if (state.open && state.open !== a) keepForm(); // from one apartment straight to another (Forward, a changed address)
    const k = state.keep;
    state.open = a; state.sent = null; state.openSeq++; state.opener = opener || null;
    if (state.flash) flash(null);
    showPanel(panelOf(a)); clearError(); setBusy(false);
    fillBook(FORMS.dlg); bookError(FORMS.dlg, null); $("bdDone").textContent = "";
    $("rqFrom").min = today; $("rqFrom").max = addDays(today, MAX_AHEAD_DAYS);
    $("rqFrom").value = isIso(k.from_date) && k.from_date >= today ? k.from_date : "";
    $("rqTo").value = $("rqFrom").value && isIso(k.to_date) ? k.to_date : "";
    $("rqTo").min = addDays($("rqFrom").value || today, 1);
    $("rqName").value = k.name || ""; $("rqEmail").value = k.email || ""; $("rqPhone").value = k.phone || "";
    $("rqMsg").value = state.drafts[a.id] || "";
    $("rqOk").checked = false; $("rqWeb").value = ""; $("rqPax").value = "";
    renderDialogApt(); fillGuests(a); updateStay(); renderTaken(); loadTaken(a);
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); dlg.focus(); }
    document.documentElement.style.overflow = "hidden";
    $("reqApt").scrollTop = 0; dlg.scrollTop = 0; dlg.querySelector(".req-side").scrollTop = 0;
    const strip = $("reqApt").querySelector(".shots");
    if (strip) { if (at) { showShot(strip, at, true); shotMoved(strip); } else warm(strip, 0); }
    // an entry of its own in the history, so that Back closes the dialog instead of leaving the page
    if (location.hash !== "#apt-" + a.id) history.pushState({ lvApt: a.id }, "", "#apt-" + a.id);
    return true;
  }
  function closeApt() { const dlg = $("req"); if (dlg.open) { if (dlg.close) dlg.close(); else { dlg.removeAttribute("open"); onClosed(); } } }
  function onClosed() {
    const a = state.open; if (!a) return;
    keepForm();
    state.open = null; state.openSeq++; document.documentElement.style.overflow = "";
    fillBook(FORMS.band); // dates given in the request form show in the booking form too
    let stepped = false;
    if (/^#apt-\d+$/.test(location.hash)) {
      // opened by a click: step back over the entry added for it; opened by a link from outside: there is none
      if (history.state && history.state.lvApt) { document.documentElement.classList.add("still"); history.back(); stepped = true; } else history.replaceState(null, "", "#apartments");
    }
    // back to where the visitor was: the button that opened the dialog, or the apartment's card after a link
    const back = state.opener && state.opener.isConnected ? state.opener : document.querySelector(`#apt-${a.id} .foot .btn`);
    state.opener = null;
    if (back) back.focus();
    // the step back may land on an address that names a place on the page (#book): see settle()
    state.stepped = stepped; state.refocus = stepped ? back : null;
  }
  /**
   * A step in the history that closes the dialog can land on an address that names a place on the page (the visitor
   * came by "Book", so the entry before the dialog is /#book). The browser then scrolls to that place and drops the
   * focus, although the visitor only closed a dialog: the page stays at `y`, and the focus goes back to its button.
   * The class "still" switches the gliding off meanwhile, so that the browser's own scroll is a jump that can be
   * taken back before it shows.
   */
  function settle(y) {
    const el = state.refocus, root = document.documentElement; state.refocus = null; state.stepped = false;
    root.classList.add("still");
    [0, 120].forEach((ms, last) => setTimeout(() => {
      if (!state.open) {
        if (Math.abs(window.scrollY - y) > 2) window.scrollTo({ top: y, behavior: "instant" });
        if (el && el.isConnected && document.activeElement === document.body) el.focus({ preventScroll: true });
      }
      if (last) root.classList.remove("still");
    }, ms));
  }
  /** Keeps the dialog in step with the address: /#apt-12 opens that apartment (a link a host can pass on), any other address closes it (Back). */
  function syncFromHash() {
    const m = /^#apt-(\d+)$/.exec(location.hash);
    if (!m) { if (state.open) closeApt(); return; }
    // not loaded yet: loadApts() calls again; it failed: the visitor sees its message and the retry button, not the top of the page
    if (!state.apts) { if (state.failed) $("apartments").scrollIntoView(); return; }
    const id = +m[1];
    if (state.open && state.open.id === id) return;
    const el = $("apt-" + id);
    if (el) el.scrollIntoView({ block: "center" });
    if (openApt(id, null)) return;
    // the apartment was taken off the page since the link was passed on
    history.replaceState(null, "", "#apartments");
    if (state.open) closeApt();
    flash({ kind: "gone" }); $("apartments").scrollIntoView();
  }

  /* ---------- the coast by train: a map that travels as the page scrolls ---------- */
  /**
   * The still form is all in the page and its style sheet: the picture, the line, the names and the list of stops.
   * Here it becomes a stage that stays in place while the page scrolls on for seven steps: Levanto with the whole coast
   * in view, the five villages and La Spezia from close by, then the whole coast again. The view follows the scroll
   * position a little behind it, so that it glides; the train runs along the line, and a pin falls where it stops.
   * With reduced motion, in a very low window and on paper the still form stays.
   * Positions (data-x … on the stops) are pixels of the picture; the drawing over it has the same size (its viewBox).
   * The picture's file is the browser's choice (the sources in the page): here only the small one of the still form is ruled out.
   */
  function coast() {
    const root = $("coast"), stage = $("jStage"), view = $("jView"), layer = $("jMap"), small = $("jStill"), rail = $("jRail");
    const done = $("jDone"), edge = $("jCase"), train = $("jTrain"), pinsBox = $("jPins"), dotsBox = $("jDots"), hint = $("jHint");
    const items = root ? [...root.querySelectorAll("#lineTrain li")] : [], head = document.querySelector(".top"), card = root && root.querySelector(".jcard");
    // (the stage is measured in svh, the window's height with the browser's bars showing: without that unit the still form stays)
    if (items.length < 2 || !done.getTotalLength || !window.requestAnimationFrame || !(window.CSS && CSS.supports("position", "sticky") && CSS.supports("height", "1svh"))) return;
    const MW = rail.viewBox.baseVal.width, MH = rail.viewBox.baseVal.height, LEN = done.getTotalLength();
    const stops = items.map(li => ({ li, x: +li.dataset.x, y: +li.dataset.y, sx: +li.dataset.sx, sy: +li.dataset.sy, t: +li.dataset.t }));
    const N = stops.length, stations = [...$("jStations").children];
    const still = { box: rail.getAttribute("viewBox"), media: small ? small.media : "", train: train.getAttribute("transform"), dots: stations.map(g => g.getAttribute("transform")) };
    for (const s of stops) { // a pin on the map and a dot on the card's small line
      s.pin = document.createElement("div"); s.pin.className = "pin";
      s.pin.innerHTML = `<span class="pin-s"></span><span class="pin-b"><span class="pin-h"></span></span><span class="pin-l">${esc(s.li.querySelector("b").textContent)}</span>`;
      pinsBox.append(s.pin);
      s.dot = document.createElement("i"); dotsBox.append(s.dot);
    }
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, f) => a + (b - a) * f;
    const narrow = window.matchMedia("(max-width:760px)"); // where the style sheet lays the card across the bottom
    const under = () => (head ? head.offsetHeight : 0);    // the header stays at the top of the window
    const ease = f => { const u = clamp((f - 0.1) / 0.8, 0, 1); return u * u * (3 - 2 * u); }; // a step rests a little at both ends
    let live = false, paper = false, begun = false, kept = 0, w = 0, h = 0, pinned = 0, keys = [], want = 0, cur = 0, shown = {}, frame = 0, then = 0;
    let box = { t: 0, r: 0 }; // the card on the stage: its upper edge, and how far it reaches to the right

    /** The views to travel between, for this size of stage: the whole line, each stop from close by, the whole line. */
    function measure() {
      w = view.clientWidth; h = view.clientHeight; pinned = parseFloat(getComputedStyle(stage).top) || 0;
      const cover = Math.max(w / MW, h / MH), wide = !narrow.matches;
      const held = v => { const s = Math.max(v.s, cover); return { s, x: clamp(v.x, w / 2 / s, MW - w / 2 / s), y: clamp(v.y, h / 2 / s, MH - h / 2 / s) }; }; // never past the picture's edge
      const xs = stops.map(s => s.x), ys = stops.map(s => s.y), top = Math.min(...ys), low = Math.max(...ys), span = xs[N - 1] - xs[0];
      // the card lies across the bottom of a narrow screen (the stops stay above it) and in the lower left corner of a wide one
      box = { t: card.offsetTop, r: wide ? card.offsetLeft + card.offsetWidth : w };
      for (const s of stops) s.tag = s.pin.lastChild.offsetWidth;
      const room = wide ? h : box.t - 14, lift = wide ? 0 : (h - room) / (MH - low); // (lift: so close that the picture still reaches under the card)
      let far = Math.max(cover, Math.min(w / (span + 560), room / (low - top + 460))), x, y;
      const lastX = w / far >= span + 300 ? xs[N - 1] : xs[N - 2]; // an upright screen is too narrow for the last stop: the villages and Levanto, then
      if (lift > far && w - (lastX - xs[0]) * lift >= 64) far = lift;
      for (;;) {
        x = (xs[0] + lastX) / 2;
        y = Math.min(wide ? (top + low) / 2 + 60 : low - (room - h / 2) / far, top + (h / 2 - 72) / far); // (the top stop keeps room for its pin and name)
        if (!wide) break;
        // no pin under the card: the view moves left as far as the last stop allows, and further away if that is not enough
        const px = s => w / 2 + (s.x - x) * far, slack = Math.max(0, w - 40 - px(stops[N - 1]));
        const need = Math.max(0, ...stops.filter(s => h / 2 + (s.y - y) * far > box.t - 8).map(s => box.r + 20 - px(s)));
        x -= Math.min(need, slack) / far;
        if (need <= slack || far === cover) break;
        far = Math.max(cover, far * 0.97);
      }
      const whole = held({ s: far, x, y }), start = held({ s: far, x: Math.min(x, xs[0] + (w / 2 - 32) / far), y }); // (at the start the first stop keeps room for its pin)
      const near = Math.max(cover * 1.2, clamp(w / 1300, 0.62, 1.15)), ax = wide ? 0.6 : 0.5, ay = wide ? 0.46 : 0.36; // the pin rests clear of the card
      const close = stops.slice(1).map(s => held({ s: near, x: s.x - (ax - 0.5) * w / near, y: s.y - (ay - 0.5) * h / near }));
      // the whole coast comes back at the end only where each of its pins has its place: none under the card, none below the stage
      // (a low or a very wide window). Else the journey ends at the last stop
      const lost = s => { const px = w / 2 + (s.x - whole.x) * far, py = h / 2 + (s.y - whole.y) * far; return px > 0 && px < w && (py > h - 8 || (px < box.r + 13 && py > box.t - 6)); };
      keys = [start, ...close, stops.some(lost) ? close[N - 2] : whole];
    }
    /** Draws position v: 0 is Levanto, 1 to N - 1 the stops after it, N the whole coast at the end. */
    function place(v) {
      const i = Math.min(N - 1, Math.floor(v)), e = ease(v - i), a = keys[i], b = keys[i + 1];
      const s = Math.exp(mix(Math.log(a.s), Math.log(b.s), e)), k = 1 / s, left = mix(a.x, b.x, e) - w / 2 * k, top = mix(a.y, b.y, e) - h / 2 * k;
      layer.style.transform = `translate3d(${(-left * s).toFixed(2)}px,${(-top * s).toFixed(2)}px,0) scale(${s.toFixed(5)})`;
      rail.setAttribute("viewBox", `${left.toFixed(2)} ${top.toFixed(2)} ${(w * k).toFixed(2)} ${(h * k).toFixed(2)}`);
      rail.style.setProperty("--inv", k.toFixed(4));
      // the train is as far between two stops as the view is; behind it the line is drawn
      const run = i < N - 1 ? mix(stops[i].t, stops[i + 1].t, e) : 1, p = done.getPointAtLength(run * LEN);
      done.style.strokeDashoffset = edge.style.strokeDashoffset = (1000 * (1 - run)).toFixed(2);
      done.style.visibility = edge.style.visibility = run > 0.002 ? "" : "hidden"; // no dot of line before the train has left
      train.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${k.toFixed(4)})`);
      const now = Math.min(N - 1, Math.round(v));
      const set = (key, el, name, on) => { if (shown[key] !== on) { shown[key] = on; el.classList.toggle(name, on); } }; // touch the page only when something changes
      stops.forEach((st, j) => {
        const px = (st.x - left) * s, py = (st.y - top) * s;
        stations[j].setAttribute("transform", `translate(${st.sx} ${st.sy}) scale(${k.toFixed(4)})`);
        st.pin.style.transform = `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,0)`;
        set("in" + j, st.pin, "in", v >= j - 0.14);       // the pin falls as the train arrives
        set("flip" + j, st.pin, "flip", px < 150 || (px > box.r && px - 29 - st.tag < box.r && py - 8 > box.t)); // no room for the name on the left, or the card is there
        set("on" + j, st.pin, "on", j === now); set("li" + j, st.li, "on", j === now);
        set("dot" + j, st.dot, "on", j <= now); set("at" + j, st.dot, "at", j === now);
      });
      set("all", pinsBox, "all", v > N - 0.5 && keys[N] !== keys[N - 1]); // the whole coast at the end: every name
      set("hint", hint, "gone", v > 0.3);
    }
    function read() {
      const span = root.offsetHeight - stage.offsetHeight;
      want = span > 0 ? clamp((pinned - root.getBoundingClientRect().top) / span, 0, 1) * N : 0;
    }
    function tick(now) {
      frame = 0;
      // (a frame's time can lie before the scroll event that asked for it: never a step backwards)
      cur = clamp(cur + (want - cur) * (1 - Math.exp(-clamp(now - then, 0, 64) / 150)), 0, N); then = now;
      if (Math.abs(want - cur) < 0.0008) cur = want;
      place(cur);
      if (cur !== want) frame = requestAnimationFrame(tick);
    }
    function follow() {
      if (!live) return;
      read();
      if (cur !== want && !frame) { then = performance.now(); frame = requestAnimationFrame(tick); }
    }
    function setLive(on) {
      if (on) root.style.setProperty("--jtop", under() + "px"); // the stage begins under the header, whatever its height
      if (on === live) { if (on) { measure(); follow(); if (!frame) place(cur); } return; }
      // The map changes its height by several windows. The browser would keep the place one way only (scroll anchoring), so that
      // is switched off for this change and the place is kept here: who is past the map goes on seeing the same things, who is
      // on a map that becomes still finds its beginning. (Not at the first switch: a scroll position that the browser has put
      // back after a reload was taken with the stage on.)
      const page = document.documentElement, was = root.getBoundingClientRect();
      page.style.overflowAnchor = "none"; requestAnimationFrame(() => { page.style.overflowAnchor = ""; });
      live = on; root.classList.toggle("live", on);
      if (small) small.media = on ? "not all" : still.media; // from close by the small picture would be a blur
      if (begun) {
        const now = root.getBoundingClientRect();
        if (was.bottom <= window.innerHeight / 2) window.scrollBy({ top: now.bottom - was.bottom, behavior: "instant" });
        else if (!on && was.top < under()) window.scrollBy({ top: now.top - under(), behavior: "instant" });
      }
      if (on) {
        measure(); read(); cur = want; shown = {}; place(cur);
      } else {
        cancelAnimationFrame(frame); frame = 0;
        layer.style.transform = ""; rail.setAttribute("viewBox", still.box); rail.style.removeProperty("--inv");
        done.style.strokeDashoffset = edge.style.strokeDashoffset = ""; done.style.visibility = edge.style.visibility = "";
        train.setAttribute("transform", still.train); stations.forEach((g, j) => g.setAttribute("transform", still.dots[j]));
      }
    }
    // The stage is as high as the window with the browser's bars showing (100svh), so that height decides. The window's own
    // height grows and shrinks as a phone's toolbar hides and shows, and the map would switch on and off with it.
    const probe = document.createElement("div"); probe.className = "jprobe"; root.append(probe);
    const sync = () => setLive(!calm.matches && !paper && probe.offsetHeight - under() >= 420);
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", sync);
    if (calm.addEventListener) calm.addEventListener("change", sync);
    if (window.ResizeObserver) new ResizeObserver(sync).observe(card); // another language, larger text: another height of the card
    // printing also opens the folded texts (see init): afterwards the page is put back where it was
    window.addEventListener("beforeprint", () => { if (!paper) kept = window.scrollY; paper = true; sync(); });
    window.addEventListener("afterprint", () => { paper = false; sync(); requestAnimationFrame(() => { void root.offsetHeight; window.scrollTo({ top: kept, behavior: "instant" }); }); });
    sync(); begun = true;
  }

  /* ---------- wiring ---------- */
  function init() {
    const lang = firstLang();
    if (!lang) return; // the static copy's own address is on its way to the page of the visitor's language
    state.lang = lang;
    applyLang(true);
    coast();
    // the language links work without this script too (the server answers /?lang=xx); here they switch without a reload
    $("langs").addEventListener("click", e => {
      const a = e.target.closest("a[data-lang]");
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab or window: the browser's business
      // the static copy has a page per language: follow the link, to the same place on the page
      if (SITE !== null) { if (location.hash) a.href = a.href.split("#")[0] + location.hash; return; }
      e.preventDefault(); chooseLang(a.dataset.lang);
    });

    const nav = $("nav"), menuBtn = $("menuBtn");
    const closeMenu = () => { nav.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); };
    menuBtn.addEventListener("click", () => {
      const open = nav.classList.toggle("open"); menuBtn.setAttribute("aria-expanded", String(open));
      if (open) nav.querySelector("a").focus(); // the links come before the button in the page: without this, Tab would leave the menu
    });
    nav.addEventListener("click", e => { if (e.target.closest("a")) closeMenu(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && nav.classList.contains("open")) { closeMenu(); menuBtn.focus(); } });
    document.addEventListener("click", e => { if (nav.classList.contains("open") && !e.target.closest("#topbar")) closeMenu(); });

    const bar = $("topbar"), onScroll = () => bar.classList.toggle("scrolled", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();

    // highlight the section in view in the top navigation
    if ("IntersectionObserver" in window) {
      const links = new Map([...nav.querySelectorAll('a[href^="#"]')].map(a => [a.getAttribute("href").slice(1), a]));
      const io = new IntersectionObserver(entries => {
        for (const en of entries) if (en.isIntersecting) links.forEach((a, id) => { const on = id === en.target.id; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
      }, { rootMargin: "-40% 0px -55% 0px" });
      links.forEach((_, id) => { const s = $(id); if (s) io.observe(s); });
      const pictures = $("pictures"); if (pictures) io.observe(pictures); // no link of its own: while it is in view, no link is marked
      const hero = $("top"); if (hero) new IntersectionObserver(es => { if (es[0].isIntersecting) links.forEach(a => { a.classList.remove("on"); a.removeAttribute("aria-current"); }); }, { rootMargin: "-40% 0px -55% 0px" }).observe(hero);
    }

    $("apts").addEventListener("click", e => {
      if (onArrow(e)) return;
      const b = e.target.closest("[data-open]"); if (!b) return;
      if (going.has(b)) return; // a click meant for the arrow that has just gone from under the pointer
      // the photos are not reachable by keyboard: give the focus back to the card's real button afterwards
      const cardEl = b.closest(".apt-card"), strip = cardEl.querySelector(".shots");
      openApt(+b.dataset.open, cardEl.querySelector(".foot .btn"), strip ? shotAt(strip) : 0);
    });
    // the photos: a strip says when it has moved (a scroll does not bubble, so it is caught on the way down), a tall
    // photo is shown whole instead of cut, and the next photos of a card are fetched when the pointer or a finger comes
    document.addEventListener("scroll", e => { if (e.target instanceof Element && e.target.classList.contains("shots")) shotMoved(e.target); }, { capture: true, passive: true });
    document.addEventListener("load", e => { const im = e.target; if (im instanceof HTMLImageElement && im.closest(".shots") && im.naturalHeight > im.naturalWidth * 1.15) im.classList.add("tall"); }, true);
    $("apts").addEventListener("pointerover", e => {
      const w = e.target.closest(".phw"); if (!w || w.dataset.warm) return;
      w.dataset.warm = "1"; const strip = w.querySelector(".shots"); if (strip) warm(strip, 0);
    });
    $("reqApt").addEventListener("click", onArrow);
    $("reqApt").addEventListener("keydown", e => {
      const strip = e.target; if (!strip.classList.contains("shots") || e.altKey || e.ctrlKey || e.metaKey) return;
      const to = { ArrowLeft: shotAim(strip) - 1, ArrowRight: shotAim(strip) + 1, Home: 0, End: strip.children.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); showShot(strip, to);
    });
    for (const f of Object.values(FORMS)) {
      $(f.form).addEventListener("submit", e => book(f, e));
      $(f.form).addEventListener("change", e => bookChanged(f, e));
    }
    const dlg = $("req");
    dlg.addEventListener("close", onClosed);
    // A click beside the dialog closes it, but only when the press started there too: dragging a text selection
    // out of a field must not, nor a click on the sheet's own scrollbar.
    const beside = e => { const r = dlg.getBoundingClientRect(); return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let pressedBeside = false;
    dlg.addEventListener("mousedown", e => { pressedBeside = beside(e); });
    dlg.addEventListener("click", e => { if (pressedBeside && beside(e)) closeApt(); pressedBeside = false; });
    for (const id of ["reqX", "rdClose", "rsClose"]) $(id).addEventListener("click", closeApt);
    $("reqForm").addEventListener("submit", send);
    for (const id of ["rqFrom", "rqTo", "rqPax"]) $(id).addEventListener("change", updateStay);
    for (const id of ["rqFrom", "rqTo"]) $(id).addEventListener("change", checkTaken);
    $("reqForm").addEventListener("input", e => { if (e.target.hasAttribute("aria-invalid")) clearError(); });
    window.addEventListener("popstate", () => {
      // closing: by the Back button (the dialog is still open here) or by our own step back after the dialog closed
      const closing = !!state.open || !!state.stepped, y = window.scrollY;
      syncFromHash();
      if (closing) settle(y); // (if this step opened another apartment instead, settle() leaves everything alone)
    });
    window.addEventListener("hashchange", syncFromHash);

    // on paper the folded texts are printed too
    const opened = [];
    window.addEventListener("beforeprint", () => document.querySelectorAll("main details:not([open])").forEach(d => { d.open = true; opened.push(d); }));
    window.addEventListener("afterprint", () => { for (const d of opened.splice(0)) d.open = false; });

    loadApts();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
