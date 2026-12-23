let D = null, tab = "today", view = {};
const $ = id => document.getElementById(id);
const period = new Date().toISOString().slice(0, 7);
const prevPeriod = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 7);
const today = new Date().toISOString().slice(0, 10);

/* ---------- building blocks: icons, tooltips, sections, KPI tiles ---------- */
const ic = (n, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${n}"></use></svg>`;
/** Small ⓘ that explains itself on hover / focus — replaces help paragraphs. */
const tip = (t, cls = "") => `<span class="tip${cls ? " " + cls : ""}" tabindex="0" role="img" aria-label="${esc(t)}" data-tip="${esc(t)}">${ic("info")}</span>`;
/** Label text with an optional tooltip. */
const lab = (text, t) => `<span class="lt">${text}${t ? tip(t) : ""}</span>`;
/** Icon-only button; the label becomes the tooltip. */
const ibtn = (icon, label, onclick, cls = "ghost sm") => `<button class="btn ib ${cls}" type="button" data-tip="${esc(label)}" aria-label="${esc(label)}" onclick="${onclick}">${ic(icon)}</button>`;
const ilink = (icon, label, href, cls = "ghost sm") => `<a class="btn ib ${cls}" data-tip="${esc(label)}" aria-label="${esc(label)}" href="${href}" target="_blank">${ic(icon)}</a>`;
/** Round status icon with a tooltip. */
const stat = (cls, icon, t) => `<span class="st ${cls}" data-tip="${esc(t)}" role="img" aria-label="${esc(t)}">${ic(icon)}</span>`;
/** A value as an argument inside an onclick="…" attribute: JSON, with everything escaped that could end the attribute or, once the browser has decoded it, the text in it. */
const arg = v => esc(JSON.stringify(v));
const iw = (icon, cls, text, t) => `<span class="iw" ${t ? `data-tip="${esc(t)}"` : ""}>${ic(icon, cls)}${text}</span>`;
const IMG = { today: "/img/building.png", stats: "/img/building.png", st: "/img/building.png", lt: "/img/building.png", portals: "/img/building.png", account: "/img/building.png" };
const head = (title, sub, actions = "", img) => { $("pageTitle").innerHTML = title; $("pageSub").innerHTML = sub || ""; $("pageActions").innerHTML = actions; const im = $("pageImg"); const src = img === undefined ? IMG[tab] : img; if (src) im.src = src; else im.removeAttribute("src"); };
const section = (title, rows, empty, link = "", icon = "") => `<div class="section"><div class="sec-head"><h3>${icon ? ic(icon) : ""}${title}</h3>${link}</div>${rows.length ? rows.join("") : `<div class="empty">${ic("check-c")}<span>${empty}</span></div>`}</div>`;
const item = (title, sub, actions = "") => `<div class="item"><div class="t"><b>${title}</b><span>${sub}</span></div>${actions ? `<div class="actions">${actions}</div>` : ""}</div>`;
const kpi = (label, value, sub, cls = "", icon = "") => `<div class="kpi ${cls}"><span class="l">${icon ? ic(icon) : ""}${label}</span><b class="num">${value}</b>${sub ? `<span class="s">${sub}</span>` : ""}</div>`;
const thumb = a => a.photo ? `<img class="thumb" src="${esc(a.photo)}" alt="" loading="lazy">` : `<span class="thumb">${ic("photo", "lg")}</span>`;
const tabLink = (t, text) => `<a onclick="setTab('${t}')" style="cursor:pointer">${text}</a>`;
const LOCALE = () => ({ it: "it-IT", de: "de-DE", fr: "fr-FR" })[LANG] || "en-GB";
const dayName = d => new Date(d + "T12:00:00").toLocaleDateString(LOCALE(), { weekday: "short", day: "numeric", month: "short" });
const longDate = d => new Date(d + "T12:00:00").toLocaleDateString(LOCALE(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const host = u => { try { return new URL(u).host; } catch { return u || ""; } };
/** "2 apartments" in the current language: the dictionary holds the singular and the plural word. */
const plural = (n, w) => `${esc(n)} ${n === 1 ? _(w) : _(w + "s")}`;
const KIND = () => ({ alloggiati: _("Police"), comune: _("Comune"), istat: "ISTAT" });
/** Where a booking or a closed range came from; "manual" is what the host entered here. */
const SRC = () => ({ manual: _("Direct"), airbnb: "Airbnb", booking: "Booking.com", vrbo: "Vrbo", holidu: "Holidu", ical: "iCal" });
const srcName = s => SRC()[s || "manual"] || "iCal", srcClass = s => (SRC()[s || "manual"] ? s || "manual" : "ical");
/** A cancelled booking stays in the list, but it is no stay: not counted, not in the calendar. */
const live = b => b.status !== "cancelled";
const closeModals = () => document.querySelectorAll(".modal").forEach(x => x.remove());

/* ---------- language: IT / EN / DE buttons on every page (sidebar + login) ---------- */
function langButtons() { return ["it", "en", "de", "fr"].map(l => `<button type="button" class="${LANG === l ? "on" : ""}" onclick="chooseLang('${l}')">${l.toUpperCase()}</button>`).join(""); }
function chooseLang(l) { setLang(l); try { localStorage.setItem("sg_lang", l); } catch {} applyLang(); if (D) render(); }
/** Static texts carry data-i18n="key"; everything built in JS goes through _() at render time. */
function applyLang() {
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = _(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach(el => { el.placeholder = _(el.dataset.i18nPh); });
  document.querySelectorAll(".langs").forEach(el => { el.innerHTML = langButtons(); });
  document.title = "Soggiorno · " + _("Host");
}
(() => { let l = null; try { l = localStorage.getItem("sg_lang"); } catch {} setLang(l || detectLang()); })();

async function boot() {
  applyLang();
  const { owner, demo, register } = await api("/auth/me");
  if (!owner) { loginOffers(demo, register); $("login").hidden = false; $("app").hidden = true; $("topActions").innerHTML = ""; return; }
  $("who").textContent = owner.name; $("login").hidden = true; $("app").hidden = false;
  $("topActions").innerHTML = `<button class="back" onclick="api('/auth/logout',{method:'POST'}).then(boot)">${ic("logout", "sm")}${_("Log out")}</button>`;
  const q = new URLSearchParams(location.search); if (q.get("subscribed")) { toast(_("Subscription active — thank you")); history.replaceState({}, "", location.pathname); }
  await reload();
}
/**
 * What the login form offers on this installation (the server says so with /auth/me): the demo account, whose password
 * is public, is filled in only where it may log in, and a new host account is offered only where registration is open.
 */
function loginOffers(demo, register) {
  if (demo && !$("lEmail").value && !$("lPass").value) { $("lEmail").value = "demo@soggiorno.test"; $("lPass").value = "demo1234"; }
  $("lNew").hidden = register === false;
}
async function reload() { D = await api("/owner/dashboard"); render(); }
async function doLogin(e) { e.preventDefault(); $("lErr").textContent = ""; try { await api("/auth/login", { method: "POST", body: { email: $("lEmail").value, password: $("lPass").value } }); boot(); } catch (err) { $("lErr").textContent = err.message; } }
function showRegister() {
  modal(`<h3>${ic("user")}${_("New host account")}</h3><label>${_("Name")}<input id="rName"></label><label>${_("E-mail")}<input id="rEmail" type="email"></label><label>${_("Password (8+)")}<input id="rPass" type="password"></label><p class="err" id="rErr"></p><button class="btn" id="rGo">${_("Create")}</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { try { await api("/auth/register", { method: "POST", body: { name: m.querySelector("#rName").value, email: m.querySelector("#rEmail").value, password: m.querySelector("#rPass").value } }); m.remove(); boot(); } catch (e) { m.querySelector("#rErr").textContent = e.message; } };
  });
}
function showForgot() {
  modal(`<h3>${ic("key")}${_("Reset password")}</h3><label>${_("E-mail")}<input id="fEmail" type="email"></label><button class="btn" id="fGo">${_("Send link")}</button><p class="hint" id="fMsg"></p>`, m => {
    m.querySelector("#fGo").onclick = async () => { await api("/auth/forgot", { method: "POST", body: { email: m.querySelector("#fEmail").value } }); m.querySelector("#fMsg").innerHTML = `${ic("mail")}${_("Sent if the address exists. Without SMTP the link is in the server's log.")}`; };
  });
}
function setTab(t) { tab = t; view = {}; render(); }
function render() {
  applyLang();
  ["today", "stats", "st", "lt", "portals", "account"].forEach(k => $("tab-" + k).hidden = k !== tab);
  document.querySelectorAll(".nav [data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  const choose = `<a onclick="subscribe()" style="cursor:pointer;font-weight:600">${_("Choose a plan")}</a>`;
  $("planBar").innerHTML = D.plan.plan === "free" ? _("Free plan") : D.plan.ok ? (D.plan.status === "trialing" ? `${_("Trial until {d}", { d: D.plan.trialEnds })} · ${choose}` : `${esc(D.plan.plan)} ${_("plan")}`) : `<span class="err">${_("Trial ended")}</span> · ${choose}`;
  const n = D.deadlines.length + awaiting().length + requests().length + clashes().length;
  $("todayCount").textContent = n; $("todayCount").hidden = !n;
  ({ today: renderToday, stats: renderStats, st: renderST, lt: renderLT, portals: renderPortals, account: renderAccount })[tab]();
}
const ST = () => D.apartments.filter(a => a.type === "ST"), LT = () => D.apartments.filter(a => a.type === "LT");
let filingsCache = [];
const awaiting = () => filingsCache.filter(f => f.status === "awaiting-review");
/** Open booking requests sent from the public Levanto page. */
const requests = () => D.enquiries || [];
/** Entries of one apartment's calendar that share a night (dashboard → overlaps). */
const clashes = () => D.overlaps || [];

/* ---------- TODAY ---------- */
async function renderToday() {
  filingsCache = await api("/owner/filings");
  const pendingDocs = LT().flatMap(a => a.docs.filter(d => d.status === "pending").map(d => ({ ...d, apt: a })));
  const overdue = LT().filter(a => a.light === "r");
  const overdueSum = overdue.reduce((s, a) => s + (a.current?.amount || 0), 0);
  const upcoming = ST().flatMap(a => a.bookings.filter(b => live(b) && b.from_date > today && b.from_date <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)).map(b => ({ ...b, apt: a })));
  const late = D.deadlines.filter(d => d.hoursLeft <= 0).length;
  const n = D.deadlines.length + awaiting().length + requests().length + clashes().length;
  // requests may lie up to two years ahead: the year is shown when it is not the current one; what a visitor typed may be one long unbroken string
  const dy = d => dayName(d) + (d.slice(0, 4) === today.slice(0, 4) ? "" : " " + d.slice(0, 4)), wrap = s => `<span style="overflow-wrap:anywhere">${s}</span>`;
  const rq = requests().map(e => item(`${wrap(esc(e.name))} <span class="muted">· ${esc(e.apt_name)}</span>`, `${dy(e.from_date)} → ${dy(e.to_date)} · ${plural(e.pax, "guest")}${e.message ? ` · ${wrap(esc(e.message.length > 90 ? e.message.slice(0, 90) + "…" : e.message))}` : ""}`, `${ibtn("check", _("Accept and create the booking"), `acceptRequest(${e.id})`, "sm")}${ibtn("eye", _("Open request"), `requestDetail(${e.id})`)}`));
  const cl = clashes().map(clashItem);
  head(_("Today"), `${longDate(today)} · ${n ? _("<b>{n}</b> to decide", { n }) : _("all clear")}`, `${ibtn("play", _("Run the hourly jobs now"), "api('/owner/jobs/run',{method:'POST'}).then(()=>{toast(_('Jobs ran'));reload()})", "ghost")}${ST().length ? `<button class="btn" onclick="bookingForm(${ST()[0].id})">${ic("plus")}${_("Booking")}</button>` : ""}`);
  const dl = D.deadlines.map(d => item(`${esc(d.guest_name)} <span class="muted">· ${esc(d.apt)}</span>`, `${d.hoursLeft <= 0 ? pill("bad", _("Deadline passed")) : pill(d.problems.length ? "warn" : "good", _("{h} h left", { h: d.hoursLeft }))}${d.problems.length ? " · " + esc(d.problems.join("; ")) : ""}`, `${d.problems.length ? "" : ibtn("send", _("File with the police now"), `fileNow(${d.id})`, "sm")}${ibtn("eye", _("Open booking"), `bookingDetail(${d.id})`)}`));
  const aw = awaiting().map(f => item(`${esc(KIND()[f.kind] || f.kind)} <span class="muted">· ${esc(f.apt_name)} · ${esc(JSON.parse(f.payload || "{}").period)}</span>`, _("Filled in, stopped before submit"), `${ilink("eye", _("Screenshot"), `/api/owner/filings/${f.id}/screenshot`)}${ibtn("check", _("Approve and submit"), `approveFiling(${f.id})`, "sm")}`));
  const arr = upcoming.map(b => item(`${esc(b.guest_name)} <span class="muted">· ${esc(b.apt.name)}</span>`, `${dayName(b.from_date)} → ${dayName(b.to_date)} · ${plural(b.pax, "guest")}${b.email ? "" : ` · <span class="pill warn" data-tip="${_("No e-mail: send the check-in link through the booking platform")}"><i></i>${_("no e-mail")}</span>`}`, `<span class="muted num small">${b.guests}/${esc(b.pax)} IDs</span>${ibtn("eye", _("Open booking"), `bookingDetail(${b.id})`)}`));
  const od = overdue.map(a => item(`${esc(a.name)} <span class="muted">· ${esc(a.tenant?.name)}</span>`, `${pill("bad", eur(a.current?.amount))} ${_("due")} ${esc(a.current?.due_date)} · ${plural(a.reminders.filter(r => r.invoice_id === a.current?.id).length, "reminder")}`, ibtn("eye", _("Open apartment"), `view={apt:${a.id}};setTabKeep('lt')`)));
  const docs = pendingDocs.map(d => item(`${esc(d.apt.tenant?.name)} <span class="muted">· ${esc(d.apt.name)}</span>`, `${esc(d.kind)} · <a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a>`, `${ibtn("check", _("Accept"), `docStatus(${d.id},'accepted')`)}${ibtn("x", _("Reject…"), `docStatusReject(${d.id})`)}`));
  const ai = D.features.aiStatus || {}, cal = ST().filter(a => a.ical_urls).length;
  $("tab-today").innerHTML = `<div class="kpis">
    ${kpi(_("Police filings"), D.deadlines.length, late ? _("{n} past the deadline", { n: late }) : D.deadlines.length ? _("deadline running") : _("none due"), late ? "bad" : D.deadlines.length ? "warn" : "", "shield")}
    ${kpi(_("To review"), awaiting().length, awaiting().length ? _("stopped before submit") : _("no drafts"), awaiting().length ? "warn" : "", "eye")}
    ${kpi(_("Documents"), pendingDocs.length, pendingDocs.length ? _("tenant uploads") : _("all accepted"), "", "doc")}
    ${kpi(_("Overdue rent"), eur(overdueSum), overdue.length ? _("{a} of {b} tenants", { a: overdue.length, b: LT().filter(a => a.tenant).length }) : _("all paid"), overdue.length ? "bad" : "", "euro")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div>
     ${cl.length ? section(`${_("Calendar: overlapping entries")}${tip(_("Two entries of one apartment share a night. Portals re-read this calendar only every few hours, so two guests can book the same nights in between. Sort it out with the guests or the portal; the line goes when the entries no longer overlap."))}`, cl, "", "", "warn") : ""}
     ${rq.length || ST().some(a => a.listed) ? section(_("Booking requests"), rq, _("No open requests"), `<a href="/#apartments" target="_blank">${_("Levanto page")}</a>`, "inbox") : ""}
     ${section(_("Police filings"), dl, _("Nothing due"), tabLink("st", _("All bookings")), "shield")}
     ${section(_("Awaiting review"), aw, _("Nothing to review"), tabLink("portals", _("Filing log")), "eye")}
     ${section(_("Arriving this week"), arr, _("No arrivals"), "", "calendar")}
    </div>
    <div>
     ${section(_("Overdue rent"), od, _("All paid"), tabLink("lt", _("All tenants")), "euro")}
     ${section(_("Tenant documents"), docs, _("No uploads"), "", "doc")}
     <div class="section"><div class="sec-head"><h3>${ic("bolt")}${_("Automation")}${tip(_("Every 15 minutes: calendar import. Hourly: guest reminders (3 days, 1 day, arrival), deadline alerts, auto-filing, autopay. Daily: rent reminders, backup. Monthly on the 3rd: comune and ISTAT drafts for opted-in apartments."))}</h3></div>
      <div style="display:flex;flex-direction:column;gap:12px;padding:14px 0">
       <label class="check"><input type="checkbox" ${D.settings.auto_file ? "checked" : ""} onchange="api('/owner/settings',{method:'PUT',body:{auto_file:this.checked}}).then(()=>toast(_('Saved')))"><span>${_("File with the police automatically once a booking is verified")}</span></label>
       <div class="meta">
        ${iw("id", "good", _("ID reading · local OCR"), _("The machine-readable zone is read on this server; nothing leaves it"))}
        ${D.features.ai ? iw("ai", "good", `AI · ${esc(ai.model || "")}${ai.local ? " (" + _("local") + ")" : ""}`, _("Reads printed ID sides and pre-fills portal forms")) : ai.enabled ? iw("ai", "bad", _("AI not reachable"), ai.detail || _("Check the AI settings in .env")) : iw("ai", "", _("AI off"), _("Optional: set AI_PROVIDER in .env — Mistral, Gemini, Anthropic or a local Ollama"))}
        ${D.features.codeTables ? iw("list", "good", _("Code tables"), _("Alloggiati Web code tables loaded")) : iw("list", "warn", _("Code tables missing"), _("Portals → sync the Alloggiati code tables"))}
        ${iw("calendar", cal ? "good" : "", `${_("Calendar sync")} · ${cal}`, _("Apartments importing a portal's calendar (Airbnb, Booking.com, Vrbo, Holidu)"))}
        ${iw("bell", D.settings.enabled ? "good" : "warn", `${_("Rent reminders")} · ${D.settings.enabled ? _("on") : _("paused")}`, _("Long-term → Overdue reminders"))}
       </div>
      </div></div>
    </div></div>`;
}
function setTabKeep(t) { tab = t; render(); }
/** One side of an overlap in words: whose entry, and its dates. */
function clashSide(e) {
  const dm = d => new Date(d + "T12:00:00").toLocaleDateString(LOCALE(), { day: "numeric", month: "short" });
  const dates = `<span class="num">${dm(e.from_date)} → ${dm(e.to_date)}</span>`;
  if (e.kind === "booking") return `${esc(e.guest_name)} <span class="tag">${esc(srcName(e.source))}</span> ${dates}`;
  return `${e.source === "manual" ? _("Blocked") : _("Closed on {p}", { p: esc(srcName(e.source)) })} ${dates}`;
}
function clashItem(c) {
  const open = ibtn("calendar", _("Open the calendar"), `view={apt:${c.apartment_id},month:'${c.from_date.slice(0, 7)}'};setTabKeep('st')`);
  const bookings = [c.a, c.b].filter(e => e.kind === "booking").map(e => ibtn("eye", `${_("Open booking")}: ${e.guest_name}`, `bookingDetail(${e.id})`)).join("");
  const title = `${esc(c.apt_name)} <span class="muted">· ${dayName(c.from_date)} → ${dayName(c.to_date)}</span>`;
  if (!c.mirror) return item(title, `${clashSide(c.a)} ↔ ${clashSide(c.b)}`, `${bookings}${open}`);
  // a range a portal shows as closed on nights already taken here: its copy of this calendar, or a reservation made there
  const k = c.a.state === "mirror" ? c.a : c.b, other = k === c.a ? c.b : c.a, p = esc(srcName(k.source));
  return item(title, `${_("{p} also shows these nights as not available", { p })} · ${clashSide(other)}<br>${_("If a guest booked there, it is a double booking. If it is only {p}'s copy of this calendar, set it aside.", { p })}`,
    `${ibtn("x", _("Only a copy: set aside"), `unblock(${k.id})`)}${ibtn("user-check", _("A reservation: add the guest"), `bookingForm(${c.apartment_id},null,{block:{id:${k.id},from_date:'${k.from_date}',to_date:'${k.to_date}',source:'${srcClass(k.source)}'}})`)}${open}`);
}

/* ---------- booking requests from the Levanto page ---------- */
function acceptRequest(id) { const e = requests().find(x => x.id === id); if (e) bookingForm(e.apartment_id, e); }
function requestDetail(id) {
  const e = requests().find(x => x.id === id); if (!e) return;
  const mail = `mailto:${encodeURIComponent(e.email)}?subject=${encodeURIComponent(`${e.apt_name}: ${e.from_date} → ${e.to_date}`)}`;
  const n = Math.round((Date.parse(e.to_date) - Date.parse(e.from_date)) / 864e5);
  modal(`<h3>${ic("inbox")}${_("Booking request")}</h3>
   <div class="kv"><span>${_("Apartment")}</span><span>${esc(e.apt_name)}</span><span>${_("Guest")}</span><span>${esc(e.name)}</span><span>${_("E-mail")}</span><span><a href="${mail}">${esc(e.email)}</a></span>${e.phone ? `<span>${_("Phone")}</span><span>${esc(e.phone)}</span>` : ""}<span>${_("Dates")}</span><span class="num">${esc(e.from_date)} → ${esc(e.to_date)} · ${plural(n, "night")}</span><span>${_("Guests")}</span><span>${esc(e.pax)}</span><span>${_("Language")}</span><span>${esc((e.lang || "").toUpperCase())}</span><span>${_("Sent on")}</span><span class="num">${esc(e.created_at ? new Date(e.created_at.replace(" ", "T") + "Z").toLocaleString(LOCALE(), { dateStyle: "medium", timeStyle: "short" }) : "")}</span></div>
   ${e.message ? `<div class="notice info"><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(e.message)}</p></div>` : ""}
   <div class="actions"><button class="btn" id="qGo">${ic("check")}${_("Accept and create the booking")}</button><a class="btn ghost" href="${mail}">${ic("mail")}${_("Reply by e-mail")}</a><button class="btn ghost danger" id="qNo">${ic("x")}${_("Decline")}</button></div>`, m => {
    m.querySelector("#qGo").onclick = () => { m.remove(); acceptRequest(id); };
    m.querySelector("#qNo").onclick = async () => { const b = m.querySelector("#qNo"); if (!b.dataset.sure) { b.dataset.sure = "1"; b.innerHTML = `${ic("x")}${_("Really decline?")}`; return; } try { await api(`/owner/enquiries/${id}`, { method: "PUT", body: { status: "declined" } }); m.remove(); toast(_("Request declined")); reload(); } catch (err) { toast(_(err.message)); reload(); } };
  });
}
async function fileNow(id) { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); toast(`${_("Filing")}: ${r.status}${r.error ? " – " + r.error : ""}`); reload(); }
async function approveFiling(id) { try { const r = await api(`/owner/filings/${id}/submit`, { method: "POST" }); toast(`${_("Submitted")}: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { toast(e.message); } reload(); }
async function docStatus(id, status, note) { await api(`/owner/documents/${id}/status`, { method: "PUT", body: { status, note } }); toast(status === "accepted" ? _("Accepted") : _("Rejected — tenant notified")); reload(); }
function docStatusReject(id) { modal(`<h3>${ic("x")}${_("Reject document")}</h3><label>${lab(_("Reason"), _("Sent to the tenant with the rejection"))}<input id="rn" placeholder="${_("e.g. second page missing")}"></label><button class="btn" id="go">${_("Reject and notify")}</button>`, m => { m.querySelector("#go").onclick = () => { docStatus(id, "rejected", m.querySelector("#rn").value); m.remove(); }; }); }

/* ---------- STATS ---------- */
function renderStats() {
  const bks = ST().flatMap(a => a.bookings.filter(live).map(b => ({ ...b, apt: a })));
  const month = bks.filter(b => b.from_date.startsWith(period));
  const tax = month.reduce((s, b) => s + b.tax, 0), taxOpen = month.filter(b => !b.tax_paid).reduce((s, b) => s + b.tax, 0);
  const ltRev = LT().reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltPaid = LT().filter(a => a.light === "g" && a.tenant).reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltOpen = LT().filter(a => a.light === "y" || a.light === "r").reduce((s, a) => s + a.rent + a.utilities, 0);
  const filed = month.filter(b => b.status === "filed").length;
  head(_("Stats"), `${new Date().toLocaleDateString(LOCALE(), { month: "long", year: "numeric" })} · ${_("all properties")}`);
  $("tab-stats").innerHTML = `<div class="kpis">
    ${kpi(_("Properties"), D.apartments.length, `${ST().length} ${_("short-term")} · ${LT().length} ${_("long-term")}`, "", "home")}
    ${kpi(_("Rent this month"), eur(ltRev), `${_("paid")} ${eur(ltPaid)} · ${_("open")} ${eur(ltOpen)}`, "", "euro")}
    ${kpi(_("Tourist tax"), eur(tax), `${eur(taxOpen)} ${_("not collected yet")}`, "", "tax")}
    ${kpi(_("Police filings"), `${filed}/${month.length}`, _("arrivals this month"), "", "shield")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>${ic("euro")}${_("Rent collection")}</h3><span class="muted small">${_("this month")}</span></div><div style="display:grid;gap:12px;padding:14px 0"><div class="bars">
      <div class="barrow"><span>${_("Paid")}</span><div class="track"><div class="fill lt" style="width:${ltRev ? Math.round(ltPaid / ltRev * 100) : 0}%"></div></div><span class="r num">${eur(ltPaid)}</span></div>
      <div class="barrow"><span>${_("Open")}</span><div class="track"><div class="fill" style="width:${ltRev ? Math.round(ltOpen / ltRev * 100) : 0}%;background:var(--warn)"></div></div><span class="r num">${eur(ltOpen)}</span></div></div>
     <div class="legend">${["g", "y", "r"].map(l => `<span class="iw">${lightHtml(l)}${LT().filter(a => a.light === l).length} ${l === "g" ? _("paid") : l === "y" ? _("due") : _("overdue")}</span>`).join("")}</div>
     <p class="hint">${ic("safe")}${_("Deposits held")}: <b class="num" style="color:var(--fg)">${eur(LT().reduce((s, a) => s + a.deposit, 0))}</b></p></div></div>
    <div class="section"><div class="sec-head"><h3>${ic("tax")}${_("Tourist tax paid")}${tip(_("Payments recorded per month — Short-term → apartment → Tax paid"))}</h3><span class="muted small">${_("per month")}</span></div><div style="padding:14px 0">${taxChart()}</div></div></div>`;
}
function taxChart() {
  const rows = D.taxHistory; if (!rows.length) return `<p class="hint">${ic("info")}${_("No payments recorded yet")}</p>`;
  const W = 520, H = 180, pl = 44, pb = 26, pt = 10, iw = W - pl - 10, ih = H - pt - pb, max = Math.ceil(Math.max(...rows.map(r => r.paid)) / 100) * 100 || 100;
  const y = v => pt + ih - v / max * ih, bw = iw / rows.length, barW = Math.min(36, bw * .6);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${_("Tourist tax paid")}">`;
  [0, .5, 1].forEach(f => s += `<g class="grid"><line x1="${pl}" x2="${W - 10}" y1="${y(max * f)}" y2="${y(max * f)}"/></g><text x="${pl - 6}" y="${y(max * f) + 4}" text-anchor="end">€${max * f}</text>`);
  rows.forEach((r, i) => { const x = pl + i * bw + (bw - barW) / 2; s += `<rect x="${x}" y="${y(r.paid)}" width="${barW}" height="${y(0) - y(r.paid)}" rx="4" fill="var(--accent)"><title>${esc(r.period)}: ${eur(r.paid)}</title></rect><text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle">${esc(r.period.slice(5))}/${esc(r.period.slice(2, 4))}</text>`; });
  return s + `</svg>`;
}

/* ---------- SHORT-TERM ---------- */
function renderST() {
  if (view.apt) return renderSTDetail(view.apt);
  head(_("Short-term"), plural(ST().length, "apartment"), `<button class="btn" onclick="aptForm('ST')">${ic("plus")}${_("Apartment")}</button>`);
  $("tab-st").innerHTML = `<div class="grid" style="gap:10px">` +
    ST().map(a => { const up = a.bookings.filter(b => live(b) && b.to_date >= today); const due = D.deadlines.filter(d => d.apt === a.name).length; return `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
      ${thumb(a)}<div class="body"><h3>${esc(a.name)}</h3><p>${esc(a.city)} · ${esc(a.address)}</p><div class="meta">${iw("clock", "", `${esc(a.checkin)} – ${esc(a.checkout)}`, _("Check-in · check-out"))}${a.ical_urls ? (a.feeds.some(f => f.at && !f.ok) ? iw("calendar", "bad", _("Calendar"), _("A portal's calendar could not be read")) : iw("calendar", "good", _("Calendar"), _("Calendar synced"))) : ""}${a.comune_portal_id || a.istat_portal_id ? iw("portals", "good", _("Declarations"), _("Monthly declarations set up")) : ""}${a.listed ? (a.not_shown ? iw("eye", "warn", _("Levanto page"), _(NOT_SHOWN[a.not_shown])) : iw("eye", "good", _("Levanto page"), _("Shown on the public Levanto page"))) : ""}</div></div>
      <div class="side-info">${due ? pill("warn", `${plural(due, "filing")} ${_("due")}`) : pill("good", _("Up to date"))}<span class="muted num small">${up.length} ${_("upcoming")} · ${plural(a.bookings.filter(live).length, "booking")}</span></div></div>`; }).join("") + `</div>` + (ST().length ? "" : `<div class="empty">${ic("home")}<span>${_("No apartments yet")}</span></div>`);
}
function renderSTDetail(id) {
  const a = ST().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const month = a.bookings.filter(b => live(b) && b.from_date.startsWith(period)), tax = month.reduce((s, b) => s + b.tax, 0);
  const src = srcName;
  head(`<button class="back" onclick="view={};render()">${ic("back", "sm")}${_("Short-term")}</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}`,
    `<button class="btn" onclick="bookingForm(${a.id})">${ic("plus")}${_("Booking")}</button>${a.ical_urls ? ibtn("refresh", _("Read the portals' calendars now"), `syncCalendar(${a.id})`, "ghost") : ""}${ibtn("tax", _("Record a tourist-tax payment"), `taxPaidForm(${a.id},${tax.toFixed(2)})`, "ghost")}${ilink("download", `ISTAT CSV ${prevPeriod}`, `/api/owner/apartments/${a.id}/istat.csv?period=${prevPeriod}`, "ghost")}${ibtn("edit", _("Edit apartment"), `aptForm('ST',${a.id})`, "ghost")}${photoActions(a)}`, a.photo || IMG.st);
  $("tab-st").innerHTML = `<div class="kpis">
    ${kpi(_("Check-in · out"), `<span style="font-size:18px">${esc(a.checkin)} · ${esc(a.checkout)}</span>`, "", "", "clock")}
    ${kpi(_("Guests this month"), month.reduce((s, b) => s + (+b.pax || 0), 0), plural(month.length, "arrival"), "", "users")}
    ${kpi(_("Tourist tax"), eur(tax), `${eur(a.rules.rate)}/${_("night")} · ${_("under {n} exempt", { n: esc(a.rules.exempt_under_age) })}${a.rules.max_nights ? ` · ${_("max {n} nights", { n: esc(a.rules.max_nights) })}` : ""}`, "", "tax")}
    <div class="kpi"><span class="l">${ic("portals")}${_("Declarations")}</span><div class="actions" style="gap:12px">${a.comune_portal_id ? pill("good", _("Comune")) : pill("", _("Comune"))} ${a.istat_portal_id ? pill("good", "ISTAT") : pill("", "ISTAT")}</div><span class="s">${a.auto_portal_filing ? _("drafted on the 3rd") : _("manual")}</span></div>
   </div>
   ${calendarSection(a)}
   <div class="section"><div class="sec-head"><h3>${ic("list")}${_("Bookings")}</h3><span class="muted small">${a.bookings.filter(live).length} ${_("total")}</span></div>
   <div class="tablewrap"><table><thead><tr><th>${_("Guest")}</th><th>${_("Dates")}</th><th class="r">Pax</th><th class="r">${_("Tax")}</th><th>IDs</th><th>${_("Police")}</th><th></th></tr></thead><tbody>` +
    a.bookings.map(b => { const f = b.filings.find(x => x.kind === "alloggiati"); return `<tr${live(b) ? "" : ' class="off"'}><td>${esc(b.guest_name)}${b.source && b.source !== "manual" ? ` <span class="tag">${src(b.source)}</span>` : ""}<span class="sub">${esc(b.email || _("no e-mail"))}</span></td><td class="num">${esc(b.from_date)} → ${esc(b.to_date)}<span class="sub">${plural(b.nights, "night")}</span></td><td class="r num">${esc(b.pax)}</td><td class="r num">${live(b) ? `${eur(b.tax)}<br>${b.tax_paid ? pill("good", _("Paid")) : pill("warn", _("Open"))}` : "–"}</td><td>${!live(b) ? "" : b.guests >= b.pax ? pill("good", _("In")) : pill("warn", `${b.guests}/${b.pax}`)}${b.id_verified ? " " + pill("good", _("Verified")) : ""}</td><td>${!live(b) ? pill("", _("Cancelled")) : b.status === "filed" ? (b.not_filed.length ? pill("warn", _("Guest not reported")) : pill("good", _("Filed"))) : f ? statusPill(f.status) : b.readiness.length ? pill("", _("Not ready")) : pill("warn", _("Ready"))}</td><td class="actions">${ibtn("eye", _("Open booking"), `bookingDetail(${b.id})`)}</td></tr>`; }).join("") +
    `</tbody></table></div></div>
   <div class="section"><div class="sec-head"><h3>${ic("receipt")}${_("Tax payments")}</h3></div>
   ${a.taxPaid.length ? `<div class="tablewrap"><table><thead><tr><th>${_("Period")}</th><th class="r">${_("Amount")}</th><th>${_("Paid")}</th><th>${_("Reference")}</th><th></th></tr></thead><tbody>${a.taxPaid.map(t => `<tr><td>${esc(t.period)}</td><td class="r num">${eur(t.amount)}</td><td class="muted">${t.paid_at.slice(0, 10)}</td><td class="muted">${esc(t.reference || "")}</td><td class="actions">${t.has_receipt ? ilink("receipt", _("Open the receipt"), `/api/owner/tax-payments/${t.id}/receipt`) : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>${_("None recorded")}</span></div>`}</div>`;
}
function photoActions(a) {
  return `<input type="file" id="photoFile" accept="image/*" hidden onchange="uploadPhoto(${a.id},this)">${ibtn("camera", a.photo ? _("Change the photo guests and tenants see") : _("Add a photo for guests and tenants"), "document.getElementById('photoFile').click()", "ghost")}${a.photo ? ibtn("x", _("Remove photo"), `api('/owner/apartments/${a.id}/photo',{method:'DELETE'}).then(reload)`, "ghost danger") : ""}`;
}
async function uploadPhoto(aptId, inp) {
  if (!inp.files.length) return; toast(_("Uploading…"));
  const fd = new FormData(); fd.append("file", await toJpeg(inp.files[0], 1600));
  try { await api(`/owner/apartments/${aptId}/photo`, { method: "POST", body: fd }); toast(_("Photo saved")); reload(); } catch (e) { toast(e.message); }
}
/* ---------- public listing on the Levanto page ---------- */
const AREAS = { seafront: "Seafront", old_town: "Old town", centre: "Town centre", hillside: "Hillside", valley: "Valley hamlet" };
const FEATS = { sea_view: "Sea view", pool: "Private pool", balcony: "Balcony", terrace: "Terrace", garden: "Garden", wifi: "Wi-Fi", ac: "Air conditioning", washer: "Washing machine", dishwasher: "Dishwasher", parking: "Parking", lift: "Lift", bike_storage: "Bike storage", board_storage: "Surfboard storage", family: "Cot and high chair", pets: "Pets welcome" };
const listingOf = a => { try { return JSON.parse(a.listing || "{}") || {}; } catch { return {}; } };
/** Why an apartment with the box ticked is not on the page (the server says which: dashboard → apartments[].not_shown). */
const NOT_SHOWN = { type: "Only short-term apartments can be shown on the Levanto page", host: "This account has not been enabled for the Levanto page: ask the operator of this site", town: "Only apartments in Levanto or Bonassola can be shown on the Levanto page: set the city or untick the box", cin: "Enter the CIN before you show the apartment on the Levanto page: every advert has to state it" };
/** The ranges the server accepts for the listing numbers (src/listing.js): the form holds to them, so nothing is changed silently on save. */
const LISTING_RANGE = { lSleeps: [1, 16], lBed: [0, 10], lBath: [1, 8], lSqm: [10, 500], lBeach: [0, 120], lStation: [0, 120], lPrice: [1, 5000] };
/* How the page's button books an apartment is the server's rule (src/listing.js, wayOf): dashboard → apartments[].page says
   which page of the hosts the listing names, and `requests` in the listing is the host's switch to requests on this site. */
/** The towns whose apartments can be shown, and the shortest stay from which a place needs no CIN, as the server has them (src/listing.js: TOWN, NEARBY, LONG_STAY). */
const LISTING_TOWNS = ["levanto", "bonassola"], LONG_STAY = 30;
const cityKey = s => (s || "").trim().toLowerCase();
function listingBlock(a) {
  const L = listingOf(a), num = (id, label, v) => `<label style="flex:1">${label}<input id="${id}" type="number" min="${LISTING_RANGE[id][0]}" max="${LISTING_RANGE[id][1]}" step="1" value="${v ?? ""}"></label>`;
  return `<h4>${ic("eye")}${_("Levanto page")}</h4>
   <label class="check"><input type="checkbox" id="lOn" ${a.listed ? "checked" : ""}><span>${_("Show this apartment on the public Levanto page")}${tip(_("Published: name, photo, the details below, check-in times, CIN and the tourist-tax rule. Never the address or the access notes. The city must be Levanto or Bonassola."))}</span></label>
   ${a.listed && a.not_shown ? `<div class="notice"><p>${_("Not on the Levanto page at the moment.")} ${_(NOT_SHOWN[a.not_shown])}</p></div>` : ""}
   ${a.page ? `<label>${lab(_("Book button on the page"), _("With requests, visitors see the dates that are taken in this apartment's calendar and cannot ask for them. You accept or decline each request under Today."))}<select id="lWay"><option value="page"${L.requests ? "" : " selected"}>${_(a.page === "book" ? "Opens your booking page (vacation-bookings.com)" : "Opens your contact page")}</option><option value="request"${L.requests ? " selected" : ""}>${_("Booking request on this site, checked against your calendar")}</option></select></label>
   <p class="hint" id="lWayNote" hidden>${ic("info")}<span>${_("Requests to this demo account are switched off on this installation: the page shows the apartment as a preview.")}</span></p>` : ""}
   <p class="hint" id="lTaxNote" hidden></p>
   <div class="row"><label style="flex:2">${_("Area")}<select id="lArea"><option value="">–</option>${Object.keys(AREAS).map(k => `<option value="${k}" ${L.area === k ? "selected" : ""}>${_(AREAS[k])}</option>`).join("")}</select></label>${num("lSleeps", _("Sleeps"), L.sleeps)}${num("lBed", lab(_("Bedrooms"), _("0 = studio")), L.bedrooms)}${num("lBath", _("Bathrooms"), L.bathrooms)}</div>
   <div class="row">${num("lSqm", "m²", L.sqm)}${num("lBeach", lab(_("Beach, min"), _("Minutes on foot to the beach")), L.beach_min)}${num("lStation", lab(_("Station, min"), _("Minutes on foot to the station")), L.station_min)}${num("lPrice", lab(_("From € / night"), _("Lowest nightly price, shown as “from”. Leave empty to hide it")), L.price_from)}</div>
   <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:6px 12px">${Object.keys(FEATS).map(k => `<label class="check"><input type="checkbox" data-feat="${k}" ${(L.features || []).includes(k) ? "checked" : ""}><span>${_(FEATS[k])}</span></label>`).join("")}</div>
   <div style="display:flex;align-items:center;justify-content:space-between;gap:10px"><span class="lt" style="font-size:12.5px;font-weight:600;color:var(--fg2)">${_("Description")}${tip(_("Visitors read it in their own language; a missing language falls back to English, then Italian"))}</span><span class="seg" id="lTabs" role="group" aria-label="${_("Language")}">${["it", "en", "de", "fr"].map(l => `<button type="button" data-l="${l}" aria-pressed="false">${l.toUpperCase()}</button>`).join("")}</span></div>
   <textarea id="lDesc" maxlength="700" style="min-height:90px" aria-label="${_("Description")}"></textarea>`;
}
function aptForm(type, id) {
  const a = id ? D.apartments.find(x => x.id === id) : {}; const lt = type === "LT"; const rules = a.rules || { rate: 1.5, exempt_under_age: 15, max_nights: 0, seasons: [] };
  const portalOpts = kind => `<option value="">– ${_("none")} –</option>` + D.portals.filter(p => p.type === kind).map(p => `<option value="${p.id}" ${a[kind + "_portal_id"] == p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  modal(`<h3>${ic("home")}${id ? _("Edit apartment") : lt ? _("New long-term apartment") : _("New short-term apartment")}</h3>
   <label>${_("Name")}<input id="fName" value="${esc(a.name || "")}"></label>
   <div class="row"><label style="flex:1">${_("City")}<input id="fCity" value="${esc(a.city || "")}"></label><label style="flex:2">${_("Address")}<input id="fAddr" value="${esc(a.address || "")}"></label></div>
   ${lt ? "" : `<div class="row"><label style="flex:1">${lab("CIN", _("Codice identificativo nazionale — from bdsr.ministeroturismo.gov.it"))}<input id="fCin" value="${esc(a.cin || "")}" placeholder="IT…"></label><label style="flex:1">${lab("CIR", _("Codice identificativo regionale — issued by your Region"))}<input id="fCir" value="${esc(a.cir || "")}"></label></div>`}
   ${lt ? `<div class="row"><label style="flex:1">${_("Rent")} €<input id="fRent" type="number" value="${esc(a.rent ?? 0)}"></label><label style="flex:1">${_("Utilities")} €<input id="fUtil" type="number" value="${esc(a.utilities ?? 0)}"></label><label style="flex:1">${_("Deposit")} €<input id="fDep" type="number" value="${esc(a.deposit ?? 0)}"></label><label style="flex:1">${lab(_("Due day"), _("Day of the month the rent is due"))}<input id="fDue" type="number" min="1" max="28" value="${esc(a.due_day ?? 1)}"></label></div>`
     : `<div class="row"><label style="flex:1">${_("Check-in")}<input id="fIn" value="${esc(id ? a.checkin || "" : "15:00")}"></label><label style="flex:1">${_("Check-out")}<input id="fOut" value="${esc(id ? a.checkout || "" : "10:00")}"></label></div>
   <label>${lab(_("Access notes"), _("Shown to the guest after the ID check — door code, keys, Wi-Fi"))}<textarea id="fAcc" style="min-height:70px">${esc(a.access_notes || "")}</textarea></label>
   <label>${lab(_("Calendar URLs"), _("The portals' own export addresses (Airbnb, Booking.com, Vrbo, Holidu), one per line: their bookings are read every 15 minutes. The other direction, the address the portals import, is on the apartment's page under Calendar"))}<textarea id="fIcal" style="min-height:60px" placeholder="https://www.airbnb.com/calendar/ical/…">${esc(a.ical_urls || "")}</textarea></label>
   <h4>${ic("tax")}${_("Tourist tax")}</h4>
   <div class="row"><label style="flex:1">€ ${_("per night")}<input id="tRate" type="number" step="0.1" value="${esc(rules.rate)}"></label><label style="flex:1">${_("Exempt under")}<input id="tAge" type="number" value="${esc(rules.exempt_under_age)}"></label><label style="flex:1">${lab(_("Max nights"), _("Nights taxed per stay — 0 = all"))}<input id="tMax" type="number" value="${esc(rules.max_nights)}"></label></div>
   <div class="row"><label style="flex:1">${lab(_("High season from"), _("MM-DD, leave empty for a single rate"))}<input id="tSF" value="${esc(rules.seasons[0]?.from || "")}" placeholder="06-01"></label><label style="flex:1">${_("to")}<input id="tST" value="${esc(rules.seasons[0]?.to || "")}" placeholder="09-30"></label><label style="flex:1">${_("Season rate")} €<input id="tSR" type="number" step="0.1" value="${esc(rules.seasons[0]?.rate)}"></label></div>
   <h4>${ic("portals")}${_("Monthly declarations")}</h4>
   <div class="row"><label style="flex:1">${_("Comune portal")}<select id="fCom">${portalOpts("comune")}</select></label><label style="flex:1">${_("ISTAT portal")}<select id="fIst">${portalOpts("istat")}</select></label></div>
   <label class="check"><input type="checkbox" id="fAuto" ${a.auto_portal_filing ? "checked" : ""}><span>${_("Draft automatically on the 3rd")}${tip(_("Supervised: each draft stops before submit and waits for your approval"))}</span></label>
   ${listingBlock(a)}`}
   <p class="err" id="fErr"></p><div class="actions"><button class="btn" id="fGo">${ic("check")}${_("Save")}</button>${id ? `<button class="btn ghost danger" id="fDel">${ic("trash")}${_("Delete")}</button>` : ""}</div>`, m => {
    const v = s => m.querySelector(s)?.value;
    // description of the public listing: one text per language, edited through the IT/EN/DE/FR buttons
    const desc = { ...(listingOf(a).desc || {}) }, tabs = m.querySelector("#lTabs"), ta = m.querySelector("#lDesc"); let dl = LANG;
    const markDesc = l => { tabs.querySelectorAll("button").forEach(b => { b.classList.toggle("on", b.dataset.l === l); b.setAttribute("aria-pressed", String(b.dataset.l === l)); }); ta.setAttribute("aria-label", `${_("Description")} ${l.toUpperCase()}`); };
    const showDesc = l => { desc[dl] = ta.value; dl = l; ta.value = desc[l] || ""; markDesc(l); };
    if (tabs) { ta.value = desc[dl] || ""; markDesc(dl); tabs.querySelectorAll("button").forEach(b => { b.onclick = () => showDesc(b.dataset.l); }); }
    // Ticking the box for an apartment that still has the app's general tax rule: start from the town's rule instead
    // (the page shows the rule to every visitor). The host sees what was filled in and can change it before saving.
    // Only in the town itself: its rule is not the rule of the town next door. Changing the city asks again.
    // the switch between the hosts' page and requests on this site (only for an apartment whose listing names a page)
    const way = m.querySelector("#lWay");
    if (way) (way.onchange = () => { m.querySelector("#lWayNote").hidden = !(way.value === "request" && D.pageRequests === false); })();
    const on = m.querySelector("#lOn"), town = D.town && D.town.tax;
    const general = () => +v("#tRate") === 1.5 && [15, 16].includes(+v("#tAge")) && +v("#tMax") === 0 && !v("#tSF") && !v("#tST");
    const inTown = () => cityKey(v("#fCity")) === cityKey(D.town && D.town.name);
    if (on && town) on.onchange = m.querySelector("#fCity").onchange = () => {
      if (!on.checked || !general() || !inTown()) return;
      m.querySelector("#tRate").value = town.rate; m.querySelector("#tAge").value = town.exempt_under_age; m.querySelector("#tMax").value = town.max_nights;
      const note = m.querySelector("#lTaxNote"); note.hidden = false;
      note.innerHTML = `${ic("info")}<span>${_("Tourist tax above set to Levanto's rule for apartments: {rate} per person and night, first {n} nights, free under {age}. Check it before you save.", { rate: eur(town.rate), n: town.max_nights, age: town.exempt_under_age })}</span>`;
    };
    m.querySelector("#fGo").onclick = async () => {
      let body = { type, name: v("#fName"), city: v("#fCity"), address: v("#fAddr") };
      if (lt) Object.assign(body, { rent: +v("#fRent"), utilities: +v("#fUtil"), deposit: +v("#fDep"), due_day: +v("#fDue") });
      else { const seasons = v("#tSF") && v("#tST") && v("#tSR") ? [{ from: v("#tSF"), to: v("#tST"), rate: +v("#tSR") }] : [];
        Object.assign(body, { checkin: v("#fIn"), checkout: v("#fOut"), access_notes: v("#fAcc"), ical_urls: v("#fIcal"), cin: v("#fCin"), cir: v("#fCir"), tax_rules: JSON.stringify({ rate: +v("#tRate"), exempt_under_age: +v("#tAge"), max_nights: +v("#tMax"), seasons }), tax_per_night: +v("#tRate"), tax_min_age: +v("#tAge") - 1, comune_portal_id: v("#fCom") || null, istat_portal_id: v("#fIst") || null, auto_portal_filing: m.querySelector("#fAuto").checked ? 1 : 0 });
        desc[dl] = ta.value; const n = s => v(s) === "" ? null : +v(s), listed = m.querySelector("#lOn").checked;
        const stop = (msg, el) => { m.querySelector("#fErr").textContent = msg; if (el) el.focus(); };
        if (listed && !LISTING_TOWNS.includes(cityKey(v("#fCity")))) return stop(_(NOT_SHOWN.town), m.querySelector("#fCity"));
        // a place let only by the month may be shown without a CIN; the form has no field for the shortest stay, so the stored one decides
        if (listed && !(v("#fCin") || "").trim() && !(listingOf(a).min_nights >= LONG_STAY)) return stop(_(NOT_SHOWN.cin), m.querySelector("#fCin"));
        // shown, in the town next door, tax fields untouched: the app's general rule is not that town's, so it is not
        // stored as the host's own rule and the page shows none
        if (listed && !inTown() && general()) body.tax_rules = "";
        for (const [fid, [min, max]] of Object.entries(LISTING_RANGE)) { const el = m.querySelector("#" + fid); if (!el.checkValidity()) return stop(_("{label}: enter a whole number from {min} to {max}", { label: el.closest("label").textContent.trim(), min, max }), el); }
        Object.assign(body, { listed: listed ? 1 : 0, listing: JSON.stringify({ area: v("#lArea"), sleeps: n("#lSleeps"), bedrooms: n("#lBed"), bathrooms: n("#lBath"), sqm: n("#lSqm"), beach_min: n("#lBeach"), station_min: n("#lStation"), price_from: n("#lPrice"), features: [...m.querySelectorAll("[data-feat]:checked")].map(x => x.dataset.feat), desc, requests: way ? way.value === "request" : undefined }) }); }
      try { await api(id ? `/owner/apartments/${id}` : "/owner/apartments", { method: id ? "PUT" : "POST", body }); m.remove(); toast(_("Saved")); reload(); } catch (e) { m.querySelector("#fErr").textContent = _(e.message); }
    };
    m.querySelector("#fDel") && (m.querySelector("#fDel").onclick = async () => { const b = m.querySelector("#fDel"); if (!b.dataset.sure) { b.dataset.sure = "1"; b.innerHTML = `${ic("trash")}${_("Really delete?")}`; return; } await api(`/owner/apartments/${id}`, { method: "DELETE" }); m.remove(); view = {}; reload(); });
  });
}
/**
 * New booking; `pre` is a booking request from the Levanto page that the host accepts (it is marked as answered).
 * `opt.block`: a range that a portal's calendar shows as closed and that is a reservation: the booking takes its place.
 * `opt.from`: the day of the calendar the form was opened from.
 */
function bookingForm(aptId, pre, opt = {}) {
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), blk = opt.block || null;
  if (blk) pre = { ...(pre || {}), from_date: blk.from_date, to_date: blk.to_date }; else if (opt.from) pre = { from_date: opt.from, to_date: addDay(opt.from, 3) };
  closeModals();
  modal(`<h3>${ic("calendar")}${_("New booking")}</h3>${pre?.name && pre.id ? `<p class="hint">${ic("inbox")}${_("From the booking request of {name}", { name: esc(pre.name) })}</p>` : ""}${blk ? `<p class="hint">${ic("info")}${_("{p} shows these nights as not available. The booking takes the place of that entry and keeps following {p}'s calendar.", { p: esc(srcName(blk.source)) })}</p>` : ""}<label>${_("Guest")}<input id="bName" value="${esc(pre?.name || "")}"></label><label>${_("E-mail")}<input id="bMail" type="email" value="${esc(pre?.email || "")}"></label>
   <div class="row"><label style="flex:1">${_("From")}<input id="bFrom" type="date" value="${esc(pre?.from_date || d(1))}"></label><label style="flex:1">${_("To")}<input id="bTo" type="date" value="${esc(pre?.to_date || d(4))}"></label><label style="flex:1">${_("Guests")}<input id="bPax" type="number" min="1" value="${+pre?.pax || 2}"></label></div>
   <label class="check"><input type="checkbox" id="bSend" checked><span>${_("E-mail the check-in link")}</span></label>
   <p class="err" id="bErr"></p><button class="btn" id="bGo">${ic("check")}${_("Create")}</button><p class="mono" id="bLink"></p>`, m => {
    m.querySelector("#bGo").onclick = async () => {
      const go = m.querySelector("#bGo"); if (go.disabled) return; go.disabled = true; m.querySelector("#bErr").textContent = ""; // a double click must not create two bookings
      try { const r = await api(`/owner/apartments/${aptId}/bookings`, { method: "POST", body: { guest_name: m.querySelector("#bName").value, email: m.querySelector("#bMail").value, from_date: m.querySelector("#bFrom").value, to_date: m.querySelector("#bTo").value, pax: m.querySelector("#bPax").value, send_link: m.querySelector("#bSend").checked, ...(pre?.id ? { enquiry_id: pre.id, lang: pre.lang } : {}), ...(blk ? { block_id: blk.id } : {}) } });
        m.querySelector("#bLink").innerHTML = r.link_closed ? `${ic("info")} ${_("The stay is over, so there is no check-in link.")}` : `${ic("link")} <a href="${r.link}" target="_blank">${r.link}</a>`; go.innerHTML = `${ic("check")}${_("Created")}`; if (r.mail_failed) m.querySelector("#bErr").textContent = _("The booking was created, but the e-mail with the check-in link could not be sent. Copy the link below or send it again from the booking."); reload(); } catch (e) { m.querySelector("#bErr").textContent = _(e.message); go.disabled = false; if (pre?.id || blk) reload(); }
    };
  });
}
async function bookingDetail(id) {
  const b = await api(`/owner/bookings/${id}`); const link = `${D.baseUrl}/g/${b.token}`;
  const copy = `<button class="btn ib ghost sm" type="button" data-tip="${_("Copy link")}" onclick="navigator.clipboard.writeText('${link}').then(()=>toast(_('Copied')))">${ic("copy")}</button>`;
  const codeRow = (g, field, tipo, label) => `<tr><td>${label}</td><td>${g.resolved[field] ? `<span class="mono">${esc(g.resolved[field])}</span> <span class="muted">${esc(g.labels?.[field] || "")}</span>` : `<span class="err">${_("missing")}</span>`}</td><td class="actions">${ibtn("search", _("Pick the code from the official table"), `fixCode(${g.id},'${field}','${tipo}')`)}</td></tr>`;
  modal(`<h3>${ic("users")}${esc(b.guest_name)} <span class="muted" style="font-weight:500">· ${esc(b.apt_name)}</span></h3>
   ${b.status === "cancelled" ? `<div class="notice"><p><b>${_("Cancelled")}.</b> ${b.cancelled_by === "feed" ? _("{p}'s calendar no longer lists this booking. If {p} lists it again, it comes back by itself.", { p: esc(srcName(b.source)) }) : ""}</p><div class="actions"><button class="btn ghost sm" id="restore">${ic("refresh")}${_("Restore the booking")}</button></div></div>` : ""}
   <div class="kv"><span>${ic("calendar")}${_("Dates")}</span><span class="num">${esc(b.from_date)} → ${esc(b.to_date)}${b.status === "cancelled" ? "" : " " + ibtn("edit", _("Change dates and number of guests"), `stayForm(${id},${arg({ from: b.from_date, to: b.to_date, pax: b.pax, portal: b.follows_calendar ? srcName(b.source) : "" })})`)}${b.booked_from ? `<div class="muted small">${_("Changed by the guest. Booked: {a} → {b}", { a: esc(b.booked_from), b: esc(b.booked_to) })}${b.follows_calendar || b.status === "cancelled" ? "" : " " + ibtn("check", _("Accept the guest's dates"), `acceptDates(${id},${arg({ from_date: b.from_date, to_date: b.to_date })})`)}</div>` : ""}</span>
    <span>${ic("link")}${_("Check-in link")}</span><span class="mono">${b.link_closed ? pill("", b.link_closed === "cancelled" ? _("Cancelled") : _("Expired")) : `<a href="${link}" target="_blank">${link}</a> ${copy}`}</span>
    <span>${ic("mail")}${_("E-mail")}</span><span>${b.email ? esc(b.email) : `<span class="muted">${_("none")}</span>`}${b.link_closed ? "" : ` <button class="btn ib ghost sm" type="button" id="sendLink" data-tip="${_("Send the check-in link by e-mail")}">${ic("send")}</button>`}</span>
    <span>${ic("tax")}${_("Tourist tax")}</span><span class="num">${eur(b.tax.total)} ${b.tax_paid ? pill("good", _("paid")) : pill("warn", _("open"))} <span class="muted">${b.tax.lines.map(l => `${esc(l.guest)}: ${l.reason ? _("exempt") + " (" + esc(l.reason) + ")" : eur(l.amount)}`).join(" · ")}</span></span>
    <span>${ic("id")}${_("Identity")}</span><span>${b.id_verified ? pill("good", `${_("verified")} · ${b.id_verified_method || ""} ${b.id_verified_at?.slice(0, 16) || ""}`) : `<span class="actions"><button class="btn ghost sm" type="button" data-tip="${_("Mark as verified by video call")}" onclick="verify(${id},'video')">${ic("video")}${_("Video")}</button><button class="btn ghost sm" type="button" data-tip="${_("Mark as verified in person")}" onclick="verify(${id},'in_person')">${ic("user-check")}${_("In person")}</button>${b.videoUrl ? `<a class="btn ghost sm" href="${b.videoUrl}" target="_blank" data-tip="${_("Free Jitsi room — share it with the guest")}">${ic("ext")}${_("Video room")}</a>` : ""}</span>`}</span>
    <span>${ic("check-c")}${_("Ready")}</span><span>${b.ready ? pill("good", _("Ready to file")) : b.readiness.map(p => `<span class="pill warn" style="margin:2px 4px 2px 0"><i></i>${esc(p)}</span>`).join("")}</span></div>
   ${b.not_filed.length ? `<div class="notice"><p>${_("Not in the report to the police: {names}. Report them yourself in Alloggiati Web.", { names: `<b>${esc(b.not_filed.join(", "))}</b>` })}</p></div>` : ""}
   <h4>${ic("users")}${_("Guests")} (${b.guests.length}/${esc(b.pax)})${ibtn("plus", _("Add a guest"), `guestEdit(0,{booking_id:${id}})`)}</h4>
   ${b.guests.map(g => `<details class="card" style="padding:10px 14px"><summary style="cursor:pointer"><b>${esc(g.surname)} ${esc(g.name)}</b> <span class="muted">· ${esc(g.birth_date)} · ${esc(g.citizenship)} · ${esc(g.doc_type)} ${esc(g.doc_number)}</span>${g.is_main ? ` <span class='tag'>${_("main")}</span>` : ""}${g.missing.length ? ` <span class="pill warn"><i></i>${plural(g.missing.length, "code")} ${_("missing")}</span>` : ""}</summary>
     <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>${_("Police code")}</th><th>${_("Value")}</th><th></th></tr></thead><tbody>
      ${codeRow(g, "cittadinanza", "Luoghi", _("Citizenship"))}${g.resolved.comuneNascita !== "" || g.missing.includes("comuneNascita") ? codeRow(g, "comuneNascita", "Luoghi", _("Comune of birth")) : codeRow(g, "statoNascita", "Luoghi", _("Country of birth"))}${codeRow(g, "tipoDoc", "Tipi_Documento", _("Document type"))}${codeRow(g, "luogoRilascio", "Luoghi", _("Issued in"))}
     </tbody></table></div>
     <div class="actions" style="margin-top:8px">${ibtn("edit", _("Edit guest details"), `guestEdit(${g.id},${arg(g)})`)}${ibtn("trash", _("Remove guest"), `api('/owner/guests/${g.id}',{method:'DELETE'}).then(()=>{document.querySelector('.modal').remove();bookingDetail(${id})})`, "ghost sm danger")}</div></details>`).join("") || `<p class="hint">${ic("clock")}${_("Check-in not completed yet")}</p>`}
   <h4>${ic("file")}${_("Documents")}</h4>
   ${b.documents.length ? b.documents.map(d => `<p class="hint"><a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a><span class="muted">· ${_("auto-deleted")} ${d.delete_after?.slice(0, 10)}</span></p>`).join("") : `<p class="hint">${ic("info")}${_("No ID uploaded yet")}</p>`}
   <h4>${ic("shield")}${_("Police filing")}</h4>
   ${b.filings.map(f => `<p style="font-size:.88rem">${statusPill(f.status)} <span class="muted">${f.created_at}</span> ${f.error ? `<br><span class="err">${esc(f.error)}</span>` : ""}${f.receipt ? `<br><span class="muted">${esc(f.receipt).slice(0, 200)}</span>` : ""}${f.status === "prepared" ? `<br><span class="muted">${_("Schedine — paste into Alloggiati Web by hand if needed:")}</span><br><span class="mono">${(JSON.parse(f.payload || "[]")).map(esc).join("<br>")}</span>` : ""}</p>`).join("") || `<p class="hint">${ic("info")}${_("Not filed yet")}</p>`}
   <div class="actions"><button class="btn sm" id="file">${ic("send")}${_("File now")}</button><button class="btn ghost sm danger" id="del">${ic("trash")}${_("Delete booking")}</button></div><p class="err" id="fErr"></p>`, m => {
    if (m.querySelector("#sendLink")) m.querySelector("#sendLink").onclick = () => { const e = m.querySelector("#sendLink"); const inp = document.createElement("input"); inp.placeholder = _("guest e-mail · Enter sends"); inp.value = b.email || ""; inp.style.width = "240px"; e.replaceWith(inp); inp.focus(); inp.onkeydown = async ev => { if (ev.key === "Enter") { await api(`/owner/bookings/${id}/send-link`, { method: "POST", body: { email: inp.value } }); toast(_("Link sent")); m.remove(); reload(); } }; };
    m.querySelector("#file").onclick = async () => { try { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); m.remove(); reload(); toast(`${_("Filing")}: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { m.querySelector("#fErr").textContent = e.message; } };
    m.querySelector("#del").onclick = async () => { await api(`/owner/bookings/${id}`, { method: "DELETE" }); m.remove(); reload(); };
    m.querySelector("#restore") && (m.querySelector("#restore").onclick = async () => { await api(`/owner/bookings/${id}`, { method: "PUT", body: { status: "confirmed" } }); m.remove(); toast(_("Booking restored")); reload(); });
  });
}
/** The dates a guest entered become the booked ones: the door code and the check-in link last by them. */
async function acceptDates(id, dates) { try { await api(`/owner/bookings/${id}`, { method: "PUT", body: dates }); } catch (e) { return toast(_(e.message)); } closeModals(); toast(_("Saved")); reload(); bookingDetail(id); }
/** A save button that works once at a time: a double click must not store anything twice. */
const saveOnce = (btn, save) => { btn.onclick = async () => { if (btn.disabled) return; btn.disabled = true; try { await save(); } finally { btn.disabled = false; } }; };
/** Dates and number of guests. Dates are sent only if the host changed them here: sending them makes them the booked ones. */
function stayForm(id, s) {
  const dates = s.portal ? "disabled" : "";
  modal(`<h3>${ic("calendar")}${_("Dates and guests")}</h3>${s.portal ? `<p class="hint">${ic("info")}${_("The dates follow {p}'s calendar.", { p: esc(s.portal) })}</p>` : ""}
   <div class="row"><label style="flex:1">${_("From")}<input id="sF" type="date" value="${esc(s.from)}" ${dates}></label><label style="flex:1">${_("To")}<input id="sT" type="date" value="${esc(s.to)}" ${dates}></label><label style="flex:1">${_("Guests")}<input id="sP" type="number" min="1" max="30" value="${esc(s.pax)}"></label></div>
   <p class="err" id="sErr"></p><button class="btn" id="go">${ic("check")}${_("Save")}</button>`, m => {
    const v = x => m.querySelector(x).value;
    saveOnce(m.querySelector("#go"), async () => { const moved = !s.portal && (v("#sF") !== s.from || v("#sT") !== s.to); try { await api(`/owner/bookings/${id}`, { method: "PUT", body: { pax: v("#sP"), ...(moved ? { from_date: v("#sF"), to_date: v("#sT") } : {}) } }); } catch (e) { m.querySelector("#sErr").textContent = _(e.message); return; } closeModals(); toast(_("Saved")); reload(); bookingDetail(id); });
  });
}
async function verify(id, method) { await api(`/owner/bookings/${id}/verify`, { method: "POST", body: { method } }); document.querySelector(".modal")?.remove(); toast(_("Identity verified")); reload(); bookingDetail(id); }
function fixCode(guestId, field, tipo) {
  modal(`<h3>${ic("search")}${_("Police code")}</h3>${D.features.codeTables ? "" : `<p class="hint">${ic("warn", "warn")}${_("Code tables not loaded — Portals → sync. You can still type a code.")}</p>`}<input id="q" placeholder="${_("Search the official table…")}"><div id="res" class="docs"></div><div class="row"><label style="flex:1">${_("Code")}<input id="manual"></label><button class="btn ghost" id="save">${_("Save")}</button></div>`, m => {
    const res = m.querySelector("#res"); let tt;
    m.querySelector("#q").oninput = () => { clearTimeout(tt); tt = setTimeout(async () => { const rows = await api(`/owner/codes/search?tipo=${tipo}&q=${encodeURIComponent(m.querySelector("#q").value)}`); res.innerHTML = rows.map(r => `<div class="doc" style="cursor:pointer" onclick="saveCode(${guestId},'${field}',${arg(r.code)})"><div class="t"><b>${esc(r.label)}</b><span>${esc(r.code)} ${esc(r.extra || "")}</span></div></div>`).join("") || `<p class="hint">${ic("info")}${_("No match")}</p>`; }, 250); };
    m.querySelector("#save").onclick = () => saveCode(guestId, field, m.querySelector("#manual").value);
  });
}
async function saveCode(guestId, field, code) { if (!code) return; await api(`/owner/guests/${guestId}`, { method: "PUT", body: { codes: { [field]: code } } }); document.querySelectorAll(".modal").forEach(x => x.remove()); toast(_("Code saved")); reload(); }
/** Edits a guest; gid 0 adds one to the booking g.booking_id. */
function guestEdit(gid, g) {
  modal(`<h3>${ic("user")}${gid ? _("Guest") : _("Add a guest")}</h3><div class="row"><label style="flex:1">${_("Surname")}<input id="gS" value="${esc(g.surname)}"></label><label style="flex:1">${_("Given names")}<input id="gN" value="${esc(g.name)}"></label></div>
   <div class="row"><label style="flex:1">${_("Sex")}<select id="gX"><option value="">–</option><option ${g.sex === "M" ? "selected" : ""}>M</option><option ${g.sex === "F" ? "selected" : ""}>F</option></select></label><label style="flex:1">${_("Birth date")}<input id="gB" type="date" value="${esc(g.birth_date || "")}"></label><label style="flex:1">${_("Birth place")}<input id="gP" value="${esc(g.birth_place || "")}"></label></div>
   <div class="row"><label style="flex:1">${_("Citizenship")}<input id="gC" value="${esc(g.citizenship || "")}"></label><label style="flex:1">${_("Document")}<select id="gT">${["passport", "id_card", "driving_licence", "other"].map(t => `<option value="${t}" ${g.doc_type === t ? "selected" : ""}>${_("doc_" + t)}</option>`).join("")}</select></label></div>
   <div class="row"><label style="flex:1">${_("Number")}<input id="gD" value="${esc(g.doc_number || "")}"></label><label style="flex:1">${_("Issued by")}<input id="gI" value="${esc(g.doc_issuer || "")}"></label><label style="flex:1">${lab(_("Exemption"), _("Tourist-tax exemption, e.g. resident, disabled, under age"))}<input id="gE" maxlength="60" value="${esc(g.exemption || "")}"></label></div>
   <button class="btn" id="go">${ic("check")}${_("Save")}</button>`, m => { saveOnce(m.querySelector("#go"), async () => { const v = s => m.querySelector(s).value; try { await api(gid ? `/owner/guests/${gid}` : `/owner/bookings/${g.booking_id}/guests`, { method: gid ? "PUT" : "POST", body: { surname: v("#gS"), name: v("#gN"), sex: v("#gX"), birth_date: v("#gB"), birth_place: v("#gP"), citizenship: v("#gC"), doc_type: v("#gT"), doc_number: v("#gD"), doc_issuer: v("#gI"), exemption: v("#gE") || null } }); } catch (e) { return toast(_(e.message)); } document.querySelectorAll(".modal").forEach(x => x.remove()); reload(); bookingDetail(g.booking_id); }); });
}
function taxPaidForm(aptId, suggested) {
  modal(`<h3>${ic("tax")}${_("Tax payment")}</h3><div class="row"><label style="flex:1">${_("Period")}<input id="tP" value="${prevPeriod}"></label><label style="flex:1">${_("Amount")} €<input id="tA" type="number" step="0.01" value="${suggested}"></label></div><label>${lab(_("Reference"), _("F24, PagoPA IUV or receipt number"))}<input id="tR"></label><label>${lab(_("Receipt"), _("Optional PDF or photo — portals that ask for a receipt get this file"))}<input id="tF" type="file" accept=".pdf,image/*"></label><p class="err" id="tErr"></p><button class="btn" id="tGo">${ic("check")}${_("Save")}</button>`, m => {
    m.querySelector("#tGo").onclick = async () => {
      try {
        const r = await api(`/owner/apartments/${aptId}/tax-payments`, { method: "POST", body: { period: m.querySelector("#tP").value, amount: m.querySelector("#tA").value, reference: m.querySelector("#tR").value } });
        const f = m.querySelector("#tF").files[0]; if (f) { const fd = new FormData(); fd.append("file", f); await api(`/owner/tax-payments/${r.id}/receipt`, { method: "POST", body: fd }); }
        m.remove(); reload(); toast(_("Recorded"));
      } catch (e) { m.querySelector("#tErr").textContent = e.message; }
    };
  });
}

/* ---------- calendar: month view, blocked dates, the address the portals import ---------- */
const addDay = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const shiftMonth = (ym, n) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = ym => new Date(ym + "-15T12:00:00").toLocaleDateString(LOCALE(), { month: "long", year: "numeric" });
const nightsOf = e => Math.round((Date.parse(e.to) - Date.parse(e.from)) / 864e5);
/** Everything that takes nights in an apartment's calendar: bookings that are not cancelled and the blocks that count. */
const calEntries = a => [
  ...a.bookings.filter(live).map(b => ({ kind: "booking", id: b.id, from: b.from_date, to: b.to_date, source: b.source || "manual", label: b.guest_name })),
  ...(a.blocks || []).filter(k => k.state === "active").map(k => ({ kind: "block", id: k.id, from: k.from_date, to: k.to_date, source: k.source, label: k.note || "" })),
].filter(e => e.to > e.from).sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0));
const entryName = e => (e.kind === "booking" ? e.label : e.source === "manual" ? _("Blocked") : _("Closed on {p}", { p: srcName(e.source) }));
/**
 * One month as a grid of weeks, Monday first. A bar marks the nights an entry takes: it starts on the day of arrival
 * and ends before the day of departure, which is free for the next arrival. Bookings are coloured by where they came
 * from, blocks are hatched; every bar also says in words what it is (on a phone: in the day's dialog), and two
 * entries on one night give the day a red frame.
 */
function monthGrid(a, ym) {
  const first = ym + "-01", end = shiftMonth(ym, 1) + "-01", dow = s => (new Date(s + "T00:00:00Z").getUTCDay() + 6) % 7;
  const start = addDay(first, -dow(first));
  let stop = end; while (dow(stop)) stop = addDay(stop, 1);
  const entries = calEntries(a).filter(e => e.to > start && e.from < stop), lanes = [];
  for (const e of entries) { let l = lanes.findIndex(t => t <= e.from); if (l < 0) l = lanes.length; lanes[l] = e.to; e.lane = l; }
  const rows = Math.max(1, Math.min(3, lanes.length));
  const wd = Array.from({ length: 7 }, (_x, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(LOCALE(), { weekday: "short", timeZone: "UTC" }));
  let h = `<div class="cal" role="group" aria-label="${esc(monthName(ym))}">${wd.map(w => `<span class="wd" aria-hidden="true">${esc(w)}</span>`).join("")}`;
  for (let d = start; d < stop; d = addDay(d, 1)) {
    const on = entries.filter(e => e.from <= d && d < e.to);
    const bars = Array.from({ length: rows }, (_x, l) => {
      const e = on.find(x => x.lane === l); if (!e) return `<i class="bar"></i>`;
      const named = e.from === d || d === start || dow(d) === 0;
      return `<i class="bar ${e.kind === "block" ? "blk" : "s-" + srcClass(e.source)}${e.from === d ? " a" : ""}${addDay(d, 1) === e.to ? " z" : ""}">${named ? `<span>${esc(entryName(e))}</span>` : ""}</i>`;
    }).join("");
    const clash = on.length > 1 && on.some(e => e.kind === "booking");
    h += `<button type="button" class="day${d < first || d >= end ? " out" : ""}${d < today ? " past" : ""}${d === today ? " now" : ""}${clash ? " clash" : ""}" onclick="calDay(${a.id},'${d}')" aria-label="${esc(longDate(d))}: ${esc(on.length ? on.map(entryName).join(", ") : _("free"))}"><b>${+d.slice(8)}</b>${bars}</button>`;
  }
  return h + `</div>`;
}
function calendarSection(a) {
  const ym = /^\d{4}-\d{2}$/.test(view.month || "") ? view.month : today.slice(0, 7);
  const used = [...new Set(calEntries(a).filter(e => e.kind === "booking").map(e => srcClass(e.source)))];
  const legend = [...Object.keys(SRC()).filter(k => used.includes(k)).map(k => `<span class="iw"><i class="sw s-${k}"></i>${esc(srcName(k))}</span>`), `<span class="iw"><i class="sw blk"></i>${_("Blocked")}</span>`].join("");
  const where = [["Airbnb", "Availability › Connect to another website"], ["Booking.com", "Rates & Availability › Sync calendars"], ["Vrbo", "Calendar › Import"], ["Holidu", "iCal & Synchronization"]];
  const when = f => new Date(f.at).toLocaleString(LOCALE(), { dateStyle: "short", timeStyle: "short" });
  const feeds = a.feeds.map(f => item(`${esc(srcName(f.source))} <span class="muted">· ${esc(f.host)}</span>`,
    !f.at ? _("Not read yet") : f.ok ? `${_("Read {t}", { t: when(f) })} · ${plural(f.bookings, "booking")}${f.closed ? ` · ${_("closed ranges: {n}", { n: f.closed })}` : ""}` : `<span class="err">${_("Could not be read {t}", { t: when(f) })}: ${esc(f.error || "")}</span>`,
    !f.at ? pill("", _("Waiting")) : f.ok ? pill("good", _("In sync")) : pill("bad", _("Error")))).join("");
  return `<div class="section"><div class="sec-head"><h3>${ic("calendar")}${_("Calendar")}${tip(_("Every night that is taken, whichever portal the booking came from. A bar starts on the day of arrival and ends before the day of departure. Click a day to block dates, add a booking or open an entry."))}</h3>
     <span class="actions"><button class="btn ib ghost sm" type="button" data-tip="${_("Previous month")}" aria-label="${_("Previous month")}" onclick="view.month='${shiftMonth(ym, -1)}';render()">${ic("back")}</button><b class="cal-month" aria-live="polite">${esc(monthName(ym))}</b><button class="btn ib ghost sm" type="button" data-tip="${_("Next month")}" aria-label="${_("Next month")}" onclick="view.month='${shiftMonth(ym, 1)}';render()">${ic("next")}</button><button class="btn ghost sm" type="button" onclick="blockForm(${a.id})">${ic("lock")}${_("Block dates")}</button></span></div>
    ${monthGrid(a, ym)}<div class="legend cal-legend">${legend}</div></div>
   <div class="section"><div class="sec-head"><h3>${ic("link")}${_("Calendar address for the portals")}${tip(_("The portals import this address and close the nights that are taken here. It shows dates only: “Reserved” or “Not available”, never a name. Anyone who has the address can read those dates, so pass it to the portals only."))}</h3></div>
    <div class="feed"><input class="mono" id="feedUrl" readonly value="${esc(a.feed_url)}" aria-label="${_("Calendar address for the portals")}" onfocus="this.select()"><button class="btn ghost sm" type="button" onclick="navigator.clipboard.writeText(document.getElementById('feedUrl').value).then(()=>toast(_('Copied')))">${ic("copy")}${_("Copy")}</button><button class="btn ghost sm danger" type="button" data-tip="${_("Gives the calendar a new address. The old one stops working at once: every portal needs the new address")}" onclick="replaceFeed(${a.id},this)">${ic("refresh")}${_("Replace address")}</button></div>
    <p class="hint" style="padding-top:10px">${ic("info")}${_("Paste it into each portal as a calendar to import:")}</p>
    <div class="kv where">${where.map(([p, w]) => `<span>${p}</span><span>${w}</span>`).join("")}</div>
    <p class="hint" style="padding-top:10px">${ic("clock")}${_("Portals re-read the address every one to several hours. Until then a night booked on one portal is still open on the others.")}</p>
    <div class="sec-head" style="margin-top:18px"><h3>${ic("download")}${_("Calendars read from the portals")}${tip(_("The portals' own export addresses, entered under Edit apartment → Calendar URLs. They are read every 15 minutes: new bookings arrive, moved ones move, and one that a portal no longer lists is cancelled after a second reading, unless guests are already registered."))}</h3>${a.ical_urls ? `<button class="back" onclick="syncCalendar(${a.id})">${ic("refresh", "sm")}${_("Read now")}</button>` : ""}</div>
    ${feeds || `<div class="empty">${ic("info")}<span>${_("None yet. Without them, bookings made on the portals do not reach this calendar: add each portal's export address under Edit apartment → Calendar URLs.")}</span></div>`}</div>`;
}
/** A day of the calendar: what takes that night, and what can be done from there. */
function calDay(aptId, d) {
  const a = ST().find(x => x.id === aptId); if (!a) return;
  const on = calEntries(a).filter(e => e.from <= d && d < e.to);
  const rows = on.map(e => item(e.kind === "booking" ? `${esc(e.label)} <span class="tag">${esc(srcName(e.source))}</span>` : esc(entryName(e)),
    `<span class="num">${esc(e.from)} → ${esc(e.to)}</span> · ${plural(nightsOf(e), "night")}${e.kind === "block" && e.label ? " · " + esc(e.label) : ""}`,
    e.kind === "booking" ? ibtn("eye", _("Open booking"), `closeModals();bookingDetail(${e.id})`)
      : e.source === "manual" ? ibtn("unlock", _("Unblock"), `unblock(${e.id})`)
      : `${ibtn("user-check", _("A reservation: add the guest"), `bookingForm(${aptId},null,{block:{id:${e.id},from_date:'${e.from}',to_date:'${e.to}',source:'${srcClass(e.source)}'}})`)}${ibtn("unlock", _("Does not count: open these nights"), `unblock(${e.id})`)}`)).join("");
  modal(`<h3>${ic("calendar")}${esc(longDate(d))}</h3>${rows || `<p class="hint">${ic("check-c")}${_("No entry: this night is free")}</p>`}
   ${d < today ? "" : `<div class="actions"><button class="btn ghost" type="button" onclick="blockForm(${aptId},'${d}')">${ic("lock")}${_("Block dates")}</button><button class="btn ghost" type="button" onclick="bookingForm(${aptId},null,{from:'${d}'})">${ic("plus")}${_("Booking")}</button></div>`}`);
}
function blockForm(aptId, from) {
  const f = from && from >= today ? from : today;
  closeModals();
  modal(`<h3>${ic("lock")}${_("Block dates")}</h3><p class="hint">${ic("info")}${_("Closed for guests on every portal that imports this calendar: own use, repairs, a break.")}</p>
   <div class="row"><label style="flex:1">${_("From")}<input id="kFrom" type="date" value="${f}"></label><label style="flex:1">${lab(_("Free again on"), _("The first day a guest can arrive again"))}<input id="kTo" type="date" value="${addDay(f, 1)}" min="${addDay(f, 1)}"></label></div>
   <label>${lab(_("Note"), _("For you only: it is never sent to a portal"))}<input id="kNote" maxlength="200"></label>
   <p class="err" id="kErr"></p><button class="btn" id="kGo">${ic("check")}${_("Block")}</button>`, m => {
    const v = s => m.querySelector(s).value;
    m.querySelector("#kFrom").onchange = () => { if (!v("#kFrom")) return; const min = addDay(v("#kFrom"), 1); m.querySelector("#kTo").min = min; if (v("#kTo") < min) m.querySelector("#kTo").value = min; };
    m.querySelector("#kGo").onclick = async () => {
      try { await api(`/owner/apartments/${aptId}/blocks`, { method: "POST", body: { from_date: v("#kFrom"), to_date: v("#kTo"), note: v("#kNote") } }); m.remove(); toast(_("Dates blocked")); view.month = v("#kFrom").slice(0, 7); reload(); }
      catch (e) { m.querySelector("#kErr").textContent = _(e.message, e.data?.vars); }
    };
  });
}
async function unblock(id) { try { await api(`/owner/blocks/${id}`, { method: "DELETE" }); toast(_("Nights open again")); } catch (e) { toast(_(e.message)); } closeModals(); reload(); }
/** A new address for the feed. Asked twice: every portal that imports the old one stops getting the calendar. */
async function replaceFeed(aptId, btn) {
  if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.innerHTML = `${ic("refresh")}${_("Really replace? The portals need the new address")}`; return; }
  try { await api(`/owner/apartments/${aptId}/feed-token`, { method: "POST" }); toast(_("New address. Give it to every portal")); } catch (e) { toast(_(e.message)); }
  reload();
}
async function syncCalendar(aptId) {
  toast(_("Reading the portals' calendars…"));
  try {
    const r = await api(`/owner/apartments/${aptId}/ical-sync`, { method: "POST" });
    toast(`${_("Calendar")}: ${_("{a} new, {u} changed, {c} cancelled", { a: r.added, u: r.updated, c: r.cancelled })}${r.missing ? ` · ${_("{n} no longer listed: cancelled if the next reading confirms it", { n: r.missing })}` : ""}${r.errors.length ? " · " + r.errors.join("; ") : ""}`);
  } catch (e) { toast(_(e.message)); }
  reload();
}

/* ---------- LONG-TERM ---------- */
function renderLT() {
  if (view.apt) return renderLTDetail(view.apt);
  const s = D.settings;
  head(_("Long-term"), `${plural(LT().length, "apartment")} · ${eur(LT().reduce((x, a) => x + a.deposit, 0))} ${_("deposits")}`, `<span class="legend" style="margin-right:8px"><span class="iw">${lightHtml("g")}${_("paid")}</span><span class="iw">${lightHtml("y")}${_("due")}</span><span class="iw">${lightHtml("r")}${_("overdue")}</span></span><button class="btn" onclick="aptForm('LT')">${ic("plus")}${_("Apartment")}</button>`);
  $("tab-lt").innerHTML = `<div class="grid" style="gap:10px">` + LT().map(a => `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
     ${thumb(a)}<div class="body"><h3 style="display:flex;align-items:center;gap:8px">${lightHtml(a.light)}${esc(a.name)}</h3><p>${esc(a.city)} · ${a.tenant ? esc(a.tenant.name) + " · " + _("since") + " " + esc(a.tenant.since) : _("no tenant")}</p><div class="meta">${iw("safe", "", `${_("Deposit")} ${eur(a.deposit)}`, a.rent ? _("{n} months' rent", { n: Math.round(a.deposit / a.rent) }) : "")}${a.tenant?.autopay ? iw("bolt", "good", _("Autopay"), _("Rent is charged automatically")) : ""}</div></div>
     <div class="side-info"><b class="num" style="font-size:16px">${eur(a.rent + a.utilities)}<span class="muted" style="font-size:12px;font-weight:400"> /${_("mo")}</span></b>${a.current ? statusPill(a.current.status) : a.tenant ? pill("", _("No invoice")) : pill("", _("Vacant"))}</div></div>`).join("") + `</div>
   <div class="section"><div class="sec-head"><h3>${ic("bell")}${_("Overdue reminders")}${tip(_("Runs daily. Each step fires once per invoice when the rent is this many days late; you get a copy. The formal-notice step prepares the letter for you."))}</h3><span class="actions">${s.enabled ? pill("good", _("On")) : pill("warn", _("Paused"))}${ibtn(s.enabled ? "pause" : "play", s.enabled ? _("Pause reminders") : _("Turn reminders on"), `saveSettings(${s.enabled ? 0 : 1})`)}${ibtn("bolt", _("Run the reminder check now"), "runNow()")}</span></div>
    <div class="tablewrap" style="padding-top:6px"><table><thead><tr><th>#</th><th>${_("Days late")}</th><th>${_("Channel")}</th><th>${_("Label")}</th></tr></thead><tbody>${s.steps.map((st, i) => `<tr><td class="num">${i + 1}</td><td><input class="num" style="width:80px;padding:5px 8px" type="number" value="${esc(st.days)}" onchange="D.settings.steps[${i}].days=+this.value;saveSettings()"></td><td><select style="width:auto;padding:5px 8px" onchange="D.settings.steps[${i}].channel=this.value;saveSettings()">${["email", "email+sms", "manual"].map(c => `<option ${c === st.channel ? "selected" : ""}>${c}</option>`).join("")}</select></td><td><input style="padding:5px 8px;max-width:360px" value="${esc(st.label)}" onchange="D.settings.steps[${i}].label=this.value;saveSettings()"></td></tr>`).join("")}</tbody></table></div></div>`;
}
async function saveSettings(enabled) { await api("/owner/reminder-settings", { method: "PUT", body: { enabled: enabled ?? D.settings.enabled, steps: D.settings.steps } }); toast(_("Saved")); reload(); }
async function runNow() { const r = await api("/owner/reminders/run", { method: "POST" }); toast(plural(r.sent.length, "reminder") + " " + _("sent")); reload(); }
function renderLTDetail(id) {
  const a = LT().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const t = a.tenant, link = t ? `${D.baseUrl}/t/${t.token}` : "";
  let ded = []; try { ded = JSON.parse(t?.deposit_deductions || "[]"); } catch {}
  head(`<button class="back" onclick="view={};render()">${ic("back", "sm")}${_("Long-term")}</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}${t ? ` · ${esc(t.name)} · ${esc(t.email)}` : ""}`, `<button class="btn" onclick="tenantForm(${a.id})">${ic(t ? "users" : "plus")}${t ? _("Replace tenant") : _("Tenant")}</button>${ibtn("edit", _("Edit apartment"), `aptForm('LT',${a.id})`, "ghost")}${photoActions(a)}`, a.photo || IMG.lt);
  $("tab-lt").innerHTML = `<div class="kpis">
    ${kpi(_("Rent"), eur(a.rent), `+ ${eur(a.utilities)} ${_("utilities")}`, "", "euro")}
    ${kpi(_("Deposit"), eur(a.deposit), t?.deposit_returned_at ? _("returned") + " " + esc(t.deposit_returned_at) : t?.deposit_received_at ? _("received") + " " + esc(t.deposit_received_at) : a.rent ? _("{n} months' rent", { n: Math.round(a.deposit / a.rent) }) : "", "", "safe")}
    ${kpi(_("Due day"), `${esc(a.due_day)}.`, `${_("each month")}${t?.autopay ? " · " + _("Autopay").toLowerCase() : ""}`, "", "calendar")}
    <div class="kpi"><span class="l">${ic("clock")}${_("This month")}</span><div style="padding:4px 0">${a.current ? statusPill(a.current.status) : pill("", _("No invoice"))}</div><span class="s">${a.current?.paid_at ? `${a.current.paid_at.slice(0, 10)} · ${esc(a.current.paid_via)}` : a.current ? `${_("due")} ${esc(a.current.due_date)}` : ""}</span></div>
   </div>
   ${t ? `<p class="hint">${ic("link")}${_("Tenant portal")}: <a class="mono" href="${link}" target="_blank">${link}</a> <button class="btn ib ghost sm" type="button" data-tip="${_("Copy link")}" onclick="navigator.clipboard.writeText('${link}').then(()=>toast(_('Copied')))">${ic("copy")}</button></p>` : ""}
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>${ic("receipt")}${_("Invoices")}</h3></div>
     ${a.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>${_("Period")}</th><th class="r">${_("Amount")}</th><th>${_("Status")}</th><th></th></tr></thead><tbody>${a.invoices.map(i => `<tr><td>${esc(i.period)}</td><td class="r num">${eur(i.amount)}</td><td>${statusPill(i.status)}${i.paid_at ? `<span class="sub">${i.paid_at.slice(0, 10)} · ${esc(i.paid_via)}</span>` : ""}</td><td class="actions">${i.status !== "paid" ? `${ibtn("check", _("Mark as paid (bank transfer)"), `api('/owner/invoices/${i.id}/mark-paid',{method:'POST',body:{via:'bank transfer'}}).then(()=>{toast(_('Marked paid'));reload()})`)}${ibtn("bell", _("Send a reminder now"), `api('/owner/invoices/${i.id}/remind',{method:'POST'}).then(r=>{toast(_('Reminder sent')+' · '+r.sentTo);reload()})`)}${ilink("file", _("Formal notice letter (PDF)"), `/api/owner/invoices/${i.id}/notice`)}` : ilink("receipt", _("Receipt"), `/api/owner/invoices/${i.id}/receipt`)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="padding-top:12px">${ic("info")}${_("No tenant yet")}</p>`}</div>
    <div class="grid">
     <div class="section"><div class="sec-head"><h3>${ic("safe")}${_("Deposit")}${tip(_("Max 3 months' rent, interest to the tenant, returned after handover minus agreed deductions (art. 11 L. 392/78)"))}</h3>${t ? `<button class="back" onclick="depositForm(${t.id},${arg({ r: t.deposit_received_at, b: t.deposit_returned_at, d: ded })})">${ic("edit", "sm")}${_("Edit")}</button>` : ""}</div>
      <div class="kv" style="padding:14px 0 10px"><span>${_("Amount")}</span><span class="num">${eur(a.deposit)}</span><span>${_("Received")}</span><span>${esc(t?.deposit_received_at || "–")}</span><span>${_("Returned")}</span><span>${esc(t?.deposit_returned_at || "–")}</span><span>${_("Deductions")}</span><span>${ded.length ? ded.map(d => `${esc(d.what)}: ${eur(d.amount)}`).join("<br>") + `<br><b class="num">${_("Net to return")}: ${eur(a.deposit - ded.reduce((s, d) => s + (+d.amount || 0), 0))}</b>` : _("none")}</span></div></div>
     ${section(_("Tenant documents"), a.docs.map(d => item(esc(d.kind), `<a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a> · ${d.uploaded_at.slice(0, 10)}${d.note ? " · " + esc(d.note) : ""}`, d.status === "accepted" ? pill("good", _("Accepted")) : d.status === "rejected" ? pill("bad", _("Rejected")) : `${ibtn("check", _("Accept"), `docStatus(${d.id},'accepted')`)}${ibtn("x", _("Reject…"), `docStatusReject(${d.id})`)}`)), _("No uploads"), "", "doc")}
     <div class="section"><div class="sec-head"><h3>${ic("bell")}${_("Reminders sent")}</h3></div>${a.reminders.length ? `<div class="tablewrap"><table><thead><tr><th>${_("When")}</th><th>${_("Step")}</th><th>${_("Channel")}</th></tr></thead><tbody>${a.reminders.map(r => `<tr><td class="num">${r.sent_at.slice(0, 16)}</td><td>${r.manual ? _("manual") : _("step") + " " + r.step}</td><td class="muted">${esc(r.channel)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("check-c")}<span>${_("None so far")}</span></div>`}</div>
    </div></div>`;
}
function depositForm(tid, cur) {
  modal(`<h3>${ic("safe")}${_("Deposit")}</h3><div class="row"><label style="flex:1">${_("Received on")}<input id="dr" type="date" value="${esc(cur.r || "")}"></label><label style="flex:1">${_("Returned on")}<input id="db" type="date" value="${esc(cur.b || "")}"></label></div>
   <label>${lab(_("Deductions"), _("One per line: description; amount"))}<textarea id="dd" placeholder="${_("Broken lamp; 40")}">${esc(cur.d.map(d => `${d.what}; ${d.amount}`).join("\n"))}</textarea></label><p class="err" id="dErr"></p><button class="btn" id="go">${ic("check")}${_("Save")}</button>`, m => {
    // 40,50 is the usual way to write it here; anything else that is no number is refused by the server (null), not taken as 0
    const amount = s => { const t = (s || "").trim().replace(/^€\s*|\s*€$/g, ""); return +(t.includes(".") ? t : t.replace(",", ".")); };
    m.querySelector("#go").onclick = async () => { const ded = m.querySelector("#dd").value.split("\n").map(l => l.split(";")).filter(p => p[0]?.trim()).map(p => ({ what: p[0].trim(), amount: amount(p[1]) })); try { await api(`/owner/tenants/${tid}`, { method: "PUT", body: { deposit_received_at: m.querySelector("#dr").value || null, deposit_returned_at: m.querySelector("#db").value || null, deposit_deductions: JSON.stringify(ded) } }); } catch (e) { m.querySelector("#dErr").textContent = _(e.message); return; } m.remove(); reload(); };
  });
}
function tenantForm(aptId) {
  modal(`<h3>${ic("user")}${_("Tenant")}</h3><label>${_("Name")}<input id="tN"></label><label>${_("E-mail")}<input id="tE" type="email"></label><div class="row"><label style="flex:1">${lab(_("Phone"), _("For SMS reminders"))}<input id="tPh"></label><label style="flex:1">${_("Lease since")}<input id="tS" type="date" value="${new Date().toISOString().slice(0, 10)}"></label><label style="flex:1">${_("Deposit received")}<input id="tD" type="date"></label></div>
   <label class="check"><input type="checkbox" id="tSend" checked><span>${_("E-mail the tenant portal link")}</span></label><p class="err" id="tErr"></p><button class="btn" id="tGo">${ic("check")}${_("Save")}</button><p class="mono" id="tLink"></p>`, m => {
    m.querySelector("#tGo").onclick = async () => { try { const r = await api(`/owner/apartments/${aptId}/tenant`, { method: "POST", body: { name: m.querySelector("#tN").value, email: m.querySelector("#tE").value, phone: m.querySelector("#tPh").value, since: m.querySelector("#tS").value, deposit_received_at: m.querySelector("#tD").value || null, send_link: m.querySelector("#tSend").checked } }); m.querySelector("#tLink").innerHTML = `${ic("link")} <a href="${r.link}" target="_blank">${r.link}</a>`; reload(); } catch (e) { m.querySelector("#tErr").textContent = e.message; } };
  });
}

/* ---------- PORTALS & FILINGS ---------- */
async function renderPortals() {
  filingsCache = await api("/owner/filings");
  const kindName = k => ({ alloggiati: _("Police"), comune: _("Tourist tax"), istat: _("Statistics") })[k] || k;
  head(_("Portals"), `${plural(D.portals.length, "portal")} · ${plural(filingsCache.length, "filing")}`, `${ibtn("refresh", D.features.codeTables ? _("Re-sync the Alloggiati code tables") : _("Download the Alloggiati code tables (needed for police filings)"), "syncCodes()", "ghost")}<button class="btn" onclick="portalForm()">${ic("plus")}${_("Portal")}</button>`);
  const rows = D.portals.map(p => item(`${esc(p.name)} <span class="muted">· ${kindName(p.type)}</span>`,
    `<span class="iw" style="gap:8px"><span class="muted">${esc(host(p.url))}</span>${p.has_creds ? stat("good", "lock", _("Credentials stored, encrypted")) : stat("bad", "unlock", _("No credentials — open Settings"))}${p.type !== "alloggiati" ? (p.recipe ? `${stat("good", "check-c", _("Form set up"))}<details style="display:inline-block"><summary style="cursor:pointer;color:var(--accent);font-weight:600">${recipeSteps(p.recipe)}</summary><span style="display:block;margin-top:4px">${esc(recipeSummary(p.recipe))}</span></details>` : stat("warn", "warn", _("Form not set up yet — click the wand"))) : ""}</span>`,
    `${p.type !== "alloggiati" ? `${p.recipe ? ibtn("play", _("Run a filing with this portal"), `runFiling(${p.id},'${p.type}')`) : ""}${ibtn("wand", p.recipe ? _("Set up the form again") : _("Set up the form"), `builderWizard(D.portals.find(x=>x.id===${p.id}))`, p.recipe ? "ghost sm" : "sm")}` : ""}${ibtn("settings", _("Settings"), `portalForm(D.portals.find(x=>x.id===${p.id}))`)}${ibtn("trash", _("Remove portal"), `api('/owner/portals/${p.id}',{method:'DELETE'}).then(reload)`, "ghost sm danger")}`));
  $("tab-portals").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
    <div>${section(`${_("Connected portals")}${tip(_("Set-up takes a few minutes once: the portal opens in a browser on the server, you point at the fields (the AI pre-fills, you correct), and every month the form is filled and shown to you before it is submitted."))}`, rows, _("No portals yet — add Alloggiati Web first, then comune and ISTAT"), "", "portals")}</div>
    <div class="section"><div class="sec-head"><h3>${ic("list")}${_("Filing log")}</h3></div>
     ${filingsCache.length ? `<div class="tablewrap"><table><thead><tr><th>${_("When")}</th><th>${_("What")}</th><th>${_("Status")}</th><th></th></tr></thead><tbody>${filingsCache.slice(0, 60).map(f => `<tr><td class="num muted" style="white-space:nowrap">${f.created_at.slice(5, 16).replace("T", " ")}</td><td>${esc(KIND()[f.kind] || f.kind)} · ${esc(f.apt_name)}${f.guest_name ? " · " + esc(f.guest_name) : ""}${f.error ? `<span class="sub err">${esc(f.error).slice(0, 140)}</span>` : ""}${f.status === "sent" && f.receipt && f.kind !== "alloggiati" ? `<span class="sub">${esc(f.receipt).slice(0, 140)}</span>` : ""}</td><td>${statusPill(f.status)}</td><td class="actions">${f.screenshot ? ilink("eye", _("Screenshot"), `/api/owner/filings/${f.id}/screenshot`) : ""}${f.status === "awaiting-review" ? ibtn("check", _("Approve and submit"), `approveFiling(${f.id})`, "sm") : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>${_("Nothing filed yet")}</span></div>`}</div></div>`;
}
async function syncCodes() { toast(_("Downloading tables…")); try { const r = await api("/owner/codes/sync", { method: "POST" }); toast(_("Tables loaded") + ": " + Object.values(r.counts || {}).reduce((a, b) => a + b, 0)); reload(); } catch (e) { toast(e.message); } }
let KNOWN = null, KNOWN_UPDATED = "";
async function knownPortals() { if (!KNOWN) { try { const r = await api("/owner/portals/known"); KNOWN = r.portals || []; KNOWN_UPDATED = r.updated || ""; } catch { KNOWN = []; } } return KNOWN; }
function portalForm(existing) {
  const p = existing || {};
  modal(`<h3>${ic("portals")}${p.id ? _("Portal settings") : _("New portal")}</h3>
   ${p.id ? "" : `<label>${lab(_("Known portal"), _("Pick your comune or region — name, address and notes are filled in"))}<select id="pK"><option value="">— ${_("choose")} —</option></select></label><div id="pKnown" class="notice info" hidden></div>`}
   <label>${_("Type")}<select id="pT" ${p.id ? "disabled" : ""}><option value="alloggiati" ${p.type === "alloggiati" ? "selected" : ""}>${_("Police · Alloggiati Web (API)")}</option><option value="comune" ${p.type === "comune" ? "selected" : ""}>${_("Comune · tourist tax (website)")}</option><option value="istat" ${p.type === "istat" ? "selected" : ""}>${_("ISTAT · statistics (website)")}</option></select></label>
   <label>${_("Name")}<input id="pN" value="${esc(p.name || "")}" placeholder="Comune di Firenze · imposta di soggiorno"></label><label>${lab(_("Address"), _("The portal's login page — copy it from your browser"))}<input id="pU" value="${esc(p.url || "")}" placeholder="https://…"></label>
   <div class="row"><label style="flex:1">${_("Username")}<input id="pUser" autocomplete="off" placeholder="${p.has_creds ? _("(unchanged)") : ""}"></label><label style="flex:1">${_("Password")}<input id="pPass" type="password" autocomplete="new-password" placeholder="${p.has_creds ? _("(unchanged)") : ""}"></label><label style="flex:1" id="wsk">${lab("WS-key", _("Web-service key issued by Alloggiati Web"))}<input id="pKey"></label></div>
   <p class="hint">${ic("lock")}${_("Encrypted at rest, never shown again.")}</p><p class="err" id="pErr"></p>
   <div class="actions"><button class="btn" id="pGo">${ic("check")}${_("Save")}</button><button class="btn ghost" id="pWiz" type="button" data-tip="${_("Opens the portal in a browser on the server — you point at the fields once, it fills them every month")}">${ic("wand")}${p.recipe ? _("Set up again") : _("Set up form")}</button></div>`, async m => {
    const sel = m.querySelector("#pT"); const v = x => m.querySelector(x).value;
    const upd = () => { const web = sel.value !== "alloggiati"; m.querySelector("#wsk").hidden = web; m.querySelector("#pWiz").hidden = !web; }; sel.onchange = upd; upd();
    const pk = m.querySelector("#pK");
    if (pk) {
      const list = await knownPortals(); const byRegion = {}; for (const k of list) (byRegion[k.region || _("Other")] ||= []).push(k);
      pk.innerHTML = `<option value="">— ${_("choose")} —</option>` + Object.entries(byRegion).map(([r, ks]) => `<optgroup label="${esc(r)}">${ks.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join("")}</optgroup>`).join("");
      pk.onchange = () => {
        const k = list.find(x => x.id === pk.value); const box = m.querySelector("#pKnown"); if (!k) { box.hidden = true; return; }
        sel.value = k.type; upd(); m.querySelector("#pN").value = k.name; m.querySelector("#pU").value = k.url || "";
        box.hidden = false; box.innerHTML = `<p><b>${esc(k.platform)}</b>${k.frequency ? ` · ${esc(k.frequency)}` : ""} · ${k.login === "spid" ? pill("bad", _("SPID — cannot be automated")) : k.login === "credentials" ? pill("good", _("credentials")) : pill("warn", _("login: ask the comune"))}</p>${k.deadlines ? `<p class="small"><b>${_("Deadlines")}</b> · ${esc(k.deadlines)}</p>` : ""}<details><summary class="small" style="cursor:pointer;font-weight:600;color:var(--accent)">${_("Notes")}</summary>${k.rates ? `<p class="small"><b>${_("Rates")}</b> · ${esc(k.rates)}</p>` : ""}<p class="small">${esc(k.notes)}</p></details><p class="small muted">${_("Researched")} ${esc(KNOWN_UPDATED || "")} · <a href="${esc(k.source)}" target="_blank">${_("source")}</a>${k.url ? "" : " · " + _("no public link: paste the address the comune gave you")}</p>`;
      };
    }
    const save = async () => {
      const creds = v("#pUser") ? { user: v("#pUser"), password: v("#pPass"), wskey: v("#pKey") } : undefined;
      const body = { type: sel.value, name: v("#pN"), url: v("#pU"), ...(creds ? { credentials: creds } : {}) };
      const r = await api(p.id ? `/owner/portals/${p.id}` : "/owner/portals", { method: p.id ? "PUT" : "POST", body });
      return p.id || r.id;
    };
    m.querySelector("#pGo").onclick = async () => { try { await save(); m.remove(); reload(); } catch (e) { m.querySelector("#pErr").textContent = e.message; } };
    m.querySelector("#pWiz").onclick = async () => { try { const id = await save(); m.remove(); await reload(); const portal = D.portals.find(x => x.id === id); builderWizard(portal, v("#pUser") ? { user: v("#pUser"), password: v("#pPass") } : null); } catch (e) { m.querySelector("#pErr").textContent = e.message; } };
  });
}

/* ---------- visual form builder: screenshot + numbered fields, no JSON for the host ---------- */
const PH = () => D.features.placeholderLabels || {};
const FPH = () => D.features.filePlaceholders || {};
const isPh = v => /^\{\{[\w:.\-]+\}\}$/.test(v || "");
const KINDS = {
  icon: c => ({ text: c.type === "date" ? "calendar" : c.type === "number" ? "hash" : c.type === "password" ? "lock" : "type", select: "select", check: c.type === "radio" ? "radio" : "checkbox", button: "cursor", file: "upload" })[c.kind] || "type",
  name: c => ({ text: c.type === "date" ? _("Date field") : c.type === "number" ? _("Number field") : c.type === "password" ? _("Password field") : _("Text field"), select: _("Drop-down"), check: c.type === "radio" ? _("Option (radio)") : _("Checkbox"), button: _("Button / link"), file: c.multiple ? _("File upload (several files)") : _("File upload") })[c.kind] || c.kind,
};
function builderWizard(portal, creds) {
  let S = null, page = null, suggestion = null, choices = {}, pagesDone = [], auto = false;
  const m = modal(`<div class="wiz"><div class="wiz-head"><div><h3>${ic("wand")}${_("Set up")} · ${esc(portal.name)}</h3><p class="sub" id="wzSub">${_("Opening the portal…")}</p></div><div class="actions"><button class="btn ib ghost sm" id="wzRestart" type="button" data-tip="${_("Start over from the first page")}" hidden>${ic("refresh")}</button><button class="btn ib ghost sm" id="wzCancel" type="button" data-tip="${_("Cancel without saving")}">${ic("x")}</button></div></div>
    <div id="wzBody"><p class="hint pulse">${ic("clock")}${_("Opening {h} in a browser on the server…", { h: esc(host(portal.url)) })}</p></div></div>`);
  m.querySelector(".card").classList.add("wide");
  const body = m.querySelector("#wzBody"), sub = m.querySelector("#wzSub");
  const close = async () => { m.remove(); if (S) api(`/owner/portals/builder/${S}`, { method: "DELETE" }).catch(() => {}); };
  m.querySelector("#wzCancel").onclick = close;
  m.querySelector("#wzRestart").onclick = async () => { body.innerHTML = `<p class="hint pulse">${ic("clock")}${_("Back to the first page…")}</p>`; try { pagesDone = []; choices = {}; show(await api(`/owner/portals/builder/${S}/restart`, { method: "POST" })); } catch (e) { fail(e); } };
  const fail = e => { body.innerHTML = `<div class="notice"><p><b>${_("Could not continue.")}</b> ${esc(e.message)}</p><div class="actions"><button class="btn ghost sm" onclick="this.closest('.modal').remove()">${_("Close")}</button></div></div>`; };
  const phOptions = cur => Object.entries(PH()).map(([k, l]) => `<option value="{{${k}}}" ${cur === `{{${k}}}` ? "selected" : ""}>${esc(_(l))}</option>`).join("");
  const short = t => { t = String(t || ""); return t.length > 28 ? t.slice(0, 26) + "…" : t; };

  const row = c => {
    const ch = choices[c.id] || { action: "", value: "" }; const act = ch.submit ? "submit" : ch.action;
    const actions = c.kind === "button" ? [["", "—"], ["click", _("Click")], ["submit", _("SUBMIT · final")]]
      : c.kind === "select" ? [["", "—"], ["select", _("Choose…")]]
      : c.kind === "check" ? [["", "—"], ["check", c.type === "radio" ? _("Select") : _("Tick")]]
      : c.kind === "file" ? [["", "—"], ["upload", _("Upload…")]]
      : [["", "—"], ["fill", _("Type…")]];
    const custom = ch.value && !isPh(ch.value);
    const valueUi = () => {
      if (ch.action === "fill") return `<select class="wzVal" data-id="${c.id}">${phOptions(ch.value)}<option value="__custom" ${custom ? "selected" : ""}>${_("Fixed text…")}</option></select>${custom ? `<input class="wzCustom" data-id="${c.id}" value="${esc(ch.value)}" placeholder="${_("text to type")}">` : ""}`;
      if (ch.action === "select") return `<select class="wzVal" data-id="${c.id}"><optgroup label="${_("Booking data")}">${phOptions(ch.value)}</optgroup><optgroup label="${_("Fixed option")}">${(c.options || []).map(o => `<option value="${esc(o.value)}" ${ch.value === o.value ? "selected" : ""}>${esc(o.label || o.value)}</option>`).join("")}</optgroup></select>`;
      if (ch.action === "upload") { const fixed = /^\{\{file:fixed:/.test(ch.value || ""); return `<select class="wzVal" data-id="${c.id}">${Object.entries(FPH()).filter(([k]) => k !== "fixed").map(([k, l]) => `<option value="{{file:${k}}}" ${ch.value === `{{file:${k}}}` ? "selected" : ""}>${esc(_(l))}</option>`).join("")}<option value="__fixed" ${fixed ? "selected" : ""}>${esc(_(FPH().fixed || "A fixed file you upload now"))}</option></select>${fixed ? `<span class="muted small">${esc((ch.value.match(/:([^:}]+)\}\}$/) || [])[1] || _("file stored"))}</span><input type="file" class="wzFile" data-id="${c.id}" hidden>` : ch.value === "__fixed" ? `<input type="file" class="wzFile" data-id="${c.id}">` : ""}`; }
      return "";
    };
    return `<div class="wzRow ${ch.action ? "on" : ""}" id="wzRow${c.id}"><span class="pin">${c.id}</span><div class="t"><span class="kind" data-tip="${esc(KINDS.name(c))}">${ic(KINDS.icon(c))}</span><b title="${esc(c.label || c.text || c.selector)}">${esc(c.label || c.text || c.selector)}</b>${ch.ai ? `<span class="ai${ch.guess ? " warn" : ""}" data-tip="${ch.guess ? _("AI guess — please check") : _("Suggested by the AI")}" role="img" aria-label="AI">${ic("ai")}</span>` : ""}</div>
      <select class="wzAct" data-id="${c.id}">${actions.map(([v, l]) => `<option value="${v}" ${act === v ? "selected" : ""}>${l}</option>`).join("")}</select><div class="wzValue">${valueUi()}</div></div>`;
  };
  const render = () => {
    const ratio = Math.min(1, 780 / page.size.w);
    body.innerHTML = `<div class="wzPages">${pagesDone.map(t => `<span class="done">${ic("check")}${esc(short(t))}</span>`).join("")}<span class="now">${page.n} · ${esc(short(page.title || page.url))}</span></div>
     ${suggestion?.note ? `<div class="wzNote">${ic("ai")}<span>${esc(suggestion.note)}</span></div>` : ""}
     <div class="wzShot" style="height:${Math.min(440, page.size.h * ratio)}px"><div style="position:relative;width:${Math.round(page.size.w * ratio)}px;height:${Math.round(page.size.h * ratio)}px"><img src="/api/owner/shots/${page.shot}" alt="" style="width:100%;display:block">
      ${page.controls.map(c => `<a class="pin ${choices[c.id]?.action ? "on" : ""}" href="#wzRow${c.id}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px" title="${esc(c.label)}">${c.id}</a><i class="box ${choices[c.id]?.action ? "on" : ""}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px;width:${Math.round(c.box.w * ratio)}px;height:${Math.round(c.box.h * ratio)}px"></i>`).join("")}</div></div>
     <div class="wzHead"><h4>${ic("list")}${_("Fields on this page")}${tip(_("Every field and button is numbered. Choose what goes into the ones that matter; leave the rest. Mark the button that finally submits the declaration as SUBMIT — it is never pressed during set-up, and every month you approve the filled form before it is pressed."))}</h4><span class="muted small">${_("{a} of {b} used", { a: Object.values(choices).filter(c => c.action).length, b: page.controls.length })}</span></div>
     <div class="wzRows">${page.controls.map(row).join("")}</div>
     <div class="wzFeedback">${D.features.ai ? `<input id="wzFb" placeholder="${_("Tell the AI what to change — e.g. the period wants MM/YYYY")}"><button class="btn ghost sm" id="wzAsk" type="button" data-tip="${_("Ask the AI again for this page")}">${ic("ai")}${_("Ask AI")}</button><button class="btn ghost sm" id="wzAuto" type="button" data-tip="${_("Let the AI fill in all pages, one after the other")}">${ic("bolt")}${_("All pages")}</button>` : `<button class="btn ghost sm" type="button" disabled>${ic("ai")}${_("Ask AI")}</button><button class="btn ghost sm" type="button" disabled>${ic("bolt")}${_("All pages")}</button><span class="hint">${ic("info")}${D.features.aiStatus?.enabled ? `${_("AI not reachable")}: ${esc(D.features.aiStatus.detail || "")}` : _("No AI configured — set AI_PROVIDER in .env")}</span>`}</div>
     <div class="wzFoot"><button class="btn ghost" id="wzBack" type="button" ${pagesDone.length ? "" : "disabled"}>${ic("back")}${_("Back")}</button><div class="actions"><button class="btn ghost" id="wzFinish" type="button" data-tip="${_("Save the pages set up so far and close")}">${ic("x")}${_("Exit")}</button><button class="btn" id="wzNext" type="button">${_("Next")}${ic("next")}</button></div></div>`;
    body.querySelectorAll(".wzAct").forEach(el => el.onchange = () => { const id = +el.dataset.id; const c = page.controls.find(x => x.id === id); const a = el.value; choices[id] = { action: a === "submit" ? "click" : a, value: a === "fill" ? "{{user}}" : a === "select" ? (c.options?.[0]?.value || "") : a === "upload" ? "{{file:istat_csv}}" : "", submit: a === "submit" }; if (!a) delete choices[id]; render(); });
    body.querySelectorAll(".wzVal").forEach(el => el.onchange = () => { const id = +el.dataset.id; choices[id].value = el.value === "__custom" ? " " : el.value; choices[id].guess = false; render(); if (el.value === "__custom") body.querySelector(`.wzCustom[data-id="${id}"]`)?.focus(); });
    body.querySelectorAll(".wzCustom").forEach(el => el.oninput = () => { choices[+el.dataset.id].value = el.value; choices[+el.dataset.id].guess = false; });
    body.querySelectorAll(".wzFile").forEach(el => el.onchange = async () => { if (!el.files.length) return; const fd = new FormData(); fd.append("file", el.files[0]); try { const r = await api(`/owner/portals/builder/${S}/file`, { method: "POST", body: fd }); choices[+el.dataset.id].value = r.value; render(); } catch (e) { toast(e.message); } });
    body.querySelector("#wzNext").onclick = () => apply(); body.querySelector("#wzFinish").onclick = finish; body.querySelector("#wzBack").onclick = back;
    const ask = body.querySelector("#wzAsk"), fb = body.querySelector("#wzFb");
    if (ask) { ask.onclick = async () => { ask.disabled = true; ask.innerHTML = `${ic("ai")}${_("Thinking…")}`; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: fb.value } }); takeSuggestion(); render(); } catch (e) { toast(e.message); ask.disabled = false; ask.innerHTML = `${ic("ai")}${_("Ask AI")}`; } }; fb.onkeydown = e => { if (e.key === "Enter") ask.click(); }; }
    const au = body.querySelector("#wzAuto"); if (au) au.onclick = async () => {
      auto = true;
      if (!stepsOut().length) { au.disabled = true; au.innerHTML = `${ic("bolt")}${_("Thinking…")}`; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: fb?.value || "" } }); takeSuggestion(); render(); } catch (e) { auto = false; toast(e.message); render(); return; } }
      apply();
    };
  };
  const takeSuggestion = () => { choices = {}; for (const st of suggestion?.steps || []) choices[st.control] = { action: st.submit ? "click" : st.action, value: st.value || "", submit: !!st.submit, ai: true, guess: !!st.guess }; };
  const show = r => { page = r.page; suggestion = r.suggestion; if (r.choices) { choices = {}; for (const st of r.choices) choices[st.control] = { ...st }; } else takeSuggestion(); m.querySelector("#wzRestart").hidden = false; sub.textContent = page.url; render(); };
  const stepsOut = () => page.controls.filter(c => choices[c.id]?.action).map(c => ({ control: c.id, action: choices[c.id].action, value: (choices[c.id].value || "").trim(), submit: !!choices[c.id].submit }));
  const apply = async () => {
    const steps = stepsOut().filter(st => st.value !== "__fixed");
    if (!steps.length) { const wasAuto = auto; auto = false; return toast(wasAuto ? (suggestion?.note || _("The AI found nothing to do here — take over")) : _("Choose at least one field or button")); }
    const btn = body.querySelector("#wzNext"); btn.disabled = true; btn.innerHTML = auto ? `${ic("bolt")}${_("AI is filling in…")}` : _("Working…");
    try {
      const r = await api(`/owner/portals/builder/${S}/apply`, { method: "POST", body: { steps } });
      if (r.failed?.length) { toast(_("Could not use") + ": " + r.failed.map(f => f.label + " (" + f.error + ")").join(", ")); auto = false; }
      pagesDone.push(page.title || page.url);
      if (r.finished) return saveRecipe(r.recipe);
      show(r);
      if (auto && suggestion?.steps?.some(x => x.guess)) { auto = false; toast(_("The AI is unsure about some fields — check the amber ones, then press Next")); }
      else if (auto && pagesDone.length < 8 && suggestion?.steps?.length) setTimeout(apply, 300); else auto = false;
    } catch (e) { auto = false; fail(e); }
  };
  const back = async () => { body.querySelector("#wzBack").disabled = true; try { const r = await api(`/owner/portals/builder/${S}/back`, { method: "POST" }); pagesDone.pop(); show(r); } catch (e) { fail(e); } };
  const finish = async () => { try { const r = await api(`/owner/portals/builder/${S}/finish`, { method: "POST" }); saveRecipe(r.recipe); } catch (e) { fail(e); } };
  const saveRecipe = async recipe => {
    await api(`/owner/portals/${portal.id}`, { method: "PUT", body: { recipe: JSON.stringify(recipe, null, 2) } });
    S = null; m.remove(); toast(_("Form set-up saved — run it once to check")); reload();
  };
  api("/owner/portals/builder/start", { method: "POST", body: { url: portal.url, type: portal.type, portal_id: portal.id, credentials: creds || undefined } }).then(r => { S = r.session; show(r); }).catch(fail);
}
const recipeSteps = json => { try { const r = JSON.parse(json); const n = (r.steps || []).filter(s => s.action !== "pause").length; return `${plural(n, "step")}${r.pages ? ` · ${plural(r.pages.length, "page")}` : ""}`; } catch { return _("set up"); } };
/** Human-readable summary of a recipe, for the portal list (the JSON itself stays hidden). */
function recipeSummary(json) {
  let r; try { r = JSON.parse(json); } catch { return _("set up"); }
  const labels = Object.fromEntries((r.labels || []).map(l => [l.selector, l.label]));
  const name = st => labels[st.selector] || st.selector || "";
  const val = v => String(v || "").replace(/\{\{file:(\w+)(?::[^}]*)?\}\}/g, (m0, k) => _(FPH()[k] || k)).replace(/\{\{(\w+)\}\}/g, (m0, k) => _(PH()[k] || k));
  const parts = (r.steps || []).map(st => st.action === "pause" ? _("review") : st.action === "click" ? `${_("click")} “${name(st)}”` : st.action === "check" ? `${_("tick")} “${name(st)}”` : st.action === "upload" ? `${name(st)} ⇐ ${val(st.value)}` : st.action === "fill" || st.action === "select" ? `${name(st)} ← ${val(st.value)}` : st.action).filter(Boolean);
  return parts.length ? parts.join(" · ") : _("set up");
}
function runFiling(portalId, kind) {
  modal(`<h3>${ic("play")}${_("Run filing")} · ${KIND()[kind] || kind}</h3><label>${_("Apartment")}<select id="rA">${ST().map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label><label>${_("Period")}<input id="rP" value="${prevPeriod}"></label>
   <label class="check"><input type="checkbox" id="rS" checked><span>${_("Supervised")}${tip(_("Stops before submit and takes a screenshot for your review"))}</span></label><p class="err" id="rErr"></p><button class="btn" id="rGo">${ic("play")}${_("Run")}</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { m.querySelector("#rGo").textContent = _("Running…"); try { const r = await api(`/owner/apartments/${m.querySelector("#rA").value}/file/${kind}`, { method: "POST", body: { portal_id: portalId, period: m.querySelector("#rP").value, supervised: m.querySelector("#rS").checked } }); m.remove(); toast(`${_("Filing")} ${r.status}${r.note ? ": " + r.note : ""}${r.error ? ": " + r.error : ""}${r.repairedRecipe ? " · " + _("recipe self-repaired") : ""}`); render(); } catch (e) { m.querySelector("#rErr").textContent = e.message; m.querySelector("#rGo").innerHTML = `${ic("play")}${_("Run")}`; } };
  });
}

/* ---------- ACCOUNT ---------- */
async function renderAccount() {
  const rows = await api("/owner/outbox");
  head(_("Account"), `${esc(D.owner?.name || "")} · ${esc(D.owner?.email || "")}`);
  const block = (icon, title, inner, t = "") => `<div class="section"><div class="sec-head"><h3>${ic(icon)}${title}${t ? tip(t) : ""}</h3></div><div style="display:grid;gap:10px;padding:14px 0">${inner}</div></div>`;
  $("tab-account").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
   <div>
    ${block("receipt", _("Plan"), `<p>${D.plan.plan === "free" ? _("Free — no billing on this server") : `${esc(D.plan.plan)} · ${esc(D.plan.status)}${D.plan.trialEnds && D.plan.status === "trialing" ? " · " + _("trial ends") + " " + D.plan.trialEnds : ""}`}</p>${D.plan.plan !== "free" ? `<div class="actions"><button class="btn sm" onclick="subscribe()">${D.plan.status === "active" ? _("Manage subscription") : _("Subscribe")}</button></div>` : ""}`)}
    ${block("lock", _("Password"), `<div class="row"><label style="flex:1">${_("Current")}<input id="pwC" type="password" autocomplete="current-password"></label><label style="flex:1">${_("New (8+)")}<input id="pwN" type="password" autocomplete="new-password"></label><button class="btn ghost" onclick="api('/auth/change-password',{method:'POST',body:{current:pwC.value,password:pwN.value}}).then(()=>toast(_('Password changed. Other devices are logged out.'))).catch(e=>toast(e.message))">${_("Change")}</button></div>`)}
    ${block("download", _("Exports"), `<div class="actions"><a class="btn ghost sm" href="/api/owner/export/bookings.csv">${ic("download")}${_("Bookings CSV")}</a><a class="btn ghost sm" href="/api/owner/export/invoices.csv">${ic("download")}${_("Rent CSV")}</a></div>`, _("Daily database backups go to the server's backup folder (BACKUP_DIR)"))}
    ${block("shield", _("Privacy"), `<div class="actions"><a class="btn ghost sm" href="/legal/privacy-guest.html" target="_blank">${ic("ext")}${_("Guest notice")}</a><a class="btn ghost sm" href="/legal/privacy-tenant.html" target="_blank">${ic("ext")}${_("Tenant notice")}</a></div>`, _("Guest and tenant notices are shown on their pages in IT/EN/DE, the guest notice also in FR. DPA, DPIA and records-of-processing templates: legal/ folder of the installation"))}
   </div>
   <div class="section"><div class="sec-head"><h3>${ic("inbox")}${_("Outbox")}${tip(_("Every e-mail and SMS the system sends.") + (D.features.email ? "" : " " + _("Without SMTP they are stored here instead of being delivered.")))}</h3><span class="muted small">${plural(rows.length, "message")}</span></div>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>${_("When")}</th><th>${_("To")}</th><th>${_("Subject")}</th></tr></thead><tbody>${rows.map(r => `<tr><td class="num muted">${r.created_at.slice(5, 16)}</td><td>${esc(r.to_addr)}</td><td><details><summary style="cursor:pointer">${esc(r.subject || r.channel)} <span class="tag">${esc(r.status)}</span></summary><pre style="white-space:pre-wrap;font-size:12px;font-family:inherit;color:var(--fg2)">${esc(r.body)}</pre></details></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>${_("Nothing sent yet")}</span></div>`}</div></div>`;
}
async function subscribe() { const r = await api(D.plan.status === "active" ? "/owner/billing/portal" : "/owner/billing/subscribe", { method: "POST" }); if (r.url) location.href = r.url; else toast(_("Billing portal not available")); }
boot();
