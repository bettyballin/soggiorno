let D = null, tab = "today", view = {};
const $ = id => document.getElementById(id);
const period = new Date().toISOString().slice(0, 7);
const prevPeriod = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 7);
const today = new Date().toISOString().slice(0, 10);
/* page building blocks (design A: section header + hairline rows, KPI tiles, dot statuses) */
const head = (title, sub, actions = "") => { $("pageTitle").innerHTML = title; $("pageSub").innerHTML = sub || ""; $("pageActions").innerHTML = actions; };
const section = (title, rows, empty, link = "") => `<div class="section"><div class="sec-head"><h3>${title}</h3>${link}</div>${rows.length ? rows.join("") : `<div class="empty"><svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><use href="#i-doc"></use></svg><span>${empty}</span></div>`}</div>`;
const item = (title, sub, actions = "") => `<div class="item"><div class="t"><b>${title}</b><span>${sub}</span></div>${actions ? `<div class="actions">${actions}</div>` : ""}</div>`;
const kpi = (label, value, sub, cls = "") => `<div class="kpi ${cls}"><span class="l">${label}</span><b class="num">${value}</b>${sub ? `<span class="s">${sub}</span>` : ""}</div>`;
const thumb = a => a.photo ? `<img class="thumb" src="${esc(a.photo)}" alt="" loading="lazy">` : `<span class="thumb"><svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><use href="#i-photo"></use></svg></span>`;
const banner = a => a.photo ? `<img class="banner" src="${esc(a.photo)}" alt="">` : `<div class="banner placeholder"><svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><use href="#i-photo"></use></svg>No photo yet — add one so guests recognise the place</div>`;
const dayName = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const longDate = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

async function boot() {
  const { owner } = await api("/auth/me");
  if (!owner) { $("login").hidden = false; $("app").hidden = true; $("topActions").innerHTML = ""; return; }
  $("who").textContent = owner.name; $("login").hidden = true; $("app").hidden = false;
  $("topActions").innerHTML = `<button class="back" onclick="api('/auth/logout',{method:'POST'}).then(boot)">Log out</button>`;
  const q = new URLSearchParams(location.search); if (q.get("subscribed")) { toast("Subscription active. Thank you!"); history.replaceState({}, "", "/"); }
  await reload();
}
async function reload() { D = await api("/owner/dashboard"); render(); }
async function doLogin(e) { e.preventDefault(); $("lErr").textContent = ""; try { await api("/auth/login", { method: "POST", body: { email: $("lEmail").value, password: $("lPass").value } }); boot(); } catch (err) { $("lErr").textContent = err.message; } }
function showRegister() {
  modal(`<h3>Create owner account</h3><label>Name<input id="rName"></label><label>E-mail<input id="rEmail" type="email"></label><label>Password (8+)<input id="rPass" type="password"></label><p class="err" id="rErr"></p><button class="btn" id="rGo">Create</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { try { await api("/auth/register", { method: "POST", body: { name: m.querySelector("#rName").value, email: m.querySelector("#rEmail").value, password: m.querySelector("#rPass").value } }); m.remove(); boot(); } catch (e) { m.querySelector("#rErr").textContent = e.message; } };
  });
}
function showForgot() {
  modal(`<h3>Reset password</h3><label>E-mail<input id="fEmail" type="email"></label><button class="btn" id="fGo">Send reset link</button><p class="muted" id="fMsg" style="font-size:.85rem"></p>`, m => {
    m.querySelector("#fGo").onclick = async () => { await api("/auth/forgot", { method: "POST", body: { email: m.querySelector("#fEmail").value } }); m.querySelector("#fMsg").textContent = "If that address exists, a link is on its way (check the Outbox tab while e-mail is mocked)."; };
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
  head("Today", `${longDate(today)} · ${n ? `${n} item${n > 1 ? "s" : ""} need${n > 1 ? "" : "s"} a decision` : "nothing waiting for you"}`, `<button class="btn ghost" onclick="api('/owner/jobs/run',{method:'POST'}).then(r=>{toast('Jobs ran: '+JSON.stringify(r));reload()})">Run hourly jobs</button>${ST().length ? `<button class="btn" onclick="bookingForm(${ST()[0].id})">+ Booking</button>` : ""}`);
  const dl = D.deadlines.map(d => item(`${esc(d.guest_name)} <span class="muted">· ${esc(d.apt)}</span>`, `${d.hoursLeft <= 0 ? pill("bad", "Deadline passed") : d.problems.length ? pill("warn", `${d.hoursLeft} h left`) : pill("good", `${d.hoursLeft} h left`)} · ${d.problems.length ? esc(d.problems.join("; ")) : "ready to file"}`, `${d.problems.length ? "" : `<button class="btn sm" onclick="fileNow(${d.id})">File now</button>`}<button class="btn ghost sm" onclick="bookingDetail(${d.id})">Open</button>`));
  const aw = awaiting().map(f => item(`${esc(f.kind === "comune" ? "Comune" : f.kind.toUpperCase())} <span class="muted">· ${esc(f.apt_name)} · ${JSON.parse(f.payload || "{}").period || ""}</span>`, `Form filled, stopped before submit · <a href="/api/owner/filings/${f.id}/screenshot" target="_blank">View screenshot</a>`, `<button class="btn sm" onclick="approveFiling(${f.id})">Approve &amp; submit</button>`));
  const arr = upcoming.map(b => item(`${esc(b.guest_name)} <span class="muted">· ${esc(b.apt.name)}</span>`, `${dayName(b.from_date)} → ${dayName(b.to_date)} · ${b.pax} guest${b.pax > 1 ? "s" : ""}${b.email ? "" : ` · <span class="err">no e-mail — send the link via the platform</span>`}`, `<span class="muted num small">${b.guests}/${b.pax} IDs</span><button class="btn ghost sm" onclick="bookingDetail(${b.id})">Open</button>`));
  const od = overdue.map(a => item(`${esc(a.name)} <span class="muted">· ${esc(a.tenant?.name)}</span>`, `${pill("bad", eur(a.current?.amount))} due ${a.current?.due_date} · ${a.reminders.filter(r => r.invoice_id === a.current?.id).length} reminder(s) sent`, `<button class="btn ghost sm" onclick="view={apt:${a.id}};setTabKeep('lt')">Open</button>`));
  const docs = pendingDocs.map(d => item(`${esc(d.apt.tenant?.name)} <span class="muted">· ${esc(d.apt.name)}</span>`, `${esc(d.kind)} · <a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a>`, `<button class="btn ghost sm" onclick="docStatus(${d.id},'accepted')">Accept</button><button class="btn ghost sm" onclick="docStatusReject(${d.id})">Reject</button>`));
  const ai = D.features.aiStatus || {};
  $("tab-today").innerHTML = `<div class="kpis">
    ${kpi("Police filings due", D.deadlines.length, late ? `${late} past the 24 h deadline` : D.deadlines.length ? "all inside the 24 h window" : "nothing due", late ? "bad" : D.deadlines.length ? "warn" : "")}
    ${kpi("Awaiting your review", awaiting().length, awaiting().length ? "declarations stopped before submit" : "no drafts waiting")}
    ${kpi("Documents to review", pendingDocs.length, pendingDocs.length ? "tenant uploads" : "all tenant files accepted")}
    ${kpi("Overdue rent", eur(overdueSum), overdue.length ? `${overdue.length} of ${LT().filter(a => a.tenant).length} tenants` : "everyone has paid", overdue.length ? "bad" : "")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div>
     ${section("Police filings due", dl, "No arrivals waiting for a filing.", `<a onclick="setTab('st')" style="cursor:pointer">All bookings</a>`)}
     ${section("Declarations awaiting your review", aw, "Nothing to review.", `<a onclick="setTab('portals')" style="cursor:pointer">Filing log</a>`)}
     ${section("Arriving in the next 7 days", arr, "No arrivals this week.")}
    </div>
    <div>
     ${section("Overdue rent", od, "All rent paid.", `<a onclick="setTab('lt')" style="cursor:pointer">All tenants</a>`)}
     ${section("Tenant documents to review", docs, "Nothing waiting. Tenants upload through their portal link; new files appear here for acceptance.")}
     <div class="section"><div class="sec-head"><h3>Automation</h3></div>
      <div style="display:flex;flex-direction:column;gap:12px;padding:14px 0">
       <label class="check"><input type="checkbox" ${D.settings.auto_file ? "checked" : ""} onchange="api('/owner/settings',{method:'PUT',body:{auto_file:this.checked}}).then(()=>toast('Saved'))"><span>File with the police automatically once a booking is complete and verified</span></label>
       <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 16px;font-size:12px;color:var(--muted)">
        ${pill("good", "ID reading: machine-readable zone, local OCR")}
        ${D.features.ai ? pill("good", `AI for printed sides and recipes: on · ${esc(ai.model || "")}${ai.local ? ", local" : ""}`) : ai.enabled ? pill("bad", `AI: configured but not working — ${esc(ai.detail || "")}`) : pill("", "AI for printed sides and recipes: off (optional)")}
        ${D.features.codeTables ? pill("good", "Police code tables: loaded") : pill("warn", "Police code tables: not loaded")}
        ${pill(ST().some(a => a.ical_urls) ? "good" : "", `Calendar sync: ${ST().filter(a => a.ical_urls).length} apartment${ST().filter(a => a.ical_urls).length === 1 ? "" : "s"}`)}
        ${pill(D.settings.enabled ? "good" : "warn", `Rent reminders: ${D.settings.enabled ? "active" : "paused"}`)}
       </div>
       <p class="muted small">Hourly: calendar import, guest reminders (3 days, 1 day, arrival), deadline alerts, auto-filing, autopay charges. Daily: rent reminders, backup. Monthly (3rd): comune / ISTAT drafts for opted-in apartments.</p>
      </div></div>
    </div></div>`;
}
function setTabKeep(t) { tab = t; render(); }
async function fileNow(id) { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); toast(`Filing: ${r.status}${r.error ? " – " + r.error : ""}`); reload(); }
async function approveFiling(id) { try { const r = await api(`/owner/filings/${id}/submit`, { method: "POST" }); toast(`Submitted: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { toast(e.message); } reload(); }
async function docStatus(id, status, note) { await api(`/owner/documents/${id}/status`, { method: "PUT", body: { status, note } }); toast(status === "accepted" ? "Accepted" : "Rejected, tenant notified"); reload(); }
function docStatusReject(id) { modal(`<h3>Reject document</h3><label>Reason for the tenant<input id="rn" placeholder="e.g. second page missing"></label><button class="btn" id="go">Reject and notify</button>`, m => { m.querySelector("#go").onclick = () => { docStatus(id, "rejected", m.querySelector("#rn").value); m.remove(); }; }); }

/* ---------- STATS ---------- */
function renderStats() {
  const bks = ST().flatMap(a => a.bookings.map(b => ({ ...b, apt: a })));
  const month = bks.filter(b => b.from_date.startsWith(period));
  const tax = month.reduce((s, b) => s + b.tax, 0), taxOpen = month.filter(b => !b.tax_paid).reduce((s, b) => s + b.tax, 0);
  const ltRev = LT().reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltPaid = LT().filter(a => a.light === "g" && a.tenant).reduce((s, a) => s + a.rent + a.utilities, 0);
  const ltOpen = LT().filter(a => a.light === "y" || a.light === "r").reduce((s, a) => s + a.rent + a.utilities, 0);
  const filed = month.filter(b => b.status === "filed").length;
  head("Stats", `${longDate(today).replace(/^\w+ /, "")} · all properties`);
  $("tab-stats").innerHTML = `<div class="kpis">
    ${kpi("Properties", D.apartments.length, `${ST().length} short-term · ${LT().length} long-term`)}
    ${kpi("Rent this month", eur(ltRev), `paid ${eur(ltPaid)} · open ${eur(ltOpen)}`)}
    ${kpi("Tourist tax this month", eur(tax), `${eur(taxOpen)} not yet collected`)}
    ${kpi("Police filings", `${filed}/${month.length}`, "arrivals this month")}
   </div>
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>Rent collection</h3><span class="muted small">this month</span></div><div style="display:grid;gap:12px;padding:14px 0"><div class="bars">
      <div class="barrow"><span>Paid</span><div class="track"><div class="fill lt" style="width:${ltRev ? Math.round(ltPaid / ltRev * 100) : 0}%"></div></div><span class="r num">${eur(ltPaid)}</span></div>
      <div class="barrow"><span>Open</span><div class="track"><div class="fill" style="width:${ltRev ? Math.round(ltOpen / ltRev * 100) : 0}%;background:var(--warn)"></div></div><span class="r num">${eur(ltOpen)}</span></div></div>
     <div class="legend">${["g", "y", "r"].map(l => `<span style="display:inline-flex;gap:6px;align-items:center">${lightHtml(l)}${LT().filter(a => a.light === l).length} ${l === "g" ? "paid" : l === "y" ? "due" : "overdue"}</span>`).join("")}</div>
     <p class="muted small">Deposits held: <b class="num" style="color:var(--fg)">${eur(LT().reduce((s, a) => s + a.deposit, 0))}</b></p></div></div>
    <div class="section"><div class="sec-head"><h3>Tourist tax paid to comuni</h3><span class="muted small">per month</span></div><div style="padding:14px 0">${taxChart()}</div></div></div>`;
}
function taxChart() {
  const rows = D.taxHistory; if (!rows.length) return `<p class="muted" style="font-size:.9rem">No payments recorded yet.</p>`;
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
  head("Short-term", `${ST().length} apartment${ST().length === 1 ? "" : "s"} · guest registration, tourist tax, monthly declarations`, `<button class="btn" onclick="aptForm('ST')">+ Apartment</button>`);
  $("tab-st").innerHTML = `<div class="grid" style="gap:10px">` +
    ST().map(a => { const up = a.bookings.filter(b => b.to_date >= today); const due = D.deadlines.filter(d => d.apt === a.name).length; return `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
      ${thumb(a)}<div class="body"><h3>${esc(a.name)}</h3><p>${esc(a.city)} · ${esc(a.address)}</p><p>Check-in ${a.checkin} · check-out ${a.checkout}${a.ical_urls ? " · calendar synced" : ""}${a.comune_portal_id || a.istat_portal_id ? " · monthly declarations set up" : ""}</p></div>
      <div class="side-info">${due ? pill("warn", `${due} filing${due > 1 ? "s" : ""} due`) : pill("good", "Up to date")}<span class="muted num small">${up.length} upcoming · ${a.bookings.length} bookings</span></div></div>`; }).join("") + `</div>` + (ST().length ? "" : `<div class="empty">Add your first apartment to start taking check-ins.</div>`);
}
function renderSTDetail(id) {
  const a = ST().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const month = a.bookings.filter(b => b.from_date.startsWith(period)), tax = month.reduce((s, b) => s + b.tax, 0);
  const src = s => ({ airbnb: "Airbnb", booking: "Booking", vrbo: "VRBO", ical: "iCal" })[s] || "";
  head(`<button class="back" onclick="view={};render()">← Short-term</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}`, `<button class="btn" onclick="bookingForm(${a.id})">+ Booking</button>${a.ical_urls ? `<button class="btn ghost" onclick="api('/owner/apartments/${a.id}/ical-sync',{method:'POST'}).then(r=>{toast('Calendar: '+r.added+' new, '+r.updated+' updated'+(r.errors.length?' · '+r.errors.join('; '):''));reload()})">Sync calendar</button>` : ""}<button class="btn ghost" onclick="aptForm('ST',${a.id})">Edit</button><button class="btn ghost" onclick="taxPaidForm(${a.id},${tax.toFixed(2)})">Record tax payment</button><a class="btn ghost" href="/api/owner/apartments/${a.id}/istat.csv?period=${prevPeriod}">ISTAT CSV ${prevPeriod}</a>`);
  $("tab-st").innerHTML = `<div style="display:grid;gap:8px">${banner(a)}${photoActions(a)}</div>
   <div class="kpis">
    ${kpi("Check-in / out", `<span style="font-size:18px">${a.checkin} · ${a.checkout}</span>`, "")}
    ${kpi("Guests this month", month.reduce((s, b) => s + b.pax, 0), `${month.length} arrival${month.length === 1 ? "" : "s"}`)}
    ${kpi("Tourist tax this month", eur(tax), `${eur(a.rules.rate)}/night · under ${a.rules.exempt_under_age} exempt${a.rules.max_nights ? ` · max ${a.rules.max_nights} nights` : ""}`)}
    <div class="kpi"><span class="l">Monthly declarations</span><div class="actions" style="gap:12px">${a.comune_portal_id ? pill("good", "Comune") : pill("", "Comune: none")} ${a.istat_portal_id ? pill("good", "ISTAT") : pill("", "ISTAT: none")}</div><span class="s">${a.auto_portal_filing ? "drafted automatically on the 3rd" : "manual"}</span></div>
   </div>
   <div class="section"><div class="sec-head"><h3>Bookings</h3><span class="muted small">${a.bookings.length} total</span></div>
   <div class="tablewrap"><table><thead><tr><th>Guest</th><th>Dates</th><th class="r">Pax</th><th class="r">Tax</th><th>Check-in</th><th>Police</th><th></th></tr></thead><tbody>` +
    a.bookings.map(b => { const f = b.filings.find(x => x.kind === "alloggiati"); return `<tr><td>${esc(b.guest_name)}${b.source !== "manual" ? ` <span class="tag">${src(b.source)}</span>` : ""}<br><span class="muted" style="font-size:.8rem">${esc(b.email || "no e-mail")}</span></td><td class="num">${b.from_date} → ${b.to_date}<br><span class="muted" style="font-size:.8rem">${b.nights} nights</span></td><td class="r num">${b.pax}</td><td class="r num">${eur(b.tax)}<br>${b.tax_paid ? pill("good", "Paid") : pill("warn", "Open")}</td><td>${b.guests >= b.pax ? pill("good", "IDs in") : pill("warn", `${b.guests}/${b.pax} IDs`)}${b.id_verified ? " " + pill("good", "Verified") : ""}</td><td>${b.status === "filed" ? pill("good", "Filed") : f ? statusPill(f.status) : b.readiness.length ? pill("", "Not ready") : pill("warn", "Ready")}</td><td class="actions"><button class="btn ghost sm" onclick="bookingDetail(${b.id})">Open</button></td></tr>`; }).join("") +
    `</tbody></table></div></div>
   <div class="section"><div class="sec-head"><h3>Tax payments recorded</h3></div>
   ${a.taxPaid.length ? `<div class="tablewrap"><table><thead><tr><th>Period</th><th class="r">Amount</th><th>Paid</th><th>Reference</th><th>Receipt</th></tr></thead><tbody>${a.taxPaid.map(t => `<tr><td>${t.period}</td><td class="r num">${eur(t.amount)}</td><td class="muted">${t.paid_at.slice(0, 10)}</td><td class="muted">${esc(t.reference || "")}</td><td>${t.has_receipt ? `<a href="/api/owner/tax-payments/${t.id}/receipt" target="_blank">open</a>` : `<span class="muted">—</span>`}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">None yet.</div>`}</div>`;
}
function photoActions(a) {
  return `<div class="actions"><input type="file" id="photoFile" accept="image/*" hidden onchange="uploadPhoto(${a.id},this)"><button class="btn ghost sm" onclick="document.getElementById('photoFile').click()">${a.photo ? "Change photo" : "Add photo"}</button>${a.photo ? `<button class="btn ghost sm" onclick="api('/owner/apartments/${a.id}/photo',{method:'DELETE'}).then(reload)">Remove photo</button>` : ""}<span class="muted small">Shown to guests and tenants on their pages.</span></div>`;
}
async function uploadPhoto(aptId, inp) {
  if (!inp.files.length) return; toast("Uploading photo…");
  const fd = new FormData(); fd.append("file", await toJpeg(inp.files[0], 1600));
  try { await api(`/owner/apartments/${aptId}/photo`, { method: "POST", body: fd }); toast("Photo saved"); reload(); } catch (e) { toast(e.message); }
}
function aptForm(type, id) {
  const a = id ? D.apartments.find(x => x.id === id) : {}; const lt = type === "LT"; const rules = a.rules || { rate: 1.5, exempt_under_age: 15, max_nights: 0, seasons: [] };
  const portalOpts = kind => `<option value="">– none –</option>` + D.portals.filter(p => p.type === kind).map(p => `<option value="${p.id}" ${a[kind + "_portal_id"] == p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  modal(`<h3>${id ? "Edit" : "New"} ${lt ? "long-term" : "short-term"} apartment</h3>
   <label>Name<input id="fName" value="${esc(a.name || "")}"></label>
   <div class="row"><label style="flex:1">City<input id="fCity" value="${esc(a.city || "")}"></label><label style="flex:2">Address<input id="fAddr" value="${esc(a.address || "")}"></label></div>
   ${lt ? "" : `<div class="row"><label style="flex:1">CIN (national code)<input id="fCin" value="${esc(a.cin || "")}" placeholder="IT…"></label><label style="flex:1">CIR (regional code)<input id="fCir" value="${esc(a.cir || "")}"></label></div>`}
   ${lt ? `<div class="row"><label style="flex:1">Rent €<input id="fRent" type="number" value="${a.rent ?? 0}"></label><label style="flex:1">Utilities €<input id="fUtil" type="number" value="${a.utilities ?? 0}"></label><label style="flex:1">Deposit €<input id="fDep" type="number" value="${a.deposit ?? 0}"></label><label style="flex:1">Due day<input id="fDue" type="number" min="1" max="28" value="${a.due_day ?? 1}"></label></div>`
     : `<div class="row"><label style="flex:1">Check-in<input id="fIn" value="${esc(a.checkin || "15:00")}"></label><label style="flex:1">Check-out<input id="fOut" value="${esc(a.checkout || "10:00")}"></label></div>
   <label>Access notes (shown to the guest after the identity check)<textarea id="fAcc" style="min-height:70px">${esc(a.access_notes || "")}</textarea></label>
   <label>Calendar import URLs (Airbnb / Booking.com iCal export, one per line)<textarea id="fIcal" style="min-height:60px" placeholder="https://www.airbnb.com/calendar/ical/…">${esc(a.ical_urls || "")}</textarea></label>
   <h4 style="margin-top:6px">Tourist tax rules</h4>
   <div class="row"><label style="flex:1">€ per guest-night<input id="tRate" type="number" step="0.1" value="${rules.rate}"></label><label style="flex:1">Exempt under age<input id="tAge" type="number" value="${rules.exempt_under_age}"></label><label style="flex:1">Max taxed nights (0=all)<input id="tMax" type="number" value="${rules.max_nights}"></label></div>
   <div class="row"><label style="flex:1">High season from (MM-DD)<input id="tSF" value="${esc(rules.seasons[0]?.from || "")}" placeholder="06-01"></label><label style="flex:1">to<input id="tST" value="${esc(rules.seasons[0]?.to || "")}" placeholder="09-30"></label><label style="flex:1">High-season rate €<input id="tSR" type="number" step="0.1" value="${rules.seasons[0]?.rate ?? ""}"></label></div>
   <h4 style="margin-top:6px">Monthly declarations</h4>
   <div class="row"><label style="flex:1">Comune portal<select id="fCom">${portalOpts("comune")}</select></label><label style="flex:1">ISTAT portal<select id="fIst">${portalOpts("istat")}</select></label></div>
   <label class="check"><input type="checkbox" id="fAuto" ${a.auto_portal_filing ? "checked" : ""}><span>Draft both automatically on the 3rd of each month (supervised: you approve before submission)</span></label>`}
   <p class="err" id="fErr"></p><div class="actions"><button class="btn" id="fGo">Save</button>${id ? `<button class="btn ghost" id="fDel">Delete</button>` : ""}</div>`, m => {
    const v = s => m.querySelector(s)?.value;
    m.querySelector("#fGo").onclick = async () => {
      let body = { type, name: v("#fName"), city: v("#fCity"), address: v("#fAddr") };
      if (lt) Object.assign(body, { rent: +v("#fRent"), utilities: +v("#fUtil"), deposit: +v("#fDep"), due_day: +v("#fDue") });
      else { const seasons = v("#tSF") && v("#tST") && v("#tSR") ? [{ from: v("#tSF"), to: v("#tST"), rate: +v("#tSR") }] : [];
        Object.assign(body, { checkin: v("#fIn"), checkout: v("#fOut"), access_notes: v("#fAcc"), ical_urls: v("#fIcal"), cin: v("#fCin"), cir: v("#fCir"), tax_rules: JSON.stringify({ rate: +v("#tRate"), exempt_under_age: +v("#tAge"), max_nights: +v("#tMax"), seasons }), tax_per_night: +v("#tRate"), tax_min_age: +v("#tAge") - 1, comune_portal_id: v("#fCom") || null, istat_portal_id: v("#fIst") || null, auto_portal_filing: m.querySelector("#fAuto").checked ? 1 : 0 }); }
      try { await api(id ? `/owner/apartments/${id}` : "/owner/apartments", { method: id ? "PUT" : "POST", body }); m.remove(); toast("Saved"); reload(); } catch (e) { m.querySelector("#fErr").textContent = e.message; }
    };
    m.querySelector("#fDel") && (m.querySelector("#fDel").onclick = async () => { if (m.querySelector("#fDel").textContent !== "Really delete?") { m.querySelector("#fDel").textContent = "Really delete?"; return; } await api(`/owner/apartments/${id}`, { method: "DELETE" }); m.remove(); view = {}; reload(); });
  });
}
function bookingForm(aptId) {
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  modal(`<h3>New booking</h3><label>Guest name<input id="bName"></label><label>Guest e-mail<input id="bMail" type="email"></label>
   <div class="row"><label style="flex:1">From<input id="bFrom" type="date" value="${d(1)}"></label><label style="flex:1">To<input id="bTo" type="date" value="${d(4)}"></label><label style="flex:1">Guests<input id="bPax" type="number" min="1" value="2"></label></div>
   <label class="check"><input type="checkbox" id="bSend" checked><span>E-mail the check-in link to the guest</span></label>
   <p class="err" id="bErr"></p><button class="btn" id="bGo">Create and get link</button><p class="mono" id="bLink"></p>`, m => {
    m.querySelector("#bGo").onclick = async () => {
      try { const r = await api(`/owner/apartments/${aptId}/bookings`, { method: "POST", body: { guest_name: m.querySelector("#bName").value, email: m.querySelector("#bMail").value, from_date: m.querySelector("#bFrom").value, to_date: m.querySelector("#bTo").value, pax: m.querySelector("#bPax").value, send_link: m.querySelector("#bSend").checked } });
        m.querySelector("#bLink").innerHTML = `Check-in link: <a href="${r.link}" target="_blank">${r.link}</a>`; m.querySelector("#bGo").textContent = "Created"; reload(); } catch (e) { m.querySelector("#bErr").textContent = e.message; }
    };
  });
}
async function bookingDetail(id) {
  const b = await api(`/owner/bookings/${id}`); const link = `${D.baseUrl}/g/${b.token}`;
  const codeRow = (g, field, tipo, label) => `<tr><td>${label}</td><td>${g.resolved[field] ? `<span class="mono">${esc(g.resolved[field])}</span> <span class="muted">${esc(g.labels?.[field] || "")}</span>` : `<span class="err">missing</span>`}</td><td><button class="btn ghost sm" onclick="fixCode(${g.id},'${field}','${tipo}')">Fix</button></td></tr>`;
  modal(`<h3>${esc(b.guest_name)} · ${esc(b.apt_name)}</h3>
   <div class="kv"><span>Dates</span><span class="num">${b.from_date} → ${b.to_date}</span><span>Check-in link</span><span class="mono"><a href="${link}" target="_blank">${link}</a></span>
    <span>E-mail</span><span>${b.email ? esc(b.email) : `<span class="muted">none</span>`} <button class="btn ghost sm" id="sendLink">Send link…</button></span>
    <span>Tourist tax</span><span class="num">${eur(b.tax.total)} ${b.tax_paid ? pill("good", "paid") : pill("warn", "open")} <span class="muted">${b.tax.lines.map(l => `${esc(l.guest)}: ${l.reason ? "exempt (" + esc(l.reason) + ")" : eur(l.amount)}`).join(" · ")}</span></span>
    <span>Identity</span><span>${b.id_verified ? pill("good", `verified ${b.id_verified_method || ""} ${b.id_verified_at?.slice(0, 16) || ""}`) : `<span class="actions"><button class="btn ghost sm" onclick="verify(${id},'video')">Verified by video</button><button class="btn ghost sm" onclick="verify(${id},'in_person')">Met in person</button></span>`}${b.videoUrl ? `<br><a href="${b.videoUrl}" target="_blank">Open video room</a> <span class="muted">(free Jitsi room, share it with the guest)</span>` : ""}</span>
    <span>Readiness</span><span>${b.ready ? pill("good", "Ready to file") : b.readiness.map(p => `<span class="pill warn" style="margin:2px 4px 2px 0"><i></i>${esc(p)}</span>`).join("")}</span></div>
   <h4 style="margin-top:6px">Guests on file (${b.guests.length}/${b.pax})</h3>
   ${b.guests.map(g => `<details class="card" style="padding:10px 14px"><summary style="cursor:pointer"><b>${esc(g.surname)} ${esc(g.name)}</b> <span class="muted">· ${g.birth_date} · ${esc(g.citizenship)} · ${esc(g.doc_type)} ${esc(g.doc_number)}</span>${g.is_main ? " <span class='tag'>main</span>" : ""}${g.missing.length ? ` <span class="pill warn"><i></i>${g.missing.length} code(s) missing</span>` : ""}</summary>
     <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Police code</th><th>Value</th><th></th></tr></thead><tbody>
      ${codeRow(g, "cittadinanza", "Luoghi", "Citizenship")}${g.resolved.comuneNascita !== "" || g.missing.includes("comuneNascita") ? codeRow(g, "comuneNascita", "Luoghi", "Comune of birth") : codeRow(g, "statoNascita", "Luoghi", "Country of birth")}${codeRow(g, "tipoDoc", "Tipi_Documento", "Document type")}${codeRow(g, "luogoRilascio", "Luoghi", "Issued in")}
     </tbody></table></div>
     <div class="actions" style="margin-top:8px"><button class="btn ghost sm" onclick="guestEdit(${g.id},${JSON.stringify(g).replace(/"/g, "&quot;")})">Edit details</button><button class="btn ghost sm" onclick="api('/owner/guests/${g.id}',{method:'DELETE'}).then(()=>{document.querySelector('.modal').remove();bookingDetail(${id})})">Remove</button></div></details>`).join("") || `<p class="muted" style="font-size:.9rem">The guest has not completed the check-in page yet.</p>`}
   <h4 style="margin-top:6px">Documents</h4>
   ${b.documents.length ? b.documents.map(d => `<p style="font-size:.9rem"><a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a> <span class="muted">· auto-deletes ${d.delete_after?.slice(0, 10)}</span></p>`).join("") : `<p class="muted" style="font-size:.9rem">No ID uploaded yet.</p>`}
   <h4 style="margin-top:6px">Police filing</h4>
   ${b.filings.map(f => `<p style="font-size:.88rem">${statusPill(f.status)} <span class="muted">${f.created_at}</span> ${f.error ? `<br><span class="err">${esc(f.error)}</span>` : ""}${f.receipt ? `<br><span class="muted">${esc(f.receipt).slice(0, 200)}</span>` : ""}${f.status === "prepared" ? `<br><span class="muted">Schedine prepared (copy into Alloggiati Web by hand if needed):</span><br><span class="mono">${(JSON.parse(f.payload || "[]")).map(esc).join("<br>")}</span>` : ""}</p>`).join("") || `<p class="muted" style="font-size:.9rem">Not filed yet.</p>`}
   <div class="actions"><button class="btn sm" id="file">File with police now</button><button class="btn ghost sm" id="del">Delete booking</button></div><p class="err" id="fErr"></p>`, m => {
    m.querySelector("#sendLink").onclick = () => { const e = m.querySelector("#sendLink"); const inp = document.createElement("input"); inp.placeholder = "guest e-mail"; inp.value = b.email || ""; inp.style.width = "220px"; e.replaceWith(inp); inp.focus(); inp.onkeydown = async ev => { if (ev.key === "Enter") { await api(`/owner/bookings/${id}/send-link`, { method: "POST", body: { email: inp.value } }); toast("Link sent"); m.remove(); reload(); } }; };
    m.querySelector("#file").onclick = async () => { try { const r = await api(`/owner/bookings/${id}/file/alloggiati`, { method: "POST", body: {} }); m.remove(); reload(); toast(`Filing: ${r.status}${r.error ? " – " + r.error : ""}`); } catch (e) { m.querySelector("#fErr").textContent = e.message; } };
    m.querySelector("#del").onclick = async () => { await api(`/owner/bookings/${id}`, { method: "DELETE" }); m.remove(); reload(); };
  });
}
async function verify(id, method) { await api(`/owner/bookings/${id}/verify`, { method: "POST", body: { method } }); document.querySelector(".modal")?.remove(); toast("Identity marked as verified"); reload(); bookingDetail(id); }
function fixCode(guestId, field, tipo) {
  modal(`<h3>Choose the police code</h3><p class="muted" style="font-size:.85rem">${D.features.codeTables ? "Search the official table." : "<span class='err'>Code tables not loaded yet: Portals → Sync tables. You can still type a code by hand.</span>"}</p><input id="q" placeholder="type to search…"><div id="res" class="docs"></div><div class="row"><label style="flex:1">Or enter the code directly<input id="manual"></label><button class="btn ghost" id="save">Save</button></div>`, m => {
    const res = m.querySelector("#res"); let tt;
    m.querySelector("#q").oninput = () => { clearTimeout(tt); tt = setTimeout(async () => { const rows = await api(`/owner/codes/search?tipo=${tipo}&q=${encodeURIComponent(m.querySelector("#q").value)}`); res.innerHTML = rows.map(r => `<div class="doc" style="cursor:pointer" onclick="saveCode(${guestId},'${field}','${esc(r.code)}')"><div class="t"><b>${esc(r.label)}</b><span>${esc(r.code)} ${esc(r.extra || "")}</span></div></div>`).join("") || `<p class="muted">no match</p>`; }, 250); };
    m.querySelector("#save").onclick = () => saveCode(guestId, field, m.querySelector("#manual").value);
  });
}
async function saveCode(guestId, field, code) { if (!code) return; await api(`/owner/guests/${guestId}`, { method: "PUT", body: { codes: { [field]: code } } }); document.querySelectorAll(".modal").forEach(x => x.remove()); toast("Code saved"); reload(); }
function guestEdit(gid, g) {
  modal(`<h3>Guest details</h3><div class="row"><label style="flex:1">Surname<input id="gS" value="${esc(g.surname)}"></label><label style="flex:1">Given names<input id="gN" value="${esc(g.name)}"></label></div>
   <div class="row"><label style="flex:1">Sex<select id="gX"><option value="">–</option><option ${g.sex === "M" ? "selected" : ""}>M</option><option ${g.sex === "F" ? "selected" : ""}>F</option></select></label><label style="flex:1">Birth date<input id="gB" type="date" value="${esc(g.birth_date || "")}"></label><label style="flex:1">Birth place<input id="gP" value="${esc(g.birth_place || "")}"></label></div>
   <div class="row"><label style="flex:1">Citizenship<input id="gC" value="${esc(g.citizenship || "")}"></label><label style="flex:1">Document<select id="gT">${["passport", "id_card", "driving_licence", "other"].map(t => `<option ${g.doc_type === t ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
   <div class="row"><label style="flex:1">Number<input id="gD" value="${esc(g.doc_number || "")}"></label><label style="flex:1">Issued by<input id="gI" value="${esc(g.doc_issuer || "")}"></label><label style="flex:1">Tax exemption<input id="gE" value="${esc(g.exemption || "")}" placeholder="resident, disabled…"></label></div>
   <button class="btn" id="go">Save</button>`, m => { m.querySelector("#go").onclick = async () => { const v = s => m.querySelector(s).value; await api(`/owner/guests/${gid}`, { method: "PUT", body: { surname: v("#gS"), name: v("#gN"), sex: v("#gX"), birth_date: v("#gB"), birth_place: v("#gP"), citizenship: v("#gC"), doc_type: v("#gT"), doc_number: v("#gD"), doc_issuer: v("#gI"), exemption: v("#gE") || null } }); document.querySelectorAll(".modal").forEach(x => x.remove()); reload(); bookingDetail(g.booking_id); }; });
}
function taxPaidForm(aptId, suggested) {
  modal(`<h3>Record tourist-tax payment to the comune</h3><div class="row"><label style="flex:1">Period<input id="tP" value="${prevPeriod}"></label><label style="flex:1">Amount €<input id="tA" type="number" step="0.01" value="${suggested}"></label></div><label>Reference (F24, PagoPA IUV, receipt no.)<input id="tR"></label><label>Receipt (PDF or photo, optional — portals that ask for it get this file)<input id="tF" type="file" accept=".pdf,image/*"></label><p class="err" id="tErr"></p><button class="btn" id="tGo">Save</button>`, m => {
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
  head("Long-term", `${LT().length} apartment${LT().length === 1 ? "" : "s"} · ${eur(LT().reduce((x, a) => x + a.deposit, 0))} deposits held`, `<span class="legend" style="margin-right:8px"><span style="display:inline-flex;gap:6px;align-items:center">${lightHtml("g")} paid</span><span style="display:inline-flex;gap:6px;align-items:center">${lightHtml("y")} due</span><span style="display:inline-flex;gap:6px;align-items:center">${lightHtml("r")} overdue</span></span><button class="btn" onclick="aptForm('LT')">+ Apartment</button>`);
  $("tab-lt").innerHTML = `<div class="grid" style="gap:10px">` + LT().map(a => `<div class="card apt" tabindex="0" role="button" onclick="view.apt=${a.id};render()">
     ${thumb(a)}<div class="body"><h3 style="display:flex;align-items:center;gap:8px">${lightHtml(a.light)}${esc(a.name)}</h3><p>${esc(a.city)} · ${a.tenant ? esc(a.tenant.name) + " · since " + a.tenant.since + (a.tenant.autopay ? " · autopay" : "") : "no tenant"}</p><p class="num">Deposit ${eur(a.deposit)}${a.rent ? ` (${Math.round(a.deposit / a.rent)} months' rent)` : ""}</p></div>
     <div class="side-info"><b class="num" style="font-size:16px">${eur(a.rent + a.utilities)}<span class="muted" style="font-size:12px;font-weight:400"> /mo</span></b>${a.current ? statusPill(a.current.status) : a.tenant ? pill("", "No invoice") : pill("", "Vacant")}</div></div>`).join("") + `</div>
   <div class="section"><div class="sec-head"><h3>Automatic overdue reminders</h3><span>${s.enabled ? pill("good", "Active") : pill("warn", "Paused")}</span></div>
    <div style="display:grid;gap:12px;padding:14px 0">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><p class="muted" style="max-width:640px">Runs daily. Each step fires once per invoice when the rent is this many days late; you receive a copy. The formal-notice step prepares the letter for you.</p>
     <div class="actions"><button class="btn ghost sm" onclick="saveSettings(${s.enabled ? 0 : 1})">${s.enabled ? "Pause" : "Turn on"}</button><button class="btn ghost sm" onclick="runNow()">Run now</button></div></div>
    <div class="tablewrap"><table><thead><tr><th>Step</th><th>Days after due</th><th>Channel</th><th>Label</th></tr></thead><tbody>${s.steps.map((st, i) => `<tr><td class="num">${i + 1}</td><td><input class="num" style="width:80px;padding:5px 8px" type="number" value="${st.days}" onchange="D.settings.steps[${i}].days=+this.value;saveSettings()"></td><td><select style="width:auto;padding:5px 8px" onchange="D.settings.steps[${i}].channel=this.value;saveSettings()">${["email", "email+sms", "manual"].map(c => `<option ${c === st.channel ? "selected" : ""}>${c}</option>`).join("")}</select></td><td><input style="padding:5px 8px;max-width:360px" value="${esc(st.label)}" onchange="D.settings.steps[${i}].label=this.value;saveSettings()"></td></tr>`).join("")}</tbody></table></div></div></div>`;
}
async function saveSettings(enabled) { await api("/owner/reminder-settings", { method: "PUT", body: { enabled: enabled ?? D.settings.enabled, steps: D.settings.steps } }); toast("Reminder settings saved"); reload(); }
async function runNow() { const r = await api("/owner/reminders/run", { method: "POST" }); toast(`${r.sent.length} reminder(s) sent`); reload(); }
function renderLTDetail(id) {
  const a = LT().find(x => x.id === id); if (!a) { view = {}; return render(); }
  const t = a.tenant, link = t ? `${D.baseUrl}/t/${t.token}` : "";
  let ded = []; try { ded = JSON.parse(t?.deposit_deductions || "[]"); } catch {}
  head(`<button class="back" onclick="view={};render()">← Long-term</button><br>${esc(a.name)}`, `${esc(a.city)} · ${esc(a.address)}${t ? ` · ${esc(t.name)} · ${esc(t.email)}` : ""}`, `<button class="btn" onclick="tenantForm(${a.id})">${t ? "Replace tenant" : "+ Tenant"}</button><button class="btn ghost" onclick="aptForm('LT',${a.id})">Edit</button>`);
  $("tab-lt").innerHTML = `<div style="display:grid;gap:8px">${banner(a)}${photoActions(a)}</div>
   <div class="kpis">
    ${kpi("Monthly rent", eur(a.rent), `+ ${eur(a.utilities)} utilities`)}
    ${kpi("Deposit held", eur(a.deposit), t?.deposit_returned_at ? "returned " + t.deposit_returned_at : t?.deposit_received_at ? "received " + t.deposit_received_at : a.rent ? Math.round(a.deposit / a.rent) + " months' rent" : "")}
    ${kpi("Due day", `${a.due_day}.`, `of each month${t?.autopay ? " · autopay on" : ""}`)}
    <div class="kpi"><span class="l">This month</span><div style="padding:4px 0">${a.current ? statusPill(a.current.status) : pill("", "No invoice")}</div><span class="s">${a.current?.paid_at ? `${a.current.paid_at.slice(0, 10)} via ${a.current.paid_via}` : a.current ? `due ${a.current.due_date}` : ""}</span></div>
   </div>
   ${t ? `<p class="muted small">Tenant portal: <a class="mono" href="${link}" target="_blank">${link}</a></p>` : ""}
   <div class="grid cols2" style="gap:24px 32px">
    <div class="section"><div class="sec-head"><h3>Invoices</h3></div>
     ${a.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>Period</th><th class="r">Amount</th><th>Status</th><th></th></tr></thead><tbody>${a.invoices.map(i => `<tr><td>${i.period}</td><td class="r num">${eur(i.amount)}</td><td>${statusPill(i.status)}${i.paid_at ? `<br><span class="muted" style="font-size:.78rem">${i.paid_at.slice(0, 10)} · ${i.paid_via}</span>` : ""}</td><td class="actions">${i.status !== "paid" ? `<button class="btn ghost sm" onclick="api('/owner/invoices/${i.id}/mark-paid',{method:'POST',body:{via:'bank transfer'}}).then(()=>{toast('Marked paid');reload()})">Mark paid</button><button class="btn ghost sm" onclick="api('/owner/invoices/${i.id}/remind',{method:'POST'}).then(r=>{toast('Reminder sent to '+r.sentTo);reload()})">Remind</button><a class="btn ghost sm" style="text-decoration:none" href="/api/owner/invoices/${i.id}/notice" target="_blank">Notice letter</a>` : `<a class="btn ghost sm" style="text-decoration:none" href="/api/owner/invoices/${i.id}/receipt" target="_blank">Receipt</a>`}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted" style="font-size:.9rem">No tenant yet.</p>`}</div>
    <div class="grid">
     <div class="section"><div class="sec-head"><h3>Deposit</h3>${t ? `<button class="back" onclick="depositForm(${t.id},${JSON.stringify({ r: t.deposit_received_at, b: t.deposit_returned_at, d: ded }).replace(/"/g, "&quot;")})">Edit</button>` : ""}</div>
      <div class="kv" style="padding:14px 0 10px"><span>Amount</span><span class="num">${eur(a.deposit)}</span><span>Received</span><span>${t?.deposit_received_at || "–"}</span><span>Returned</span><span>${t?.deposit_returned_at || "–"}</span><span>Deductions</span><span>${ded.length ? ded.map(d => `${esc(d.what)}: ${eur(d.amount)}`).join("<br>") + `<br><b class="num">Net to return: ${eur(a.deposit - ded.reduce((s, d) => s + (+d.amount || 0), 0))}</b>` : "none"}</span></div>
      <p class="muted small">Max 3 months' rent, interest to the tenant, returned after handover minus agreed deductions (art. 11 L. 392/78).</p></div>
     ${section("Tenant documents", a.docs.map(d => item(esc(d.kind), `<a href="/api/owner/documents/${d.id}" target="_blank">${esc(d.original_name)}</a> · ${d.uploaded_at.slice(0, 10)}${d.note ? " · " + esc(d.note) : ""}`, d.status === "accepted" ? pill("good", "Accepted") : d.status === "rejected" ? pill("bad", "Rejected") : `<button class="btn ghost sm" onclick="docStatus(${d.id},'accepted')">Accept</button><button class="btn ghost sm" onclick="docStatusReject(${d.id})">Reject</button>`)), "Nothing uploaded yet.")}
     <div class="section"><div class="sec-head"><h3>Reminders sent</h3></div>${a.reminders.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Step</th><th>Channel</th></tr></thead><tbody>${a.reminders.map(r => `<tr><td class="num">${r.sent_at.slice(0, 16)}</td><td>${r.manual ? "manual" : "step " + r.step}</td><td class="muted">${esc(r.channel)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">None so far.</div>`}</div>
    </div></div>`;
}
function depositForm(tid, cur) {
  modal(`<h3>Deposit ledger</h3><div class="row"><label style="flex:1">Received on<input id="dr" type="date" value="${cur.r || ""}"></label><label style="flex:1">Returned on<input id="db" type="date" value="${cur.b || ""}"></label></div>
   <label>Deductions (one per line: description; amount)<textarea id="dd">${cur.d.map(d => `${d.what}; ${d.amount}`).join("\n")}</textarea></label><button class="btn" id="go">Save</button>`, m => {
    m.querySelector("#go").onclick = async () => { const ded = m.querySelector("#dd").value.split("\n").map(l => l.split(";")).filter(p => p[0]?.trim()).map(p => ({ what: p[0].trim(), amount: +(p[1] || 0) })); await api(`/owner/tenants/${tid}`, { method: "PUT", body: { deposit_received_at: m.querySelector("#dr").value || null, deposit_returned_at: m.querySelector("#db").value || null, deposit_deductions: JSON.stringify(ded) } }); m.remove(); reload(); };
  });
}
function tenantForm(aptId) {
  modal(`<h3>Tenant</h3><label>Name<input id="tN"></label><label>E-mail<input id="tE" type="email"></label><div class="row"><label style="flex:1">Phone (for SMS)<input id="tPh"></label><label style="flex:1">Lease since<input id="tS" type="date" value="${new Date().toISOString().slice(0, 10)}"></label><label style="flex:1">Deposit received<input id="tD" type="date"></label></div>
   <label class="check"><input type="checkbox" id="tSend" checked><span>E-mail the tenant portal link</span></label><p class="err" id="tErr"></p><button class="btn" id="tGo">Save</button><p class="mono" id="tLink"></p>`, m => {
    m.querySelector("#tGo").onclick = async () => { try { const r = await api(`/owner/apartments/${aptId}/tenant`, { method: "POST", body: { name: m.querySelector("#tN").value, email: m.querySelector("#tE").value, phone: m.querySelector("#tPh").value, since: m.querySelector("#tS").value, deposit_received_at: m.querySelector("#tD").value || null, send_link: m.querySelector("#tSend").checked } }); m.querySelector("#tLink").innerHTML = `Portal: <a href="${r.link}" target="_blank">${r.link}</a>`; reload(); } catch (e) { m.querySelector("#tErr").textContent = e.message; } };
  });
}

/* ---------- PORTALS & FILINGS ---------- */
async function renderPortals() {
  filingsCache = await api("/owner/filings");
  const kindName = k => ({ alloggiati: "Alloggiati Web · police", comune: "Comune · tourist tax", istat: "ISTAT · regional statistics" })[k] || k;
  head("Portals & filings", `${D.portals.length} connected portal${D.portals.length === 1 ? "" : "s"} · ${filingsCache.length} filing${filingsCache.length === 1 ? "" : "s"} logged`, `<button class="btn ghost" onclick="syncCodes()">${D.features.codeTables ? "Re-sync code tables" : "Sync Alloggiati code tables"}</button><button class="btn" onclick="portalForm()">+ Portal</button>`);
  $("tab-portals").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
    <div>${section("Connected portals", D.portals.map(p => item(`${esc(p.name)} <span class="muted">· ${kindName(p.type)}</span>`, `${esc(p.url)} · ${p.has_creds ? "credentials stored" : "<span class='err'>no credentials</span>"}${p.type !== "alloggiati" ? (p.recipe ? `<details style="margin-top:2px"><summary style="cursor:pointer;font-weight:600;color:var(--accent)">${recipeSteps(p.recipe)}</summary><span style="display:block;margin-top:4px">${esc(recipeSummary(p.recipe))}</span></details>` : " · <span class='err'>form not set up yet</span>") : ""}`, `${p.type !== "alloggiati" ? `${p.recipe ? `<button class="btn ghost sm" onclick="runFiling(${p.id},'${p.type}')">Run</button>` : ""}<button class="btn ${p.recipe ? "ghost " : ""}sm" onclick="builderWizard(D.portals.find(x=>x.id===${p.id}))">${p.recipe ? "Set up again" : "Set up the form"}</button>` : ""}<button class="btn ghost sm" onclick="portalForm(D.portals.find(x=>x.id===${p.id}))">Settings</button><button class="btn ghost sm" onclick="api('/owner/portals/${p.id}',{method:'DELETE'}).then(reload)">Remove</button>`)), "No portals yet. Add Alloggiati Web (police) first, then your comune and ISTAT portals.")}
     <p class="muted small" style="margin-top:12px">Setting up a website portal takes a few minutes once: the portal opens in a browser on the server, you point at the fields${D.features.ai ? " (the AI pre-fills its best guess, you correct it)" : ""}, and from then on the form is filled every month and shown to you before it is submitted.</p></div>
    <div class="section"><div class="sec-head"><h3>Filing log</h3></div>
     ${filingsCache.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>What</th><th>Status</th></tr></thead><tbody>${filingsCache.slice(0, 60).map(f => `<tr><td class="num muted">${f.created_at.slice(0, 16)}</td><td>${esc(f.kind)} · ${esc(f.apt_name)}${f.guest_name ? " · " + esc(f.guest_name) : ""}</td><td>${statusPill(f.status)}${f.screenshot ? ` <a href="/api/owner/filings/${f.id}/screenshot" target="_blank" class="small">screenshot</a>` : ""}${f.status === "awaiting-review" ? `<br><button class="btn sm" style="margin-top:6px" onclick="approveFiling(${f.id})">Approve &amp; submit</button>` : ""}${f.error ? `<br><span class="err">${esc(f.error).slice(0, 140)}</span>` : ""}${f.status === "sent" && f.receipt && f.kind !== "alloggiati" ? `<br><span class="muted small">${esc(f.receipt).slice(0, 140)}</span>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nothing filed yet.</div>`}</div></div>`;
}
async function syncCodes() { toast("Downloading tables…"); try { const r = await api("/owner/codes/sync", { method: "POST" }); toast("Tables loaded: " + JSON.stringify(r.counts)); reload(); } catch (e) { toast(e.message); } }
let KNOWN = null;
async function knownPortals() { if (!KNOWN) { try { const r = await api("/owner/portals/known"); KNOWN = r.portals || []; KNOWN_UPDATED = r.updated || ""; } catch { KNOWN = []; } } return KNOWN; }
function portalForm(existing) {
  const p = existing || {};
  modal(`<h3>${p.id ? "Portal settings" : "Add a portal"}</h3>
   ${p.id ? "" : `<label>Known portal (optional)<select id="pK"><option value="">— pick a comune or region to pre-fill —</option></select></label><div id="pKnown" class="notice info" hidden></div>`}
   <label>Type<select id="pT" ${p.id ? "disabled" : ""}><option value="alloggiati" ${p.type === "alloggiati" ? "selected" : ""}>Alloggiati Web (police, API)</option><option value="comune" ${p.type === "comune" ? "selected" : ""}>Comune · tourist tax (website)</option><option value="istat" ${p.type === "istat" ? "selected" : ""}>ISTAT · regional statistics (website)</option></select></label>
   <label>Name<input id="pN" value="${esc(p.name || "")}" placeholder="Comune di Firenze · imposta di soggiorno"></label><label>Website / login URL<input id="pU" value="${esc(p.url || "")}" placeholder="https://…"></label>
   <div class="row"><label style="flex:1">Username<input id="pUser" autocomplete="off" placeholder="${p.has_creds ? "(unchanged)" : ""}"></label><label style="flex:1">Password<input id="pPass" type="password" autocomplete="new-password" placeholder="${p.has_creds ? "(unchanged)" : ""}"></label><label style="flex:1" id="wsk">WS-key<input id="pKey"></label></div>
   <p class="muted small" id="pHint"></p>
   <p class="muted small">Credentials are encrypted at rest and never shown again.</p><p class="err" id="pErr"></p>
   <div class="actions"><button class="btn" id="pGo">Save</button><button class="btn ghost" id="pWiz" type="button">${p.recipe ? "Set up the form again" : "Set up the form"}</button></div>`, async m => {
    const sel = m.querySelector("#pT"); const v = x => m.querySelector(x).value;
    const upd = () => { const web = sel.value !== "alloggiati"; m.querySelector("#wsk").hidden = web; m.querySelector("#pWiz").hidden = !web; m.querySelector("#pHint").textContent = web ? "After saving, “Set up the form” opens the portal in a browser on the server: you tell it once which field gets which value, it remembers the steps and fills the form every month." : ""; }; sel.onchange = upd; upd();
    const pk = m.querySelector("#pK");
    if (pk) {
      const list = await knownPortals(); const byRegion = {}; for (const k of list) (byRegion[k.region || "Other"] ||= []).push(k);
      pk.innerHTML = `<option value="">— pick a comune or region to pre-fill —</option>` + Object.entries(byRegion).map(([r, ks]) => `<optgroup label="${esc(r)}">${ks.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join("")}</optgroup>`).join("");
      pk.onchange = () => {
        const k = list.find(x => x.id === pk.value); const box = m.querySelector("#pKnown"); if (!k) { box.hidden = true; return; }
        sel.value = k.type; upd(); m.querySelector("#pN").value = k.name; m.querySelector("#pU").value = k.url || "";
        box.hidden = false; box.innerHTML = `<p><b>${esc(k.platform)}</b>${k.frequency ? ` · ${esc(k.frequency)}` : ""}${k.login === "spid" ? ` · ${pill("bad", "SPID login — cannot be automated yet")}` : k.login === "credentials" ? ` · ${pill("good", "portal credentials")}` : ` · ${pill("warn", "login method: ask the comune")}`}</p>${k.deadlines ? `<p class="small"><b>Deadlines:</b> ${esc(k.deadlines)}</p>` : ""}${k.rates ? `<p class="small"><b>Rates:</b> ${esc(k.rates)}</p>` : ""}<p class="small">${esc(k.notes)}</p><p class="small muted">Researched ${esc(KNOWN_UPDATED || "")} — verify on <a href="${esc(k.source)}" target="_blank">the source page</a>.${k.url ? "" : " No public link: paste the portal address the comune gave you."}</p>`;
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
let KNOWN_UPDATED = "";

/* ---------- visual form builder: screenshot + numbered fields, no JSON for the host ---------- */
const PH = () => D.features.placeholderLabels || {};
const FPH = () => D.features.filePlaceholders || {};
const isPh = v => /^\{\{[\w:.\-]+\}\}$/.test(v || "");
function builderWizard(portal, creds) {
  let S = null, page = null, suggestion = null, choices = {}, pagesDone = [], auto = false;
  const m = modal(`<div class="wiz"><div class="wiz-head"><div><h3>Set up ${esc(portal.name)}</h3><p class="muted small" id="wzSub">Opening the portal…</p></div><div class="actions"><button class="btn ghost sm" id="wzRestart" type="button" hidden>Start over</button><button class="btn ghost sm" id="wzCancel" type="button">Cancel</button></div></div>
    <div id="wzBody"><div class="empty">Opening ${esc(portal.url)} in a browser on the server…</div></div></div>`);
  m.querySelector(".card").classList.add("wide");
  const body = m.querySelector("#wzBody"), sub = m.querySelector("#wzSub");
  const close = async () => { m.remove(); if (S) api(`/owner/portals/builder/${S}`, { method: "DELETE" }).catch(() => {}); };
  m.querySelector("#wzCancel").onclick = close;
  m.querySelector("#wzRestart").onclick = async () => { body.innerHTML = `<div class="empty">Back to the first page…</div>`; try { pagesDone = []; choices = {}; show(await api(`/owner/portals/builder/${S}/restart`, { method: "POST" })); } catch (e) { fail(e); } };
  const fail = e => { body.innerHTML = `<div class="notice"><p><b>Could not continue.</b> ${esc(e.message)}</p><div class="actions"><button class="btn ghost sm" onclick="this.closest('.modal').remove()">Close</button></div></div>`; };
  const phOptions = cur => Object.entries(PH()).map(([k, l]) => `<option value="{{${k}}}" ${cur === `{{${k}}}` ? "selected" : ""}>${esc(l)}</option>`).join("");

  const row = c => {
    const ch = choices[c.id] || { action: "", value: "" }; const act = ch.submit ? "submit" : ch.action;
    const kindTxt = { text: c.type === "date" ? "date field" : c.type === "number" ? "number field" : "text field", select: "drop-down", check: c.type === "radio" ? "option (radio)" : "checkbox", button: "button / link", file: `file upload${c.multiple ? " (several files)" : ""}` }[c.kind] || c.kind;
    const actions = c.kind === "button" ? [["", "— nothing —"], ["click", "Click it (goes on)"], ["submit", "This is the final SUBMIT — stop here"]]
      : c.kind === "select" ? [["", "— leave as is —"], ["select", "Choose…"]]
      : c.kind === "check" ? [["", "— leave as is —"], ["check", c.type === "radio" ? "Select this option" : "Tick it"]]
      : c.kind === "file" ? [["", "— leave empty —"], ["upload", "Upload…"]]
      : [["", "— leave empty —"], ["fill", "Type…"]];
    const custom = ch.value && !isPh(ch.value);
    const valueUi = () => {
      if (ch.action === "fill") return `<select class="wzVal" data-id="${c.id}">${phOptions(ch.value)}<option value="__custom" ${custom ? "selected" : ""}>Fixed text…</option></select>${custom ? `<input class="wzCustom" data-id="${c.id}" value="${esc(ch.value)}" placeholder="text to type">` : ""}`;
      if (ch.action === "select") return `<select class="wzVal" data-id="${c.id}"><optgroup label="From the booking data">${phOptions(ch.value)}</optgroup><optgroup label="Fixed option">${(c.options || []).map(o => `<option value="${esc(o.value)}" ${ch.value === o.value ? "selected" : ""}>${esc(o.label || o.value)}</option>`).join("")}</optgroup></select>`;
      if (ch.action === "upload") { const fixed = /^\{\{file:fixed:/.test(ch.value || ""); return `<select class="wzVal" data-id="${c.id}">${Object.entries(FPH()).filter(([k]) => k !== "fixed").map(([k, l]) => `<option value="{{file:${k}}}" ${ch.value === `{{file:${k}}}` ? "selected" : ""}>${esc(l)}</option>`).join("")}<option value="__fixed" ${fixed ? "selected" : ""}>${esc(FPH().fixed || "A fixed file you upload now")}</option></select>${fixed ? `<span class="muted small">${esc((ch.value.match(/:([^:}]+)\}\}$/) || [])[1] || "file stored")}</span><input type="file" class="wzFile" data-id="${c.id}" hidden>` : ch.value === "__fixed" ? `<input type="file" class="wzFile" data-id="${c.id}">` : ""}`; }
      return "";
    };
    return `<div class="wzRow ${ch.action ? "on" : ""}" id="wzRow${c.id}"><span class="pin">${c.id}</span><div class="t"><b>${esc(c.label || c.text || c.selector)}</b><span>${kindTxt}${ch.ai ? ` · ${pill("", "AI suggestion")}` : ""}</span></div>
      <select class="wzAct" data-id="${c.id}">${actions.map(([v, l]) => `<option value="${v}" ${act === v ? "selected" : ""}>${l}</option>`).join("")}</select><div class="wzValue">${valueUi()}</div></div>`;
  };
  const render = () => {
    const ratio = Math.min(1, 760 / page.size.w);
    body.innerHTML = `<div class="wzPages">${pagesDone.map((t, i) => `<span class="done">✓ Page ${i + 1}: ${esc(t)}</span>`).join("")}<span class="now">Page ${page.n}: ${esc(page.title || page.url)}</span></div>
     ${suggestion?.note ? `<div class="notice info"><p><b>AI suggestion:</b> ${esc(suggestion.note)}</p></div>` : ""}
     <div class="wzShot" style="height:${Math.min(520, page.size.h * ratio)}px"><div style="position:relative;width:${Math.round(page.size.w * ratio)}px;height:${Math.round(page.size.h * ratio)}px"><img src="/api/owner/shots/${page.shot}" alt="" style="width:100%;display:block">
      ${page.controls.map(c => `<a class="pin ${choices[c.id]?.action ? "on" : ""}" href="#wzRow${c.id}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px" title="${esc(c.label)}">${c.id}</a><i class="box ${choices[c.id]?.action ? "on" : ""}" style="left:${Math.round(c.box.x * ratio)}px;top:${Math.round(c.box.y * ratio)}px;width:${Math.round(c.box.w * ratio)}px;height:${Math.round(c.box.h * ratio)}px"></i>`).join("")}</div></div>
     <p class="muted small">Every field and button on this page is numbered. Say what goes into the ones that matter; leave the rest alone. Mark the button that finally submits the declaration as <b>SUBMIT</b> — it is never pressed during set-up, and every month you approve the filled form before it is pressed.</p>
     <div class="wzRows">${page.controls.map(row).join("")}</div>
     <div class="wzFeedback">${D.features.ai ? `<label>Not right? Tell the AI what to change<textarea id="wzFb" style="min-height:56px" placeholder="e.g. the period field wants MM/YYYY; the second button is only ‘print’, the real submit is further down"></textarea></label><div class="actions"><button class="btn ghost sm" id="wzAsk" type="button">Ask the AI again</button><button class="btn ghost sm" id="wzAuto" type="button">Let the AI fill in all pages</button></div>` : `<div class="actions"><button class="btn ghost sm" type="button" disabled>Pre-fill with AI</button><button class="btn ghost sm" type="button" disabled>Let the AI fill in all pages</button><span class="muted small">${D.features.aiStatus?.enabled ? `AI configured but not reachable: ${esc(D.features.aiStatus.detail || "")}` : "No AI configured on this server — set AI_PROVIDER in .env (Mistral, Gemini, Anthropic or a local Ollama) and the assistant pre-fills every page."}</span></div>`}</div>
     <div class="actions" style="justify-content:space-between;border-top:1px solid var(--line);padding-top:12px"><div class="actions"><button class="btn ghost" id="wzBack" type="button" ${pagesDone.length ? "" : "disabled"}>← Back</button></div><div class="actions"><button class="btn ghost" id="wzFinish" type="button" title="Saves the pages set up so far and closes">Exit</button><button class="btn" id="wzNext" type="button">Next →</button></div></div>`;
    body.querySelectorAll(".wzAct").forEach(el => el.onchange = () => { const id = +el.dataset.id; const c = page.controls.find(x => x.id === id); const a = el.value; choices[id] = { action: a === "submit" ? "click" : a, value: a === "fill" ? "{{user}}" : a === "select" ? (c.options?.[0]?.value || "") : a === "upload" ? "{{file:istat_csv}}" : "", submit: a === "submit" }; if (!a) delete choices[id]; render(); });
    body.querySelectorAll(".wzVal").forEach(el => el.onchange = () => { const id = +el.dataset.id; choices[id].value = el.value === "__custom" ? " " : el.value; render(); if (el.value === "__custom") body.querySelector(`.wzCustom[data-id="${id}"]`)?.focus(); });
    body.querySelectorAll(".wzCustom").forEach(el => el.oninput = () => { choices[+el.dataset.id].value = el.value; });
    body.querySelectorAll(".wzFile").forEach(el => el.onchange = async () => { if (!el.files.length) return; const fd = new FormData(); fd.append("file", el.files[0]); try { const r = await api(`/owner/portals/builder/${S}/file`, { method: "POST", body: fd }); choices[+el.dataset.id].value = r.value; render(); } catch (e) { toast(e.message); } });
    body.querySelector("#wzNext").onclick = () => apply(); body.querySelector("#wzFinish").onclick = finish; body.querySelector("#wzBack").onclick = back;
    const ask = body.querySelector("#wzAsk"); if (ask) ask.onclick = async () => { ask.disabled = true; ask.textContent = "Thinking…"; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: body.querySelector("#wzFb").value } }); takeSuggestion(); render(); } catch (e) { toast(e.message); ask.disabled = false; ask.textContent = "Ask the AI again"; } };
    const au = body.querySelector("#wzAuto"); if (au) au.onclick = async () => {
      auto = true;
      if (!stepsOut().length) { au.disabled = true; au.textContent = "Thinking…"; try { suggestion = await api(`/owner/portals/builder/${S}/suggest`, { method: "POST", body: { feedback: body.querySelector("#wzFb")?.value || "" } }); takeSuggestion(); render(); } catch (e) { auto = false; toast(e.message); render(); return; } }
      apply();
    };
  };
  const takeSuggestion = () => { choices = {}; for (const st of suggestion?.steps || []) choices[st.control] = { action: st.submit ? "click" : st.action, value: st.value || "", submit: !!st.submit, ai: true }; };
  const show = r => { page = r.page; suggestion = r.suggestion; if (r.choices) { choices = {}; for (const st of r.choices) choices[st.control] = { ...st }; } else takeSuggestion(); m.querySelector("#wzRestart").hidden = false; sub.textContent = page.url; render(); };
  const stepsOut = () => page.controls.filter(c => choices[c.id]?.action).map(c => ({ control: c.id, action: choices[c.id].action, value: (choices[c.id].value || "").trim(), submit: !!choices[c.id].submit }));
  const apply = async () => {
    const steps = stepsOut().filter(st => st.value !== "__fixed");
    if (!steps.length) { const wasAuto = auto; auto = false; return toast(wasAuto ? (suggestion?.note || "The AI found nothing to do on this page — take over.") : "Choose at least one field or button first"); }
    const btn = body.querySelector("#wzNext"); btn.disabled = true; btn.textContent = auto ? "AI is filling in…" : "Working…";
    try {
      const r = await api(`/owner/portals/builder/${S}/apply`, { method: "POST", body: { steps } });
      if (r.failed?.length) { toast("Could not use: " + r.failed.map(f => f.label + " (" + f.error + ")").join(", ")); auto = false; }
      pagesDone.push(page.title || page.url);
      if (r.finished) return saveRecipe(r.recipe);
      show(r);
      if (auto && pagesDone.length < 8 && suggestion?.steps?.length) setTimeout(apply, 300); else auto = false;
    } catch (e) { auto = false; fail(e); }
  };
  const back = async () => { body.querySelector("#wzBack").disabled = true; try { const r = await api(`/owner/portals/builder/${S}/back`, { method: "POST" }); pagesDone.pop(); show(r); } catch (e) { fail(e); } };
  const finish = async () => { try { const r = await api(`/owner/portals/builder/${S}/finish`, { method: "POST" }); saveRecipe(r.recipe); } catch (e) { fail(e); } };
  const saveRecipe = async recipe => {
    await api(`/owner/portals/${portal.id}`, { method: "PUT", body: { recipe: JSON.stringify(recipe, null, 2) } });
    S = null; m.remove(); toast("Form set-up saved. Run it once from the portal list to check the result."); reload();
  };
  api("/owner/portals/builder/start", { method: "POST", body: { url: portal.url, type: portal.type, portal_id: portal.id, credentials: creds || undefined } }).then(r => { S = r.session; show(r); }).catch(fail);
}
const recipeSteps = json => { try { const r = JSON.parse(json); const n = (r.steps || []).filter(s => s.action !== "pause").length; return `Form set up · ${n} step${n === 1 ? "" : "s"}${r.pages ? ` on ${r.pages.length} page${r.pages.length === 1 ? "" : "s"}` : ""} · show`; } catch { return "Form set up"; } };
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
  modal(`<h3>Run ${kind} filing</h3><label>Apartment<select id="rA">${ST().map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label><label>Period<input id="rP" value="${prevPeriod}"></label>
   <label class="check"><input type="checkbox" id="rS" checked><span>Supervised: stop before submit and take a screenshot for review</span></label><p class="err" id="rErr"></p><button class="btn" id="rGo">Run</button>`, m => {
    m.querySelector("#rGo").onclick = async () => { m.querySelector("#rGo").textContent = "Running…"; try { const r = await api(`/owner/apartments/${m.querySelector("#rA").value}/file/${kind}`, { method: "POST", body: { portal_id: portalId, period: m.querySelector("#rP").value, supervised: m.querySelector("#rS").checked } }); m.remove(); toast(`Filing ${r.status}${r.note ? ": " + r.note : ""}${r.error ? ": " + r.error : ""}${r.repairedRecipe ? " · recipe self-repaired" : ""}`); render(); } catch (e) { m.querySelector("#rErr").textContent = e.message; m.querySelector("#rGo").textContent = "Run"; } };
  });
}

/* ---------- ACCOUNT ---------- */
async function renderAccount() {
  const rows = await api("/owner/outbox");
  head("Account", `${esc(D.owner?.name || "")} · ${esc(D.owner?.email || "")}`);
  const block = (title, inner) => `<div class="section"><div class="sec-head"><h3>${title}</h3></div><div style="display:grid;gap:10px;padding:14px 0">${inner}</div></div>`;
  $("tab-account").innerHTML = `<div class="grid cols2" style="gap:24px 32px">
   <div>
    ${block("Plan", `<p>${D.plan.plan === "free" ? "Free (no billing configured on this server)." : `${esc(D.plan.plan)} · ${esc(D.plan.status)}${D.plan.trialEnds && D.plan.status === "trialing" ? " · trial ends " + D.plan.trialEnds : ""}`}</p>${D.plan.plan !== "free" ? `<div class="actions"><button class="btn sm" onclick="subscribe()">${D.plan.status === "active" ? "Manage subscription" : "Subscribe"}</button></div>` : ""}`)}
    ${block("Password", `<div class="row"><label style="flex:1">Current<input id="pwC" type="password" autocomplete="current-password"></label><label style="flex:1">New (8+)<input id="pwN" type="password" autocomplete="new-password"></label><button class="btn ghost" onclick="api('/auth/change-password',{method:'POST',body:{current:pwC.value,password:pwN.value}}).then(()=>toast('Password changed')).catch(e=>toast(e.message))">Change</button></div>`)}
    ${block("Exports", `<div class="actions"><a class="btn ghost sm" href="/api/owner/export/bookings.csv">Bookings CSV</a><a class="btn ghost sm" href="/api/owner/export/invoices.csv">Rent CSV</a></div><p class="muted small">Daily database backups are written to the server's backup folder (BACKUP_DIR).</p>`)}
    ${block("Privacy documents", `<p class="muted">Guest and tenant notices are shown on their pages in IT/EN/DE. Templates for your DPA, DPIA and records of processing are in the <span class="mono">legal/</span> folder of the installation.</p><div class="actions"><a class="btn ghost sm" href="/legal/privacy-guest.html" target="_blank">Guest notice</a><a class="btn ghost sm" href="/legal/privacy-tenant.html" target="_blank">Tenant notice</a></div>`)}
   </div>
   <div class="section"><div class="sec-head"><h3>Outbox</h3><span class="muted small">${rows.length} message${rows.length === 1 ? "" : "s"}</span></div><p class="muted small" style="padding:12px 0 4px">Every e-mail and SMS the system sends. ${D.features.email ? "" : "Without SMTP configured they are stored here instead of being delivered."}</p>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>To</th><th>Subject</th></tr></thead><tbody>${rows.map(r => `<tr><td class="num muted">${r.created_at.slice(5, 16)}</td><td>${esc(r.to_addr)}</td><td><details><summary style="cursor:pointer">${esc(r.subject || r.channel)} <span class="tag">${esc(r.status)}</span></summary><pre style="white-space:pre-wrap;font-size:12px;font-family:inherit;color:var(--fg2)">${esc(r.body)}</pre></details></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nothing sent yet.</div>`}</div></div>`;
}
async function subscribe() { const r = await api(D.plan.status === "active" ? "/owner/billing/portal" : "/owner/billing/subscribe", { method: "POST" }); if (r.url) location.href = r.url; else toast("Billing portal not available"); }
boot();
