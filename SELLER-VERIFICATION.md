# Seller identity verification

Implemented flow: Profile Settings -> private evidence -> admin review -> verified seller -> product submission -> product approval.

## Development setup

The additive migration `20261115T1751_seller_verification_and_listing_limits` has been applied to the current development database. It creates SellerVerificationSubmission and ListingQuotaEvent; existing accounts, listings and product captures are retained.

The ignored `.env` now contains a randomly generated `VERIFICATION_ENCRYPTION_KEY` (64 hexadecimal characters). Keep a secure backup of this stable key. Never publish it or regenerate it on restart: existing encrypted evidence requires it to decrypt. Default private storage is `work/private-verification`, outside public product media and ignored by Git. Set VERIFICATION_STORAGE_DIR to persistent private storage for deployment. This implementation stores encrypted files on the application host; a multi-host deployment needs a shared private storage implementation.

Restart the backend after updating it. On another environment, run:

```
npm run contract:emit
npx prisma db migrate --advance-ref db
node scripts/require-identity-verification.js
node scripts/require-identity-verification.js --apply
```

The policy upgrade command only returns old registration-only VERIFIED shops to PENDING if they have no approved identity submission. It does not delete accounts or listings. One such development shop was moved to verification required during implementation. Its offers are hidden until identity verification is approved.

## Seller experience

Currently supports Nigerian seller identity submissions (NG). NIN format: 11 digits. Other countries receive an explicit unsupported-country response; additional national formats/providers need their own implementation.

Both seller kinds require a national identity document photo (JPEG/PNG), NIN, and front-camera selfie video with microphone audio. The seller must say a server-issued six-digit challenge aloud. The recording code expires after 10 minutes and renews on page refresh or expiry. Renewal invalidates the previous selfie video while keeping uploaded identity/business documents. A countdown and an explicit regenerate control are shown. Clips are 5–20 seconds, capped at 12 MB. Business sellers additionally supply a registration document (JPEG, PNG or PDF). These formats are validated server-side, but the reviewer must verify document authenticity, face and spoken code. A client capture claim or upload does not establish cryptographic liveness. There is no NIMC/government identity lookup or automated biometric check in this implementation.

The UI offers a live camera for selfie video, with no gallery video picker. The final Submit verification button uploads a locally recorded selfie automatically; there is no separate upload-video step. An explicit missing-items checklist explains submit readiness. Review requires the current shop snapshot. Documents are attached to a saved verification draft; the NIN is encrypted only on submission. The NIN is masked and cleared from the form afterward. Unsent camera recordings stay only in the page's memory and clear on refresh; private identity recordings are not put into the product draft browser storage. Uploaded evidence remains saved server-side.

Pending submissions are immutable, including shop details. A reviewer can APPROVE or RETURN with a message. Corrections require a new submission and challenge, preserving the previous decision history. Approved shop-detail edits reset verification and require fresh evidence. Administrators may also revoke verification or require a new submission.

## Privacy and authorization

All private evidence and retained NINs use AES-256-GCM with a fresh nonce and submission/slot-specific authenticated context. Public catalogue and product-media routes never serve this evidence. Owner and ADMIN routes authenticate on every request. Evidence and number responses use no-store caching. Evidence access and explicit full-number reveals are audited without logging the NIN. Administrators thcannot review or reveal evidence for their own shop. Full-number reveal requires an explicit review reason and the UI masks it again after 30 seconds. Sessions for inactive accounts cannot retrieve evidence.

Uploads: PUT /api/seller/verification/:id/evidence/:slot as application/octet-stream, with X-Evidence-Type and, for selfieVideo, X-Capture-Duration and X-Verification-Challenge. Required slots: identityPhoto, selfieVideo, businessDocument for businesses. Mutations require an allowed Origin and a signed-in session; upload limits and rate limits are enforced. File encryption occurs before persistent writes. Failed database writes remove newly written evidence. PDFs use an authenticated private link.

Endpoints:
- GET/POST /api/seller/verification
- GET /api/seller/verification/eligibility?subcategoryId=...&productId=... (optional owned existing product)
- PUT/GET /api/seller/verification/:id/evidence/:slot
- POST /api/seller/verification/:id/challenge (expectedChallenge required; concurrent renewals converge)
- POST /api/seller/verification/:id/submit
- GET /api/admin/verification/profiles/:profileId
- GET /api/admin/verification/:id/evidence/:slot
- POST /api/admin/verification/:id/identity-number
- PATCH /api/admin/verification/:id

The old PATCH /api/admin/sellers/:id cannot grant VERIFIED. Approval must pass through the private submission review. Public offers and public product captures require a VERIFIED seller. Sellers may prepare and upload drafts while unverified; submission and admin product approval both require verified status.

## Retention

Draft/pending evidence expires after 180 days from creation/submission. Decisions shorten evidence retention to 90 days from review. Access stops immediately at expiration. The server runs a bounded cleanup at startup and every six hours while running. It deletes encrypted files and full/masked NIN, retains the decision history and non-sensitive seller snapshot, and records a purge event. Historical APPROVED decisions remain APPROVED after evidence purge; verified status is not automatically revoked by evidence retention. Pending submissions become EXPIRED and can be restarted.

Manual cleanup (preview first):

```
npm run verification:purge
npm run verification:purge -- --apply
```

Each run handles up to 500 expired submissions. Run maintenance regularly even if the API is stopped for long periods; no retention schedule runs while the process is off. Retention values are the current product defaults and should be reviewed before a public launch.

## Individual listing limit

Five first submissions per subcategory per calendar month, Africa/Lagos (UTC+1). Draft creation does not consume a slot. A successful first submission atomically appends a permanent ListingQuotaEvent. Editing, retrying, resubmitting, archiving or removing the product does not return a slot or count twice. The event keeps its product/subcategory IDs even if the product is later removed. A SellerProfile row lock serializes parallel submissions; final quota checks occur in the same transaction as listing state changes. Businesses are exempt. Stock quantity is not capped.

The editor checks eligibility before uploading captures on a submission attempt, so deterministic verification/quota failures pause instead of retrying uploads every 15 seconds. The final server check still protects against concurrent submissions from multiple devices.

## Validation

`npm run test:verification` uses temporary accounts and synthetic documents only. It covers encryption/AAD, owner/reviewer access, audit logging, incomplete evidence, business evidence, pending immutability, self-review, correction/resubmission, stale decisions, verification gating, concurrent quota enforcement, retry/archive behavior, business exemption and retention. Existing catalogue, seller, admin, shop request and media suites are also exercised. Camera hardware/microphone and recording playback still need a physical iPhone test over trusted HTTPS.

Admin dashboard: `/admin/seller-deletions` is a dedicated deletion-only review queue, with a pending count on Overview. `/admin/shop-requests` can filter ALL, EDIT or DELETE using the type parameter; pending, reviewed and cancelled requests remain inspectable. Mobile admin links wrap instead of requiring horizontal scrolling. Approval closes the shop, archives its listings and retains the buyer account and order history.
