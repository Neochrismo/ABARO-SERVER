# Delivery booking and buyer/seller messages

Applied migrations:
- 20261115T2245_delivery_booking_routes_and_messages: pickup details, provider origins, delivery progress/history, order conversation keys and idempotent message references.
- 20261115T2256_delivery_route_and_inbox_indexes: route and conversation lookup indexes.

## Checkout choices
Each seller group requires one explicit choice. Available options include matching approved provider routes, seller-managed services and `Arrange delivery directly with the seller`.

Direct arrangements remain available for an otherwise valid cart. No delivery charge is added at checkout; this does not mean delivery is free. Any separate delivery cost/timing must be agreed with the seller before ordering. Checkout now requires the buyer's explicit confirmation and records DIRECT_ARRANGEMENT, deliveryCostAgreed=true, BUYER_DECLARATION and its confirmation time. This records the buyer's declaration rather than inferring an agreement from chat. No provider booking is created. One order conversation is created transactionally; checkout retries cannot duplicate it. See NOTIFICATIONS-AND-MOBILE.md for product-page messaging, delivery preferences and notification behaviour.

Provider options require an active account, verified/activated provider, active availability, an approved rate in the order currency, an explicit pickup country matching the seller, and matching pickup/destination regions/cities. A seller without pickup details can still offer their own delivery or direct arrangements. Legacy provider coverage without a pickup origin is not silently treated as a valid route: update the application and have the administrator approve it.

Sellers set pickup country, region, city, street address, contact person and telephone under Delivery options & pricing. Only pickup locality is exposed in a checkout quote. The assigned provider sees the saved street address/contact after payment. Provider rates use pickup/destination country plus optional region/city. Any change to pickup, rate, provider version or availability invalidates an old provider quote.

## Bookings and progress
The agreed delivery snapshot is stored per seller order. Provider selections create one DeliveryPlan per seller order; all fees/stock/order records remain in the same transaction. Stored provider-credit amounts are quote allocations, not an executed payment or ledger credit.

No payment endpoint was added. Orders still start UNPAID. A provider cannot see recipient details or act on an unpaid booking. Confirmed PAID fixture orders were used only in isolated integration tests.

Provider flow: REQUESTED → ACCEPTED → COLLECTED → IN_TRANSIT → DELIVERED. REQUESTED may be DECLINED. ACCEPTED/COLLECTED/IN_TRANSIT may enter ISSUE; admin review is required to resume the previous stage. Collection requires seller order PROCESSING (inventory reservation committed by existing seller fulfilment). Collection updates the seller order to SHIPPED; delivery updates it to DELIVERED and recomputes the aggregate order state. Sellers cannot bypass provider progress by marking a provider-managed order shipped/delivered themselves.

Admin → Delivery bookings lists paid bookings with status/history and filters. REQUESTED or DECLINED requests can be reassigned to a different approved matching provider at exactly the same agreed fee/currency. No automatic price increase, refund or settlement is performed. If no same-fee replacement exists, the admin must contact the buyer/seller before a different arrangement. Accepted or collected jobs cannot be reassigned using this action. Own-order/provider review is blocked. Decisions require a reason and a current record version.

## Messages
- `/messages`: paginated conversation list, accessible from desktop/mobile navigation and Your dashboards.
- `/messages/:conversationId`: private text conversation with read receipts, older/newer pages and a refresh control. Active conversations check for new messages every ten seconds while visible. Polling errors preserve loaded messages, and a failed send preserves text for retry.
- Message seller on a public offer opens a product conversation. Message seller / Message buyer on an order opens a shared order conversation. Direct-delivery checkout creates the order conversation automatically.
- Ownership is derived from the listing/order, never client-supplied participant IDs. Only the two participants can read/send/mark messages read; administrator status alone does not grant chat access. Disabled accounts cannot send/receive new messages.
- Text is limited to 2,000 characters and rendered as text. Each send has a client UUID scoped to its conversation, making retries idempotent. Mutation origins are checked and messages are rate limited. Files, audio/video chat, push notifications, moderation/reporting and offline message outbox are not included.

## Validation
`npm run test:delivery-booking` covers direct checkout, privacy/ownership/read receipts, idempotency, pickup/rate/provider changes, unpaid blocking, decline/reassignment and complete paid fixture fulfilment with issue review.
`npm run test:delivery`, `npm run test:commerce` and `npm run test:logistics` preserve existing seller delivery, checkout/stock and provider approval workflows.
Frontend delivery-selection unit tests and lint pass. A direct esbuild preview is used for browser checks because this execution session cannot spawn Vite helper processes; the normal project startup commands remain unchanged.

Restart the backend to load the updated routes. No reset or manual data deletion is needed.
