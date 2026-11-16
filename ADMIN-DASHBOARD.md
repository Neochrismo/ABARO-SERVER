# Nostra admin dashboard

Open http://localhost:5173/admin on the laptop, or add /admin to the website
address used on the phone. Restart the backend after code changes and refresh
the website. Sign in with an account that has the ADMIN role.

## Included workspaces

- Overview: live counts with links to review queues.
- Product approvals: inspect seller, hierarchy, price, stock, grade, location and
  live media; approve and publish, request changes, suspend or restore to draft.
- Seller verification: inspect submitted registration details and save a
  verification decision with a message. This reviews the submitted shop details;
  document upload and external identity verification are separate future flows.
- Shop requests: compare current/proposed details; approve or reject verified-shop
  edits and shop closure requests. Closure preserves the buyer and order history.
- Accounts: search users, suspend/restore non-administrator accounts. Suspension
  revokes sessions and hides the seller's public listings. Restoration requires
  a fresh sign-in; revoked sessions are not reactivated.
- Catalogue: create/edit categories, subcategories and catalogue products; manage
  common names, descriptions and representative images. Delete only unused
  entries. Moving an existing entry to another parent is blocked. Changing a
  slug changes its public URL.
- Reports: investigate, uphold or dismiss seller reports with a written reason.
  Account suspension is a separate, explicit decision.
- Orders: inspect order, buyer, delivery and seller-order details.
- Disputes: read reasons/evidence and save casework notes or response-needed
  states. Final financial resolutions require the settlement workflow.
- Logistics: inspect provider/service areas, verify/reject and enable/disable.
- Payment records: inspect wallet funding, withdrawal, transfer, escrow and refund
  records. These screens do not execute provider payments or modify balances.
- Activity: inspect the actor, target, time and reason for admin decisions.

## Access setup

The local server operator can preview a grant, then apply it to an existing,
active account:

    npm run admin:grant -- --email your-registered-email@example.com
    npm run admin:grant -- --email your-registered-email@example.com --apply

No default administrator password or public role assignment endpoint exists.
Admin accounts cannot be suspended through the dashboard. The server checks
roles on every protected request; hiding a frontend link is not authorization.
Administrators cannot review their own listings, shops, requests or disputes.
Use a second authorized administrator when independent review is needed.

## Review lifecycle

Product.reviewStatus explicitly stores DRAFT, PENDING, APPROVED,
CHANGES_REQUESTED or SUSPENDED. Product.status still controls listing lifecycle.
A submission has DRAFT/PENDING, an approved listing has ACTIVE/APPROVED.
Public offers require ACTIVE, APPROVED and completed live media, plus an active
seller account and an open shop. A suspended listing cannot be edited or
resubmitted until an administrator restores it to draft.

Seller pages show reviewer messages. Changing a listing returns it to draft and
requires resubmission; changing an unverified shop returns it to pending.
Decisions compare updatedAt so stale admin pages cannot overwrite newer details.
Review mutations and audit records are committed in one transaction.

## Database deployment

The additive migration is migrations/app/20261115T1239_admin_dashboard_reviews.
It adds review/verification metadata and foreign keys; it does not reset tables.
It has already been applied to the configured development database.

When deploying these files to another database, apply migrations and then run:

    node scripts/backfill-review-status.js

The idempotent backfill preserves existing ACTIVE listings as approved and the
previous DRAFT/mediaReady pending submissions as pending. Do not run the old
backend while deploying the new contract and backfill.

## Checks

    npm run test:admin
    npm run test:live-media
    npm run test:seller
    npm run test:shop-settings
    npm run test:auth
    npm run test:api

Integration fixtures use unique temporary accounts and remove their own records.
The dashboard has been checked in the browser, including a phone-sized viewport.
HTTPS is still required for live camera capture on a physical phone.
