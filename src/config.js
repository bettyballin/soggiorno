import "dotenv/config";

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;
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
  idRetentionDays: +env("ID_RETENTION_DAYS", 3),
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
  backupKeepDays: +env("BACKUP_KEEP_DAYS", 14),
  // Video identification: Jitsi Meet is free and needs no account; any https base works
  videoBase: env("VIDEO_BASE_URL", "https://meet.jit.si"),
  // Time zone used for deadlines and due dates
  tz: env("TZ", "Europe/Rome"),
  // Town start page: are booking requests to the sample apartments of the demo account stored? They land in an account
  // whose password is public, so the default is yes only on a local installation. DEMO_REQUESTS=true|false overrides it.
  demoRequests: env("DEMO_REQUESTS", ""),
  // Town start page: which host accounts may show apartments there. Empty = every host (registration is open, so on
  // a public installation name the accounts): LISTING_HOSTS=anna@example.org,marco@example.org
  listingHosts: env("LISTING_HOSTS", "").split(/[\s,;]+/).map(canonicalEmail).filter(Boolean),
};
cfg.demoRequests = cfg.demoRequests ? cfg.demoRequests === "true" : /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(cfg.baseUrl);

export const mocks = {
  stripe: !cfg.stripeSecret,
  email: !cfg.smtpUrl,
  ai: !cfg.aiProvider,
  billing: !cfg.stripePriceId,
};
