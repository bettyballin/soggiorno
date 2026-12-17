import { Router } from "express";
import { markPaid } from "../integrations/stripe.js";
import { cfg, mocks } from "../config.js";
import { db } from "../db.js";

const r = Router();
// Mock checkout, active only while no Stripe key is configured. Simulates the outcome and returns.
// It marks things paid without a payment and needs no login, so it exists on a local installation only (cfg.local).
r.get("/mock", (req, res) => {
  if (!cfg.local) return res.status(404).send("not available on this installation");
  if (!mocks.stripe && req.query.kind !== "subscription") return res.status(404).send("not available with Stripe configured");
  const { kind, id } = req.query;
  // back to a page of this site, nowhere else
  const home = cfg.baseUrl.replace(/\/+$/, ""), asked = typeof req.query.back === "string" ? req.query.back : "";
  const back = asked === home || asked.startsWith(home + "/") ? asked : "";
  if (!id) return res.status(400).send("bad request");
  if (kind === "invoice" || kind === "booking") markPaid(kind, +id, "mock");
  else if (kind === "autopay") db.prepare("UPDATE tenants SET autopay=1, stripe_payment_method='pm_mock', stripe_customer_id='cus_mock' WHERE id=?").run(+id);
  else if (kind === "subscription") db.prepare("UPDATE owners SET plan='pro', plan_status='active' WHERE id=?").run(+id);
  else return res.status(400).send("unknown kind");
  const suffix = kind === "autopay" ? "autopay=1" : kind === "subscription" ? "subscribed=1" : "paid=1";
  res.redirect(back ? back + (back.includes("?") ? "&" : "?") + suffix : "/");
});
export default r;
