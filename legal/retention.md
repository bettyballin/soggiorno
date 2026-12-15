# Retention and deletion schedule (as implemented in the software)

| Data | Kept | Mechanism |
| --- | --- | --- |
| Guest ID document images | until `ID_RETENTION_DAYS` (default 3) after check-out | daily job deletes file + record |
| Guest identity data fields, filing payload and receipt | 5 years after the stay (defence of claims, police re-checks) | manual purge / future job [define] |
| Identity-verification record (method, timestamp) | with the booking | — |
| Booking and tourist-tax data | 10 years (tax law) | — |
| Tenant identity, lease, invoices, receipts | lease term + 10 years | — |
| Tenant income / employment / tax documents | delete once checks are complete (status accepted/rejected), max 12 months, unless dispute | manual delete in dashboard [add auto-purge] |
| Residence permit copy | lease term, then delete | manual |
| Portal credentials | until the portal is removed | encrypted at rest |
| Booking requests from the public Levanto page (name, e-mail, phone, dates, message) | 90 days after the requested stay, or 90 days after the host declined the request if that is earlier; an accepted request lives on as a booking | daily job (`purgeEnquiries`) |
| Outbox (copies of sent e-mails/SMS; the copy of a booking-request mail holds no visitor details) | 12 months | daily job (`purgeOutbox`) |
| Language choice on the Levanto page (`sg_lang`: local storage and a cookie in the visitor's browser) | 1 year, in the browser only | cookie lifetime |
| Request counters of the public form (IP address, in memory) | at most 24 hours, gone on restart | in-memory limiter |
| Backups | `BACKUP_KEEP_DAYS` (default 14) | daily job |
| Server logs | 30 days | hosting configuration |
| Host account | until deletion request + 30-day export window; accounting data 10 years | manual |

Items marked [add …] are not yet automated: either add the job or keep a manual calendar entry.
