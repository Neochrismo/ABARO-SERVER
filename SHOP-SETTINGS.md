# Profile Settings and shop requests

The account menus link to /profile. This page now provides shop management.
Restart the backend after updating these files. Migration
20261115T1034_shop_settings_and_unit_labels adds ShopChangeRequest, SellerProfile.deletedAt
and Product.unitLabel. It was applied to the development database without dropping existing data.

Unverified shops: PATCH /api/seller/profile saves the complete required details directly.
Verified shops: the same direct edit returns 403; use POST /api/seller/profile/requests.
The check is enforced in the database update predicate as well as the UI.
All shop settings and requests are scoped to the authenticated account.

GET /api/seller/profile/requests lists the account's latest 50 requests.
POST /api/seller/profile/requests accepts:
- { type: "EDIT", reason, proposedDetails: { name, kind, displayName, description, country, state, lga } }
- { type: "DELETE", reason }
Reasons require 10–2000 characters. Edits are requests only for verified shops.
Only one request may be pending per shop. Pending requests do not alter the live shop.
PATCH /api/seller/profile/requests/:id/cancel cancels the account's pending request.

Administrators review at /admin/shop-requests. This page and its API require an existing
ADMIN role; this implementation does not promote any real account or create an administrator.
GET /api/admin/shop-requests?status=PENDING returns up to 100 requests.
PATCH /api/admin/shop-requests/:id accepts { decision: "APPROVED"|"REJECTED", reviewNote }.
Notes require 3–2000 characters. Reviewers cannot review their own requests.
Approval checks the submitted snapshot so stale proposals cannot overwrite newer details.
Approved edits keep the shop verified. Rejected or cancelled requests leave details unchanged.

Approved deletion is shop closure rather than physical record deletion: deletedAt is set,
listings are archived, the SELLER role is removed and public listing queries exclude the shop.
The buyer account, orders, ledger and request history are retained. Closed shops cannot list
or reopen through the onboarding/edit endpoints. Shop identity-verification review itself is
not implemented here; this flow honors the existing verificationStatus field.

Products entered through the custom-name option remain normal members of their chosen
subcategory. Seller cards show the category/subcategory/product path and the listing details.
The word OTHER is an internal selling-unit enum, not a category. Standard units are shown
as kg, bag, carton, etc. A new OTHER listing must supply unitLabel (1–30 characters); the
frontend labels this choice Custom unit. Older OTHER rows without labels display unit
without guessing an actual selling quantity. No old unit data was invented or overwritten.

Checks:
- npm run test:shop-settings (backend): temporary test accounts, review lifecycle and closure.
- npm run test:seller (backend): listing creation, scope and custom catalogue names.
- npm run test:auth and npm run test:api (backend): regression suites.
- npm run test:seller-form (frontend): selection, validation and displayed unit labels.
Test-created requests/accounts/listings are removed afterward. No messages or emails are sent.
