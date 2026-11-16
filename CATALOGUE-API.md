# Catalogue API

Start with `npm start`. The default port is 4000; override it with `PORT` in .env.
`DATABASE_URL` must point at your migrated, seeded development database.
Set `FRONTEND_ORIGINS` to a comma-separated list of frontend origins when needed.
Defaults: http://localhost:5173 and http://localhost:3000. Credentials are not enabled.

- GET /api/health — process health (does not check database connectivity).
- GET /api/categories — category records with ordered subcategories.
- GET /api/catalogue-products — paginated catalogue; optional category and subcategory slugs and q (name or common-name search).
- GET /api/catalogue-products/:slug — catalogue details and paginated available seller offers.

Pagination: page defaults to 1, limit defaults to 20, maximum limit 100.
The detail endpoint's page and limit apply to its seller listings.
Responses use { data, pagination? }; errors use { error: { code, message, details? } }.
Unknown query parameters and invalid pagination return 400; missing products return 404.
Pagination contains page, limit, total, totalPages and hasNextPage.
Prices and listing quantities are serialized as decimal strings.
Only ACTIVE listings from active users with unreserved stock appear in details.
Seller account details are restricted to ID and selected public seller-profile fields.
A catalogue product without offers returns listings: [].

Example URLs:
http://localhost:4000/api/categories
http://localhost:4000/api/catalogue-products?category=food-crops&subcategory=cereals&page=1&limit=12
http://localhost:4000/api/catalogue-products?q=maize
http://localhost:4000/api/catalogue-products/food-crops-cereals-maize

Frontend example:
```js
const response = await fetch('http://localhost:4000/api/catalogue-products?limit=12');
const payload = await response.json();
if (!response.ok) throw new Error(payload.error?.message ?? 'Unable to load catalogue');
const products = payload.data;
// Cards use name, representativeImage, description and slug.
```

Image paths are returned as stored. Relative paths refer to assets in your frontend;
this API does not host those images. Missing images are null; render a placeholder.
Run `npm run test:api` for read-only integration tests against the seeded database.
The tests expect 5 categories, 22 subcategories and at least the 112 seeded catalogue products; seller-created catalogue products are allowed.
No registration, checkout or listing-write endpoints are included yet.
