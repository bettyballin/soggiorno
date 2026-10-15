import { Router } from "express";
import { markPaid } from "../integrations/stripe.js";
import { mocks } from "../config.js";
import { db } from "../db.js";

const r = Router();
// Mock checkout, active only while no Stripe key is configured. Simulates the outcome and returns.
r.get("/mock", (req, res) => {
  if (!mocks.stripe && req.query.kind !== "subscription") return res.status(404).send("not available with Stripe configured");
  const { kind, id, back } = req.query;
  if (!id) return res.status(400).send("bad request");
  if (kind === "invoice" || kind === "booking") markPaid(kind, +id, "mock");
  else if (kind === "autopay") db.prepare("UPDATE tenants SET autopay=1, stripe_payment_method='pm_mock', stripe_customer_id='cus_mock' WHERE id=?").run(+id);
  else if (kind === "subscription") db.prepare("UPDATE owners SET plan='pro', plan_status='active' WHERE id=?").run(+id);
  else return res.status(400).send("unknown kind");
  const suffix = kind === "autopay" ? "autopay=1" : kind === "subscription" ? "subscribed=1" : "paid=1";
  res.redirect(back ? decodeURIComponent(back) + (decodeURIComponent(back).includes("?") ? "&" : "?") + suffix : "/");
});
export default r;
