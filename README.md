# Soggiorno

Rental compliance and payments for Italy in one small Node app (Node 22.13+ / 24+, nothing to compile):

- **Short-term**: per-booking guest check-in link in IT/EN/DE, ID photo reading (free in-browser OCR, or AI), live-video identity check (free Jitsi room), tourist-tax rules per comune, Stripe tax collection, police filing through the Alloggiati Web service with official code tables, comune and ISTAT declarations through recorded or AI-drafted browser recipes that stop for your review.
- **Long-term**: tenants with their own portal, monthly invoices, Stripe payments and autopay (card or SEPA), automatic overdue reminders with a prepared formal notice, receipts, deposit ledger, document collection with accept/reject.
- **Automation**: Airbnb/Booking calendar import, guest nudges, deadline alerts for the police report (24 hours after arrival, six for stays of up to 24 hours), automatic police filing when everything is ready, autopay charges, monthly declaration drafts, daily backups.
- **Town start page (Levanto)**: a public page at `/` in IT/EN/DE/FR that explains why to choose Levanto, shows a handful of apartments that hosts switch on, and has a section for guests and one for hosts. Guests send booking requests; hosts answer them from the Today view.
- **Owner dashboard** with a Today view of everything that needs a decision, stats, filing log, outbox, exports, host subscriptions (Stripe Billing) and password reset.

## Run it

```bash
cp .env.example .env            # set APP_SECRET; everything else is optional
npm install
npm start                       # http://localhost:3000 is the Levanto start page; host app at /host — login demo@soggiorno.test / demo1234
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
| Visitor | `/`, the Levanto start page. No account: choose an apartment and send a booking request |
| Owner / host | `/host` with e-mail + password; registration gives a `TRIAL_DAYS` trial when Stripe Billing is configured; "Forgot password" works by e-mail |
| Short-term guest | No account. Each booking has a private link `/g/<token>`, e-mailed on creation and re-sent automatically 3 days and 1 day before arrival and on arrival day while IDs are missing. Imported bookings have no e-mail: send the link through the platform chat (Open booking → Send link…) |
| Tenant | Private link `/t/<token>`; can set a password there and then also sign in at `/tenant-login` |

## The Levanto start page

`/` is a public page about one town: why Levanto, the apartments, how it works for guests, what the app does for hosts. `?lang=it|en|de|fr` picks the language, `/#apt-<id>` opens one apartment. The choice is remembered in the browser (local storage, shared with the other pages, and a cookie `sg_lang` for one year so that the server can send the right language at once; the guest privacy notice says so). The server sends the page already in the visitor's language (`?lang=`, else the remembered choice, else the browser's language, else English), works without scripts for everything except the apartment list, and sends a strict content-security policy for this page (no inline scripts or styles) and adds the canonical address, the `hreflang` links and the link-preview tags from `BASE_URL` (`src/startPage.js`), so set `BASE_URL` to the public address.

- **Name and logo.** The page is called **6venti**: *sei venti*, six winds (and *venti* is also twenty, hence 6-20). The logo is a wind rose of six points with a 6 at its centre, lit from the east: the *levante* side, which gave Levanto its name. It is the symbol `i-logo` in `public/levanto.html` (header and footer, beside the name and "Levanto · Cinque Terre"); the browser tab shows a simpler version without the points, which only blur at 16 px (the `rel="icon"` link), and `public/img/levanto/6venti.svg` is the logo as a file. The name stands in the header and footer, in `og:site_name` and in the title of each language (`title` in `public/levanto-i18n.js`).
- **Which apartments appear.** A short-term apartment whose city is Levanto and which has a CIN appears when its host ticks *Show this apartment on the public Levanto page* (Edit apartment). Without a CIN the form refuses the tick: every advert has to state the code. Registration is open, so on a public installation name the host accounts that may appear: `LISTING_HOSTS=anna@example.org,marco@example.org` (empty = every host; the demo account and its samples are then left out unless you name it). An account counts in the spelling registration stores (no blanks, lower case); an account that an older version stored with another spelling ("Anna@…") does not count as the named host. Ticking the box for an apartment that still has the app's general tourist-tax rule fills in Levanto's rule (`TOWN_TAX` in `src/listing.js`) for the host to check, because the page shows the rule to visitors. The same form holds the public details: area, beds, rooms, size, walking minutes to the beach and the station, a price "from", features and a description per language. Name, photo, check-in times, CIN/CITRA and the tourist-tax rule come from the apartment itself. The street address, access notes and calendar links are never sent to the page (`publicApartment()` in `src/listing.js` is the only thing that leaves the server).
- **Booking requests.** The form on the page stores a request and e-mails it to the host, with the guest as reply-to. It shows under Today → Booking requests: *Accept* opens the booking form filled in with the guest's data, and saving it creates the booking and closes the request; *Decline* removes it from the list. A request can be accepted once; a second attempt (another tab, a double click) gets "already answered". Nothing is booked or paid on the page. Limits against floods: 8 tries per visitor in 10 minutes, 12 stored requests per visitor and day, 40 open requests per apartment and day, a hidden field for bots; the page tells the visitor which limit was hit. The limits count per visitor address, and the app trusts exactly one proxy in front of it (`trust proxy` is 1 in `src/server.js`, which fits the Docker set-up with Caddy, or a tunnel): do not expose the Node port directly, because without a proxy a visitor can fake the address in a header and slip past the per-visitor limits. A stored request is deleted 90 days after the requested stay, or 90 days after the host declined it if that is earlier. The e-mail to the host carries the visitor's details; the copy in Account → Outbox does not, each host sees only their own outbox, and outbox rows are deleted after 12 months.
- **Sample apartments.** The demo account comes with the hosts' own six apartments in the centre of Levanto (`src/levantoDemo.js`): names and photos from their current website, people, size, beds, the price "from", amenities and check-in times from their current booking pages (December 2026), and short descriptions of those facts in four languages. The CIN (…DEMO…), the address and the notes for arriving guests are placeholders until the hosts enter theirs, and the walking minutes to the beach and the station are left empty, because neither source gives them per apartment. The page marks these listings "Preview". A database that already has the demo account receives them once at the next start; one that still holds the five invented samples of earlier versions gets them turned into these once (each under its old name and CIN, so its bookings stay; one the host renamed or deleted is left as it is). Delete them under Short-term and they stay deleted. Requests to the sample apartments are passed on only where that makes sense: by default when `BASE_URL` is a local address, otherwise never, because they would land in the demo account whose password is public (`DEMO_REQUESTS=true|false` overrides the default). Where they are off, the page shows the samples with a note instead of the request form. **Before the page goes public:** delete the demo account or change its password, and remove the pre-filled login from `public/index.html`.
- **Texts and facts.** All texts are in `public/levanto-i18n.js`; the English ones are also written into `public/levanto.html` as fallback, and `npm test` checks that the two agree, that every language has every text and that figures match. Travel times, seasons and rules were checked in December 2026 (train times against the timetable in force since 13 December 2026) and are dated on the page. Check after every timetable change in mid-December and once a year: train times and works on the line; the tourist-tax rate (so far decided by the Giunta in November: €1.50 per person and night confirmed for 2026, three consecutive nights at most, free under 14; nothing was published for 2027 by 15 December 2026); the dates of the Cinque Terre Express (from 20 March in 2027) and of the boats (not published for 2027 yet); the Blue Flag list (May); and the host rules in the *For hosts* section (police report within 24 hours of arrival, six for stays of up to 24 hours; identity check on arrival; Ross1000 by the 4th of the following month; tax declaration every two months).
- **Pictures.** `public/img/levanto/` holds the hero photo (`hero.webp`, 1536×1024; on wide screens it fills the left half beside the town's name and ends in a wave, on phones it sits above the name; `.hero-art img` in `public/levanto.css` says which part stays in view), the photos of the sample apartments (`apts/`, from the hosts' website, as WebP 1200 px wide) and `share.jpg`, the hero photo cut to 1200×630 for link previews. The hero's description for screen readers and link previews is `hero_alt`. A host's own photo replaces the picture of their apartment.
- **The gallery (*Pictures*).** Three posters drawn for this page as stand-ins and a photo (`coast-road.webp`), in `public/img/levanto/art/`. To replace one, put your picture in that folder: SVG, JPEG, PNG or WebP, upright 4:5 (for example 1600×2000 px), at most 500 KB. A picture of another shape is cropped to the frame. If the file name changes, change its `src` in `public/levanto.html`. The pictures carry no captions; rewrite only `artN_alt` (what the picture shows, read out by screen readers) in all four languages in `public/levanto-i18n.js`, and the English one in `public/levanto.html` as well; `npm test` checks that both match and that the section stays without captions. When posters give way to photos, also change `f_credits` in the footer. To add or remove a picture, copy or delete its `<figure>` and its `artN_alt`; the gallery is a strip of four from edge to edge on wide screens and two by two on narrow ones (`.gallery` in `public/levanto.css`). Use only pictures you made or have a licence for: photos and posters found online belong to their makers, even when they can be downloaded.
- **A static copy on GitHub Pages.** GitHub Pages serves files and runs no Node, so it cannot run the app; published from the branch itself it shows this README and makes every file of the repository public, source code included. Instead, `.github/workflows/pages.yml` builds a static copy of the page with `scripts/build-pages.js` and publishes only that: the page pre-rendered in its four languages (`/it/`, `/en/`, `/de/`, `/fr/`; the site's own address sends visitors on to their language), the sample apartments as `apartments.json`, the pictures and the guest privacy notice. Without a server nothing can be sent: a note above the list says so, and the samples say that requests are not open yet. Like the page, the copy loads nothing from other sites and carries the content-security policy as a meta tag. The links to the host app are left out unless the repository variable `APP_URL` names where the app runs. To switch it on, once: *Settings → Pages → Build and deployment → Source: GitHub Actions*; the workflow runs on every push to `main` or `levanto` (a branch other than the default one must also be allowed under *Settings → Environments → github-pages*). To try it locally: `npm run build:pages -- --base http://localhost:8080/soggiorno/ --out _site`.
- **Look and fonts.** The start page has a beach look of its own (`public/levanto.css` on top of `public/app.css`): the colours of the owner's mood board (mocha, caramel, sand, cream, seafoam, ocean), sections that meet in a wave instead of boxes, headings in an old-style serif and one handwritten line. The fonts are those already on the visitor's device, so the page loads none and its content-security policy (`START_CSP` in `src/server.js`) allows nothing from other sites. Longer texts sit behind a "+" (`<details>`; printing opens them all), and the apartment cards show figures and features as symbols, with the words on hover and for screen readers (`FEATURE_ICON` in `public/levanto.js`: a new feature needs a symbol there and in the page's sprite, `npm test` checks it). The app's other pages still load the Manrope font from Google Fonts, so each visitor's browser contacts Google there; before they go public, serve the font files from `public/` and remove the Google hosts from those pages (`legal/subprocessors.md` lists Google until then).
- **Another town.** The town name is `TOWN` in `src/listing.js`; the texts and pictures are the page's own files.

## What runs automatically

| When | Job |
| --- | --- |
| Hourly | Import iCal calendars · nudge guests with missing IDs · alert the host about unfiled arrivals (on the day of arrival and with 6 h left; the limit is 24 hours after arrival, six for a stay of not more than 24 hours) · file with the police when a booking is complete, verified and code-resolved (switch on the Today tab) · charge autopay tenants 3 days before the due date |
| Daily (`REMINDER_CRON`) | Create the month's rent invoices · mark overdue · send reminder steps · delete ID scans past `ID_RETENTION_DAYS` · delete booking requests 90 days after the requested stay (or after a decline) · delete outbox rows older than 12 months · database backup to `BACKUP_DIR` |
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

`legal/` holds templates: art. 28 DPA, sub-processor list, records of processing, DPIA outline, retention schedule, host terms. Guest and tenant privacy notices (IT/EN/DE) are served at `/legal/privacy-guest.html` and `/legal/privacy-tenant.html` and linked from their pages. Technical measures: TLS via Caddy, AES-256-GCM for portal credentials, bcrypt passwords, per-link tokens, rate limiting, security headers, daily backups, automatic deletion of ID scans and of old booking requests, video calls not recorded, AI used only on the document image and on test data.

## Look and feel

One stylesheet (`public/app.css`) in the "quiet SaaS" direction: Manrope, white surfaces, hairline borders, one navy accent, status shown as a dot plus text. The host app has a left sidebar; guest and tenant pages are a single phone-first column. Each apartment can carry a photo (detail page → *Add photo*; shrunk in the browser, stored under `uploads/photos/` with a random name, shown on the host's lists and on the guest and tenant pages). The demo apartments ship with example photos from `public/img/`; the login page uses `public/img/portal.jpg` fading into white — replace these files with your own. The public Levanto page is the exception, with a beach look of its own (see *Look and fonts* above).

## Layout

```
src/server.js              Express app, cron, security headers
src/db.js                  schema + versioned migrations, encryption, helpers
src/tax.js                 tourist-tax rules engine
src/listing.js             town start page: what is public about an apartment, booking-request checks
src/startPage.js           the start page as sent: texts of the visitor's language written in, head tags
src/levantoDemo.js         the five sample apartments in Levanto
src/istat.js               ISTAT monthly summary + CSV
src/filing.js              police filing (readiness, schedine, Test/Send) and recipe filings
src/documents.js           receipt and formal-notice HTML
src/routes/                auth, owner, guest, tenant, pay, demoPortal, public (start page: apartments, booking requests)
src/integrations/          stripe, email, alloggiati, allogCodes, ocr (MRZ), ai, recipes, builder (visual set-up), recordConvert, ical
src/jobs/                  scheduler (hourly/daily/monthly, backups), reminders
public/                    start page (levanto.html/.css/.js, levanto-i18n.js), owner app (index.html, at /host), guest/tenant pages (i18n.js), legal notices, img/
recipes/ bin/ legal/ test/
```
