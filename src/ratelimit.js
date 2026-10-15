/** Tiny in-memory per-IP rate limiter. Good enough for one container; swap for a proxy-level limiter at scale. */
export function rateLimit({ windowMs = 60e3, max = 60 } = {}) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const key = req.ip; const now = Date.now();
    let h = hits.get(key); if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    if (++h.n > max) { res.setHeader("Retry-After", Math.ceil((h.reset - now) / 1000)); return res.status(429).json({ error: "too many requests, slow down" }); }
    next();
  };
}
