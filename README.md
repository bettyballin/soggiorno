# Soggiorno

Rental compliance and payments for Italy in one small Node app (Node 22.13+ / 24+, nothing to compile):

- **Short-term**: per-booking guest check-in link in IT/EN/DE, ID photo reading (free in-browser OCR, or AI), live-video identity check (free Jitsi room), tourist-tax rules per comune, Stripe tax collection, police filing through the Alloggiati Web service with official code tables, comune and ISTAT declarations through recorded or AI-drafted browser recipes that stop for your review.
- **Long-term**: tenants with their own portal, monthly invoices, Stripe payments and autopay (card or SEPA), automatic overdue reminders with a prepared formal notice, receipts, deposit ledger, document collection with accept/reject.
- **Automation**: Airbnb/Booking calendar import, guest nudges, 24-hour deadline alerts, automatic police filing when everything is ready, autopay charges, monthly declaration drafts, daily backups.
- **Owner dashboard** with a Today view of everything that needs a decision, stats, filing log, outbox, exports, host subscriptions (Stripe Billing) and password reset.

## Run it

```bash
cp .env.example .env            # set APP_SECRET; everything else is optional
npm install
npm start                       # http://localhost:3000 — login demo@soggiorno.test / demo1234
npm test                        # unit tests
```

Production on any EU VPS with automatic HTTPS (Caddy + Let's Encrypt):

```bash
cp .env.example .env && nano .env      # DOMAIN=app.yourdomain.it, APP_SECRET=<long random>, SMTP_URL, STRIPE_*
docker compose up -d --build           # add APP_TARGET=browser in .env to include the browser for recipes
```

Without API keys every integration runs as a **mock that logs instead of sending**: Stripe payments complete through a local mock page, e-mails land in Account → Outbox, Alloggiati filings are prepared but not sent, AI features are hidden. Add keys to `.env` one by one.

## Who logs in where

| Role | How they get in |
| --- | --- |
| Owner / host | `/` with e-mail + password; registration gives a `TRIAL_DAYS` trial when Stripe Billing is configured; "Forgot password" works by e-mail |
| Short-term guest | No account. Each booking has a private link `/g/<token>`, e-mailed on creation and re-sent automatically 3 days and 1 day before arrival and on arrival day while IDs are missing. Imported bookings have no e-mail: send the link through the platform chat (Open booking → Send link…) |
| Tenant | Private link `/t/<token>`; can set a password there and then also sign in at `/tenant-login` |

## What runs automatically

| When | Job |
| --- | --- |
| Hourly | Import iCal calendars · nudge guests with missing IDs · alert the host about unfiled arrivals (at arrival and with 6 h left) · file with the police when a booking is complete, verified and code-resolved (switch on the Today tab) · charge autopay tenants 3 days before the due date |
| Daily (`REMINDER_CRON`) | Create the month's rent invoices · mark overdue · send reminder steps · delete ID scans past `ID_RETENTION_DAYS` · database backup to `BACKUP_DIR` |
| 3rd of the month | Draft comune and ISTAT declarations for the previous month for apartments with "automatic drafts" on; they wait in Today → Approve & submit |

`npm run jobs -- hourly|daily` runs them by hand; "Run hourly jobs now" on the Today tab does the same.

## Going live, step by step

| Integration | What to do | Cost |
| --- | --- | --- |
| HTTPS | Point a domain at the server, set `DOMAIN`, `docker compose up` | domain only |
| E-mail | `SMTP_URL` for Brevo (free tier 300/day), Resend, Mailgun EU or any SMTP | free–€10/mo |
| Stripe | Test keys → `STRIPE_SECRET_KEY`; webhook `BASE_URL/api/stripe/webhook` for `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `customer.subscription.*` → `STRIPE_WEBHOOK_SECRET`. For host subscriptions create a recurring price and set `STRIPE_PRICE_ID` | per transaction |
| Alloggiati Web | Portals → + Portal → Alloggiati: username, password, WS-key from the Questura. Then **Sync code tables** (downloads comuni, stati, document types). Filings call `GenerateToken` + `Test`; set `ALLOGGIATI_LIVE=true` only after the Questura confirms the test. The 168-character schedina layout and table names follow the WS manual; verify against the version your Questura provides (`src/integrations/alloggiati.js`, `allogCodes.js`) | free |
| AI | Local Ollama is the default (see below): free, no document leaves the server. Hosted alternatives: `AI_PROVIDER=anthropic|gemini|openai` + `AI_API_KEY`; `openai` also covers Mistral via `AI_BASE_URL=https://api.mistral.ai/v1` | €0 local; ~€0.002 per ID hosted |
| Browser for recipes | `npm i playwright && npx playwright install chromium` (or `APP_TARGET=browser` in Docker). Without it recipes dry-run | free |
| SMS | stub in `src/integrations/email.js`; plug in Brevo/Twilio when wanted | per SMS |

## Optional AI: hosted (fast) or local Ollama (free, slow on CPUs)

An AI is not required: IDs are read from the machine-readable zone locally. An AI adds three things — reading the printed side of a document when the guest photographs the wrong side, repairing a portal recipe whose selectors changed, and drafting a recipe for a new portal.

**Hosted (recommended when you want the AI):** 2–5 s per photo, a fraction of a cent each. Mistral (Paris, EU hosting, DPA available) is the OpenAI-compatible option already wired in: `AI_PROVIDER=openai AI_BASE_URL=https://api.mistral.ai/v1 AI_MODEL=mistral-small-latest AI_API_KEY=…`; Gemini (`AI_PROVIDER=gemini`) and Anthropic (`AI_PROVIDER=anthropic`) work the same way. The provider becomes a sub-processor: sign its DPA and list it in `legal/subprocessors.md`.

**Local Ollama:** a vision model on your own machine; nothing leaves the server, but without a GPU a photo takes about a minute, which is too slow for a guest waiting on a phone — fine on a GPU server or for recipe work.

**On your Mac (development):**

```bash
brew install ollama          # or download from ollama.com
ollama pull qwen3-vl:8b      # ~6 GB download, once
npm run ai:check             # reachable? model present? vision? answers JSON?
npm start
```
Ollama runs as a background service after `brew install`; if `ai:check` says it is not reachable, run `ollama serve` in a terminal.

**On the server (Docker):** set `AI_BASE_URL=http://ollama:11434/v1` in `.env` and start with the `ai` profile:

```bash
docker compose --profile ai up -d --build     # pulls AI_MODEL on first start
```

**Sizing and models.** `qwen3-vl:8b` (default) needs about 6 GB of RAM and reads documents very well; on a CPU-only VPS an ID photo takes roughly 20–90 seconds, which is fine because the guest only waits once and the host never waits. `qwen3-vl:2b` fits in 2–3 GB with lower accuracy; `gemma3:4b` is a middle ground. A VPS with 8 GB RAM (Hetzner CX32/CPX31 class, ~€10–15/month) runs the app plus the 8B model. With a GPU it is near-instant. Change the model with `AI_MODEL` and re-run `npm run ai:check`.

**How an ID photo is read.** The phone shrinks the photo to 2 000 px and uploads it. The server first reads the **machine-readable zone** (the two or three lines with `<<<` on the back of ID cards and on the passport data page) with a local OCR engine (tesseract.js with an OCR-B model, pure JavaScript, no binary, nothing leaves the server): 1–4 s on a laptop CPU. Name, document number, birth date, sex, nationality and expiry come out of those lines, each protected by check digits, and known number layouts (Italian CIE, Austrian ID card, several passports) resolve look-alikes such as 0/O/D. Only when no MRZ is found does the optional AI read the printed side — whatever key names or date formats the model answers with are normalised, and a verified MRZ in its answer overrides the printed text. If both fail the guest sees a clear notice (photograph the back of the card / the passport data page) with a *Try another photo* button; the form is never silently left empty.

**Fallbacks.** If the AI is not reachable, the dashboard says so, IDs are still read from the machine-readable zone, and recipes fail with their original error instead of repairing. With `AI_PROVIDER=` (empty, the default) there is no AI at all.

## Portal set-up (comune tourist tax, regional ISTAT)

Hosts never see recipe JSON. Portals → + Portal → pick a **known portal** (Milano SoggiorniAmo, Genova TouristTax, Rapallo, Santa Margherita, La Spezia / Monterosso / Porto Venere on Spezia Risorse, Finale Ligure, PayTourist comuni, the regional ISTAT portals — `recipes/portals-it.json`, with deadlines, rates, login method and the source to verify) or paste any URL, add the login → **Set up the form**. The portal opens in a browser on the server and the host sees a screenshot with every field and button numbered. For each one that matters they choose what goes in:

- text, number and date fields: a value from the booking data (month in five formats, first/last day of the month, tourist tax with point or comma, taxable nights, arrivals, presences, apartment name, address, CIN/CIR, host name…) or a fixed text;
- drop-downs: a booking value or a fixed option; checkboxes and radio buttons: tick / select;
- **file uploads**: the ISTAT CSV or the guest list of the month (generated), the ID scans of the month's guests, the payment receipt recorded under *Record tax payment*, or a fixed file uploaded during set-up;
- buttons: click, or **SUBMIT** — the one that files the declaration; it is never pressed during set-up and every monthly run stops in front of it for approval.

**Next** fills the page for real (last month's numbers, stored login, sample files where none exist yet) and shows the next page; **Back** replays the recorded steps up to the previous page so a choice can be corrected; **Exit** stores what exists so far and closes. With an AI configured every page comes pre-filled with its best guess, the host corrects it or types feedback ("the period wants MM/YYYY") and asks again, or presses **Let the AI fill in all pages** and only reviews the result. The portal list shows the result in words ("Periodo ← Month as YYYY-MM · Ricevuta ⇐ Payment receipt · review · click Invia").

**SPID portals** (Lombardia's Ross1000, several sportelli telematici): an automated browser cannot pass SPID on its own, so for those the app prepares the figures (Short-term → apartment → ISTAT CSV) and the host enters them by hand until the region offers machine credentials.

For developers there is also the recorder: `npm run record -- https://portal/login recipes/name.json` (Playwright codegen; type placeholders such as `{{user}}`, `{{period}}` instead of values) and plain JSON as in `recipes/demo-portal.json`; `{{file:…}}` tokens name the uploads.

Assign the portal to an apartment (Edit apartment → Monthly declarations). Runs are **supervised** by default: they stop before submit with a screenshot in Today → "Approve & submit" sends it. A run that needs a receipt which has not been recorded stops with a clear error instead of filing without it. When a selector breaks and an AI is on, the runner repairs it and saves the fixed recipe; without AI the run fails with a clear error and the host sets the form up again. Try everything on the built-in demo portal: `/demo-portal` (demo / demo), already connected and assigned — its form has a drop-down, number and date fields, radio buttons, a checkbox and a file upload.

## Tourist-tax rules

Per apartment: rate per guest-night, exemption under age, maximum taxed nights, one high-season rate, and a list of exemption reasons the guest can pick (resident, disabled, carer, student, worker, patient). The guest page shows the computed amount per person; the comune recipe receives the month's totals.

## Data protection

`legal/` holds templates: art. 28 DPA, sub-processor list, records of processing, DPIA outline, retention schedule, host terms. Guest and tenant privacy notices (IT/EN/DE) are served at `/legal/privacy-guest.html` and `/legal/privacy-tenant.html` and linked from their pages. Technical measures: TLS via Caddy, AES-256-GCM for portal credentials, bcrypt passwords, per-link tokens, rate limiting, security headers, daily backups, automatic deletion of ID scans, video calls not recorded, AI used only on the document image and on test data.

## Look and feel

One stylesheet (`public/app.css`) in the "quiet SaaS" direction: Manrope, white surfaces, hairline borders, one navy accent, status shown as a dot plus text. The host app has a left sidebar; guest and tenant pages are a single phone-first column. Each apartment can carry a photo (detail page → *Add photo*; shrunk in the browser, stored under `uploads/photos/` with a random name, shown on the host's lists and on the guest and tenant pages). The demo apartments ship with example photos from `public/img/`; the login page uses `public/img/portal.jpg` fading into white — replace these files with your own.

## Layout

```
src/server.js              Express app, cron, security headers
src/db.js                  schema + versioned migrations, encryption, helpers
src/tax.js                 tourist-tax rules engine
src/istat.js               ISTAT monthly summary + CSV
src/filing.js              police filing (readiness, schedine, Test/Send) and recipe filings
src/documents.js           receipt and formal-notice HTML
src/routes/                auth, owner, guest, tenant, pay, demoPortal
src/integrations/          stripe, email, alloggiati, allogCodes, ocr (MRZ), ai, recipes, builder (visual set-up), recordConvert, ical
src/jobs/                  scheduler (hourly/daily/monthly, backups), reminders
public/                    owner app, guest/tenant pages (i18n.js), legal notices, img/ (example photos)
recipes/ bin/ legal/ test/
```
