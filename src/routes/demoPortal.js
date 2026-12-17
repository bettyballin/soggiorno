/**
 * A fake "Comune di Esempio" tourist-tax portal, served at /demo-portal, to try the recorder and
 * the recipe runner without touching a real authority site. Login: demo / demo.
 * It deliberately looks like a typical municipal site: a login, a multi-field declaration, a receipt.
 */
import { Router } from "express";
import express from "express";
import multer from "multer";

const r = Router();
r.use(express.urlencoded({ extended: false }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sessions = new Set();
let protocol = 2026001;

const page = (title, body) => `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${title} · Comune di Esempio</title>
<style>body{font-family:Georgia,serif;background:#f3f1ea;margin:0;color:#222}header{background:#8b1e1e;color:#fff;padding:14px 24px;font-size:1.1rem}
main{max-width:640px;margin:30px auto;background:#fff;padding:24px;border:1px solid #ddd}label{display:block;margin:12px 0 4px;font-weight:bold}
input,select{width:100%;padding:8px;border:1px solid #999;box-sizing:border-box}button{margin-top:18px;padding:10px 18px;background:#8b1e1e;color:#fff;border:0;font-size:1rem;cursor:pointer}
.ok{background:#e6f4e6;border:1px solid #9c9;padding:12px}.err{color:#a00}small{color:#666}</style></head>
<body><header>Comune di Esempio · Sportello Imposta di Soggiorno (portale dimostrativo)</header><main>${body}</main></body></html>`;

r.get("/", (_, res) => res.redirect("/demo-portal/login"));
r.get("/login", (req, res) => res.send(page("Accesso", `<h2>Accesso operatori</h2>${req.query.err ? `<p class="err">Credenziali non valide.</p>` : ""}
<form method="post" action="/demo-portal/login"><label for="username">Nome utente</label><input id="username" name="username" autocomplete="off">
<label for="password">Password</label><input id="password" name="password" type="password"><button type="submit">Accedi</button></form><small>Demo: utente <b>demo</b>, password <b>demo</b></small>`)));
r.post("/login", (req, res) => {
  if (req.body.username !== "demo" || req.body.password !== "demo") return res.redirect("/demo-portal/login?err=1");
  const sid = Math.random().toString(36).slice(2); sessions.add(sid);
  res.cookie("demo_sid", sid, { httpOnly: true, sameSite: "lax" }); res.redirect("/demo-portal/dichiarazione");
});
const authed = (req, res, next) => { const sid = (req.headers.cookie || "").match(/demo_sid=(\w+)/)?.[1]; if (!sessions.has(sid)) return res.redirect("/demo-portal/login"); next(); };
r.get("/dichiarazione", authed, (_, res) => {
  const y = new Date().getFullYear();
  const opts = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`).map(p => `<option value="${p}">${p}</option>`).join("");
  res.send(page("Dichiarazione", `<h2>Dichiarazione mensile imposta di soggiorno</h2>
<form method="post" action="/demo-portal/dichiarazione" enctype="multipart/form-data">
<label for="struttura">Struttura ricettiva</label><input id="struttura" name="struttura" value="Casa Lumière">
<label for="periodo">Periodo di riferimento</label><select id="periodo" name="periodo">${opts}</select>
<label for="arrivi">Numero arrivi</label><input id="arrivi" name="arrivi" type="number">
<label for="pernottamenti">Pernottamenti imponibili</label><input id="pernottamenti" name="pernottamenti" type="number">
<label for="importo">Importo versato (€)</label><input id="importo" name="importo" type="number" step="0.01">
<label for="data_pagamento">Data del versamento</label><input id="data_pagamento" name="data_pagamento" type="date">
<fieldset><legend>Tipo di dichiarazione</legend><label><input type="radio" name="tipo" value="ordinaria" checked> Ordinaria</label> <label><input type="radio" name="tipo" value="integrativa"> Integrativa</label></fieldset>
<label for="ricevuta">Ricevuta di pagamento (PDF, facoltativa)</label><input id="ricevuta" name="ricevuta" type="file">
<label><input type="checkbox" id="conferma" name="conferma" value="1"> Dichiaro che i dati sono veritieri</label>
<button id="invia" type="submit">Invia dichiarazione</button></form>`));
});
r.post("/dichiarazione", authed, upload.single("ricevuta"), (req, res) => {
  const b = Object.fromEntries(Object.entries(req.body).map(([k, v]) => [k, esc(v)])); const n = protocol++;
  res.send(page("Ricevuta", `<div class="ok"><h2>Dichiarazione acquisita</h2><p>Protocollo n. <b>${n}</b> del ${new Date().toLocaleDateString("it-IT")}</p>
<p>Struttura: ${b.struttura} · Periodo: ${b.periodo} · Arrivi: ${b.arrivi} · Pernottamenti: ${b.pernottamenti} · Importo: € ${b.importo} · Versato il ${b.data_pagamento || "–"} · ${b.tipo || ""}${b.conferma ? " · confermata" : ""}${req.file ? ` · Allegato: ${esc(req.file.originalname)}` : ""}</p></div>
<p><a href="/demo-portal/dichiarazione">Nuova dichiarazione</a></p>`));
});
export default r;
