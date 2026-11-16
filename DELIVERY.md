# Seller delivery pricing and checkout choices

The seller delivery flow uses SellerDeliveryOption: a service offered and arranged by the seller, with a single fee covering all products from that shop in one checkout. These are seller-provided estimates, not verified third-party carrier bookings. Platform/logistics-provider onboarding and external carrier quotes remain separate future work.

## Seller setup

Open Seller workspace -> Delivery options & pricing (`/sell/delivery`). An open shop can configure services while completing identity verification; offers still require the usual verified seller and approved listing before buyers can purchase.

For each service specify a name (for example Standard or Express), destination country code, optional state/region and city, currency, fee and estimated day range. Leave state/region blank for nationwide coverage; leave city blank for the whole state. A city requires a state/region. Estimates are 1–180 days after confirmed payment. Enter zero explicitly for free delivery. Sellers can edit or deactivate options; deactivation does not rewrite existing orders. Maximum 50 saved options per shop; edit/deactivate existing options as needed.

Matching uses exact country, case-insensitive Unicode-normalized state/region and city with collapsed whitespace. There is no substring or geolocation guessing. Nationwide and more specific matching services are all offered; sellers should deactivate services they no longer want available. The service currency must match the cart's single currency.

The endpoints `/api/seller/delivery-options` (GET, POST) and `/api/seller/delivery-options/:id` (PATCH) require an active session. Mutations require an allowed Origin, an open owned shop and version checks for edits. A seller cannot read or modify another shop's options. Edits are audited. These options do not change seller identity verification.

## Buyer checkout

Enter country, state/region and city, then choose Check prices & delivery options. Contact and street details are required before placing the order. The quote shows current products and one service group per seller. Select exactly one service from each seller, and the delivery total and products-plus-delivery total are shown.

If any seller has no active matching service, checkout is blocked with a clear message. Missing delivery is never treated as free shipping. Buyers can change the destination or remove that seller's items. A changed destination invalidates the displayed choices until reviewed again. The server also checks the destination, product/cart snapshot, service ownership, currency, current fee, coverage, activity, estimate and version before reserving stock. Changed/deactivated services require a fresh review.

A fee applies once per seller sub-order, not once per product or quantity unit. Two products from one seller share the selected service fee. Fees from different sellers are added. Currency arithmetic uses integer cents.

## Saved orders

Each SellerOrder stores an immutable deliverySnapshot with the selected service, its fee, estimated days, coverage/destination, version and SELLER_DELIVERY method. shippingAmount is the selected seller fee. Order.shippingTotal is the sum and total includes products plus delivery. These are shown in buyer order history, seller order workspace and admin order details. Older orders with no saved delivery service continue to show delivery pricing as pending.

New delivery information does not enable payment or dispatch of unpaid orders. The existing unpaid development checkout, 15-minute inventory reservations, retry protection and cancellation behavior remain. Payment/provider integration must use these agreed amounts and check the order state before collecting funds. There is no external carrier booking, guaranteed arrival date, tax engine, pickup selection or live tracking provider in this phase.

## APIs and migration

POST `/api/checkout/quote` now requires:

```
{ "destination": { "country": "NG", "region": "Lagos", "city": "Ikeja" } }
```

The response has delivery.groups[].options[]. If coverage is incomplete, `available` is false and `id` is null. Otherwise the reviewed quote lasts ten minutes. POST `/api/checkout/orders` additionally requires:

```
"deliverySelections": [ { "sellerId": "...", "optionId": "..." } ]
```

Do not send a delivery amount; the backend derives it. Quote IDs without delivery information cannot be used to place a new order; review checkout again. Successful retries of an existing order still return its original agreement even if rates have since changed.

The additive migration `20261115T2106_seller_delivery_options` has been applied to the current development database. It adds SellerDeliveryOption, CheckoutQuote.deliveryPayload and SellerOrder.deliverySnapshot. Existing product delivery-rate tables, orders, accounts, listings and captures are preserved. Existing ProductDeliveryRate entries are not automatically interpreted as shop-wide fees; the new page explicitly configures a fee per seller order. Restart the backend and refresh the frontend after updating.

## Validation

`npm run test:delivery`: coverage normalization, owner access and isolation, valid rate/estimate inputs, active matching services, currency mismatches, missing coverage, invalid selections, injected fees, changed destination, changed/deactivated services, fee charged once per seller and preserved order snapshots.

`npm run test:commerce`: the existing cart, order, inventory reservation, concurrent retry, last-stock race, cancellation and paid-fixture fulfilment tests, now using explicit delivery choices.

Frontend: `node --test --test-isolation=none tests/delivery-selection.test.js` verifies required selections, exact totals and area change detection. Changed pages are linted and compiled through the running development server. The browser flow uses temporary seller/buyer accounts and synthetic offers only; no payment is executed.
