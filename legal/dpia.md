# DPIA outline — Soggiorno

A DPIA is advisable: identity documents of many people, systematic processing for many controllers, a biometric-adjacent step (live video check), and automated reading of documents.

1. **Description.** Flows: guest → check-in page → (optional AI reading) → data on file → host de-visu check → Alloggiati Web; monthly totals → comune/ISTAT portals; tenant documents and payments. Data map in DPA §3; systems in README.
2. **Necessity and proportionality.** Legal duties (art. 109 TULPS; tourist tax; ISTAT; lease registration). Minimisation: only data fields transmitted; image deleted after days; video not recorded; no face-matching software (human check). Placeholders only during AI recipe discovery (no guest data).
3. **Risks.** (a) Leak of ID images → short retention, encryption, EU hosting, access tokens. (b) Wrong filing → supervised mode, readiness checks, receipts kept. (c) AI provider misuse of images → provider with no-training commitment or local model; document reading optional. (d) Portal credentials theft → AES-GCM at rest, APP_SECRET management. (e) Discrimination via exemptions/residence permit → requested only where the law requires; no automated decision. (f) Tenant financial documents exposure → status-based deletion, landlord-only access.
4. **Measures.** See DPA Annex 2 and retention.md. Add: 2FA for hosts [planned], audit log of document access [planned], automatic purge of tenant financial documents [planned].
5. **Consultation.** Guests/tenants informed via notices; DPO opinion: [ ]; prior consultation of the Garante not expected if measures are in place.
6. **Sign-off.** [date, name].
