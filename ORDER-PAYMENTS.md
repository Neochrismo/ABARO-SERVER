# Order payment simulator

This development feature exercises direct order checkout before a financial partner is selected. It does not call Paystack or any other payment provider. It accepts no card/bank credentials, collects no money, creates no escrow or wallet credits and issues no refunds or payouts. It is not a gateway integration or approval to hold customer funds.

## Configuration and use

The local `.env` has `PAYMENT_MODE=simulation`. The simulator also requires `NODE_ENV` to be anything other than `production`; production always disables simulation regardless of this flag. Missing or unknown modes disable payment initiation. There is deliberately no live mode.

Restart the API after configuration changes. New checkout orders are stamped with `paymentEnvironment=SIMULATION`. Existing orders retain `UNCONFIGURED` and cannot be paid through the simulator. Checkout routes new test orders to `/orders/:orderId/payment`; the order page also links back to payment attempts. The page explicitly identifies simulated payments and does not ask for payment credentials.

1. Create a new checkout order with its delivery selection.
2. Start a test payment. The server takes amount and currency from the saved order, never from the browser.
3. Choose success, pending, failure or cancellation. Only success marks the test order paid. Failed/cancelled payment attempts permit a fresh attempt while the stock reservation remains active; they do not cancel the order.
4. Continue the existing seller processing, delivery, buyer receipt and problem-report journeys using test goods only.
5. Admin → Order payment tests shows references, amounts, outcomes and related order states.

Buyer/seller order views, provider delivery jobs and notifications label simulated orders and warn against real fulfilment. Receipt confirmation remains a separate step and does not create seller funds. Do not move development records into a production database.

## Consistency and access

`OrderPaymentAttempt` records a unique client idempotency key, unique `TEST-` reference, order currency/amount, status, stock deadline and timestamps. The order lock serializes payment success, cancellation and reservation expiry. Repeating a successful outcome returns the same result without duplicate notifications or audits. A terminal failed/cancelled attempt cannot be turned into success.

Only the order's buyer can initiate or simulate its payment. Private reads require ownership; admin records require an admin session. Mutations require a permitted Origin, session and rate limit. The API rejects browser-supplied prices, unknown outcomes, non-simulation orders, invalid or expired item reservations, and cancelled orders. Expired or cancelled orders' pending attempts become expired. Success preserves active stock reservations for seller processing; unpaid expiry no longer cancels a successfully paid order. Failed/pending attempts never extend the stock deadline.

No inbound provider webhook or browser redirect can mark an order paid. Before real integration, the selected partner must approve the marketplace's collection, custody, delayed release, refunds and payouts. Implement signature verification, provider-side transaction verification, deduplicated events, reconciliation, late-payment refund handling and separate test/live environments for that specific partner. Decide delivery-confirmation deadlines, evidence review and payout policy before live use; none is invented by the simulator.

## API

- `GET /api/payments/config`
- `GET/POST /api/payments/orders/:id` (POST: `{idempotencyKey}`)
- `POST /api/payments/attempts/:id/simulate` (`outcome`: `SUCCEEDED`, `PENDING`, `FAILED`, `CANCELLED`)
- `GET /api/admin/order-payments?page=1`

Private responses never expose session or provider credentials. Payment history shows up to 20 recent attempts per order; admin records are paginated.

Migration `20261116T0535_order_payment_simulator` is additive: one table, one order column, constraints and indexes. Run checks with `node --test --test-isolation=none tests/order-payments-api.test.js`. Fixtures use explicitly named disposable accounts and products; cleanup verifies account names and email patterns before deletion.
