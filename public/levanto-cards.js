/* The apartments of the Levanto start page as HTML: the cards of the list, the details of one apartment and the words its
   own address carries in the head. Two readers: the browser (levanto.js) and the server (src/startPage.js runs this file
   the way it runs the dictionary), so that the page arrives with its apartments in it, for search engines and before any
   script, and both write the same. Plain script: nothing here touches the page, everything goes in and out as text.
   LEVANTO_CARDS({ texts, lang, sampleRequests, href }): lang() is the language to write in, sampleRequests() says whether
   requests to a sample apartment are passed on, href(a) is the address of an apartment. */
(function (root) {
  "use strict";
  const LOCALE = { it: "it-IT", en: "en-GB", fr: "fr-FR" };
  /** The last part of an apartment's address: its number, which is what counts, and its name for the reader. */
  const slug = a => [a.id, String(a.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "")].filter(Boolean).join("-");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  root.LEVANTO_CARDS = Object.assign(({ texts: T, lang, sampleRequests, href }) => {
  /* ---------- texts ---------- */
  const t = (key, vars) => {
    const s = (T[lang()] && T[lang()][key]) ?? T.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
  };
  /** "1 night" / "3 nights": the dictionary holds key_one and key_other. */
  const tn = (key, n, vars) => t(`${key}_${n === 1 ? "one" : "other"}`, { n, ...vars });
  const money = (n, digits) => new Intl.NumberFormat(LOCALE[lang()], { style: "currency", currency: "EUR", minimumFractionDigits: digits ?? (Number.isInteger(n) ? 0 : 2), maximumFractionDigits: digits ?? (Number.isInteger(n) ? 0 : 2) }).format(n);

  /* ---------- one apartment in words, figures and symbols ---------- */
  /** The description in the page's language, else in the first language the host wrote (German too, which the pages do not have); `lang` names that other language. */
  const descOf = a => {
    const d = a.desc || {};
    for (const l of [lang(), "en", "it", "de", "fr"]) if (d[l]) return { text: d[l], lang: l === lang() ? "" : l };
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
  const canAsk = a => !bookable(a) && !contactable(a) && (!a.sample || sampleRequests());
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

  /* ---------- photos ---------- */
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

  /**
   * The order of the list, and the shape of each card. Up to two places with a pool come first and large ("lead"); a
   * place let by the month comes last, on a row of its own ("wide"); the others keep the order they arrived in.
   */
  const LEADS = 2, BY_MONTH = 30; // (30 nights: LONG_STAY in src/listing.js)
  function arrange(apts) {
    const month = apts.filter(a => a.min_nights >= BY_MONTH), rest = apts.filter(a => !month.includes(a));
    const lead = rest.filter(a => (a.features || []).includes("pool")).slice(0, LEADS);
    return { order: [...lead, ...rest.filter(a => !lead.includes(a)), ...month], shape: a => (lead.includes(a) ? " lead" : month.includes(a) ? " wide" : "") };
  }

  /** One apartment of the list. The link leads to the apartment's own address; with the script the details open in the page. */
  function card(a, shape) {
    const feats = a.features || [];
    // The photos open the dialog for the mouse only; keyboard and screen reader use the link below, which is
    // described by the apartment's name. The labels on the photo stay outside the hidden strip.
    // The description is left to the dialog; the CIN stays on the card, as every advert must show it.
    const way = wayOf(a), label = way === "book" ? t("details_book") : way === "contact" ? t("details_contact") : way === "ask" ? t("details_btn") : t("details_only");
    return `<article class="apt-card${shape}" id="apt-${a.id}">
      <div class="phw">${photos(a, false)}${tags(a)}</div>
      <div class="b">
        <div class="head"><h3 id="apt-${a.id}-n">${esc(a.name)}</h3>${price(a)}</div>
        ${(sp => `<ul class="specs${sp.length <= 4 ? " short" : ""}">${sp.map(spec).join("")}</ul>`)(specs(a))}
        ${feats.length ? amenities(feats) : ""}
        <div class="foot"><span class="code">${codes(a)}</span><a class="btn" href="${esc(href(a))}" data-open="${a.id}" aria-describedby="apt-${a.id}-n">${esc(label)}${icon("next")}</a></div>
      </div>
    </article>`;
  }

  /** The whole list, or the line that says it is empty. A card that cannot be written is left out (`failed` hears of it): it must not take the others with it. */
  function cardsOf(apts, failed) {
    if (!apts.length) return `<div class="apts-msg"><span class="ico">${icon("home", "lg")}</span><p><b>${esc(t("apts_empty_t"))}</b></p></div>`;
    const { order, shape } = arrange(apts);
    return order.map(a => { try { return card(a, shape(a)); } catch (e) { failed(a, e); return ""; } }).join("\n");
  }

  /* ---------- the details ---------- */
  /** The tourist tax as the host's rule describes it (mirrors src/tax.js). */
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
  /** The details of one apartment, the left side of the dialog. `reqJump` leads to the form below it on a phone. */
  function details(a) {
    const feats = a.features || [], tax = taxText(a), way = wayOf(a);
    const jumpText = way === "book" ? t("nav_book") : way === "contact" ? t("ct_title") : t("rq_title");
    const row = (ico, label, value, mono) => `<span>${icon(ico)}${esc(label)}</span><span${mono ? ' class="mono"' : ""}>${esc(value)}</span>`;
    const good = [
      a.checkin ? row("clock", t("d_checkin"), a.checkin) : "", a.checkout ? row("clock", t("d_checkout"), a.checkout) : "",
      tax ? row("tax", t("d_tax"), tax) : "", a.cin ? row("shield", "CIN", a.cin, true) : "", a.cir ? row("shield", "CITRA", a.cir, true) : "",
    ].join("");
    return `
      <div class="phw">${photos(a, true)}${tags(a)}</div>
      <div class="b">
        <div class="head"><h2 id="reqName">${esc(a.name)}</h2>${price(a)}</div>
        <ul class="facts">${li(facts(a))}${li(dists(a))}</ul>
        <p class="fit" id="reqFit" role="status" hidden>${icon("users")}<span></span></p>
        ${way ? `<button type="button" class="btn jump" id="reqJump">${esc(jumpText)}${icon("next")}</button>` : ""}
        ${descHtml(a)}
        ${feats.length ? `<div><h3>${esc(t("d_features"))}</h3><ul class="chips">${feats.map(f => `<li class="chip">${featIcon(f)}${esc(t("f_" + f))}</li>`).join("")}</ul></div>` : ""}
        ${good ? `<div><h3>${esc(t("d_good"))}</h3><div class="kv">${good}</div></div>` : ""}
      </div>`;
  }

  /**
   * What the head of the page says at an apartment's own address (search results, link previews, the browser's tab).
   * The description: the figures, then the host's text if there is one in this language, cut at a word; with neither, the site's own.
   */
  function headOf(a) {
    const d = descOf(a), first = shots(a)[0];
    let desc = [facts(a).map(f => f[1]).join(" · "), d.lang ? "" : d.text.replace(/\s+/g, " ")].filter(Boolean).join(". ");
    if (desc.length > 200) desc = desc.slice(0, 200).replace(/\s+\S*$|[\ud800-\udbff]$/, "").replace(/[\s,;:.·–-]+$/, "") + "…";
    return { title: t("apt_title", { name: a.name, town: a.town || "Levanto" }), desc: desc || t("meta_desc"), photo: first ? first.src : "", alt: first ? shotAlt(a, first) : a.name };
  }

  return { esc, icon, t, tn, money, slug, LOCALE, wayOf, bookable, contactable, canAsk, pickable, preview, shots, arrange, cardsOf, details, headOf };
  }, { slug });
})(typeof window !== "undefined" ? window : globalThis);
