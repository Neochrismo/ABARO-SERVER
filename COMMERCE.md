# Cart, checkout and orders

The development buying flow is implemented around seller-owned Product listings. The catalogue is not sellable stock: buyers select a specific seller's offer before adding it to a cart. Cart and order APIs require a signed-in active account and an allowed Origin for mutations.

## What works

- Persistent database cart per account, shared across devices. Old frontend mock carts are retired. Signed-out visitors can browse offers and are prompted to sign in to buy.
- Listing selection, minimum quantities, stock, publication approval, verified/open shop, seller account activity, product expiry and self-purchase restrictions are checked on the server.
- Up to 40 different listings per cart. All lines in a checkout must use one currency. Quantities have up to three decimal places; prices have two. Integer arithmetic calculates line values, rounded half up to the currency's two decimal places. Line totals must be positive and the order subtotal must fit the database amount range.
- Checkout quotes last 10 minutes and record the current cart/listing identity, seller, price, currency, unit, grade and quantity. Checkout checks the cart fingerprint and current availability again. Changes require review of a fresh quote; prices are never silently accepted.
- An order groups items into one SellerOrder per seller. Its names, prices, grade, quantity and unit labels are snapshots. Delivery contact/address details are saved to the order.
- An unpaid order holds stock for 15 minutes. Product row locks and reservation records prevent competing buyers from reserving the same last quantity. Different product locks are acquired in a stable order. The quote and cart are not stock reservations.
- UUID idempotency keys are bound to the authenticated buyer, quote and normalized delivery details. Concurrent retries return the same order without reserving twice. A quote cannot create another order under a different key. Cart items clear only inside a successful checkout transaction.
- Buyers see only their own order history/details. Sellers see only their own sub-orders and the delivery details required for fulfilment. Administrators can inspect real order records. No mock receipts or fake payment-confirmation emails are shown.
- Buyer cancellation releases every ACTIVE reservation exactly once. Declining an unpaid checkout as a seller currently cancels the entire unpaid order (including other sellers), with an explicit UI explanation; the buyer can reorder the remaining offers. Paid cancellation/refunds require a future financial workflow and are blocked here.
- After trusted payment confirmation is integrated, fulfilment follows PENDING -> PROCESSING -> SHIPPED -> DELIVERED. Unpaid orders cannot progress. PROCESSING commits the reservation and deducts stock once. Dispatch needs a tracking/reference string. Parent order status reflects partial fulfilment across sellers. There is no client or admin endpoint that marks checkout payment as paid; tests seed paid status only on temporary fixtures.

## Current development limits

Payment collection, escrow, refunds, external carrier booking and tax calculation are not connected. Seller-configured delivery options and prices are now implemented; see DELIVERY.md. New checkout quotes require a destination and one delivery choice per seller. New order totals include the selected seller delivery fees. Earlier orders without delivery snapshots retain their original pending-delivery status. Zero shipping is not advertised as free delivery. New orders are labelled unpaid development orders. No wallet balances or ledger rows are changed.

Use a buyer account different from the seller account to test checkout. Sellers cannot buy their own listings.

## Pages

- Product catalogue detail: choose an actual seller offer and add quantity.
- `/cart`: saved cart, stock/minimum checks and quantity updates.
- `/checkout`: reviewed prices, delivery address, unpaid development checkout.
- `/orders` and `/orders/:orderId`: buyer history, details and unpaid cancellation.
- `/sell/orders`: seller order workspace; linked from Seller workspace and Profile Settings.

## APIs

- GET/DELETE `/api/cart`
- POST `/api/cart/items` adds quantity; PUT `/api/cart/items` sets quantity (productId, quantity).
- DELETE `/api/cart/items/:productId`
- POST `/api/checkout/quote` with destination (country, region, city).
- POST `/api/checkout/orders` with quoteId, idempotencyKey, shipping and deliverySelections.
- GET `/api/orders` and `/api/orders/:id`
- POST `/api/orders/:id/cancel` with reason.
- GET `/api/seller-orders`
- PATCH `/api/seller-orders/:id` with status, expectedUpdatedAt, note and trackingReference when dispatching.

Amounts are derived server-side. Endpoints reject caller-supplied price, ownership, totals, payment status and reservation state. Cart mutations are serialized for an account. Client cart request versions prevent an earlier response from overwriting a more recent result or another signed-in account's cart.

## Maintenance and migration

The additive migration `20261115T1932_cart_checkout_and_order_snapshots` creates CheckoutQuote and adds payment, reservation expiry and snapshot fields to existing order tables. It preserves existing accounts, products and captures. It has been applied to the current development database.

`server.js` releases expired unpaid reservations at startup and every minute while running. Buyer/seller order reads and quote creation also release expired reservations for the relevant account. Release is idempotent and audited. Startup/six-hour maintenance removes checkout quotes more than a day past expiry; order snapshots remain intact. No background cleanup runs while the server is stopped.

Restart the backend after the update. Existing frontend development server can reload the changed pages.

## Validation

`npm run test:commerce` creates temporary buyers, verified seller fixtures and synthetic offers. It checks decimal arithmetic, cart validation and ownership, public catalogue access, changed prices, quote expiry/ownership, seller grouping, immutable snapshots, concurrent duplicate checkout, simultaneous last-stock competition, unpaid fulfilment blocks, cancellation, reservation expiry and a paid fixture's fulfilment/stock commitment. Test fixtures are removed afterward. No real payment is executed.

Frontend lint and running Vite module compilation are checked. The browser flow is checked with temporary buyer/seller accounts and unpaid synthetic offers; it does not test a payment provider or delivery service.
