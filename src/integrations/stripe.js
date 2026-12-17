import Stripe from "stripe";
import { cfg, mocks } from "../config.js";
import { db, nowIso } from "../db.js";

export const stripe = mocks.stripe ? null : new Stripe(cfg.stripeSecret);
/** Can guests and tenants pay online here? With a Stripe key, or with the pretend checkout of a local installation. */
export const payOnline = !!stripe || cfg.local;
export const PAY_OFF = "online payment is not set up on this installation";

/**
 * One-off Checkout for an invoice (rent) or a booking (tourist tax).
 * Mock mode returns a local URL that marks the item paid immediately.
 */
export async function checkoutUrl({ kind, id, amount, description, email, returnTo }) {
  if (!stripe) return `${cfg.baseUrl}/api/pay/mock?kind=${kind}&id=${id}&back=${encodeURIComponent(returnTo)}`;
  const session = await stripe.checkout.sessions.create({
    mode: "payment", customer_email: email || undefined,
    line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: Math.round(amount * 100), product_data: { name: description } } }],
    metadata: { kind, id: String(id) },
    success_url: `${returnTo}${returnTo.includes("?") ? "&" : "?"}paid=1`, cancel_url: returnTo,
  });
  db.prepare(`UPDATE ${kind === "invoice" ? "invoices" : "bookings"} SET stripe_session_id=? WHERE id=?`).run(session.id, id);
  return session.url;
}

/** Autopay step 1: save a card (Checkout in setup mode). Webhook stores customer + payment method. */
export async function setupAutopayUrl({ tenant, returnTo }) {
  if (!stripe) return `${cfg.baseUrl}/api/pay/mock?kind=autopay&id=${tenant.id}&back=${encodeURIComponent(returnTo)}`;
  const customer = await ensureCustomer("tenant", tenant);
  const session = await stripe.checkout.sessions.create({
    mode: "setup", customer, payment_method_types: ["card", "sepa_debit"],
    metadata: { kind: "autopay", id: String(tenant.id) },
    success_url: `${returnTo}?autopay=1`, cancel_url: returnTo,
  });
  return session.url;
}
/** Autopay step 2: charge a saved payment method off-session. Returns 'paid' | 'requires_action' | 'failed' */
export async function chargeInvoiceOffSession(inv, tenant) {
  if (!stripe) { if (!cfg.local) return "failed"; markPaid("invoice", inv.id, "autopay-mock"); return "paid"; }
  if (!tenant.stripe_customer_id || !tenant.stripe_payment_method) return "failed";
  try {
    const pi = await stripe.paymentIntents.create({
      amount: Math.round(inv.amount * 100), currency: "eur", customer: tenant.stripe_customer_id, payment_method: tenant.stripe_payment_method,
      off_session: true, confirm: true, description: `Rent ${inv.period}`, metadata: { kind: "invoice", id: String(inv.id) },
    });
    if (pi.status === "succeeded") { markPaid("invoice", inv.id, "autopay"); return "paid"; }
    return pi.status === "processing" ? "paid" : "requires_action"; // SEPA debits settle later; webhook confirms
  } catch (e) { console.error("autopay", e.message); return "failed"; }
}

/** Host subscription (Stripe Billing) with a trial. */
export async function subscribeUrl({ owner, returnTo }) {
  if (!stripe || !cfg.stripePriceId) return `${cfg.baseUrl}/api/pay/mock?kind=subscription&id=${owner.id}&back=${encodeURIComponent(returnTo)}`;
  const customer = await ensureCustomer("owner", owner);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription", customer, line_items: [{ price: cfg.stripePriceId, quantity: 1 }],
    metadata: { kind: "subscription", id: String(owner.id) },
    success_url: `${returnTo}?subscribed=1`, cancel_url: returnTo,
  });
  return session.url;
}
export async function billingPortalUrl(owner, returnTo) {
  if (!stripe || !owner.stripe_customer_id) return null;
  return (await stripe.billingPortal.sessions.create({ customer: owner.stripe_customer_id, return_url: returnTo })).url;
}
async function ensureCustomer(kind, row) {
  if (row.stripe_customer_id) return row.stripe_customer_id;
  const c = await stripe.customers.create({ email: row.email || undefined, name: row.name, metadata: { kind, id: String(row.id) } });
  db.prepare(`UPDATE ${kind === "owner" ? "owners" : "tenants"} SET stripe_customer_id=? WHERE id=?`).run(c.id, row.id);
  return c.id;
}

export function markPaid(kind, id, via = "stripe") {
  if (kind === "invoice") db.prepare("UPDATE invoices SET status='paid', paid_at=?, paid_via=? WHERE id=?").run(nowIso(), via, id);
  else db.prepare("UPDATE bookings SET tax_paid=1, tax_paid_at=? WHERE id=?").run(nowIso(), id);
}

/** POST /api/stripe/webhook (raw body). */
export async function webhookHandler(req, res) {
  if (!stripe) return res.status(400).send("stripe not configured");
  let ev;
  try { ev = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], cfg.stripeWebhookSecret); }
  catch (e) { return res.status(400).send(`Webhook error: ${e.message}`); }
  const o = ev.data.object, meta = o.metadata || {};
  try {
    if (ev.type === "checkout.session.completed") {
      if (meta.kind === "invoice" || meta.kind === "booking") markPaid(meta.kind, +meta.id, "stripe");
      if (meta.kind === "autopay") {
        const si = await stripe.setupIntents.retrieve(o.setup_intent);
        db.prepare("UPDATE tenants SET stripe_customer_id=?, stripe_payment_method=?, autopay=1 WHERE id=?").run(o.customer, si.payment_method, +meta.id);
      }
      if (meta.kind === "subscription") db.prepare("UPDATE owners SET stripe_customer_id=?, plan='pro', plan_status='active' WHERE id=?").run(o.customer, +meta.id);
    }
    if (ev.type === "payment_intent.succeeded" && meta.kind === "invoice") markPaid("invoice", +meta.id, "autopay");
    if (ev.type === "payment_intent.payment_failed" && meta.kind === "invoice") db.prepare("UPDATE invoices SET autopay_attempted_at=? WHERE id=?").run(nowIso(), +meta.id);
    if (ev.type === "customer.subscription.updated" || ev.type === "customer.subscription.deleted") {
      const status = ev.type.endsWith("deleted") ? "canceled" : o.status; // active, past_due, canceled, unpaid, trialing
      db.prepare("UPDATE owners SET plan_status=?, plan=? WHERE stripe_customer_id=?").run(status, status === "active" || status === "trialing" ? "pro" : "lapsed", o.customer);
    }
  } catch (e) { console.error("webhook", e); }
  res.json({ received: true });
}
