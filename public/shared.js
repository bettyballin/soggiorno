/* tiny helpers shared by all pages */
window.api = async (path, opts = {}) => {
  const o = { headers: {}, credentials: "same-origin", ...opts };
  if (o.body && !(o.body instanceof FormData)) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(o.body); }
  const r = await fetch("/api" + path, o);
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
};
window.eur = n => (+n || 0).toLocaleString("en-IE", { style: "currency", currency: "EUR" });
window.esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let tt; window.toast = m => { let t = document.getElementById("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); } t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3200); };
window.modal = (html, onMount) => {
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="card">${html}</div>`;
  m.addEventListener("click", e => { if (e.target === m) m.remove(); });
  document.body.appendChild(m); onMount && onMount(m); return m;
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
