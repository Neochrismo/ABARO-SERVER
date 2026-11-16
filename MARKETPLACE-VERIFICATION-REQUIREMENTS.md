# Marketplace identity, seller and logistics requirements

Recorded from the product owner's requirements on 15 November 2026.
HTTPS setup and the development seller identity-verification flow have been implemented. See SELLER-VERIFICATION.md for the implemented scope and operating instructions. This document records the subsequent work;
it does not mean the wallet, identity verification or logistics onboarding is live.

## Registered account reference and wallets

Every successfully registered user receives a unique, stable, opaque public
account reference, separate from the private database primary key. The schema
already provides User.publicAccountNumber using a cryptographically random
21-character identifier with a unique constraint. It is not currently exposed in
the account settings screen. Whether the final customer-facing reference must
contain digits only needs a product decision before changing existing values.
Do not derive this reference from a NIN, email, phone number or password.

The reference can be used to locate the recipient of an internal wallet transfer.
Show a recipient-name confirmation before transfer, authenticate the sender,
validate currency/available balance/limits on the server, and post both sides in
one idempotent ledger transaction. Knowing a reference is not authorization to
withdraw or transfer money. A public reference is not a secret credential.

External funding must be reconciled through a payment provider and a confirmed,
idempotent provider event. The account reference alone cannot receive a bank
payment unless a provider supplies and maps the necessary funding method.
Never permit client requests to directly set wallet balances.

## Seller onboarding and verification

Both individual and business sellers must provide complete shop/contact details,
a live selfie video, their national identity number and the requested identity
photo/document. A business seller must additionally submit business-registration
evidence. Clarify the accepted issuing countries and document types when
implementing the flow. Do not upload identity material through public product
media routes or expose it in catalogue responses.

Build a private verification submission with required evidence by seller type,
submission status, reviewer note, reviewer identity and decision timestamps.
Private evidence must be accessible only to its owner and authorized reviewers,
with access logging, encrypted storage and a defined deletion/retention policy.
Mask the number in the UI; encrypt any retained full number. Store a keyed HMAC
rather than an ordinary hash if an equality check is required for deduplication.
Do not print identity numbers or include them in audit details or URLs.

A live recording/document upload is evidence for verification, not a guarantee
against fraud. Independent verification and continued marketplace monitoring are
separate controls. Production collection of real documents is not enabled yet.

## Individual seller limits

Confirmed policy: an individual seller may create at most FIVE NEW LISTINGS
PER SUBCATEGORY PER CALENDAR MONTH. Stock quantity is not capped by this rule.
This is a listing quota, not a limit of five buyer orders or completed sales.
The quota must be enforced atomically on the server, with persistent history so
deleting or archiving a listing cannot recover a previously used monthly slot.
Edits to an existing listing should not create another listing quota event.
The implementation must define the quota event (draft creation or first
submission) and the calendar time zone explicitly; Africa/Lagos is the current
project time zone. Business-seller policy and upgrades need separate handling.
This rule is now enforced on first submission by the listing API using a permanent quota event and a seller-profile lock. Drafts do not consume quota. See SELLER-VERIFICATION.md.

## Logistics onboarding and expansion

Users may apply to operate locally, nationally or internationally. Applications
must include government-issued/official business evidence appropriate to the
coverage requested, their service jurisdictions and proposed prices.

Keep the applicant's requested scope and proposed service areas separate from
the approved scope, jurisdictions and rates. Require explicit currency, pricing
unit, locations, availability and delivery estimates. A reviewer must approve
onboarding before the provider can offer services.

A provider may request expansion later, with the additional documents required
for the new coverage. Keep its current approved services available while the
expansion request is reviewed. Approval applies the proposed coverage; rejection
must preserve the existing approved coverage. Record decision history and notes.
Existing LogisticsProvider and LogisticsServiceArea tables are foundations;
scoped onboarding evidence, expansion requests and provider rate-management APIs
still need implementation.

## Delivery order

1. Trusted HTTPS and physical-phone live camera test.
2. Private seller verification submission, protected evidence, reviewer access.
3. Server-enforced individual seller limits using the confirmed five-new-listings/subcategory/calendar-month policy.
4. Account-reference display, wallet creation and idempotent ledger-backed flows.
5. Logistics applications, pricing, coverage and reviewed expansion requests.
