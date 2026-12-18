# ABAROVIA email and security

abarovia.com is verified with Resend. The backend has a sending-only key configured privately. Automated mail uses noreply@abarovia.com and orders@abarovia.com, with replies routed to customersupport@abarovia.com. SpaceMail handles receiving mail.

Render email delivery is enabled with an activation cutoff; local tests keep delivery disabled and use synthetic recipients. Preserve EMAIL_DELIVERY_START_AT during deployment. Never copy private email, storage, encryption or database settings to the frontend hosting platform.

Registration queues a six-digit verification code and a Verify email button. Codes expire, resend invalidates old evidence, and wrong attempts are limited. Verification does not create a login session. Production login requires a server-validated Turnstile result after the coordinated rollout.

Cloudflare proxies /api to Render without caching private API responses. Keep allowed frontend origins exact, HTTPS enabled, and session cookies Secure/HttpOnly. Passwords travel over HTTPS and are hashed on the backend with Argon2.

## Password reset

POST /api/auth/password-reset/request with { email } always answers the same way, whether or not an account exists. For an active account it emails a single-use link to /reset-password/#id=<id>&token=<token>; the link expires in 30 minutes, a new request replaces an older link, and requests within a minute of the last one send nothing. The token is derived with HMAC from EMAIL_TOKEN_KEY (or VERIFICATION_ENCRYPTION_KEY) and the record's ID, so only its SHA-256 hash is stored.

The website's /reset-password page reads id and token from the URL fragment and sends POST /api/auth/password-reset/confirm with { id, token, password } (12–128 characters). Success changes the password, revokes every session, invalidates outstanding reset and verification links, and marks the email as verified, because the person has just proved they control the inbox. That also hands an account registered by someone else with this address back to the inbox owner. Five wrong tokens lock a link. A "password changed" notice is emailed afterwards.

Signed-in users change their password with POST /api/auth/change-password and { currentPassword, newPassword }. Other devices are signed out; the current session stays.

## Bot checks on email-sending forms

Registration, resend-verification and password-reset requests send email to an address the caller chooses, so they can be scripted to spam strangers. Each accepts { humanConfirmed, botToken } from a Turnstile widget rendered with its own action: "register", "resend_verification" or "password_reset". A token solved for one form is rejected on another. The check is enforced only when SIGNUP_BOT_CHECK_REQUIRED=true, separately from the login check, so it can be switched on after the website sends tokens on those forms. GET /api/auth/login-options reports the setting under forms.

## Unverified accounts

npm run accounts:purge-unverified lists accounts whose email was never verified within 7 days; add -- --apply to delete them, or -- --days=N to change the age. Accounts with any role besides BUYER, or still referenced by other records, are kept.
