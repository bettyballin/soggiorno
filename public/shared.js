/* tiny helpers shared by all pages */
window.api = async (path, opts = {}) => {
  const o = { headers: {}, credentials: "same-origin", ...opts };
  if (o.body && !(o.body instanceof FormData)) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(o.body); }
  const r = await fetch("/api" + path, o);
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text();
  if (!r.ok) { const e = new Error(data.error || r.statusText); e.data = data; throw e; }
  return data;
};
window.eur = n => (+n || 0).toLocaleString("en-IE", { style: "currency", currency: "EUR" });
window.esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let tt; window.toast = m => { let t = document.getElementById("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); } t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3200); };
/**
 * A dialog over the page. Callers close it with m.remove(). For keyboard and screen reader it is a real dialog:
 * named by its heading, focus moves into it and stays there (Tab wraps), Escape closes the topmost one, and the
 * focus goes back to where it was when the dialog is gone.
 */
let modalCount = 0, modalOpener = null;
window.modal = (html, onMount) => {
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="card" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  // a dialog opened from a dialog that has just closed (request → booking form) returns to where the first one came from
  const at = document.activeElement, opener = at && at !== document.body ? at : modalOpener; modalOpener = opener;
  const card = m.firstElementChild, title = card.querySelector("h3");
  if (title) { title.id ||= "modal-title-" + ++modalCount; card.setAttribute("aria-labelledby", title.id); }
  card.style.outline = "none";
  const stops = () => [...card.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(el => el.getClientRects().length);
  m.addEventListener("click", e => { if (e.target === m) m.remove(); });
  m.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.stopPropagation(); m.remove(); return; }
    if (e.key !== "Tab") return;
    const list = stops(), first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (!first) { e.preventDefault(); return; }
    if (e.shiftKey && (at === first || at === card)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  });
  document.body.appendChild(m); onMount && onMount(m);
  if (!card.contains(document.activeElement)) card.focus(); // the dialog itself, not a field: no keyboard pops up on a phone, nothing is triggered by a stray Enter
  const gone = new MutationObserver(() => {
    if (m.isConnected) return;
    gone.disconnect();
    if (opener && opener.isConnected && !document.querySelector(".modal") && (document.activeElement === document.body || !document.activeElement)) opener.focus();
  });
  gone.observe(document.body, { childList: true });
  return m;
};
window.lightHtml = l => `<span class="dot ${l}" title="${l === "g" ? "Paid" : l === "y" ? "Due" : l === "r" ? "Overdue" : "No tenant"}"></span>`;
/** Re-encode a photo as a JPEG no larger than `max` px on its long side (phones produce 4000 px originals). */
window.toJpeg = (file, max = 1600, q = 0.86) => new Promise(res => {
  if (!file.type.startsWith("image/")) return res(file);
  const img = new Image();
  img.onload = () => { const s = Math.min(1, max / Math.max(img.width, img.height)); if (s === 1 && file.type === "image/jpeg") return res(file); const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); c.toBlob(b => res(b ? new File([b], (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }) : file), "image/jpeg", q); };
  img.onerror = () => res(file); img.src = URL.createObjectURL(file);
});
window.pill = (cls, txt) => `<span class="pill ${cls}"><i></i>${esc(txt)}</span>`;
window.statusPill = s => ({ paid: pill("good", "Paid"), overdue: pill("bad", "Overdue"), open: pill("warn", "Due"), filed: pill("good", "Filed"), sent: pill("good", "Sent"), tested: pill("good", "Tested"), confirmed: pill("", "Confirmed"), prepared: pill("warn", "Prepared"), "awaiting-review": pill("warn", "Review"), "dry-run": pill("", "Dry run"), error: pill("bad", "Error"), queued: pill("", "Queued") }[s] || pill("", s));
