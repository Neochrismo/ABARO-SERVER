# Logistics and dashboard activation

Database migration `20261115T2203_independent_logistics_and_dashboard_activation` is applied.

## Account use and screens
- `/dashboard`: independent buying, selling and logistics entry points. Buying is opt-in for newly registered seller/logistics accounts. Existing accounts retain their existing roles.
- `/seller`: activated seller dashboard, listing counts and links to buyer orders, listings, delivery prices and profile verification.
- `/sell/orders`: existing seller order workspace with buyer delivery details and fulfilment controls. Unpaid orders cannot be dispatched.
- `/logistics/register`: standalone registration; provider/contact/base address, local/national/international scope, up to 20 service areas, fixed delivery fee/currency and delivery-day estimates.
- `/logistics`: approved coverage/rates, availability toggle and own assigned paid deliveries.
- `/admin/logistics`: private application review and provider dashboard suspension/reactivation.
- `/admin/sellers`: identity approval activates seller access; verified profiles also have dashboard suspension/reactivation controls.

## Approval boundaries
New profiles start with dashboards disabled. Seller identity approval turns seller dashboard access on; logistics application approval turns logistics dashboard access on and adds LOGISTICS_PROVIDER only. Applicants cannot activate themselves. Admins cannot review their own provider/shop. Actions have recorded reasons, audit entries and stale-write checks. Suspended account sessions cannot operate dashboards.

Existing verified open seller profiles were checked for an actual recorded APPROVED identity submission when introducing the activation flag; zero profiles required backfill. No pending, rejected or deleted shops were approved. Existing logistics rows require an approved logistics application before activation.

Sellers can still prepare drafts while waiting for verification. Dashboard suspension hides public offers and prevents new listing submission, checkout purchases of those offers and seller fulfilment mutations. Historical buyer/seller order reads remain available for support and records.

## Logistics documents
Private encrypted JPG/PNG/PDF files, max 12 MiB per document. Local applicants supply official business/operating registration and a government operating permit. National/international applications also supply official evidence supporting that coverage. These are marketplace review requirements, not automated government verification or a claim that the same permits apply in every country. Reviewers must assess the documents for the requested jurisdiction.

Evidence is available only to its owner and independent authorised admins, with no-store responses and audited access. Pending/draft retention is 180 days; reviewed evidence retention is 90 days. Expired evidence is purged by the regular server maintenance task while preserving approval decisions and audit records.

Expansion requests are separate from current approved operations. They do not change approved details, rates or coverage until approved. Returned or cancelled expansion requests leave approved service intact. Approval adds/updates requested service areas and preserves existing approved areas; reductions/removals are not supported through expansion.

## Delivery integration boundary
Checkout now supports approved provider routes, seller-arranged service, and explicit direct buyer/seller arrangements. Provider routes match seller pickup and buyer destination, currency and current approved availability. Existing quotes are revalidated before booking. Provider bookings become actionable only after confirmed payment; the seller must process reserved stock before collection. Providers accept/decline, collect, mark in transit and delivered, or report an issue. Admin delivery bookings support same-fee reassignment of unaccepted/declined requests and resuming a resolved issue. Payment collection and financial settlement are still not connected. See DELIVERY-BOOKING-AND-CHAT.md.

## Validation
- `npm run test:logistics`
- `npm run test:verification`
- `npm run test:auth`
- `npm run test:admin`
- `npm run test:commerce`
- `npm run test:delivery`
- `npm run test:delivery-booking`

Restart the API after pulling/editing server files. No further database reset is required.
