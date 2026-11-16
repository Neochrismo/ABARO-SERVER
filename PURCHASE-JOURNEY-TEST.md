# Marketplace journey verification — 16 November 2026

The marketplace was exercised through its API with temporary accounts, catalogue-linked products, synthetic media and isolated private-file directories. Existing database contracts, migrations, roles and checkout structure were preserved. No payment provider, card, real money, wallet credit or seller payout was used.

## Same-order journey

`npm run test:purchase-journey` registers and signs in a buyer, seller and test administrator. The seller creates a shop, submits synthetic private verification evidence, receives an admin approval and gains dashboard access. The seller creates a draft, uploads three photos and one synthetic video through the direct upload endpoint, submits it, and receives independent listing approval. The test checks that it is absent from public offers before approval and present afterward.

The buyer and seller exchange product-linked messages and agree direct delivery. The buyer adds two units to the cart, obtains a quote, explicitly confirms direct delivery, and creates an order. A duplicate order request returns the same order. Dispatch is blocked while unpaid. Simulated payment then unlocks seller processing, shipment and delivery. Buyer receipt confirmation completes that same checkout order. Repeating receipt confirmation does not consume stock twice: stock falls from 10 to 8 and reserved quantity returns to zero. Test review feedback remains excluded from public ratings. Seller order notifications are checked, and no ledger transaction is created.

The test deletes only its guarded synthetic account IDs and their records, verifies that the accounts are absent, and removes its exact temporary files. Existing product/order conversation records required explicit cleanup; the shared payment-fixture cleanup now handles them. Windows temporary paths are canonicalized before comparing cleanup targets.

## Supporting checks

| Backend test file | Passing checks |
| --- | ---: |
| auth-api | 9 |
| seller-api | 10 |
| seller-verification | 14 |
| admin-api | 8 |
| commerce-api | 10 |
| order-payments-api | 8 |
| delivery-booking-api | 9 |
| order-care-api | 2 |
| reviews-api | 6 |
| logistics-api | 10 |
| direct-media-api | 4 |
| live-media-api | 7 |
| purchase-journey | 5 |
| case-notification-race | 1 |
| **Backend total** | **103** |

The frontend's full Node suite adds 60 passing checks. Frontend lint passes. Independent esbuild compilation passes. The standard `npm run build` could not complete in this execution environment because Vite's helper-process launch returned `spawn EPERM`; this is not reported as a successful production build. The SEO generation tests pass with their controlled API fixture.

Supporting checks cover seller-owned records, required business evidence, five-per-subcategory monthly quotas, rejected stale changes, logistics-only accounts and admin approval, matching approved routes, changed delivery fees invalidating quotes, unpaid jobs staying hidden, provider acceptance/reassignment/progress, delivery issue review, order notifications, private messages, insufficient stock and competing buyers, cancellation and stock release, expired quotes/reservations, payment retries, concurrent payment success, buyer receipt, disputes with encrypted evidence, verified reviews and moderation, media limits, lost upload/submission responses, resumable chunk uploads, and the required photo/video mix.

## Application defect fixed

Concurrent test-account cleanup exposed a notification race in order-problem casework. The application first selected admin roles, then inserted notifications. If an admin account disappeared between those operations, the notification foreign key failed and rolled back the case transaction.

Case notifications now select active administrators from User rows and hold share locks until the transaction finishes. The focused `npm run test:notification-race` test starts deletion of a temporary admin after recipient selection, verifies that deletion waits for notification commit, and confirms that other recipients still receive their notifications. The original order-care workflow also passes after the fix.

## Practical limits and next step

These are automated API and database checks. Synthetic image/video fixtures verify transport, state transitions and access controls; they do not verify actual camera hardware, playable recorded video or the authenticity of an identity document. Frontend recovery tests simulate interrupted requests; a real iPhone on an unreliable connection remains a staging acceptance check. Test feedback is intentionally private; live-review rules are tested using clearly synthetic database fixtures that are removed afterward.

Restart the backend to load the notification fix. No database migration is needed. The next milestone is a public HTTPS staging deployment, a production build in an unrestricted build environment, and a real phone/browser pass through capture, checkout, messaging and delivery. Real payment collection still needs a supported payment-partner integration and its separate approval/testing process.
