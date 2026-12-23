import "dotenv/config";

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;
/** A number of days; anything else ("7 days") is reported and the default used, instead of a date that cannot be calculated later. */
const days = (k, d) => { const n = Number(env(k, d)); if (n >= 0 && n <= 3650) return n; console.warn(`${k} is not a number of days, using ${d}`); return d; };
/**
 * The one spelling of an e-mail address that host accounts are stored with and LISTING_HOSTS is compared in: Unicode
 * NFKC (look-alike letters such as the Kelvin sign become plain ones), no blanks around it, lower case.
 */
export const canonicalEmail = s => String(s ?? "").normalize("NFKC").trim().toLowerCase();

export const cfg = {
  port: +env("PORT", 3000),
  baseUrl: env("BASE_URL", "http://localhost:3000"),
  appSecret: env("APP_SECRET", "change-me-in-production-please"),
  dbPath: env("DB_PATH", "./data/soggiorno.db"),
  uploadDir: env("UPLOAD_DIR", "./uploads"),
  // Stripe
  stripeSecret: env("STRIPE_SECRET_KEY", ""),
  stripeWebhookSecret: env("STRIPE_WEBHOOK_SECRET", ""),
  // E-mail (SMTP URL, e.g. smtps://user:pass@smtp.eu.mailgun.org:465). Empty = mock to outbox table + console
  smtpUrl: env("SMTP_URL", ""),
  mailFrom: env("MAIL_FROM", "Soggiorno <noreply@example.com>"),
  // Alloggiati Web (Polizia di Stato) web service
  alloggiatiUrl: env("ALLOGGIATI_URL", "https://alloggiatiweb.poliziadistato.it/service/service.asmx"),
  alloggiatiLive: env("ALLOGGIATI_LIVE", "false") === "true", // false = call Test() only, never Send()
  // Reminder job (cron, server timezone)
  reminderCron: env("REMINDER_CRON", "0 9 * * *"),
  // ID scans: delete this many days after check-in filing is done
  idRetentionDays: days("ID_RETENTION_DAYS", 3),
  // Check-in links stop working this many days after departure (src/checkin.js)
  guestLinkDays: days("GUEST_LINK_DAYS", 7),
  // AI (optional): anthropic | gemini | openai (openai = any OpenAI-compatible endpoint, incl. Ollama)
  aiProvider: env("AI_PROVIDER", ""),
  aiApiKey: env("AI_API_KEY", ""),
  aiModel: env("AI_MODEL", ""),
  aiBaseUrl: env("AI_BASE_URL", ""),
  aiTimeoutMs: +env("AI_TIMEOUT_MS", 240000), // local CPU inference can take a minute or two per image
  // Host subscription (Stripe Billing). Empty = no paywall, everyone is on a free plan
  stripePriceId: env("STRIPE_PRICE_ID", ""),
  trialDays: +env("TRIAL_DAYS", 30),
  // Admin notifications (errors, daily digest)
  adminEmail: env("ADMIN_EMAIL", ""),
  // Backups: directory + days to keep
  backupDir: env("BACKUP_DIR", "./data/backups"),
  backupKeepDays: days("BACKUP_KEEP_DAYS", 14),
  // Video identification: Jitsi Meet is free and needs no account; any https base works
  videoBase: env("VIDEO_BASE_URL", "https://meet.jit.si"),
  // Time zone used for deadlines and due dates
  tz: env("TZ", "Europe/Rome"),
  // Town start page: are booking requests to the sample apartments of the demo account stored? They land in an account
  // whose password is public, so the default is yes only on a local installation. DEMO_REQUESTS=true|false overrides it.
  demoRequests: env("DEMO_REQUESTS", ""),
  // The demo account (seed.js) has a password that everybody knows. May it log in? Like the requests above, the default
  // is yes only on a local installation; DEMO_LOGIN=true|false overrides it. Where it is off, the account and its
  // sample apartments stay as they are and nobody gets into it (routes/auth.js).
  demoLogin: env("DEMO_LOGIN", ""),
  // May visitors create host accounts? REGISTRATION=closed on an installation for hosts who already have theirs: every
  // host can make the app send e-mail (reminders, check-in links), so open registration on a public address with SMTP
  // set lets strangers send mail through it.
  registration: !/^(closed|false|off|no|0)$/i.test(env("REGISTRATION", "open")),
  // Town start page: which host accounts may show apartments there. Empty = every host (registration is open, so on
  // a public installation name the accounts): LISTING_HOSTS=anna@example.org,marco@example.org
  listingHosts: env("LISTING_HOSTS", "").split(/[\s,;]+/).map(canonicalEmail).filter(Boolean),
};
/** A local installation: BASE_URL is this computer. Everything else can be reached by people who know the demo password. */
const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(cfg.baseUrl);
cfg.demoRequests = cfg.demoRequests ? cfg.demoRequests === "true" : local;
cfg.demoLogin = cfg.demoLogin ? cfg.demoLogin === "true" : local;
// What only makes sense on one's own computer is tied to this: the pretend checkout that marks things paid without
// a payment (routes/pay.js) and the practice portal (routes/demoPortal.js).
cfg.local = local;
/** Is APP_SECRET missing or one of the values printed in this repository? Then anybody can sign a login cookie. */
cfg.publicSecret = ["change-me-in-production-please", "change-me-to-a-long-random-string"].includes(cfg.appSecret);

export const mocks = {
  stripe: !cfg.stripeSecret,
  email: !cfg.smtpUrl,
  ai: !cfg.aiProvider,
  billing: !cfg.stripePriceId,
};
