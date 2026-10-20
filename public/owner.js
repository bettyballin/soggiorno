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
const iw = (icon, cls, text, t) => `<span class="iw" ${t ? `data-tip="${esc(t)}"` : ""}>${ic(icon, cls)}${text}</span>`;
const IMG = { today: "/img/building.png", stats: "/img/building.png", st: "/img/building.png", lt: "/img/building.png", portals: "/img/building.png", account: "/img/building.png" };
const head = (title, sub, actions = "", img) => { $("pageTitle").innerHTML = title; $("pageSub").innerHTML = sub || ""; $("pageActions").innerHTML = actions; const im = $("pageImg"); const src = img === undefined ? IMG[tab] : img; if (src) im.src = src; else im.removeAttribute("src"); };
const section = (title, rows, empty, link = "", icon = "") => `<div class="section"><div class="sec-head"><h3>${icon ? ic(icon) : ""}${title}</h3>${link}</div>${rows.length ? rows.join("") : `<div class="empty">${ic("check-c")}<span>${empty}</span></div>`}</div>`;
const item = (title, sub, actions = "") => `<div class="item"><div class="t"><b>${title}</b><span>${sub}</span></div>${actions ? `<div class="actions">${actions}</div>` : ""}</div>`;
const kpi = (label, value, sub, cls = "", icon = "") => `<div class="kpi ${cls}"><span class="l">${icon ? ic(icon) : ""}${label}</span><b class="num">${value}</b>${sub ? `<span class="s">${sub}</span>` : ""}</div>`;
const thumb = a => a.photo ? `<img class="thumb" src="${esc(a.photo)}" alt="" loading="lazy">` : `<span class="thumb">${ic("photo", "lg")}</span>`;
const tabLink = (t, text) => `<a onclick="setTab('${t}')" style="cursor:pointer">${text}</a>`;
const dayName = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const longDate = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const host = u => { try { return new URL(u).host; } catch { return u || ""; } };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const KIND = { alloggiati: "Police", comune: "Comune", istat: "ISTAT" };

async function boot() {
  const { owner } = await api("/auth/me");
  if (!owner) { $("login").hidden = false; $("app").hidden = true; $("topActions").innerHTML = ""; return; }
  $("who").textContent = owner.name; $("login").hidden = true; $("app").hidden = false;
  $("topActions").innerHTML = `<button class="back" onclick="api('/auth/logout',{method:'POST'}).then(boot)">${ic("logout", "sm")}Log out</button>`;
  const q = new URLSearchParams(location.search); if (q.get("subscribed")) { toast("Subscription active — thank you"); history.replaceState({}, "", "/"); }
  await reload();
}
async function reload() { D = await api("/owner/dashboard"); render(); }
async function doLogin(e) { e.preventDefault(); $("lErr").textContent = ""; try { await api("/auth/login", { method: "POST", body: { email: $("lEmail").value, password: $("lPass").value } }); boot(); } catch (err) { $("lErr").textContent = err.message; } }
function showRegister() {
  modal(`<h3>${ic("user")}New host account</h3><label>Name<input id="rName"></label><label>E-mail<input id="rEmail" type="email"></label><label>Password (8+)<input id="rPass" type="password"></label><p class="err" id="rErr"></p><button class="btn" id="rGo">Create</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { try { await api("/auth/register", { method: "POST", body: { name: m.querySelector("#rName").value, email: m.querySelector("#rEmail").value, password: m.querySelector("#rPass").value } }); m.remove(); boot(); } catch (e) { m.querySelector("#rErr").textContent = e.message; } };
  });
}
function showForgot() {
  modal(`<h3>${ic("key")}Reset password</h3><label>E-mail<input id="fEmail" type="email"></label><button class="btn" id="fGo">Send link</button><p class="hint" id="fMsg"></p>`, m => {
    m.querySelector("#fGo").onclick = async () => { await api("/auth/forgot", { method: "POST", body: { email: m.querySelector("#fEmail").value } }); m.querySelector("#fMsg").innerHTML = `${ic("mail")}Sent if the address exists. Without SMTP it lands in Account → Outbox.`; };
  });
}
function setTab(t) { tab = t; view = {}; render(); }
function render() {
  ["today", "stats", "st", "lt", "portals", "account"].forEach(k => $("tab-" + k).hidden = k !== tab);
  document.querySelectorAll(".nav [data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  $("planBar").innerHTML = D.plan.plan === "free" ? "Free plan" : D.plan.ok ? (D.plan.status === "trialing" ? `Trial until ${D.plan.trialEnds} · <a onclick="subscribe()" style="cursor:pointer;font-weight:600">Choose a plan</a>` : `${esc(D.plan.plan)} plan`) : `<span class="err">Trial ended</span> · <a onclick="subscribe()" style="cursor:pointer;font-weight:600">Choose a plan</a>`;
  const n = D.deadlines.length + awaiting().length;
  $("todayCount").textContent = n; $("todayCount").hidden = !n;
  ({ today: renderToday, stats: renderStats, st: renderST, lt: renderLT, portals: renderPortals, account: renderAccount })[tab]();
}
const ST = () => D.apartments.filter(a => a.type === "ST"), LT = () => D.apartments.filter(a => a.type === "LT");
let filingsCache = [];
const awaiting = () => filingsCache.filter(f => f.status === "awaiting-review");

/* ---------- TODAY ---------- */
async function renderToday() {
  filingsCache = await api("/owner/filings");
  const pendingDocs = LT().flatMap(a => a.docs.filter(d => d.status === "pending").map(d => ({ ...d, apt: a })));
  const overdue = LT().filter(a => a.light === "r");
  const overdueSum = overdue.reduce((s, a) => s + (a.current?.amount || 0), 0);
  const upcoming = ST().flatMap(a => a.bookings.filter(b => b.from_date > today && b.from_date <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)).map(b => ({ ...b, apt: a })));
  const late = D.deadlines.filter(d => d.hoursLeft <= 0).length;
  const n = D.deadlines.length + awaiting().length;
  head("Today", `${longDate(today)} · ${n ? `<b>${n}</b> to decide` : "all clear"}`, `${ibtn("play", "Run the hourly jobs now", "api('/owner/jobs/run',{method:'POST'}).then(()=>{toast('Jobs ran');reload()})", "ghost")}${ST().length ? `<button class="btn" onclick="bookingForm(${ST()[0].id})">${ic("plus")}Booking</button>` : ""}`);
  const dl = D.deadlines.map(d => item(`${esc(d.guest_name)} <span class="muted">· ${esc(d.apt)}</span>`, `${d.hoursLeft <= 0 ? pill("bad", "Deadline passed") : pill(d.problems.length ? "warn" : "good", `${d.hoursLeft} h left`)}${d.problems.length ? " · " + esc(d.problems.join("; ")) : ""}`, `${d.problems.length ? "" : ibtn("send", "File with the police now", `fileNow(${d.id})`, "sm")}${ibtn("eye", "Open booking", `bookingDetail(${d.id})`)}`));
  const aw = awaiting().map(f => item(`${esc(KIND[f.kind] || f.kind)} <span class="muted">· ${esc(f.apt_name)} · ${JSON.parse(f.payload || "{}").period || ""}</span>`, "Filled in, stopped before submit", `${ilink("eye", "Screenshot", `/api/owner/filings/${f.id}/screenshot`)}${ibtn("check", "Approve and submit", `approveFiling(${f.id})`, "sm")}`));
  const arr = upcoming.map(b => item(`${esc(b.guest_name)} <span class="muted">· ${esc(b.apt.name)}</span>`, `${dayName(b.from_date)} → ${dayName(b.to_date)} · ${plural(b.pax, "guest")}${b.email ? "" : ` · <span class="pill warn" data-tip="No e-mail: send the check-in link through the booking platform"><i></i>no e-mail</span>`}`, `<span class="muted num small">${b.guests}/${b.pax} IDs</span>${ibtn("eye", "Open booking", `bookingDetail(${b.id})`)}`));
  const od = overdue.map(a => item(`${esc(a.name)} <span class="muted">· ${esc(a.tenant?.name)}</span>`, `${pill("bad", eur(a.current?.amount))} due ${a.current?.due_date} · ${plural(a.reminders.filter(r => r.invoice_id === a.current?.id).length, "reminder")}`, ibtn("eye", "Open apartment", `view={apt:${a.id}};setTabKeep('lt')`)));
  const docs = pendingDocs.map(d => item(`${esc(d.apt.tenant?.name)} <span class="muted">· ${esc(d.apt.name)}</span>`, `${esc(d.kind)} · <a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a>`, `${ibtn("check", "Accept", `docStatus(${d.id},'accepted')`)}${ibtn("x", "Reject…", `docStatusReject(${d.id})`)}`));
  const ai = D.features.aiStatus || {}, cal = ST().filter(a => a.ical_urls).length;
  $("tab-today").innerHTML = `<div class="kpis">
    ${kpi("Police filings", D.deadlines.length, late ? `${late} past 24 h` : D.deadlines.length ? "within 24 h" : "none due", late ? "bad" : D.deadlines.length ? "warn" : "", "shield")}
    ${kpi("To review", awaiting().length, awaiting().length ? "stopped before submit" : "no drafts", awaiting().length ? "warn" : "", "eye")}
    ${kpi("Documents", pendingDocs.length, pendingDocs.length ? "tenant uploads" : "all accepted", "", "doc")}
    ${kpi("Overdue rent", eur(overdueSum), overdue.length ? `${overdue.length} of ${LT().filter(a => a.tenant).length} tenants` : "all paid", overdue.length ? "bad" : "", "euro")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div>
     ${section("Police filings", dl, "Nothing due", tabLink("st", "All bookings"), "shield")}
     ${section("Awaiting review", aw, "Nothing to review", tabLink("portals", "Filing log"), "eye")}
     ${section("Arriving this week", arr, "No arrivals", "", "calendar")}
    </div>
    <div>
     ${section("Overdue rent", od, "All paid", tabLink("lt", "All tenants"), "euro")}
     ${section("Tenant documents", docs, "No uploads", "", "doc")}
     <div class="section"><div class="sec-head"><h3>${ic("bolt")}Automation${tip("Hourly: calendar import, guest reminders (3 days, 1 day, arrival), deadline alerts, auto-filing, autopay. Daily: rent reminders, backup. Monthly on the 3rd: comune and ISTAT drafts for opted-in apartments.")}</h3></div>
      <div style="display:flex;flex-direction:column;gap:12px;padding:14px 0">
       <label class="check"><input type="checkbox" ${D.settings.auto_file ? "checked" : ""} onchange="api('/owner/settings',{method:'PUT',body:{auto_file:this.checked}}).then(()=>toast('Saved'))"><span>File with the police automatically once a booking is verified</span></label>
       <div class="meta">
        ${iw("id", "good", "ID reading · local OCR", "The machine-readable zone is read on this server; nothing leaves it")}
        ${D.features.ai ? iw("ai", "good", `AI · ${esc(ai.model || "")}${ai.local ? " (local)" : ""}`, "Reads printed ID sides and pre-fills portal forms") : ai.enabled ? iw("ai", "bad", "AI not reachable", ai.detail || "Check the AI settings in .env") : iw("ai", "", "AI off", "Optional: set AI_PROVIDER in .env — Mistral, Gemini, Anthropic or a local Ollama")}
        ${D.features.codeTables ? iw("list", "good", "Code tables", "Alloggiati Web code tables loaded") : iw("list", "warn", "Code tables missing", "Portals → sync the Alloggiati code tables")}
        ${iw("calendar", cal ? "good" : "", `Calendar sync · ${cal}`, "Apartments importing an Airbnb / Booking.com calendar")}
        ${iw("bell", D.settings.enabled ? "good" : "warn", `Rent reminders · ${D.settings.enabled ? "on" : "paused"}`, "Long-term → Overdue reminders")}
       </div>
      </div></div>
    </div></div>`;
}
function setTabKeep(t) { tab = t; render(); }
async function fileNow(id) { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); toast(`Filing: ${r.status}${r.error ? " – " + r.error : ""}`); reload(); }
async function approveFiling(id) { try { const r = await api(`/owner/filings/${id}/submit`, { method: "POST" }); toast(`Submitted: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { toast(e.message); } reload(); }
async function docStatus(id, status, note) { await api(`/owner/documents/${id}/status`, { method: "PUT", body: { status, note } }); toast(status === "accepted" ? "Accepted" : "Rejected — tenant notified"); reload(); }
function docStatusReject(id) { modal(`<h3>${ic("x")}Reject document</h3><label>${lab("Reason", "Sent to the tenant with the rejection")}<input id="rn" placeholder="e.g. second page missing"></label><button class="btn" id="go">Reject and notify</button>`, m => { m.querySelector("#go").onclick = () => { docStatus(id, "rejected", m.querySelector("#rn").value); m.remove(); }; }); }

/* ---------- STATS ---------- */
function renderStats() {
  const bks = ST().flatMap(a => a.bookings.map(b => ({ ...b, apt: a })));
  const month = bks.filter(b => b.from_date.startsWith(period));
  const tax = month.reduce((s, b) => s + b.tax, 0), taxOpen = month.filter(b => !b.tax_paid).reduce((s, b) => s + b.tax, 0);
  const ltRev = LT().reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltPaid = LT().filter(a => a.light === "g" && a.tenant).reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltOpen = LT().filter(a => a.light === "y" || a.light === "r").reduce((s, a) => s + a.rent + a.utilities, 0);
  const filed = month.filter(b => b.status === "filed").length;
  head("Stats", `${new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })} · all properties`);
  $("tab-stats").innerHTML = `<div class="kpis">
    ${kpi("Properties", D.apartments.length, `${ST().length} short-term · ${LT().length} long-term`, "", "home")}
    ${kpi("Rent this month", eur(ltRev), `paid ${eur(ltPaid)} · open ${eur(ltOpen)}`, "", "euro")}
    ${kpi("Tourist tax", eur(tax), `${eur(taxOpen)} not collected yet`, "", "tax")}
    ${kpi("Police filings", `${filed}/${month.length}`, "arrivals this month", "", "shield")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>${ic("euro")}Rent collection</h3><span class="muted small">this month</span></div><div style="display:grid;gap:12px;padding:14px 0"><div class="bars">
      <div class="barrow"><span>Paid</span><div class="track"><div class="fill lt" style="width:${ltRev ? Math.round(ltPaid / ltRev * 100) : 0}%"></div></div><span class="r num">${eur(ltPaid)}</span></div>
      <div class="barrow"><span>Open</span><div class="track"><div class="fill" style="width:${ltRev ? Math.round(ltOpen / ltRev * 100) : 0}%;background:var(--warn)"></div></div><span class="r num">${eur(ltOpen)}</span></div></div>
     <div class="legend">${["g", "y", "r"].map(l => `<span class="iw">${lightHtml(l)}${LT().filter(a => a.light === l).length} ${l === "g" ? "paid" : l === "y" ? "due" : "overdue"}</span>`).join("")}</div>
     <p class="hint">${ic("safe")}Deposits held: <b class="num" style="color:var(--fg)">${eur(LT().reduce((s, a) => s + a.deposit, 0))}</b></p></div></div>
    <div class="section"><div class="sec-head"><h3>${ic("tax")}Tourist tax paid${tip("Payments recorded per month — Short-term → apartment → Tax paid")}</h3><span class="muted small">per month</span></div><div style="padding:14px 0">${taxChart()}</div></div></div>`;
}
function taxChart() {
  const rows = D.taxHistory; if (!rows.length) return `<p class="hint">${ic("info")}No payments recorded yet</p>`;
  const W = 520, H = 180, pl = 44, pb = 26, pt = 10, iw = W - pl - 10, ih = H - pt - pb, max = Math.ceil(Math.max(...rows.map(r => r.paid)) / 100) * 100 || 100;
  const y = v => pt + ih - v / max * ih, bw = iw / rows.length, barW = Math.min(36, bw * .6);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tourist tax paid per month">`;
  [0, .5, 1].forEach(f => s += `<g class="grid"><line x1="${pl}" x2="${W - 10}" y1="${y(max * f)}" y2="${y(max * f)}"/></g><text x="${pl - 6}" y="${y(max * f) + 4}" text-anchor="end">€${max * f}</text>`);
  rows.forEach((r, i) => { const x = pl + i * bw + (bw - barW) / 2; s += `<rect x="${x}" y="${y(r.paid)}" width="${barW}" height="${y(0) - y(r.paid)}" rx="4" fill="var(--accent)"><title>${r.period}: ${eur(r.paid)}</title></rect><text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle">${r.period.slice(5)}/${r.period.slice(2, 4)}</text>`; });
  return s + `</svg>`;
}

/* ---------- SHORT-TERM ---------- */
function renderST() {
  if (view.apt) return renderSTDetail(view.apt);
  head("Short-term", plural(ST().length, "apartment"), `<button class="btn" onclick="aptForm('ST')">${ic("plus")}Apartment</button>`);
  $("tab-st").innerHTML = `<div class="grid" style="gap:10px">` +
    ST().map(a => { const up = a.bookings.filter(b => b.to_date >= today); const due = D.deadlines.filter(d => d.apt === a.name).length; return `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
      ${thumb(a)}<div class="body"><h3>${esc(a.name)}</h3><p>${esc(a.city)} · ${esc(a.address)}</p><div class="meta">${iw("clock", "", `${a.checkin} – ${a.checkout}`, "Check-in · check-out")}${a.ical_urls ? iw("calendar", "good", "Calendar", "Calendar synced") : ""}${a.comune_portal_id || a.istat_portal_id ? iw("portals", "good", "Declarations", "Monthly declarations set up") : ""}</div></div>
      <div class="side-info">${due ? pill("warn", `${plural(due, "filing")} due`) : pill("good", "Up to date")}<span class="muted num small">${up.length} upcoming · ${plural(a.bookings.length, "booking")}</span></div></div>`; }).join("") + `</div>` + (ST().length ? "" : `<div class="empty">${ic("home")}<span>No apartments yet</span></div>`);
}
function renderSTDetail(id) {
  const a = ST().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const month = a.bookings.filter(b => b.from_date.startsWith(period)), tax = month.reduce((s, b) => s + b.tax, 0);
  const src = s => ({ airbnb: "Airbnb", booking: "Booking", vrbo: "VRBO", ical: "iCal" })[s] || "";
  head(`<button class="back" onclick="view={};render()">${ic("back", "sm")}Short-term</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}`,
    `<button class="btn" onclick="bookingForm(${a.id})">${ic("plus")}Booking</button>${a.ical_urls ? ibtn("refresh", "Sync the calendar now", `api('/owner/apartments/${a.id}/ical-sync',{method:'POST'}).then(r=>{toast('Calendar: '+r.added+' new, '+r.updated+' updated'+(r.errors.length?' · '+r.errors.join('; '):''));reload()})`, "ghost") : ""}${ibtn("tax", "Record a tourist-tax payment", `taxPaidForm(${a.id},${tax.toFixed(2)})`, "ghost")}${ilink("download", `ISTAT CSV ${prevPeriod}`, `/api/owner/apartments/${a.id}/istat.csv?period=${prevPeriod}`, "ghost")}${ibtn("edit", "Edit apartment", `aptForm('ST',${a.id})`, "ghost")}${photoActions(a)}`, a.photo || IMG.st);
  $("tab-st").innerHTML = `<div class="kpis">
    ${kpi("Check-in · out", `<span style="font-size:18px">${a.checkin} · ${a.checkout}</span>`, "", "", "clock")}
    ${kpi("Guests this month", month.reduce((s, b) => s + b.pax, 0), plural(month.length, "arrival"), "", "users")}
    ${kpi("Tourist tax", eur(tax), `${eur(a.rules.rate)}/night · under ${a.rules.exempt_under_age} exempt${a.rules.max_nights ? ` · max ${a.rules.max_nights} nights` : ""}`, "", "tax")}
    <div class="kpi"><span class="l">${ic("portals")}Declarations</span><div class="actions" style="gap:12px">${a.comune_portal_id ? pill("good", "Comune") : pill("", "Comune")} ${a.istat_portal_id ? pill("good", "ISTAT") : pill("", "ISTAT")}</div><span class="s">${a.auto_portal_filing ? "drafted on the 3rd" : "manual"}</span></div>
   </div>
   <div class="section"><div class="sec-head"><h3>${ic("calendar")}Bookings</h3><span class="muted small">${a.bookings.length} total</span></div>
   <div class="tablewrap"><table><thead><tr><th>Guest</th><th>Dates</th><th class="r">Pax</th><th class="r">Tax</th><th>IDs</th><th>Police</th><th></th></tr></thead><tbody>` +
    a.bookings.map(b => { const f = b.filings.find(x => x.kind === "alloggiati"); return `<tr><td>${esc(b.guest_name)}${b.source !== "manual" ? ` <span class="tag">${src(b.source)}</span>` : ""}<span class="sub">${esc(b.email || "no e-mail")}</span></td><td class="num">${b.from_date} → ${b.to_date}<span class="sub">${plural(b.nights, "night")}</span></td><td class="r num">${b.pax}</td><td class="r num">${eur(b.tax)}<br>${b.tax_paid ? pill("good", "Paid") : pill("warn", "Open")}</td><td>${b.guests >= b.pax ? pill("good", "In") : pill("warn", `${b.guests}/${b.pax}`)}${b.id_verified ? " " + pill("good", "Verified") : ""}</td><td>${b.status === "filed" ? pill("good", "Filed") : f ? statusPill(f.status) : b.readiness.length ? pill("", "Not ready") : pill("warn", "Ready")}</td><td class="actions">${ibtn("eye", "Open booking", `bookingDetail(${b.id})`)}</td></tr>`; }).join("") +
    `</tbody></table></div></div>
   <div class="section"><div class="sec-head"><h3>${ic("receipt")}Tax payments</h3></div>
   ${a.taxPaid.length ? `<div class="tablewrap"><table><thead><tr><th>Period</th><th class="r">Amount</th><th>Paid</th><th>Reference</th><th></th></tr></thead><tbody>${a.taxPaid.map(t => `<tr><td>${t.period}</td><td class="r num">${eur(t.amount)}</td><td class="muted">${t.paid_at.slice(0, 10)}</td><td class="muted">${esc(t.reference || "")}</td><td class="actions">${t.has_receipt ? ilink("receipt", "Open the receipt", `/api/owner/tax-payments/${t.id}/receipt`) : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>None recorded</span></div>`}</div>`;
}
function photoActions(a) {
  return `<input type="file" id="photoFile" accept="image/*" hidden onchange="uploadPhoto(${a.id},this)">${ibtn("camera", a.photo ? "Change the photo guests and tenants see" : "Add a photo for guests and tenants", "document.getElementById('photoFile').click()", "ghost")}${a.photo ? ibtn("x", "Remove photo", `api('/owner/apartments/${a.id}/photo',{method:'DELETE'}).then(reload)`, "ghost danger") : ""}`;
}
async function uploadPhoto(aptId, inp) {
  if (!inp.files.length) return; toast("Uploading…");
  const fd = new FormData(); fd.append("file", await toJpeg(inp.files[0], 1600));
  try { await api(`/owner/apartments/${aptId}/photo`, { method: "POST", body: fd }); toast("Photo saved"); reload(); } catch (e) { toast(e.message); }
}
function aptForm(type, id) {
  const a = id ? D.apartments.find(x => x.id === id) : {}; const lt = type === "LT"; const rules = a.rules || { rate: 1.5, exempt_under_age: 15, max_nights: 0, seasons: [] };
  const portalOpts = kind => `<option value="">– none –</option>` + D.portals.filter(p => p.type === kind).map(p => `<option value="${p.id}" ${a[kind + "_portal_id"] == p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  modal(`<h3>${ic("home")}${id ? "Edit" : "New"} ${lt ? "long-term" : "short-term"} apartment</h3>
   <label>Name<input id="fName" value="${esc(a.name || "")}"></label>
   <div class="row"><label style="flex:1">City<input id="fCity" value="${esc(a.city || "")}"></label><label style="flex:2">Address<input id="fAddr" value="${esc(a.address || "")}"></label></div>
   ${lt ? "" : `<div class="row"><label style="flex:1">${lab("CIN", "Codice identificativo nazionale — from bdsr.ministeroturismo.gov.it")}<input id="fCin" value="${esc(a.cin || "")}" placeholder="IT…"></label><label style="flex:1">${lab("CIR", "Codice identificativo regionale — issued by your Region")}<input id="fCir" value="${esc(a.cir || "")}"></label></div>`}
   ${lt ? `<div class="row"><label style="flex:1">Rent €<input id="fRent" type="number" value="${a.rent ?? 0}"></label><label style="flex:1">Utilities €<input id="fUtil" type="number" value="${a.utilities ?? 0}"></label><label style="flex:1">Deposit €<input id="fDep" type="number" value="${a.deposit ?? 0}"></label><label style="flex:1">${lab("Due day", "Day of the month the rent is due")}<input id="fDue" type="number" min="1" max="28" value="${a.due_day ?? 1}"></label></div>`
     : `<div class="row"><label style="flex:1">Check-in<input id="fIn" value="${esc(a.checkin || "15:00")}"></label><label style="flex:1">Check-out<input id="fOut" value="${esc(a.checkout || "10:00")}"></label></div>
   <label>${lab("Access notes", "Shown to the guest after the ID check — door code, keys, Wi-Fi")}<textarea id="fAcc" style="min-height:70px">${esc(a.access_notes || "")}</textarea></label>
   <label>${lab("Calendar URLs", "iCal export links from Airbnb / Booking.com, one per line — bookings are imported hourly")}<textarea id="fIcal" style="min-height:60px" placeholder="https://www.airbnb.com/calendar/ical/…">${esc(a.ical_urls || "")}</textarea></label>
   <h4>${ic("tax")}Tourist tax</h4>
   <div class="row"><label style="flex:1">€ per night<input id="tRate" type="number" step="0.1" value="${rules.rate}"></label><label style="flex:1">Exempt under<input id="tAge" type="number" value="${rules.exempt_under_age}"></label><label style="flex:1">${lab("Max nights", "Nights taxed per stay — 0 = all")}<input id="tMax" type="number" value="${rules.max_nights}"></label></div>
   <div class="row"><label style="flex:1">${lab("High season from", "MM-DD, leave empty for a single rate")}<input id="tSF" value="${esc(rules.seasons[0]?.from || "")}" placeholder="06-01"></label><label style="flex:1">to<input id="tST" value="${esc(rules.seasons[0]?.to || "")}" placeholder="09-30"></label><label style="flex:1">Season rate €<input id="tSR" type="number" step="0.1" value="${rules.seasons[0]?.rate ?? ""}"></label></div>
   <h4>${ic("portals")}Monthly declarations</h4>
   <div class="row"><label style="flex:1">Comune portal<select id="fCom">${portalOpts("comune")}</select></label><label style="flex:1">ISTAT portal<select id="fIst">${portalOpts("istat")}</select></label></div>
   <label class="check"><input type="checkbox" id="fAuto" ${a.auto_portal_filing ? "checked" : ""}><span>Draft automatically on the 3rd${tip("Supervised: each draft stops before submit and waits for your approval")}</span></label>`}
   <p class="err" id="fErr"></p><div class="actions"><button class="btn" id="fGo">${ic("check")}Save</button>${id ? `<button class="btn ghost danger" id="fDel">${ic("trash")}Delete</button>` : ""}</div>`, m => {
    const v = s => m.querySelector(s)?.value;
    m.querySelector("#fGo").onclick = async () => {
      let body = { type, name: v("#fName"), city: v("#fCity"), address: v("#fAddr") };
      if (lt) Object.assign(body, { rent: +v("#fRent"), utilities: +v("#fUtil"), deposit: +v("#fDep"), due_day: +v("#fDue") });
      else { const seasons = v("#tSF") && v("#tST") && v("#tSR") ? [{ from: v("#tSF"), to: v("#tST"), rate: +v("#tSR") }] : [];
        Object.assign(body, { checkin: v("#fIn"), checkout: v("#fOut"), access_notes: v("#fAcc"), ical_urls: v("#fIcal"), cin: v("#fCin"), cir: v("#fCir"), tax_rules: JSON.stringify({ rate: +v("#tRate"), exempt_under_age: +v("#tAge"), max_nights: +v("#tMax"), seasons }), tax_per_night: +v("#tRate"), tax_min_age: +v("#tAge") - 1, comune_portal_id: v("#fCom") || null, istat_portal_id: v("#fIst") || null, auto_portal_filing: m.querySelector("#fAuto").checked ? 1 : 0 }); }
      try { await api(id ? `/owner/apartments/${id}` : "/owner/apartments", { method: id ? "PUT" : "POST", body }); m.remove(); toast("Saved"); reload(); } catch (e) { m.querySelector("#fErr").textContent = e.message; }
    };
    m.querySelector("#fDel") && (m.querySelector("#fDel").onclick = async () => { const b = m.querySelector("#fDel"); if (!b.dataset.sure) { b.dataset.sure = "1"; b.innerHTML = `${ic("trash")}Really delete?`; return; } await api(`/owner/apartments/${id}`, { method: "DELETE" }); m.remove(); view = {}; reload(); });
  });
}
function bookingForm(aptId) {
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  modal(`<h3>${ic("calendar")}New booking</h3><label>Guest<input id="bName"></label><label>E-mail<input id="bMail" type="email"></label>
   <div class="row"><label style="flex:1">From<input id="bFrom" type="date" value="${d(1)}"></label><label style="flex:1">To<input id="bTo" type="date" value="${d(4)}"></label><label style="flex:1">Guests<input id="bPax" type="number" min="1" value="2"></label></div>
   <label class="check"><input type="checkbox" id="bSend" checked><span>E-mail the check-in link</span></label>
   <p class="err" id="bErr"></p><button class="btn" id="bGo">${ic("check")}Create</button><p class="mono" id="bLink"></p>`, m => {
    m.querySelector("#bGo").onclick = async () => {
      try { const r = await api(`/owner/apartments/${aptId}/bookings`, { method: "POST", body: { guest_name: m.querySelector("#bName").value, email: m.querySelector("#bMail").value, from_date: m.querySelector("#bFrom").value, to_date: m.querySelector("#bTo").value, pax: m.querySelector("#bPax").value, send_link: m.querySelector("#bSend").checked } });
        m.querySelector("#bLink").innerHTML = `${ic("link")} <a href="${r.link}" target="_blank">${r.link}</a>`; m.querySelector("#bGo").innerHTML = `${ic("check")}Created`; reload(); } catch (e) { m.querySelector("#bErr").textContent = e.message; }
    };
  });
}
async function bookingDetail(id) {
  const b = await api(`/owner/bookings/${id}`); const link = `${D.baseUrl}/g/${b.token}`;
  const copy = `<button class="btn ib ghost sm" type="button" data-tip="Copy link" onclick="navigator.clipboard.writeText('${link}').then(()=>toast('Copied'))">${ic("copy")}</button>`;
  const codeRow = (g, field, tipo, label) => `<tr><td>${label}</td><td>${g.resolved[field] ? `<span class="mono">${esc(g.resolved[field])}</span> <span class="muted">${esc(g.labels?.[field] || "")}</span>` : `<span class="err">missing</span>`}</td><td class="actions">${ibtn("search", "Pick the code from the official table", `fixCode(${g.id},'${field}','${tipo}')`)}</td></tr>`;
  modal(`<h3>${ic("users")}${esc(b.guest_name)} <span class="muted" style="font-weight:500">· ${esc(b.apt_name)}</span></h3>
   <div class="kv"><span>${ic("calendar")}Dates</span><span class="num">${b.from_date} → ${b.to_date}</span>
    <span>${ic("link")}Check-in link</span><span class="mono"><a href="${link}" target="_blank">${link}</a> ${copy}</span>
    <span>${ic("mail")}E-mail</span><span>${b.email ? esc(b.email) : `<span class="muted">none</span>`} <button class="btn ib ghost sm" type="button" id="sendLink" data-tip="Send the check-in link by e-mail">${ic("send")}</button></span>
    <span>${ic("tax")}Tourist tax</span><span class="num">${eur(b.tax.total)} ${b.tax_paid ? pill("good", "paid") : pill("warn", "open")} <span class="muted">${b.tax.lines.map(l => `${esc(l.guest)}: ${l.reason ? "exempt (" + esc(l.reason) + ")" : eur(l.amount)}`).join(" · ")}</span></span>
    <span>${ic("id")}Identity</span><span>${b.id_verified ? pill("good", `verified · ${b.id_verified_method || ""} ${b.id_verified_at?.slice(0, 16) || ""}`) : `<span class="actions"><button class="btn ghost sm" type="button" data-tip="Mark as verified by video call" onclick="verify(${id},'video')">${ic("video")}Video</button><button class="btn ghost sm" type="button" data-tip="Mark as verified in person" onclick="verify(${id},'in_person')">${ic("user-check")}In person</button>${b.videoUrl ? `<a class="btn ghost sm" href="${b.videoUrl}" target="_blank" data-tip="Free Jitsi room — share it with the guest">${ic("ext")}Video room</a>` : ""}</span>`}</span>
    <span>${ic("check-c")}Ready</span><span>${b.ready ? pill("good", "Ready to file") : b.readiness.map(p => `<span class="pill warn" style="margin:2px 4px 2px 0"><i></i>${esc(p)}</span>`).join("")}</span></div>
   <h4>${ic("users")}Guests (${b.guests.length}/${b.pax})</h4>
   ${b.guests.map(g => `<details class="card" style="padding:10px 14px"><summary style="cursor:pointer"><b>${esc(g.surname)} ${esc(g.name)}</b> <span class="muted">· ${g.birth_date} · ${esc(g.citizenship)} · ${esc(g.doc_type)} ${esc(g.doc_number)}</span>${g.is_main ? " <span class='tag'>main</span>" : ""}${g.missing.length ? ` <span class="pill warn"><i></i>${plural(g.missing.length, "code")} missing</span>` : ""}</summary>
     <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Police code</th><th>Value</th><th></th></tr></thead><tbody>
      ${codeRow(g, "cittadinanza", "Luoghi", "Citizenship")}${g.resolved.comuneNascita !== "" || g.missing.includes("comuneNascita") ? codeRow(g, "comuneNascita", "Luoghi", "Comune of birth") : codeRow(g, "statoNascita", "Luoghi", "Country of birth")}${codeRow(g, "tipoDoc", "Tipi_Documento", "Document type")}${codeRow(g, "luogoRilascio", "Luoghi", "Issued in")}
     </tbody></table></div>
     <div class="actions" style="margin-top:8px">${ibtn("edit", "Edit guest details", `guestEdit(${g.id},${JSON.stringify(g).replace(/"/g, "&quot;")})`)}${ibtn("trash", "Remove guest", `api('/owner/guests/${g.id}',{method:'DELETE'}).then(()=>{document.querySelector('.modal').remove();bookingDetail(${id})})`, "ghost sm danger")}</div></details>`).join("") || `<p class="hint">${ic("clock")}Check-in not completed yet</p>`}
   <h4>${ic("file")}Documents</h4>
   ${b.documents.length ? b.documents.map(d => `<p class="hint"><a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a><span class="muted">· auto-deleted ${d.delete_after?.slice(0, 10)}</span></p>`).join("") : `<p class="hint">${ic("info")}No ID uploaded yet</p>`}
   <h4>${ic("shield")}Police filing</h4>
   ${b.filings.map(f => `<p style="font-size:.88rem">${statusPill(f.status)} <span class="muted">${f.created_at}</span> ${f.error ? `<br><span class="err">${esc(f.error)}</span>` : ""}${f.receipt ? `<br><span class="muted">${esc(f.receipt).slice(0, 200)}</span>` : ""}${f.status === "prepared" ? `<br><span class="muted">Schedine — paste into Alloggiati Web by hand if needed:</span><br><span class="mono">${(JSON.parse(f.payload || "[]")).map(esc).join("<br>")}</span>` : ""}</p>`).join("") || `<p class="hint">${ic("info")}Not filed yet</p>`}
   <div class="actions"><button class="btn sm" id="file">${ic("send")}File now</button><button class="btn ghost sm danger" id="del">${ic("trash")}Delete booking</button></div><p class="err" id="fErr"></p>`, m => {
    m.querySelector("#sendLink").onclick = () => { const e = m.querySelector("#sendLink"); const inp = document.createElement("input"); inp.placeholder = "guest e-mail · Enter sends"; inp.value = b.email || ""; inp.style.width = "240px"; e.replaceWith(inp); inp.focus(); inp.onkeydown = async ev => { if (ev.key === "Enter") { await api(`/owner/bookings/${id}/send-link`, { method: "POST", body: { email: inp.value } }); toast("Link sent"); m.remove(); reload(); } }; };
    m.querySelector("#file").onclick = async () => { try { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); m.remove(); reload(); toast(`Filing: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { m.querySelector("#fErr").textContent = e.message; } };
    m.querySelector("#del").onclick = async () => { await api(`/owner/bookings/${id}`, { method: "DELETE" }); m.remove(); reload(); };
  });
}
async function verify(id, method) { await api(`/owner/bookings/${id}/verify`, { method: "POST", body: { method } }); document.querySelector(".modal")?.remove(); toast("Identity verified"); reload(); bookingDetail(id); }
function fixCode(guestId, field, tipo) {
  modal(`<h3>${ic("search")}Police code</h3>${D.features.codeTables ? "" : `<p class="hint">${ic("warn", "warn")}Code tables not loaded — Portals → sync. You can still type a code.</p>`}<input id="q" placeholder="Search the official table…"><div id="res" class="docs"></div><div class="row"><label style="flex:1">Code<input id="manual"></label><button class="btn ghost" id="save">Save</button></div>`, m => {
    const res = m.querySelector("#res"); let tt;
    m.querySelector("#q").oninput = () => { clearTimeout(tt); tt = setTimeout(async () => { const rows = await api(`/owner/codes/search?tipo=${tipo}&q=${encodeURIComponent(m.querySelector("#q").value)}`); res.innerHTML = rows.map(r => `<div class="doc" style="cursor:pointer" onclick="saveCode(${guestId},'${field}','${esc(r.code)}')"><div class="t"><b>${esc(r.label)}</b><span>${esc(r.code)} ${esc(r.extra || "")}</span></div></div>`).join("") || `<p class="hint">${ic("info")}No match</p>`; }, 250); };
    m.querySelector("#save").onclick = () => saveCode(guestId, field, m.querySelector("#manual").value);
  });
}
async function saveCode(guestId, field, code) { if (!code) return; await api(`/owner/guests/${guestId}`, { method: "PUT", body: { codes: { [field]: code } } }); document.querySelectorAll(".modal").forEach(x => x.remove()); toast("Code saved"); reload(); }
function guestEdit(gid, g) {
  modal(`<h3>${ic("user")}Guest</h3><div class="row"><label style="flex:1">Surname<input id="gS" value="${esc(g.surname)}"></label><label style="flex:1">Given names<input id="gN" value="${esc(g.name)}"></label></div>
   <div class="row"><label style="flex:1">Sex<select id="gX"><option value="">–</option><option ${g.sex === "M" ? "selected" : ""}>M</option><option ${g.sex === "F" ? "selected" : ""}>F</option></select></label><label style="flex:1">Birth date<input id="gB" type="date" value="${esc(g.birth_date || "")}"></label><label style="flex:1">Birth place<input id="gP" value="${esc(g.birth_place || "")}"></label></div>
   <div class="row"><label style="flex:1">Citizenship<input id="gC" value="${esc(g.citizenship || "")}"></label><label style="flex:1">Document<select id="gT">${["passport", "id_card", "driving_licence", "other"].map(t => `<option ${g.doc_type === t ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
   <div class="row"><label style="flex:1">Number<input id="gD" value="${esc(g.doc_number || "")}"></label><label style="flex:1">Issued by<input id="gI" value="${esc(g.doc_issuer || "")}"></label><label style="flex:1">${lab("Exemption", "Tourist-tax exemption, e.g. resident, disabled, under age")}<input id="gE" value="${esc(g.exemption || "")}"></label></div>
   <button class="btn" id="go">${ic("check")}Save</button>`, m => { m.querySelector("#go").onclick = async () => { const v = s => m.querySelector(s).value; await api(`/owner/guests/${gid}`, { method: "PUT", body: { surname: v("#gS"), name: v("#gN"), sex: v("#gX"), birth_date: v("#gB"), birth_place: v("#gP"), citizenship: v("#gC"), doc_type: v("#gT"), doc_number: v("#gD"), doc_issuer: v("#gI"), exemption: v("#gE") || null } }); document.querySelectorAll(".modal").forEach(x => x.remove()); reload(); bookingDetail(g.booking_id); }; });
}
function taxPaidForm(aptId, suggested) {
  modal(`<h3>${ic("tax")}Tax payment</h3><div class="row"><label style="flex:1">Period<input id="tP" value="${prevPeriod}"></label><label style="flex:1">Amount €<input id="tA" type="number" step="0.01" value="${suggested}"></label></div><label>${lab("Reference", "F24, PagoPA IUV or receipt number")}<input id="tR"></label><label>${lab("Receipt", "Optional PDF or photo — portals that ask for a receipt get this file")}<input id="tF" type="file" accept=".pdf,image/*"></label><p class="err" id="tErr"></p><button class="btn" id="tGo">${ic("check")}Save</button>`, m => {
    m.querySelector("#tGo").onclick = async () => {
      try {
        const r = await api(`/owner/apartments/${aptId}/tax-payments`, { method: "POST", body: { period: m.querySelector("#tP").value, amount: m.querySelector("#tA").value, reference: m.querySelector("#tR").value } });
        const f = m.querySelector("#tF").files[0]; if (f) { const fd = new FormData(); fd.append("file", f); await api(`/owner/tax-payments/${r.id}/receipt`, { method: "POST", body: fd }); }
        m.remove(); reload(); toast("Recorded");
      } catch (e) { m.querySelector("#tErr").textContent = e.message; }
    };
  });
}

/* ---------- LONG-TERM ---------- */
function renderLT() {
  if (view.apt) return renderLTDetail(view.apt);
  const s = D.settings;
  head("Long-term", `${plural(LT().length, "apartment")} · ${eur(LT().reduce((x, a) => x + a.deposit, 0))} deposits`, `<span class="legend" style="margin-right:8px"><span class="iw">${lightHtml("g")}paid</span><span class="iw">${lightHtml("y")}due</span><span class="iw">${lightHtml("r")}overdue</span></span><button class="btn" onclick="aptForm('LT')">${ic("plus")}Apartment</button>`);
  $("tab-lt").innerHTML = `<div class="grid" style="gap:10px">` + LT().map(a => `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
     ${thumb(a)}<div class="body"><h3 style="display:flex;align-items:center;gap:8px">${lightHtml(a.light)}${esc(a.name)}</h3><p>${esc(a.city)} · ${a.tenant ? esc(a.tenant.name) + " · since " + a.tenant.since : "no tenant"}</p><div class="meta">${iw("safe", "", `Deposit ${eur(a.deposit)}`, a.rent ? `${Math.round(a.deposit / a.rent)} months' rent` : "")}${a.tenant?.autopay ? iw("bolt", "good", "Autopay", "Rent is charged automatically") : ""}</div></div>
     <div class="side-info"><b class="num" style="font-size:16px">${eur(a.rent + a.utilities)}<span class="muted" style="font-size:12px;font-weight:400"> /mo</span></b>${a.current ? statusPill(a.current.status) : a.tenant ? pill("", "No invoice") : pill("", "Vacant")}</div></div>`).join("") + `</div>
   <div class="section"><div class="sec-head"><h3>${ic("bell")}Overdue reminders${tip("Runs daily. Each step fires once per invoice when the rent is this many days late; you get a copy. The formal-notice step prepares the letter for you.")}</h3><span class="actions">${s.enabled ? pill("good", "On") : pill("warn", "Paused")}${ibtn(s.enabled ? "pause" : "play", s.enabled ? "Pause reminders" : "Turn reminders on", `saveSettings(${s.enabled ? 0 : 1})`)}${ibtn("bolt", "Run the reminder check now", "runNow()")}</span></div>
    <div class="tablewrap" style="padding-top:6px"><table><thead><tr><th>#</th><th>Days late</th><th>Channel</th><th>Label</th></tr></thead><tbody>${s.steps.map((st, i) => `<tr><td class="num">${i + 1}</td><td><input class="num" style="width:80px;padding:5px 8px" type="number" value="${st.days}" onchange="D.settings.steps[${i}].days=+this.value;saveSettings()"></td><td><select style="width:auto;padding:5px 8px" onchange="D.settings.steps[${i}].channel=this.value;saveSettings()">${["email", "email+sms", "manual"].map(c => `<option ${c === st.channel ? "selected" : ""}>${c}</option>`).join("")}</select></td><td><input style="padding:5px 8px;max-width:360px" value="${esc(st.label)}" onchange="D.settings.steps[${i}].label=this.value;saveSettings()"></td></tr>`).join("")}</tbody></table></div></div>`;
}
async function saveSettings(enabled) { await api("/owner/reminder-settings", { method: "PUT", body: { enabled: enabled ?? D.settings.enabled, steps: D.settings.steps } }); toast("Saved"); reload(); }
async function runNow() { const r = await api("/owner/reminders/run", { method: "POST" }); toast(plural(r.sent.length, "reminder") + " sent"); reload(); }
function renderLTDetail(id) {
  const a = LT().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const t = a.tenant, link = t ? `${D.baseUrl}/t/${t.token}` : "";
  let ded = []; try { ded = JSON.parse(t?.deposit_deductions || "[]"); } catch {}
  head(`<button class="back" onclick="view={};render()">${ic("back", "sm")}Long-term</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}${t ? ` · ${esc(t.name)} · ${esc(t.email)}` : ""}`, `<button class="btn" onclick="tenantForm(${a.id})">${ic(t ? "users" : "plus")}${t ? "Replace tenant" : "Tenant"}</button>${ibtn("edit", "Edit apartment", `aptForm('LT',${a.id})`, "ghost")}${photoActions(a)}`, a.photo || IMG.lt);
  $("tab-lt").innerHTML = `<div class="kpis">
    ${kpi("Rent", eur(a.rent), `+ ${eur(a.utilities)} utilities`, "", "euro")}
    ${kpi("Deposit", eur(a.deposit), t?.deposit_returned_at ? "returned " + t.deposit_returned_at : t?.deposit_received_at ? "received " + t.deposit_received_at : a.rent ? Math.round(a.deposit / a.rent) + " months' rent" : "", "", "safe")}
    ${kpi("Due day", `${a.due_day}.`, `each month${t?.autopay ? " · autopay" : ""}`, "", "calendar")}
    <div class="kpi"><span class="l">${ic("clock")}This month</span><div style="padding:4px 0">${a.current ? statusPill(a.current.status) : pill("", "No invoice")}</div><span class="s">${a.current?.paid_at ? `${a.current.paid_at.slice(0, 10)} via ${a.current.paid_via}` : a.current ? `due ${a.current.due_date}` : ""}</span></div>
   </div>
   ${t ? `<p class="hint">${ic("link")}Tenant portal: <a class="mono" href="${link}" target="_blank">${link}</a> <button class="btn ib ghost sm" type="button" data-tip="Copy link" onclick="navigator.clipboard.writeText('${link}').then(()=>toast('Copied'))">${ic("copy")}</button></p>` : ""}
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>${ic("receipt")}Invoices</h3></div>
     ${a.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>Period</th><th class="r">Amount</th><th>Status</th><th></th></tr></thead><tbody>${a.invoices.map(i => `<tr><td>${i.period}</td><td class="r num">${eur(i.amount)}</td><td>${statusPill(i.status)}${i.paid_at ? `<span class="sub">${i.paid_at.slice(0, 10)} · ${i.paid_via}</span>` : ""}</td><td class="actions">${i.status !== "paid" ? `${ibtn("check", "Mark as paid (bank transfer)", `api('/owner/invoices/${i.id}/mark-paid',{method:'POST',body:{via:'bank transfer'}}).then(()=>{toast('Marked paid');reload()})`)}${ibtn("bell", "Send a reminder now", `api('/owner/invoices/${i.id}/remind',{method:'POST'}).then(r=>{toast('Reminder sent to '+r.sentTo);reload()})`)}${ilink("file", "Formal notice letter (PDF)", `/api/owner/invoices/${i.id}/notice`)}` : ilink("receipt", "Receipt", `/api/owner/invoices/${i.id}/receipt`)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="padding-top:12px">${ic("info")}No tenant yet</p>`}</div>
    <div class="grid">
     <div class="section"><div class="sec-head"><h3>${ic("safe")}Deposit${tip("Max 3 months' rent, interest to the tenant, returned after handover minus agreed deductions (art. 11 L. 392/78)")}</h3>${t ? `<button class="back" onclick="depositForm(${t.id},${JSON.stringify({ r: t.deposit_received_at, b: t.deposit_returned_at, d: ded }).replace(/"/g, "&quot;")})">${ic("edit", "sm")}Edit</button>` : ""}</div>
      <div class="kv" style="padding:14px 0 10px"><span>Amount</span><span class="num">${eur(a.deposit)}</span><span>Received</span><span>${t?.deposit_received_at || "–"}</span><span>Returned</span><span>${t?.deposit_returned_at || "–"}</span><span>Deductions</span><span>${ded.length ? ded.map(d => `${esc(d.what)}: ${eur(d.amount)}`).join("<br>") + `<br><b class="num">Net to return: ${eur(a.deposit - ded.reduce((s, d) => s + (+d.amount || 0), 0))}</b>` : "none"}</span></div></div>
     ${section("Tenant documents", a.docs.map(d => item(esc(d.kind), `<a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a> · ${d.uploaded_at.slice(0, 10)}${d.note ? " · " + esc(d.note) : ""}`, d.status === "accepted" ? pill("good", "Accepted") : d.status === "rejected" ? pill("bad", "Rejected") : `${ibtn("check", "Accept", `docStatus(${d.id},'accepted')`)}${ibtn("x", "Reject…", `docStatusReject(${d.id})`)}`)), "No uploads", "", "doc")}
     <div class="section"><div class="sec-head"><h3>${ic("bell")}Reminders sent</h3></div>${a.reminders.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Step</th><th>Channel</th></tr></thead><tbody>${a.reminders.map(r => `<tr><td class="num">${r.sent_at.slice(0, 16)}</td><td>${r.manual ? "manual" : "step " + r.step}</td><td class="muted">${esc(r.channel)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("check-c")}<span>None so far</span></div>`}</div>
    </div></div>`;
}
function depositForm(tid, cur) {
  modal(`<h3>${ic("safe")}Deposit</h3><div class="row"><label style="flex:1">Received on<input id="dr" type="date" value="${cur.r || ""}"></label><label style="flex:1">Returned on<input id="db" type="date" value="${cur.b || ""}"></label></div>
   <label>${lab("Deductions", "One per line: description; amount")}<textarea id="dd" placeholder="Broken lamp; 40">${cur.d.map(d => `${d.what}; ${d.amount}`).join("\n")}</textarea></label><button class="btn" id="go">${ic("check")}Save</button>`, m => {
    m.querySelector("#go").onclick = async () => { const ded = m.querySelector("#dd").value.split("\n").map(l => l.split(";")).filter(p => p[0]?.trim()).map(p => ({ what: p[0].trim(), amount: +(p[1] || 0) })); await api(`/owner/tenants/${tid}`, { method: "PUT", body: { deposit_received_at: m.querySelector("#dr").value || null, deposit_returned_at: m.querySelector("#db").value || null, deposit_deductions: JSON.stringify(ded) } }); m.remove(); reload(); };
  });
}
function tenantForm(aptId) {
  modal(`<h3>${ic("user")}Tenant</h3><label>Name<input id="tN"></label><label>E-mail<input id="tE" type="email"></label><div class="row"><label style="flex:1">${lab("Phone", "For SMS reminders")}<input id="tPh"></label><label style="flex:1">Lease since<input id="tS" type="date" value="${new Date().toISOString().slice(0, 10)}"></label><label style="flex:1">Deposit received<input id="tD" type="date"></label></div>
   <label class="check"><input type="checkbox" id="tSend" checked><span>E-mail the tenant portal link</span></label><p class="err" id="tErr"></p><button class="btn" id="tGo">${ic("check")}Save</button><p class="mono" id="tLink"></p>`, m => {
    m.querySelector("#tGo").onclick = async () => { try { const r = await api(`/owner/apartments/${aptId}/tenant`, { method: "POST", body: { name: m.querySelector("#tN").value, email: m.querySelector("#tE").value, phone: m.querySelector("#tPh").value, since: m.querySelector("#tS").value, deposit_received_at: m.querySelector("#tD").value || null, send_link: m.querySelector("#tSend").checked } }); m.querySelector("#tLink").innerHTML = `${ic("link")} <a href="${r.link}" target="_blank">${r.link}</a>`; reload(); } catch (e) { m.querySelector("#tErr").textContent = e.message; } };
  });
}

/* ---------- PORTALS & FILINGS ---------- */
async function renderPortals() {
  filingsCache = await api("/owner/filings");
  const kindName = k => ({ alloggiati: "Police", comune: "Tourist tax", istat: "Statistics" })[k] || k;
  head("Portals", `${plural(D.portals.length, "portal")} · ${plural(filingsCache.length, "filing")}`, `${ibtn("refresh", D.features.codeTables ? "Re-sync the Alloggiati code tables" : "Download the Alloggiati code tables (needed for police filings)", "syncCodes()", "ghost")}<button class="btn" onclick="portalForm()">${ic("plus")}Portal</button>`);
  const rows = D.portals.map(p => item(`${esc(p.name)} <span class="muted">· ${kindName(p.type)}</span>`,
    `<span class="iw" style="gap:8px"><span class="muted">${esc(host(p.url))}</span>${p.has_creds ? stat("good", "lock", "Credentials stored, encrypted") : stat("bad", "unlock", "No credentials — open Settings")}${p.type !== "alloggiati" ? (p.recipe ? `${stat("good", "check-c", "Form set up")}<details style="display:inline-block"><summary style="cursor:pointer;color:var(--accent);font-weight:600">${recipeSteps(p.recipe)}</summary><span style="display:block;margin-top:4px">${esc(recipeSummary(p.recipe))}</span></details>` : stat("warn", "warn", "Form not set up yet — click the wand")) : ""}</span>`,
    `${p.type !== "alloggiati" ? `${p.recipe ? ibtn("play", "Run a filing with this portal", `runFiling(${p.id},'${p.type}')`) : ""}${ibtn("wand", p.recipe ? "Set up the form again" : "Set up the form", `builderWizard(D.portals.find(x=>x.id===${p.id}))`, p.recipe ? "ghost sm" : "sm")}` : ""}${ibtn("settings", "Settings", `portalForm(D.portals.find(x=>x.id===${p.id}))`)}${ibtn("trash", "Remove portal", `api('/owner/portals/${p.id}',{method:'DELETE'}).then(reload)`, "ghost sm danger")}`));
  $("tab-portals").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
    <div>${section(`Connected portals${tip(`Set-up takes a few minutes once: the portal opens in a browser on the server, you point at the fields${D.features.ai ? " (the AI pre-fills, you correct)" : ""}, and every month the form is filled and shown to you before it is submitted.`)}`, rows, "No portals yet — add Alloggiati Web first, then comune and ISTAT", "", "portals")}</div>
    <div class="section"><div class="sec-head"><h3>${ic("list")}Filing log</h3></div>
     ${filingsCache.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>What</th><th>Status</th><th></th></tr></thead><tbody>${filingsCache.slice(0, 60).map(f => `<tr><td class="num muted" style="white-space:nowrap">${f.created_at.slice(5, 16).replace("T", " ")}</td><td>${esc(KIND[f.kind] || f.kind)} · ${esc(f.apt_name)}${f.guest_name ? " · " + esc(f.guest_name) : ""}${f.error ? `<span class="sub err">${esc(f.error).slice(0, 140)}</span>` : ""}${f.status === "sent" && f.receipt && f.kind !== "alloggiati" ? `<span class="sub">${esc(f.receipt).slice(0, 140)}</span>` : ""}</td><td>${statusPill(f.status)}</td><td class="actions">${f.screenshot ? ilink("eye", "Screenshot", `/api/owner/filings/${f.id}/screenshot`) : ""}${f.status === "awaiting-review" ? ibtn("check", "Approve and submit", `approveFiling(${f.id})`, "sm") : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>Nothing filed yet</span></div>`}</div></div>`;
}
async function syncCodes() { toast("Downloading tables…"); try { const r = await api("/owner/codes/sync", { method: "POST" }); toast("Tables loaded: " + Object.values(r.counts || {}).reduce((a, b) => a + b, 0) + " codes"); reload(); } catch (e) { toast(e.message); } }
let KNOWN = null, KNOWN_UPDATED = "";
async function knownPortals() { if (!KNOWN) { try { const r = await api("/owner/portals/known"); KNOWN = r.portals || []; KNOWN_UPDATED = r.updated || ""; } catch { KNOWN = []; } } return KNOWN; }
function portalForm(existing) {
  const p = existing || {};
  modal(`<h3>${ic("portals")}${p.id ? "Portal settings" : "New portal"}</h3>
   ${p.id ? "" : `<label>${lab("Known portal", "Pick your comune or region — name, address and notes are filled in")}<select id="pK"><option value="">— choose —</option></select></label><div id="pKnown" class="notice info" hidden></div>`}
   <label>Type<select id="pT" ${p.id ? "disabled" : ""}><option value="alloggiati" ${p.type === "alloggiati" ? "selected" : ""}>Police · Alloggiati Web (API)</option><option value="comune" ${p.type === "comune" ? "selected" : ""}>Comune · tourist tax (website)</option><option value="istat" ${p.type === "istat" ? "selected" : ""}>ISTAT · statistics (website)</option></select></label>
   <label>Name<input id="pN" value="${esc(p.name || "")}" placeholder="Comune di Firenze · imposta di soggiorno"></label><label>${lab("Address", "The portal's login page — copy it from your browser")}<input id="pU" value="${esc(p.url || "")}" placeholder="https://…"></label>
   <div class="row"><label style="flex:1">Username<input id="pUser" autocomplete="off" placeholder="${p.has_creds ? "(unchanged)" : ""}"></label><label style="flex:1">Password<input id="pPass" type="password" autocomplete="new-password" placeholder="${p.has_creds ? "(unchanged)" : ""}"></label><label style="flex:1" id="wsk">${lab("WS-key", "Web-service key issued by Alloggiati Web")}<input id="pKey"></label></div>
   <p class="hint">${ic("lock")}Encrypted at rest, never shown again.</p><p class="err" id="pErr"></p>
   <div class="actions"><button class="btn" id="pGo">${ic("check")}Save</button><button class="btn ghost" id="pWiz" type="button" data-tip="Opens the portal in a browser on the server — you point at the fields once, it fills them every month">${ic("wand")}${p.recipe ? "Set up again" : "Set up form"}</button></div>`, async m => {
    const sel = m.querySelector("#pT"); const v = x => m.querySelector(x).value;
    const upd = () => { const web = sel.value !== "alloggiati"; m.querySelector("#wsk").hidden = web; m.querySelector("#pWiz").hidden = !web; }; sel.onchange = upd; upd();
    const pk = m.querySelector("#pK");
    if (pk) {
      const list = await knownPortals(); const byRegion = {}; for (const k of list) (byRegion[k.region || "Other"] ||= []).push(k);
      pk.innerHTML = `<option value="">— choose —</option>` + Object.entries(byRegion).map(([r, ks]) => `<optgroup label="${esc(r)}">${ks.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join("")}</optgroup>`).join("");
      pk.onchange = () => {
        const k = list.find(x => x.id === pk.value); const box = m.querySelector("#pKnown"); if (!k) { box.hidden = true; return; }
        sel.value = k.type; upd(); m.querySelector("#pN").value = k.name; m.querySelector("#pU").value = k.url || "";
        box.hidden = false; box.innerHTML = `<p><b>${esc(k.platform)}</b>${k.frequency ? ` · ${esc(k.frequency)}` : ""} · ${k.login === "spid" ? pill("bad", "SPID — cannot be automated") : k.login === "credentials" ? pill("good", "credentials") : pill("warn", "login: ask the comune")}</p>${k.deadlines ? `<p class="small"><b>Deadlines</b> · ${esc(k.deadlines)}</p>` : ""}<details><summary class="small" style="cursor:pointer;font-weight:600;color:var(--accent)">Notes</summary>${k.rates ? `<p class="small"><b>Rates</b> · ${esc(k.rates)}</p>` : ""}<p class="small">${esc(k.notes)}</p></details><p class="small muted">Researched ${esc(KNOWN_UPDATED || "")} · <a href="${esc(k.source)}" target="_blank">source</a>${k.url ? "" : " · no public link: paste the address the comune gave you"}</p>`;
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
  name: c => ({ text: c.type === "date" ? "Date field" : c.type === "number" ? "Number field" : c.type === "password" ? "Password field" : "Text field", select: "Drop-down", check: c.type === "radio" ? "Option (radio)" : "Checkbox", button: "Button / link", file: `File upload${c.multiple ? " (several files)" : ""}` })[c.kind] || c.kind,
};
function builderWizard(portal, creds) {
  let S = null, page = null, suggestion = null, choices = {}, pagesDone = [], auto = false;
  const m = modal(`<div class="wiz"><div class="wiz-head"><div><h3>${ic("wand")}Set up · ${esc(portal.name)}</h3><p class="sub" id="wzSub">Opening the portal…</p></div><div class="actions"><button class="btn ib ghost sm" id="wzRestart" type="button" data-tip="Start over from the first page" hidden>${ic("refresh")}</button><button class="btn ib ghost sm" id="wzCancel" type="button" data-tip="Cancel without saving">${ic("x")}</button></div></div>
    <div id="wzBody"><p class="hint pulse">${ic("clock")}Opening ${esc(host(portal.url))} in a browser on the server…</p></div></div>`);
  m.querySelector(".card").classList.add("wide");
  const body = m.querySelector("#wzBody"), sub = m.querySelector("#wzSub");
  const close = async () => { m.remove(); if (S) api(`/owner/portals/builder/${S}`, { method: "DELETE" }).catch(() => {}); };
  m.querySelector("#wzCancel").onclick = close;
  m.querySelector("#wzRestart").onclick = async () => { body.innerHTML = `<p class="hint pulse">${ic("clock")}Back to the first page…</p>`; try { pagesDone = []; choices = {}; show(await api(`/owner/portals/builder/${S}/restart`, { method: "POST" })); } catch (e) { fail(e); } };
  const fail = e => { body.innerHTML = `<div class="notice"><p><b>Could not continue.</b> ${esc(e.message)}</p><div class="actions"><button class="btn ghost sm" onclick="this.closest('.modal').remove()">Close</button></div></div>`; };
  const phOptions = cur => Object.entries(PH()).map(([k, l]) => `<option value="{{${k}}}" ${cur === `{{${k}}}` ? "selected" : ""}>${esc(l)}</option>`).join("");
  const short = t => { t = String(t || ""); return t.length > 28 ? t.slice(0, 26) + "…" : t; };

  const row = c => {
    const ch = choices[c.id] || { action: "", value: "" }; const act = ch.submit ? "submit" : ch.action;
    const actions = c.kind === "button" ? [["", "—"], ["click", "Click"], ["submit", "SUBMIT · final"]]
      : c.kind === "select" ? [["", "—"], ["select", "Choose…"]]
      : c.kind === "check" ? [["", "—"], ["check", c.type === "radio" ? "Select" : "Tick"]]
      : c.kind === "file" ? [["", "—"], ["upload", "Upload…"]]
      : [["", "—"], ["fill", "Type…"]];
    const custom = ch.value && !isPh(ch.value);
    const valueUi = () => {
      if (ch.action === "fill") return `<select class="wzVal" data-id="${c.id}">${phOptions(ch.value)}<option value="__custom" ${custom ? "selected" : ""}>Fixed text…</option></select>${custom ? `<input class="wzCustom" data-id="${c.id}" value="${esc(ch.value)}" placeholder="text to type">` : ""}`;
      if (ch.action === "select") return `<select class="wzVal" data-id="${c.id}"><optgroup label="Booking data">${phOptions(ch.value)}</optgroup><optgroup label="Fixed option">${(c.options || []).map(o => `<option value="${esc(o.value)}" ${ch.value === o.value ? "selected" : ""}>${esc(o.label || o.value)}</option>`).join("")}</optgroup></select>`;
      if (ch.action === "upload") { const fixed = /^\{\{file:fixed:/.test(ch.value || ""); return `<select class="wzVal" data-id="${c.id}">${Object.entries(FPH()).filter(([k]) => k !== "fixed").map(([k, l]) => `<option value="{{file:${k}}}" ${ch.value === `{{file:${k}}}` ? "selected" : ""}>${esc(l)}</option>`).join("")}<option value="__fixed" ${fixed ? "selected" : ""}>${esc(FPH().fixed || "A fixed file you upload now")}</option></select>${fixed ? `<span class="muted small">${esc((ch.value.match(/:([^:}]+)\}\}$/) || [])[1] || "file stored")}</span><input type="file" class="wzFile" data-id="${c.id}" hidden>` : ch.value === "__fixed" ? `<input type="file" class="wzFile" data-id="${c.id}">` : ""}`; }
      return "";
    };
    return `<div class="wzRow ${ch.action ? "on" : ""}" id="wzRow${c.id}"><span class="pin">${c.id}</span><div class="t"><span class="kind" data-tip="${esc(KINDS.name(c))}">${ic(KINDS.icon(c))}</span><b title="${esc(c.label || c.text || c.selector)}">${esc(c.label || c.text || c.selector)}</b>${ch.ai ? `<span class="ai${ch.guess ? " warn" : ""}" data-tip="${ch.guess ? "AI guess — please check" : "Suggested by the AI"}" role="img" aria-label="AI">${ic("ai")}</span>` : ""}</div>
      <select class="wzAct" data-id="${c.id}">${actions.map(([v, l]) => `<option value="${v}" ${act === v ? "selected" : ""}>${l}</option>`).join("")}</select><div class="wzValue">${valueUi()}</div></div>`;
  };
  const render = () => {
    const ratio = Math.min(1, 780 / page.size.w);
    body.innerHTML = `<div class="wzPages">${pagesDone.map(t => `<span class="done">${ic("check")}${esc(short(t))}</span>`).join("")}<span class="now">${page.n} · ${esc(short(page.title || page.url))}</span></div>
     ${suggestion?.note ? `<div class="wzNote">${ic("ai")}<span>${esc(suggestion.note)}</span></div>` : ""}
     <div class="wzShot" style="height:${Math.min(440, page.size.h * ratio)}px"><div style="position:relative;width:${Math.round(page.size.w * ratio)}px;height:${Math.round(page.size.h * ratio)}px"><img src="/api/owner/shots/${page.shot}" alt="" style="width:100%;display:block">
      ${page.controls.map(c => `<a class="pin ${choices[c.id]?.action ? "on" : ""}" href="#wzRow${c.id}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px" title="${esc(c.label)}">${c.id}</a><i class="box ${choices[c.id]?.action ? "on" : ""}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px;width:${Math.round(c.box.w * ratio)}px;height:${Math.round(c.box.h * ratio)}px"></i>`).join("")}</div></div>
     <div class="wzHead"><h4>${ic("list")}Fields on this page${tip("Every field and button is numbered. Choose what goes into the ones that matter; leave the rest. Mark the button that finally submits the declaration as SUBMIT — it is never pressed during set-up, and every month you approve the filled form before it is pressed.")}</h4><span class="muted small">${Object.values(choices).filter(c => c.action).length} of ${page.controls.length} used</span></div>
     <div class="wzRows">${page.controls.map(row).join("")}</div>
     <div class="wzFeedback">${D.features.ai ? `<input id="wzFb" placeholder="Tell the AI what to change — e.g. the period wants MM/YYYY"><button class="btn ghost sm" id="wzAsk" type="button" data-tip="Ask the AI again for this page">${ic("ai")}Ask AI</button><button class="btn ghost sm" id="wzAuto" type="button" data-tip="Let the AI fill in all pages, one after the other">${ic("bolt")}All pages</button>` : `<button class="btn ghost sm" type="button" disabled>${ic("ai")}Ask AI</button><button class="btn ghost sm" type="button" disabled>${ic("bolt")}All pages</button><span class="hint">${ic("info")}${D.features.aiStatus?.enabled ? `AI not reachable: ${esc(D.features.aiStatus.detail || "")}` : "No AI configured — set AI_PROVIDER in .env"}</span>`}</div>
     <div class="wzFoot"><button class="btn ghost" id="wzBack" type="button" ${pagesDone.length ? "" : "disabled"}>${ic("back")}Back</button><div class="actions"><button class="btn ghost" id="wzFinish" type="button" data-tip="Save the pages set up so far and close">${ic("x")}Exit</button><button class="btn" id="wzNext" type="button">Next${ic("next")}</button></div></div>`;
    body.querySelectorAll(".wzAct").forEach(el => el.onchange = () => { const id = +el.dataset.id; const c = page.controls.find(x => x.id === id); const a = el.value; choices[id] = { action: a === "submit" ? "click" : a, value: a === "fill" ? "{{user}}" : a === "select" ? (c.options?.[0]?.value || "") : a === "upload" ? "{{file:istat_csv}}" : "", submit: a === "submit" }; if (!a) delete choices[id]; render(); });
    body.querySelectorAll(".wzVal").forEach(el => el.onchange = () => { const id = +el.dataset.id; choices[id].value = el.value === "__custom" ? " " : el.value; choices[id].guess = false; render(); if (el.value === "__custom") body.querySelector(`.wzCustom[data-id="${id}"]`)?.focus(); });
    body.querySelectorAll(".wzCustom").forEach(el => el.oninput = () => { choices[+el.dataset.id].value = el.value; choices[+el.dataset.id].guess = false; });
    body.querySelectorAll(".wzFile").forEach(el => el.onchange = async () => { if (!el.files.length) return; const fd = new FormData(); fd.append("file", el.files[0]); try { const r = await api(`/owner/portals/builder/${S}/file`, { method: "POST", body: fd }); choices[+el.dataset.id].value = r.value; render(); } catch (e) { toast(e.message); } });
    body.querySelector("#wzNext").onclick = () => apply(); body.querySelector("#wzFinish").onclick = finish; body.querySelector("#wzBack").onclick = back;
    const ask = body.querySelector("#wzAsk"), fb = body.querySelector("#wzFb");
    if (ask) { ask.onclick = async () => { ask.disabled = true; ask.innerHTML = `${ic("ai")}Thinking…`; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: fb.value } }); takeSuggestion(); render(); } catch (e) { toast(e.message); ask.disabled = false; ask.innerHTML = `${ic("ai")}Ask AI`; } }; fb.onkeydown = e => { if (e.key === "Enter") ask.click(); }; }
    const au = body.querySelector("#wzAuto"); if (au) au.onclick = async () => {
      auto = true;
      if (!stepsOut().length) { au.disabled = true; au.innerHTML = `${ic("bolt")}Thinking…`; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: fb?.value || "" } }); takeSuggestion(); render(); } catch (e) { auto = false; toast(e.message); render(); return; } }
      apply();
    };
  };
  const takeSuggestion = () => { choices = {}; for (const st of suggestion?.steps || []) choices[st.control] = { action: st.submit ? "click" : st.action, value: st.value || "", submit: !!st.submit, ai: true, guess: !!st.guess }; };
  const show = r => { page = r.page; suggestion = r.suggestion; if (r.choices) { choices = {}; for (const st of r.choices) choices[st.control] = { ...st }; } else takeSuggestion(); m.querySelector("#wzRestart").hidden = false; sub.textContent = page.url; render(); };
  const stepsOut = () => page.controls.filter(c => choices[c.id]?.action).map(c => ({ control: c.id, action: choices[c.id].action, value: (choices[c.id].value || "").trim(), submit: !!choices[c.id].submit }));
  const apply = async () => {
    const steps = stepsOut().filter(st => st.value !== "__fixed");
    if (!steps.length) { const wasAuto = auto; auto = false; return toast(wasAuto ? (suggestion?.note || "The AI found nothing to do here — take over") : "Choose at least one field or button"); }
    const btn = body.querySelector("#wzNext"); btn.disabled = true; btn.innerHTML = auto ? `${ic("bolt")}AI is filling in…` : "Working…";
    try {
      const r = await api(`/owner/portals/builder/${S}/apply`, { method: "POST", body: { steps } });
      if (r.failed?.length) { toast("Could not use: " + r.failed.map(f => f.label + " (" + f.error + ")").join(", ")); auto = false; }
      pagesDone.push(page.title || page.url);
      if (r.finished) return saveRecipe(r.recipe);
      show(r);
      if (auto && suggestion?.steps?.some(x => x.guess)) { auto = false; toast("The AI is unsure about some fields — check the amber ones, then press Next"); }
      else if (auto && pagesDone.length < 8 && suggestion?.steps?.length) setTimeout(apply, 300); else auto = false;
    } catch (e) { auto = false; fail(e); }
  };
  const back = async () => { body.querySelector("#wzBack").disabled = true; try { const r = await api(`/owner/portals/builder/${S}/back`, { method: "POST" }); pagesDone.pop(); show(r); } catch (e) { fail(e); } };
  const finish = async () => { try { const r = await api(`/owner/portals/builder/${S}/finish`, { method: "POST" }); saveRecipe(r.recipe); } catch (e) { fail(e); } };
  const saveRecipe = async recipe => {
    await api(`/owner/portals/${portal.id}`, { method: "PUT", body: { recipe: JSON.stringify(recipe, null, 2) } });
    S = null; m.remove(); toast("Form set-up saved — run it once to check"); reload();
  };
  api("/owner/portals/builder/start", { method: "POST", body: { url: portal.url, type: portal.type, portal_id: portal.id, credentials: creds || undefined } }).then(r => { S = r.session; show(r); }).catch(fail);
}
const recipeSteps = json => { try { const r = JSON.parse(json); const n = (r.steps || []).filter(s => s.action !== "pause").length; return `${plural(n, "step")}${r.pages ? ` · ${plural(r.pages.length, "page")}` : ""}`; } catch { return "set up"; } };
/** Human-readable summary of a recipe, for the portal list (the JSON itself stays hidden). */
function recipeSummary(json) {
  let r; try { r = JSON.parse(json); } catch { return "set up"; }
  const labels = Object.fromEntries((r.labels || []).map(l => [l.selector, l.label]));
  const name = st => labels[st.selector] || st.selector || "";
  const val = v => String(v || "").replace(/\{\{file:(\w+)(?::[^}]*)?\}\}/g, (_, k) => FPH()[k] || k).replace(/\{\{(\w+)\}\}/g, (_, k) => PH()[k] || k);
  const parts = (r.steps || []).map(st => st.action === "pause" ? "review" : st.action === "click" ? `click “${name(st)}”` : st.action === "check" ? `tick “${name(st)}”` : st.action === "upload" ? `${name(st)} ⇐ ${val(st.value)}` : st.action === "fill" || st.action === "select" ? `${name(st)} ← ${val(st.value)}` : st.action).filter(Boolean);
  return parts.length ? parts.join(" · ") : "set up";
}
function runFiling(portalId, kind) {
  modal(`<h3>${ic("play")}Run ${KIND[kind] || kind} filing</h3><label>Apartment<select id="rA">${ST().map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label><label>Period<input id="rP" value="${prevPeriod}"></label>
   <label class="check"><input type="checkbox" id="rS" checked><span>Supervised${tip("Stops before submit and takes a screenshot for your review")}</span></label><p class="err" id="rErr"></p><button class="btn" id="rGo">${ic("play")}Run</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { m.querySelector("#rGo").textContent = "Running…"; try { const r = await api(`/owner/apartments/${m.querySelector("#rA").value}/file/${kind}`, { method: "POST", body: { portal_id: portalId, period: m.querySelector("#rP").value, supervised: m.querySelector("#rS").checked } }); m.remove(); toast(`Filing ${r.status}${r.note ? ": " + r.note : ""}${r.error ? ": " + r.error : ""}${r.repairedRecipe ? " · recipe self-repaired" : ""}`); render(); } catch (e) { m.querySelector("#rErr").textContent = e.message; m.querySelector("#rGo").innerHTML = `${ic("play")}Run`; } };
  });
}

/* ---------- ACCOUNT ---------- */
async function renderAccount() {
  const rows = await api("/owner/outbox");
  head("Account", `${esc(D.owner?.name || "")} · ${esc(D.owner?.email || "")}`);
  const block = (icon, title, inner, t = "") => `<div class="section"><div class="sec-head"><h3>${ic(icon)}${title}${t ? tip(t) : ""}</h3></div><div style="display:grid;gap:10px;padding:14px 0">${inner}</div></div>`;
  $("tab-account").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
   <div>
    ${block("receipt", "Plan", `<p>${D.plan.plan === "free" ? "Free — no billing on this server" : `${esc(D.plan.plan)} · ${esc(D.plan.status)}${D.plan.trialEnds && D.plan.status === "trialing" ? " · trial ends " + D.plan.trialEnds : ""}`}</p>${D.plan.plan !== "free" ? `<div class="actions"><button class="btn sm" onclick="subscribe()">${D.plan.status === "active" ? "Manage subscription" : "Subscribe"}</button></div>` : ""}`)}
    ${block("lock", "Password", `<div class="row"><label style="flex:1">Current<input id="pwC" type="password" autocomplete="current-password"></label><label style="flex:1">New (8+)<input id="pwN" type="password" autocomplete="new-password"></label><button class="btn ghost" onclick="api('/auth/change-password',{method:'POST',body:{current:pwC.value,password:pwN.value}}).then(()=>toast('Password changed')).catch(e=>toast(e.message))">Change</button></div>`)}
    ${block("download", "Exports", `<div class="actions"><a class="btn ghost sm" href="/api/owner/export/bookings.csv">${ic("download")}Bookings CSV</a><a class="btn ghost sm" href="/api/owner/export/invoices.csv">${ic("download")}Rent CSV</a></div>`, "Daily database backups go to the server's backup folder (BACKUP_DIR)")}
    ${block("shield", "Privacy", `<div class="actions"><a class="btn ghost sm" href="/legal/privacy-guest.html" target="_blank">${ic("ext")}Guest notice</a><a class="btn ghost sm" href="/legal/privacy-tenant.html" target="_blank">${ic("ext")}Tenant notice</a></div>`, "Guest and tenant notices are shown on their pages in IT/EN/DE. DPA, DPIA and records-of-processing templates: legal/ folder of the installation")}
   </div>
   <div class="section"><div class="sec-head"><h3>${ic("inbox")}Outbox${tip(`Every e-mail and SMS the system sends.${D.features.email ? "" : " Without SMTP they are stored here instead of being delivered."}`)}</h3><span class="muted small">${plural(rows.length, "message")}</span></div>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>To</th><th>Subject</th></tr></thead><tbody>${rows.map(r => `<tr><td class="num muted">${r.created_at.slice(5, 16)}</td><td>${esc(r.to_addr)}</td><td><details><summary style="cursor:pointer">${esc(r.subject || r.channel)} <span class="tag">${esc(r.status)}</span></summary><pre style="white-space:pre-wrap;font-size:12px;font-family:inherit;color:var(--fg2)">${esc(r.body)}</pre></details></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ic("info")}<span>Nothing sent yet</span></div>`}</div></div>`;
}
async function subscribe() { const r = await api(D.plan.status === "active" ? "/owner/billing/portal" : "/owner/billing/subscribe", { method: "POST" }); if (r.url) location.href = r.url; else toast("Billing portal not available"); }
boot();
