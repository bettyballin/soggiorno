/**
 * GET /cal/<token>.ics — an apartment's calendar as an iCal feed, for the portals to import (src/calendar.js).
 * No login: the portals cannot log in. The token in the address is the secret; a token that does not exist, or that
 * the host has replaced, gets the same plain "not found" as any other wrong address.
 */
import { Router } from "express";
import crypto from "node:crypto";
import { apartmentByFeedToken, feedText } from "../calendar.js";

const r = Router();
r.get("/:file", (req, res) => {
  const m = /^([A-Za-z0-9_-]+)\.ics$/.exec(req.params.file);
  const apt = m ? apartmentByFeedToken(m[1]) : undefined;
  // nothing about the address may be kept or passed on, whether it exists or not
  res.set({ "Cache-Control": "private, no-cache", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
  if (!apt) return res.status(404).type("text/plain").send("Not found\n");
  const body = feedText(apt);
  // "no-cache": a copy may be kept but must be checked before every use, so nobody works from an old calendar; the
  // ETag makes that check cheap (304 while nothing changed). "private": the address is a secret, no shared cache keeps it.
  const etag = `"${crypto.createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  res.set({ ETag: etag, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="calendar.ics"' });
  if ((req.headers["if-none-match"] || "").split(",").map(s => s.trim().replace(/^W\//, "")).includes(etag)) return res.status(304).end();
  res.send(body);
});

export default r;
