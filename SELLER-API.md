# Seller onboarding and listings

Restart NOSTRA-SERVER with npm start. No schema migration is required.
Open /sell on the frontend, sign in and create a seller profile.

All /api/seller routes require a valid session for an active account. Mutating requests
also require an allowed Origin. Responses are private and use Cache-Control: no-store.

GET /api/seller/profile -> { data: { profile } }; profile is null before onboarding.
POST /api/seller/profile -> 201 { data: { profile } }
Body: { name, kind: INDIVIDUAL|BUSINESS, displayName, description, country, state, lga }
All fields are required and whitespace-only input is rejected. name updates the account's full name; displayName is the distinct seller/business name.
PATCH /api/seller/profile accepts the same required body to complete an existing profile.
Direct editing is allowed only before verification; verified shops must submit an edit request in Profile Settings. See SHOP-SETTINGS.md. Existing incomplete profiles
must be completed before listing endpoints can be used.
Country is a two-letter code. The server generates a unique seller slug, keeps verification
PENDING, creates one profile per account and adds SELLER without removing BUYER.
Callers cannot supply seller IDs, verification flags, ratings or admin permissions.

GET /api/seller/products?page=1 -> { data: [...], pagination }
Returns only the signed-in seller's listings, including drafts and archives, 20 per page.

POST /api/seller/products -> 201 { data: listing }
Required: categoryId, subcategoryId, title, description, price, currency, unit, stockQuantity,
originCountry, and exactly one of catalogueProductId or customProductName. Optional: grade, unitLabel (required when unit is OTHER), minOrderQuantity (default 1), images (default []),
originState, originLga, status (DRAFT default, or ACTIVE).
Send decimals as strings, for example price: "1500.25", stockQuantity: "50.125".
Price must be positive, max 10 integer digits and two decimal places.
Quantities support nine integer digits and three decimal places; minimum order is positive.
An ACTIVE listing requires stock at least equal to its minimum order.
Supported units: KG, GRAM, TONNE, BAG, SACK, BASKET, BUNCH, CRATE, PIECE, LITRE, BUNDLE, OTHER.
Images: up to eight HTTPS links or existing local public asset paths. File uploads are not yet included.
Ownership is assigned by the server. The selected subcategory must belong to the selected
category; an existing catalogue product must belong to that subcategory.
For a customProductName (2–100 characters), the server normalizes spacing and reuses a
case-insensitive name match within the subcategory, or creates a shared catalogue identity.
The catalogue identity and seller listing are created in one transaction; seller-specific
descriptions remain on the listing rather than becoming the general catalogue description.
The frontend uses cascading Category, Subcategory and Product selectors, plus a custom-name
option. Changing a parent clears incompatible child selections. A seller cannot
supply sellerId, reservedQuantity, rating or featured flags. Membership IDs are validated.

PATCH /api/seller/products/:id/status
Body: { status: DRAFT|ACTIVE|ARCHIVED }. Only the owner may change status.
Publishing checks available stock with exact decimal arithmetic and guards against a
concurrent stock change. Draft and archived offers are hidden by the public catalogue API.

Frontend /sell supports onboarding, creating drafts or published listings, browsing your
listings and changing their publication status. Public catalogue detail pages show published
offers with seller names, prices, grades, units and stock.
Price/stock editing, verification review, delivery setup, image uploads
and checkout are future steps. This flow does not mark a seller as verified.

Run npm run test:seller. Tests create two disposable accounts, publish and archive a
fixture offer, check ownership and input validation, and then delete only their test records.
