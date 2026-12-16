/* Levanto start page: language switch, the apartments from /api/public/apartments, and the dialog with the
   apartment details and the booking-request form. Plain browser script: no framework, no build step.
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
  const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z]{2,}$/i;
  const SITE = document.documentElement.dataset.static ?? null; // the static copy's own path, e.g. "/soggiorno/"; null on the server
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  /**
   * apts: null while loading, then the list. sampleRequests: whether a request to a sample apartment is passed on.
   * open: the apartment shown in the dialog; openSeq counts openings and closings, so that an answer that arrives
   * late knows whether its dialog is still the one on screen. keep: what the visitor typed, for the next apartment;
   * drafts: the message written to each apartment. flash: a note above the list.
   */
  const state = { lang: "en", apts: null, failed: false, loading: false, sampleRequests: false, open: null, openSeq: 0, opener: null, keep: {}, drafts: {}, sent: null, busy: false, flash: null };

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
    renderApts(); renderFlash();
    if (state.open) { renderDialogApt(); fillGuests(state.open); updateStay(); if (!$("reqDone").hidden) renderDone(); }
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
  /** A sample apartment takes requests only where the server passes them on (a local installation, see cfg.demoRequests). */
  const canAsk = a => !a.sample || state.sampleRequests;
  const facts = a => [
    a.sleeps ? ["users", tn("sleeps", a.sleeps)] : null,
    a.bedrooms != null ? ["bed", a.bedrooms === 0 ? t("studio") : tn("bedrooms", a.bedrooms)] : null,
    a.bathrooms ? ["bath", tn("bathrooms", a.bathrooms)] : null,
    a.sqm ? ["area", `${a.sqm} m²`] : null,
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
  const FEATURE_ICON = {"sea_view": "f-sea", "balcony": "f-balcony", "terrace": "f-terrace", "garden": "f-garden", "wifi": "f-wifi", "ac": "f-ac", "washer": "f-washer", "dishwasher": "f-dish", "parking": "f-parking", "lift": "f-lift", "bike_storage": "bike", "board_storage": "board", "family": "f-family", "pets": "f-pets"};
  const featIcon = f => icon(FEATURE_ICON[f] || "check");
  const near = (min, zero, words) => (min === 0 ? [t(zero), t(zero)] : [t("min_n", { n: min }), t(words, { n: min })]);
  const specs = a => [
    a.sleeps ? ["users", String(a.sleeps), tn("sleeps", a.sleeps)] : null,
    a.bedrooms != null ? ["bed", ...(a.bedrooms === 0 ? [t("studio"), t("studio")] : [String(a.bedrooms), tn("bedrooms", a.bedrooms)])] : null,
    a.bathrooms ? ["bath", String(a.bathrooms), tn("bathrooms", a.bathrooms)] : null,
    a.sqm ? ["area", `${a.sqm} m²`, `${a.sqm} m²`] : null,
    a.beach_min != null ? ["beach", ...near(a.beach_min, "beach_0", "beach_min")] : null,
    a.station_min != null ? ["train", ...near(a.station_min, "station_0", "station_min")] : null,
  ].filter(Boolean);
  const spec = ([i, short, words]) => (short === words ? `<li>${icon(i)}<span>${esc(short)}</span></li>`
    : `<li data-tip="${esc(words)}">${icon(i)}<span aria-hidden="true">${esc(short)}</span><span class="sr-only">${esc(words)}</span></li>`);
  const amenities = feats => `<ul class="amen" aria-label="${esc(t("d_features"))}">${feats.map(f => `<li data-tip="${esc(t("f_" + f))}">${featIcon(f)}<span class="sr-only">${esc(t("f_" + f))}</span></li>`).join("")}</ul>`;
  const price = a => (a.price_from ? `<span class="price">${esc(t("price_from")).replace("{price}", `<b>${esc(money(a.price_from))}</b>`)}</span>` : "");
  const tags = a => `<span class="tags">${a.area ? `<span class="chip on-photo">${icon("pin", "sm")}${esc(areaOf(a))}</span>` : ""}${a.sample ? `<span class="chip sample">${esc(t("example"))}</span>` : ""}</span>`;
  const codes = a => [a.cin ? `<b>CIN</b> <span>${esc(a.cin)}</span>` : "", a.cir ? `<b>CITRA</b> <span>${esc(a.cir)}</span>` : ""].filter(Boolean).join("<br>");

  function card(a) {
    const feats = a.features || [], ask = canAsk(a);
    // The picture opens the dialog for the mouse only; keyboard and screen reader use the button below, which is
    // described by the apartment's name. The labels on the picture stay outside the hidden picture button.
    // The description is left to the dialog; the CIN stays on the card, as every advert must show it.
    return `<article class="apt-card" id="apt-${a.id}">
      <div class="phw"><button type="button" class="ph" data-open="${a.id}" tabindex="-1" aria-hidden="true">${a.photo ? `<img src="${esc(a.photo)}" alt="" loading="lazy" width="800" height="600">` : `<span class="none">${icon("home")}</span>`}</button>${tags(a)}</div>
      <div class="b">
        <div class="head"><h3 id="apt-${a.id}-n">${esc(a.name)}</h3>${price(a)}</div>
        ${(sp => `<ul class="specs${sp.length <= 4 ? " short" : ""}">${sp.map(spec).join("")}</ul>`)(specs(a))}
        ${feats.length ? amenities(feats) : ""}
        <div class="foot"><span class="code">${codes(a)}</span><button type="button" class="btn" data-open="${a.id}" aria-describedby="apt-${a.id}-n">${esc(t(ask ? "details_btn" : "details_only"))}${icon("next")}</button></div>
      </div>
    </article>`;
  }
  const hostTile = () => `<article class="apt-card host-tile"><span class="ico">${icon("home", "lg")}</span><h3>${esc(t("tile_t"))}</h3><a class="btn ghost" href="#hosts">${esc(t("tile_btn"))}${icon("next")}</a></article>`;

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
      ? state.apts.map(card).join("") + hostTile()
      : `<div class="apts-msg"><span class="ico">${icon("home", "lg")}</span><p><b>${esc(t("apts_empty_t"))}</b><br>${esc(t("apts_empty_p"))}</p><a class="btn ghost" href="#hosts">${esc(t("tile_btn"))}${icon("next")}</a></div>`;
    const samples = state.apts.filter(a => a.sample).length, all = samples === state.apts.length;
    note.hidden = !samples;
    note.textContent = samples ? t(all ? "apts_sample_all" : "apts_sample_some") : "";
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
    else box.textContent = `${f.apt}: ${errorText(f.code, f.sleeps)}`;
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

  /* ---------- dialog: apartment details on the left, request form on the right ---------- */
  const PANELS = ["reqForm", "reqNo", "reqDone"];
  const showPanel = id => { for (const p of PANELS) $(p).hidden = p !== id; };
  function renderDialogApt() {
    const a = state.open; if (!a) return;
    const feats = a.features || [], tax = taxText(a), ask = canAsk(a);
    const row = (ico, label, value, mono) => `<span>${icon(ico)}${esc(label)}</span><span${mono ? ' class="mono"' : ""}>${esc(value)}</span>`;
    const good = [
      a.checkin ? row("clock", t("d_checkin"), a.checkin) : "", a.checkout ? row("clock", t("d_checkout"), a.checkout) : "",
      tax ? row("tax", t("d_tax"), tax) : "", a.cin ? row("shield", "CIN", a.cin, true) : "", a.cir ? row("shield", "CITRA", a.cir, true) : "",
    ].join("");
    $("reqApt").innerHTML = `
      <div class="ph">${a.photo ? `<img src="${esc(a.photo)}" alt="${esc(t("photo_alt", { name: a.name }))}" width="800" height="600">` : icon("home")}${tags(a)}</div>
      <div class="b">
        <div class="head"><h2 id="reqName">${esc(a.name)}</h2>${price(a)}</div>
        <ul class="facts">${li(facts(a))}${li(dists(a))}</ul>
        ${ask ? `<button type="button" class="btn jump" id="reqJump">${esc(t("rq_title"))}${icon("next")}</button>` : ""}
        ${descHtml(a)}
        ${feats.length ? `<div><h3>${esc(t("d_features"))}</h3><ul class="chips">${feats.map(f => `<li class="chip">${featIcon(f)}${esc(t("f_" + f))}</li>`).join("")}</ul></div>` : ""}
        ${good ? `<div><h3>${esc(t("d_good"))}</h3><div class="kv">${good}</div></div>` : ""}
      </div>`;
    $("reqSample").hidden = !(a.sample && ask);
    const jump = $("reqJump");
    if (jump) jump.onclick = () => { const p = PANELS.map($).find(el => !el.hidden); if (p) p.scrollIntoView({ block: "start" }); };
  }
  function fillGuests(a) {
    const sel = $("rqPax"), max = a.sleeps || 16, cur = Math.min(+sel.value || state.keep.pax || Math.min(2, max), max);
    sel.innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}"${i + 1 === cur ? " selected" : ""}>${esc(tn("guests", i + 1))}</option>`).join("");
  }
  function updateStay() {
    const a = state.open, from = $("rqFrom").value, to = $("rqTo").value, box = $("rqStay");
    if (from) $("rqTo").min = addDays(from, 1);
    if (!a || !isIso(from) || !isIso(to) || to <= from) { box.hidden = true; return; }
    const n = nightsBetween(from, to), pax = +$("rqPax").value || 1, tax = taxFor(a, from, n, pax);
    box.hidden = false;
    box.innerHTML = `<b>${esc(tn("nights", n))} · ${esc(tn("guests", pax))}</b>${tax > 0 ? `<span>${esc(t("stay_tax", { amount: money(tax, 2) }))}</span>` : ""}`;
  }

  /* ---------- the request form ---------- */
  const FIELD = { name: "rqName", email: "rqEmail", dates: "rqFrom", past: "rqFrom", order: "rqTo", too_long: "rqTo", pax: "rqPax", consent: "rqOk" };
  const CODES = ["name", "email", "dates", "past", "order", "too_long", "pax", "consent", "apartment", "slow", "limit", "busy", "network"];
  const errorText = (code, sleeps) => t("e_" + (CODES.includes(code) ? code : "generic"), { n: sleeps || 16, max: MAX_NIGHTS });
  function clearError() {
    $("rqErr").textContent = "";
    document.querySelectorAll("#reqForm [aria-invalid]").forEach(el => { el.removeAttribute("aria-invalid"); el.removeAttribute("aria-describedby"); });
  }
  function showError(code) {
    clearError();
    const err = $("rqErr");
    let el = FIELD[code] ? $(FIELD[code]) : null;
    if (code === "dates" && isIso($("rqFrom").value) && !isIso($("rqTo").value)) el = $("rqTo");
    // The message goes right under the field it is about: on a phone the end of the form is far below the screen.
    const at = el && (el.closest(".two") || el.closest("label"));
    if (at) at.after(err); else $("rqSend").before(err);
    err.textContent = errorText(code, state.open && state.open.sleeps);
    if (el) { el.setAttribute("aria-invalid", "true"); el.setAttribute("aria-describedby", "rqErr"); el.focus(); }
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
    if (v.to_date > addDays(v.from_date, MAX_NIGHTS)) return "too_long";
    if (v.from_date > addDays(today, MAX_AHEAD_DAYS)) return "dates";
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
    state.keep = { name: v.name, email: v.email, phone: v.phone, from_date: v.from_date, to_date: v.to_date, pax: v.pax };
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
      state.keep = { name: v.name, email: v.email, phone: v.phone, from_date: v.from_date, to_date: v.to_date, pax: v.pax };
      delete state.drafts[a.id];
      if (here()) { state.sent = sent; $("rqMsg").value = ""; showPanel("reqDone"); renderDone(); $("reqDone").focus(); }
      else flash({ kind: "sent", sent });
    } else if (result === "sample") {
      // the server does not pass requests to sample apartments on (any more): say so instead of the form
      state.sampleRequests = false; renderApts();
      if (here()) { renderDialogApt(); showPanel("reqNo"); $("reqNo").focus(); }
    } else if (here()) showError(result);
    else flash({ kind: "error", apt: a.name, code: result, sleeps: a.sleeps });
  }
  const summary = s => t("rd_summary", { apt: s.apt, from: longDate(s.from_date), to: longDate(s.to_date), guests: tn("guests", s.pax) });
  function renderDone() {
    const s = state.sent; if (!s) return;
    $("rdSummary").textContent = summary(s);
    $("rdNext").textContent = t("rd_next", { email: s.email });
  }

  /* ---------- opening and closing ---------- */
  function openApt(id, opener) {
    const a = (state.apts || []).find(x => x.id === id); if (!a) return false;
    const dlg = $("req"), today = todayIso();
    if (state.open && state.open !== a) keepForm(); // from one apartment straight to another (Forward, a changed address)
    const k = state.keep;
    state.open = a; state.sent = null; state.openSeq++; state.opener = opener || null;
    if (state.flash) flash(null);
    showPanel(canAsk(a) ? "reqForm" : "reqNo"); clearError(); setBusy(false);
    $("rqFrom").min = today; $("rqFrom").max = addDays(today, MAX_AHEAD_DAYS);
    $("rqFrom").value = k.from_date && k.from_date >= today ? k.from_date : "";
    $("rqTo").value = $("rqFrom").value && k.to_date ? k.to_date : "";
    $("rqTo").min = addDays($("rqFrom").value || today, 1);
    $("rqName").value = k.name || ""; $("rqEmail").value = k.email || ""; $("rqPhone").value = k.phone || "";
    $("rqMsg").value = state.drafts[a.id] || "";
    $("rqOk").checked = false; $("rqWeb").value = ""; $("rqPax").value = "";
    renderDialogApt(); fillGuests(a); updateStay();
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); dlg.focus(); }
    document.documentElement.style.overflow = "hidden";
    $("reqApt").scrollTop = 0; dlg.scrollTop = 0; dlg.querySelector(".req-side").scrollTop = 0;
    // an entry of its own in the history, so that Back closes the dialog instead of leaving the page
    if (location.hash !== "#apt-" + a.id) history.pushState({ lvApt: a.id }, "", "#apt-" + a.id);
    return true;
  }
  function closeApt() { const dlg = $("req"); if (dlg.open) { if (dlg.close) dlg.close(); else { dlg.removeAttribute("open"); onClosed(); } } }
  function onClosed() {
    const a = state.open; if (!a) return;
    keepForm();
    state.open = null; state.openSeq++; document.documentElement.style.overflow = "";
    if (/^#apt-\d+$/.test(location.hash)) {
      // opened by a click: step back over the entry added for it; opened by a link from outside: there is none
      if (history.state && history.state.lvApt) history.back(); else history.replaceState(null, "", "#apartments");
    }
    // back to where the visitor was: the button that opened the dialog, or the apartment's card after a link
    const back = state.opener && state.opener.isConnected ? state.opener : document.querySelector(`#apt-${a.id} .foot .btn`);
    state.opener = null;
    if (back) back.focus();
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

  /* ---------- wiring ---------- */
  function init() {
    const lang = firstLang();
    if (!lang) return; // the static copy's own address is on its way to the page of the visitor's language
    state.lang = lang;
    applyLang(true);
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
      const b = e.target.closest("[data-open]"); if (!b) return;
      // the picture is not reachable by keyboard: give the focus back to the card's real button afterwards
      openApt(+b.dataset.open, b.closest(".apt-card").querySelector(".foot .btn"));
    });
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
    $("reqForm").addEventListener("input", e => { if (e.target.hasAttribute("aria-invalid")) clearError(); });
    window.addEventListener("popstate", syncFromHash);
    window.addEventListener("hashchange", syncFromHash);

    // on paper the folded texts are printed too
    const opened = [];
    window.addEventListener("beforeprint", () => document.querySelectorAll("main details:not([open])").forEach(d => { d.open = true; opened.push(d); }));
    window.addEventListener("afterprint", () => { for (const d of opened.splice(0)) d.open = false; });

    loadApts();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
