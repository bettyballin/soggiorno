# Sub-processors

| Sub-processor | Purpose | Location | Transfer basis | Enabled when |
| --- | --- | --- | --- | --- |
| [Hosting provider, e.g. Hetzner Online GmbH / netcup GmbH] | Servers, storage, backups | Germany / EU | n/a (EEA) | always |
| Stripe Payments Europe Ltd | Tourist-tax and rent payments, saved payment methods, host subscriptions | Ireland (EU); Stripe Inc. US for some processing | SCCs + Stripe DPA | STRIPE_SECRET_KEY set |
| [E-mail provider, e.g. Brevo (Sendinblue SAS, FR) / Resend / Mailgun EU] | Transactional e-mail | EU | n/a or SCCs | SMTP_URL set |
| [SMS provider] | SMS reminders | — | — | not yet integrated |
| 8x8 Inc. (meet.jit.si) or self-hosted Jitsi | Video room for identity check (no recording, no account) | US / EU if self-hosted | SCCs / n/a | VIDEO_BASE_URL |
| AI: **none by default** — identity documents are read from the machine-readable zone by a local OCR engine inside the application; no third party involved. Only if a hosted AI provider is configured (Mistral / Anthropic / Google Gemini / OpenAI) for reading the printed side of documents: | Reading identity-document photos; proposing and repairing portal recipes (test data only) | per provider | DPA with zero-retention option where offered; SCCs | AI_API_KEY set |
| Google (Google Fonts: fonts.googleapis.com, fonts.gstatic.com) | Delivers the Manrope font used by the pages: each visitor's browser sends its IP address to Google | EU / US | to be assessed; better: serve the font from the app itself (see README, "Font") | always, until the font files are served by the app |
| Polizia di Stato (Alloggiati Web), Comuni, Regioni | Recipients of legally required filings (controllers in their own right, not sub-processors) | Italy | n/a | always |

Notes for the choice of AI provider: identity documents are sensitive. Prefer a provider with an EU data residency option and a contractual no-training / zero-retention commitment, or run a local model (Ollama) so no document leaves the server. Google's free Gemini tier uses inputs for training and is not suitable for ID documents.
