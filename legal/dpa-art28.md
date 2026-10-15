# Data Processing Agreement (art. 28 GDPR) — Soggiorno platform

**Controller:** the Host (the natural or legal person operating one or more accommodations, registered as an owner account).
**Processor:** [Operator legal name, address, VAT/tax ID, contact e-mail] (the "Operator").

This agreement forms part of the Host Terms and applies from account creation.

## 1. Subject matter and duration
The Operator processes personal data on behalf of the Host to provide the Soggiorno service: guest check-in and identification support, police (Alloggiati Web), tourist-tax and ISTAT filings, rent invoicing, payment collection, reminders and document storage. Duration: the term of the Host account plus the deletion period in Annex 3.

## 2. Nature and purpose
Collection, storage, structuring, transmission to authorities, automated extraction of document data, sending of notifications, deletion. No profiling, no decisions producing legal effects without human involvement (filings are triggered by the Host's instructions or by rules the Host configured and can switch off).

## 3. Categories of data subjects and data
- Guests: identity and document data (name, sex, date/place of birth, citizenship, document type/number/issuer), document images (temporary), e-mail, stay dates, tourist-tax amounts and exemptions, identity-verification record (method, timestamp).
- Tenants: identity and contact data, lease and payment data, uploaded documents (identity, tax code, residence permit, income, tax return, employment), payment status, reminder history.
- Host staff: name, e-mail, login data.
No special categories are deliberately collected. A residence permit may reveal immigration status; it is requested only from non-EU tenants on a legal basis of the Host's own.

## 4. Instructions
The Operator processes only on documented instructions of the Host, given through the software's settings and actions (including automatic filing, reminder sequences and portal recipes the Host enabled). The Operator informs the Host if an instruction appears to infringe the GDPR.

## 5. Confidentiality
Persons authorised by the Operator are bound by confidentiality. Access to production data is limited to named administrators and logged.

## 6. Security (art. 32)
Encryption in transit (TLS); encryption at rest of portal credentials (AES-256-GCM); hashed passwords; per-booking and per-tenant access tokens; rate limiting; daily backups with retention; automatic deletion of document images after the period in Annex 3; EU hosting; least-privilege configuration; incident logging. Details in Annex 2.

## 7. Sub-processors
The Host gives general authorisation to the sub-processors listed in `subprocessors.md`. The Operator notifies changes [30] days in advance by e-mail; the Host may object on reasonable grounds and terminate if no solution is found.

## 8. Data subject rights
The Operator assists the Host with technical measures (export, correction and deletion functions in the dashboard) and forwards requests received directly within 3 working days.

## 9. Assistance (arts. 32–36)
The Operator provides the information needed for the Host's DPIA and supports the Host in case of a personal data breach: notification to the Host without undue delay and within 48 hours of becoming aware, with the information required by art. 33(3).

## 10. Deletion and return
On termination the Host can export data (CSV) for 30 days; afterwards the Operator deletes all personal data except what must be kept by law (filing receipts, accounting data) or for the defence of claims.

## 11. Audits
The Operator makes available the information necessary to demonstrate compliance and allows audits by the Host or an auditor mandated by the Host, once a year or after an incident, with 30 days' notice and at the Host's cost unless a breach is found.

## 12. International transfers
Processing takes place in the EU/EEA. Where a sub-processor is outside the EEA, transfers rely on the EU Standard Contractual Clauses or an adequacy decision as stated in `subprocessors.md`.

## Annex 1 — Processing details
See sections 1–3.

## Annex 2 — Technical and organisational measures
[Complete from the security section of the README and your hosting provider's documentation.]

## Annex 3 — Retention
See `retention.md`.
