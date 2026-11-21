# ABAROVIA email and security

abarovia.com is verified with Resend. The backend has a sending-only key configured privately. Automated mail uses noreply@abarovia.com and orders@abarovia.com, with replies routed to customersupport@abarovia.com. SpaceMail handles receiving mail.

Render email delivery is enabled with an activation cutoff; local tests keep delivery disabled and use synthetic recipients. Preserve EMAIL_DELIVERY_START_AT during deployment. Never copy private email, storage, encryption or database settings to the frontend hosting platform.

Registration queues a six-digit verification code and a Verify email button. Codes expire, resend invalidates old evidence, and wrong attempts are limited. Verification does not create a login session. Production login requires a server-validated Turnstile result after the coordinated rollout.

Cloudflare proxies /api to Render without caching private API responses. Keep allowed frontend origins exact, HTTPS enabled, and session cookies Secure/HttpOnly. Passwords travel over HTTPS and are hashed on the backend with Argon2.
