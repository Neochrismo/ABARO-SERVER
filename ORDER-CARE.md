# Buyer receipt and order problem reviews

Migration `20261116T0453_buyer_receipt_and_order_problem_cases` adds receipt timestamps and private case evidence/replies. It is additive and preserves existing orders and disputes.

## Buyer journey

Paid shop orders display “Report a problem” in Your orders. Reports support missing deliveries, damaged/incorrect/missing items, quality concerns and other problems. A written report can be saved without attachments. Only one active report is allowed per shop order; clients use an idempotency reference to prevent duplicate submissions.

After fulfilment is marked delivered, the buyer can explicitly confirm they received and checked the items. This records `receivedAt` and completes that shop order. Open reports block confirmation. Completed shop orders count as delivered when calculating progress across a multi-seller order; the parent completes once all remaining shop orders are completed. Receipt confirmation does not release funds or execute settlement. There is no automatic confirmation or invented claim deadline.

## Reviews and privacy

Your dashboards and order pages link to Order problems. Buyers, sellers and the currently assigned delivery provider can read their cases, reply and attach evidence. Unrelated accounts cannot access them. Changing provider assignment removes the former provider’s access. Independent admins review cases through Admin → Disputes; admins cannot review their own orders.

Case status is separate from physical delivery status. A delayed shipment can continue moving while a report is reviewed. Admins can request responses or record a finding supporting the buyer, seller, both partially, or close without further action. Buyer/split findings flag financial follow-up; **no refund, wallet change or payment is executed**. Buyers may withdraw their own active reports with an explanation.

Evidence accepts JPEG, PNG and PDF, up to eight files per case and 12 MiB each. Images are resized, converted to JPEG and stripped of metadata. Files use the existing authenticated encryption configuration (`VERIFICATION_ENCRYPTION_KEY` and `VERIFICATION_STORAGE_DIR`), never public media storage. Download permissions are checked on every request and responses forbid caching. Written reports and replies remain available if encrypted upload is unavailable. Files remain while a case is open and expire 90 days after closure; the existing six-hour cleanup worker removes expired encrypted files while preserving case and audit records. This retention period is an implementation default to review before production.

Case events notify participants and active admins without including private evidence or response text in previews. Opening a case marks that account’s case alerts read. Review actions and receipt confirmation are audited. Concurrent mutations lock the parent order, shop order and case consistently; review actions require the current version.

## Routes

- `POST /api/order-care/seller-orders/:id/receipt`
- `POST /api/order-care/seller-orders/:id/problems`
- `GET /api/order-care/cases` and `GET /api/order-care/cases/:id`
- `GET/POST /api/order-care/cases/:id/replies`
- `PUT/GET /api/order-care/cases/:id/evidence/:evidenceId`
- `POST /api/order-care/cases/:id/read` and `/withdraw`
- `GET /api/admin/order-care/cases`, `GET/PATCH /api/admin/order-care/cases/:id`

Mutations require a session and permitted Origin. Case pages are private and excluded from indexing. Existing legacy casework routes remain restricted to review status changes.

## Verification

`node --test --test-isolation=none tests/order-care-api.test.js` exercises synthetic accounts/orders, access control, duplicate protection, private encrypted evidence/range downloads/retention, stale reviews, findings, withdrawal and multi-seller receipt aggregation. The test changes encryption settings only in its own process and cleans up its fixtures. Existing commerce, delivery-booking and admin tests cover surrounding workflows.
