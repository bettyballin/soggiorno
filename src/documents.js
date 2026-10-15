/** Printable HTML documents: rent receipt (quietanza) and formal notice letter (sollecito / messa in mora). */
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const eur = n => (+n || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const itDate = iso => iso ? new Date(iso).toLocaleDateString("it-IT") : "";
const shell = (title, body) => `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:Georgia,serif;max-width:720px;margin:40px auto;padding:0 24px;color:#111;line-height:1.5}h1{font-size:1.4rem}table{border-collapse:collapse;width:100%;margin:16px 0}td,th{border-bottom:1px solid #ccc;padding:8px;text-align:left}td.r,th.r{text-align:right}.small{color:#555;font-size:.9rem}.sig{margin-top:48px}@media print{.noprint{display:none}}</style></head>
<body><p class="noprint"><a href="javascript:window.print()">Stampa / Print</a></p>${body}</body></html>`;

export function receiptHtml(i) {
  return shell(`Quietanza ${i.period}`, `
<h1>Quietanza di pagamento · Rent receipt</h1>
<p>Il sottoscritto <b>${esc(i.owner_name)}</b>, locatore dell'immobile sito in <b>${esc(i.address)}, ${esc(i.city)}</b>, dichiara di aver ricevuto da <b>${esc(i.tenant)}</b></p>
<table><tr><th>Periodo / Period</th><th>Descrizione</th><th class="r">Importo</th></tr>
<tr><td>${esc(i.period)}</td><td>Canone di locazione ${eur(i.rent)} + oneri accessori ${eur(i.utilities)}</td><td class="r">${eur(i.amount)}</td></tr></table>
<p>Pagato il <b>${itDate(i.paid_at)}</b> tramite <b>${esc(i.paid_via || "bonifico")}</b>. Il pagamento è riferito esclusivamente al periodo indicato.</p>
<p class="small">The undersigned landlord confirms receipt of the above amount for the period stated, paid on ${itDate(i.paid_at)} via ${esc(i.paid_via || "bank transfer")}.</p>
<p class="small">Imposta di bollo: se l'importo supera € 77,47, la quietanza è soggetta a imposta di bollo di € 2,00 a carico del conduttore salvo diverso accordo (art. 13 Tariffa DPR 642/1972); non dovuta se il canone è in cedolare secca.</p>
<div class="sig"><p>Data: ${itDate(i.paid_at || new Date().toISOString())}</p><p>Firma del locatore ______________________________</p></div>`);
}

export function noticeLetterHtml(i, lang = "it") {
  const daysLate = Math.max(0, Math.floor((Date.now() - Date.parse(i.due_date)) / 864e5));
  const it = `
<p style="text-align:right">${esc(i.owner_name)}<br>${esc(i.owner_email)}</p>
<p>Spett.le ${esc(i.tenant)}<br>${esc(i.address)}, ${esc(i.city)}</p>
<p><b>Raccomandata A/R – PEC</b><br>Oggetto: <b>sollecito di pagamento e costituzione in mora</b> – canone di locazione ${esc(i.period)}</p>
<p>Con la presente Le comunico che, alla data odierna, risulta ancora insoluto il canone di locazione relativo al mese di <b>${esc(i.period)}</b> per l'immobile sito in ${esc(i.address)}, ${esc(i.city)}, pari a <b>${eur(i.amount)}</b> (canone ${eur(i.rent)} e oneri accessori ${eur(i.utilities)}), scaduto il <b>${itDate(i.due_date)}</b> e quindi in ritardo di ${daysLate} giorni.</p>
<p>La invito pertanto a provvedere al pagamento dell'importo dovuto, oltre agli interessi legali, <b>entro 10 giorni</b> dal ricevimento della presente, con le modalità previste dal contratto oppure online: ${esc(`${process.env.BASE_URL || ""}/t/${i.token}`)}</p>
<p>Decorso inutilmente tale termine, mi vedrò costretto ad agire per la tutela dei miei diritti, ivi compresa la richiesta di convalida di sfratto per morosità ai sensi dell'art. 658 c.p.c. e dell'art. 5 L. 392/1978, con aggravio di spese a Suo carico. La presente vale quale costituzione in mora ai sensi dell'art. 1219 c.c.</p>
<p>Qualora il pagamento fosse già stato effettuato, La prego di considerare la presente priva di effetto e di inviarmene prova.</p>
<div class="sig"><p>${esc(i.city)}, ${itDate(new Date().toISOString())}</p><p>${esc(i.owner_name)}<br>______________________________</p></div>
<p class="small">Modello generato automaticamente: verificare importi, termini e modalità di invio (PEC o raccomandata A/R) prima della spedizione.</p>`;
  const en = `
<p style="text-align:right">${esc(i.owner_name)}<br>${esc(i.owner_email)}</p>
<p>To: ${esc(i.tenant)}<br>${esc(i.address)}, ${esc(i.city)}</p>
<p><b>By registered mail / PEC</b><br>Subject: <b>formal notice of default</b> – rent ${esc(i.period)}</p>
<p>The rent for <b>${esc(i.period)}</b> for the property at ${esc(i.address)}, ${esc(i.city)}, amounting to <b>${eur(i.amount)}</b> (rent ${eur(i.rent)} plus charges ${eur(i.utilities)}), was due on <b>${itDate(i.due_date)}</b> and is ${daysLate} days overdue.</p>
<p>Please pay the outstanding amount plus statutory interest <b>within 10 days</b> of receipt of this letter, by the means agreed in the lease or online: ${esc(`${process.env.BASE_URL || ""}/t/${i.token}`)}</p>
<p>Should this deadline pass without payment, I will take legal action to protect my rights, including eviction proceedings for non-payment under art. 658 of the Italian Code of Civil Procedure and art. 5 of Law 392/1978, with costs charged to you. This letter constitutes formal notice of default under art. 1219 of the Italian Civil Code.</p>
<p>If you have already paid, please disregard this letter and send me proof of payment.</p>
<div class="sig"><p>${esc(i.city)}, ${itDate(new Date().toISOString())}</p><p>${esc(i.owner_name)}<br>______________________________</p></div>
<p class="small">Automatically generated template: check amounts, deadlines and the delivery method (PEC or registered mail) before sending.</p>`;
  return shell(`Sollecito ${i.period}`, lang === "en" ? en : it);
}
