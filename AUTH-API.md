# Account registration and login

Restart the backend with npm start after these changes. No schema migration is required.
The existing User, UserRole and RefreshToken tables are used.

POST /api/auth/register
Body: { name, email, password, phone?, termsAgreed: true }
Name: 2–100 characters. Email is trimmed and normalized to lowercase.
Password: 12–128 characters; stored with Argon2id.
Optional phone: international E.164 form, for example +2348012345678.
Success: 201 { data: { user } }. Registration does not automatically log in.
All new accounts receive BUYER. Roles supplied by callers are rejected.
Username is not part of this schema and has been removed from the signup form.

POST /api/auth/login
Body: { email, password, rememberMe?: boolean }
Success: 200 { data: { user } }, plus an HttpOnly session cookie.
Ordinary sessions expire server-side after 12 hours; the cookie is browser-session scoped.
Remember-me sessions last 30 days. Login revokes the session cookie it replaces.
Only the SHA-256 hash of the random 256-bit token is stored, using RefreshToken as
an opaque server-session store. There is no JWT or browser-readable bearer token.

GET /api/auth/me
Success: 200 { data: { user } }. Missing, revoked, expired or inactive-account sessions: 401.

POST /api/auth/logout
Success: 204; revokes the current session and clears its cookie. Safe to repeat.

All auth responses use Cache-Control: no-store. Mutation requests must carry an Origin
matching FRONTEND_ORIGINS. CORS allows credentials only for configured origins.
The frontend uses credentials: include and restores sessions from /me on startup.
Set FRONTEND_ORIGINS to the actual frontend origins; defaults are localhost:5173 and localhost:3000.
Use localhost consistently rather than mixing localhost and 127.0.0.1.
Cookies are SameSite=Lax, with Path=/api. Production NODE_ENV enables Secure cookies
and requires HTTPS. A frontend and API on unrelated sites need a separately designed
cross-site session/CSRF configuration; this setup targets local development and same-site hosting.
Registration and login share a per-process IP rate limit of 20 attempts per 15 minutes.
A multi-instance production deployment needs a shared limiter store and correct proxy configuration.

Run npm run test:auth for integration tests. They create one uniquely named disposable
account at example.invalid, verify session behavior and remove that account and its sessions.
They do not delete other accounts. No real email or SMS is sent.

Password reset and change: see EMAIL-AND-SECURITY.md (POST /api/auth/password-reset/request,
/password-reset/confirm and /change-password). Seller onboarding and authenticated
checkout endpoints are not implemented in this step. Registration keeps verification
fields at their existing unverified defaults. Terms acceptance is validated on this
request, but a versioned legal-consent history is not stored by this schema.
