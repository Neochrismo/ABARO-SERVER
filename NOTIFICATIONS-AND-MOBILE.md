# Product chat, delivery preference and in-app notifications

Migration `20261116T0334_listing_delivery_and_in_app_notifications` is applied. It adds the Notification model and Product.deliveryMode; existing listings default to FLEXIBLE.

## Product and delivery flow

Every published seller offer shows its own Message seller action beside seller details, before the description and purchase form. Signed-out visitors are prompted to sign in; a buyer role is not required merely to message. The owner cannot message themselves. A catalogue entry without any seller offer has no owner to contact.

Listing deliveryMode values: FLEXIBLE (seller delivery or approved providers), SELLER_DELIVERY (seller offers its configured service), PLATFORM_OPTIONS (suggest approved providers). Seller-owned rates are omitted when a seller group contains a PLATFORM_OPTIONS item; approved route-matching providers and direct arrangements remain available. The preference is included in checkout quote fingerprints, so changes require a refreshed quote. Editing only the preference is persisted and still follows listing re-review rules.

The product page can check available delivery before ordering using destination country/region/city. It uses the seller's saved pickup location for the product and exposes only pickup locality, not the street address or contact details. Sellers must keep that location accurate for collection. Provider matching requires approved/active account, provider, route, origin/destination coverage and matching currency.

Direct checkout now requires directArrangementConfirmed=true for each direct seller group. The UI asks the buyer to confirm they have already agreed arrangements and any separate delivery cost with the seller. This is recorded as a BUYER_DECLARATION with a confirmation time. No automatic agreement is inferred from chat, and no delivery fee or provider booking is created for a direct arrangement.

## Notification model and delivery

Notification fields include owner userId, optional orderId, requiresPayment, type/title/body/href/entityId, unique eventKey, readAt and createdAt. Owner/read/time indexes support lists and unread counts. Notifications are generated transactionally with incoming messages, new seller orders, seller fulfilment/cancellation/expiry updates, provider progress and admin delivery reassignment/resumption.

Provider assignment notifications created with unpaid checkout orders have requiresPayment=true. They cannot be listed, counted or marked read until the linked order is PAID and not cancelled. This lets a future real payment confirmation release the alert without notifying providers about unpaid requests. No payment-confirmation endpoint or money movement is introduced.

`GET /api/notifications` is an owner-only paginated list. `/summary` returns visible unread notification count and unread incoming message count. POST `/read-all` and `/:id/read` require an allowed origin/session and update only the owner's visible notifications. Other users' IDs return 404. Notification read state and message read state are separate: reading a conversation marks its incoming messages and related MESSAGE alerts read; opening only the alerts list does not read messages.

Each message UUID yields one alert; idempotent retries do not duplicate alerts. Order and delivery status alerts distinguish delivery progress from order cancellation, so a declined provider request does not tell the buyer their order was cancelled. Status alerts target the buyer and the affected seller, not unrelated shops in a multi-seller checkout.

Notifications are currently in-app. The shared summary check runs every ten seconds while the page is visible and on focus/read activity. No browser push, SMS or email permission is requested. Names/messages are not exposed to unrelated accounts, and message notification previews do not contain private message text.

## Mobile presentation

The responsive header includes search and a mobile menu. Phone layouts use a bottom navigation bar with Home, Messages, Cart, Alerts and Account, including unread badges and safe-area padding. Desktop uses message/bell icons in the header. Admin headers also expose messages/alerts. Mobile forms use 16px controls to avoid iOS focus zoom; content wraps safely, card layouts stack, and admin navigation scrolls horizontally. Product photo/video carousel behaviour is preserved. The checkout order summary stays visible on larger screens. Product/checkout/account screens do not show the catalogue filter overlay.

Validation includes delivery-booking/notification integration tests, existing commerce/delivery regression tests, listing-draft and seller-form unit tests, changed-file lint, a compiled browser preview and responsive visual checks. Normal Vite execution is restricted in this agent session; preview compilation uses the existing esbuild binary and Tailwind runtime without changing the project's startup commands.

Restart the backend and refresh the frontend after these edits. No reset is needed.
