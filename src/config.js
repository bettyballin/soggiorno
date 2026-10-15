import "dotenv/config";

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;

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
};

export const mocks = {
  stripe: !cfg.stripeSecret,
  email: !cfg.smtpUrl,
  ai: !cfg.aiProvider,
  billing: !cfg.stripePriceId,
};
