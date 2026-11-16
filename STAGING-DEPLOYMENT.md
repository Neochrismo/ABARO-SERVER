# ABARO staging: Netlify website + Render API

Status: configuration and local checks prepared. No cloud resource has been created, no database URL or encryption key has been uploaded, and no site has been published by this preparation. Example service names below are not reserved URLs.

## Resources and costs

Create a separate Netlify **staging** project, a separate backend Git repository, and a new Render web service backed by a new staging PostgreSQL database. Keep the existing frontend repository and any existing public Netlify project separate from this deployment. The backend folder is not currently a Git repository; its source, lockfile, contract and migration history must be added to a private repository before Render can build it.

The current media implementation writes to local disk. The prepared `render.yaml` selects a paid 0.5 CPU / 512 MB service (`0.5c-512mb`) in Frankfurt, with a 1 GB persistent disk mounted at `/var/data`. Use the same region for its new staging database where possible. This avoids losing captures and encrypted verification files on redeploy. Confirm the actual service, disk and database costs in the hosting dashboard before provisioning. Nothing paid has been ordered. Render documents [persistent disks](https://render.com/docs/disks), [free-service limitations](https://render.com/docs/free) and [pricing](https://render.com/pricing). A single disk-backed service is appropriate for this staging setup; it is not a multi-instance production media architecture.

## 1. Account access and source

Sign in to Netlify and connect Render to the intended workspace. Connect GitHub to each host using the account that owns `Neochrismo/NOSTRA`. Review requested repository access. Create a separate private backend repository and push the backend source. The frontend has existing local changes that must also be reviewed and pushed before a cloud build can contain them.

The updated ignore files exclude `.env`, `.env.*` except `.env.example`, local keys, certificate folders, generated hosting state and `work/`. Do not commit credentials, captured media, private evidence, local database exports or `node_modules`. No repository has been created, committed or pushed automatically by this preparation.

## 2. New database and stable key

The prepared Blueprint creates a NEW PostgreSQL 17 database in Frankfurt, with a 256 MB compute plan and 1 GB database storage, reserved for staging. It injects that database's internal connection string into the API's `DATABASE_URL`; it does not read or reuse the laptop connection. External database connections are disabled by `ipAllowList: []`. Do not replace that connection with the laptop database or copy its users, sessions or identity evidence.

Generate a NEW 32-byte random encryption key for staging, store it securely in Render as `VERIFICATION_ENCRYPTION_KEY` (64 hexadecimal characters), and back it up privately. Never reuse or reveal the laptop key, put it in Netlify, or regenerate it on redeploy. Losing it makes previously encrypted staging documents unreadable. Use synthetic identity documents while testing.

## 3. Reserve the Netlify staging origin

Create the separate staging project from the frontend repository, choosing the reviewed staging branch. Obtain its actual `https://…netlify.app` origin before configuring Render. The repository's `netlify.toml` provides:

- Node 24.
- Build command `npm run build:hosting`.
- Publish directory `dist`.
- Functions directory `netlify/functions`.
- Relative browser API base `/api`.

The first website build needs the API to be ready. Reserve the project name/origin first, then deploy it after the API is healthy. Do not overwrite an existing public site as part of creating staging.

## 4. Render Blueprint

Use the backend repository's `render.yaml`. Review its paid resource details before creating it. Set:

| Render setting | Value |
| --- | --- |
| `DATABASE_URL` | Automatically supplied from the new Blueprint-managed staging database |
| `FRONTEND_ORIGINS` | Exact Netlify staging origin, without a trailing slash |
| `VERIFICATION_ENCRYPTION_KEY` | New stable staging key, secret |
| `NODE_ENV` | `production` |
| `DEPLOYMENT_ENV` | `staging` |
| `NODE_VERSION` | `24` |
| `PAYMENT_MODE` | `disabled` |
| `TRUST_PROXY_HOPS` | `1`, for Render's proxy; verify rate-limit/client-IP behaviour after Netlify is connected |
| `MEDIA_STORAGE_DIR` | `/var/data/media` |
| `VERIFICATION_STORAGE_DIR` | `/var/data/private-verification` |

The build installs the locked packages, including the migration CLI. The pre-deploy command applies existing migrations to the supplied database and seeds the public catalogue:

```text
npx --no-install prisma db migrate --to @contract
npm run seed:catalogue -- --apply
```

The connection MUST be the new staging database before running this Blueprint. No reset or migration planning command is included. A local read-only preview from `@empty` to `@contract` resolves the existing graph through 17 migrations. Applying those migrations to the new cloud database remains a deployment check; the preview does not prove the apply has completed.

The app listens on the host-provided `PORT`. `/api/health` is process liveness; Render uses `/api/ready`, which also queries the database and returns 503 on database failure or a bounded timeout. Automatic deploys are disabled in the Blueprint so a push does not unexpectedly deploy later edits. Persistent-disk-backed redeploys can have brief downtime.

## 5. Netlify environment and build

Set the following values using the actual provisioned origins:

| Netlify variable | Example | Scope |
| --- | --- | --- |
| `DEPLOYMENT_ENV` | `staging` | Build and Functions |
| `VITE_SITE_URL` | `https://your-staging-site.netlify.app` | Build and Functions |
| `VITE_API_URL` | `/api` | Build |
| `VITE_SEO_INDEXABLE` | `false` | Build and Functions |
| `SEO_API_URL` | `https://your-staging-api.onrender.com/api` | Build |
| `SEO_PUBLIC_API_URL` | Same HTTPS API base ending in `/api` | Build and Functions |

The hosting preflight rejects local/HTTP endpoints, mismatched catalogue and proxy APIs, and an indexable staging build. The generated `/api/*` rewrite keeps login, media and private evidence on the website origin. Do not use a browser `VITE_API_URL` pointing directly to the Render domain. Product routes use the existing live HTML function for Open Graph cards. Runtime Functions variables must be set in Netlify settings; build configuration alone does not populate their runtime environment. See [Netlify environment scopes](https://docs.netlify.com/build/functions/environment-variables/) and [proxy rewrites](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/).

Netlify proxies have a 26-second timeout. Resumable capture chunks remain the recovery path for interrupted/slow requests. Check actual iPhone uploads through the public proxy before accepting the staging deployment.

## 6. Acceptance checks after deployment

1. Check the API's `/api/ready` and the website's `/api/ready`; both must return 200 with `ready`, while an unavailable database must not pass readiness.
2. Register staging accounts, sign in on laptop and iPhone, refresh, sign out and verify sessions. Confirm mutation origin checks and rate limits behind both proxies.
3. Confirm the iPhone can open the live camera over HTTPS without installing a local development certificate. Capture real playable photos/video, save a draft, disconnect/reconnect and resume uploads.
4. Verify seller verification/admin activation, listing approval, catalogue images, chats across products, notification badges and both delivery choices.
5. Check direct product links, original HTML Open Graph tags, public image access, private-file protection, noindex metadata and `robots.txt` on staging. Social apps may cache prior previews.
6. Redeploy the API and verify that uploaded media and encrypted verification files remain accessible only to their intended viewers.

Hosted payment simulation remains disabled by the existing production guard; real payments are not implemented. Do not weaken that guard to expose the local simulator publicly. The complete payment/fulfilment journey continues to be exercised by `npm run test:purchase-journey` in its isolated test process. A supported live payment integration is a later milestone.

Before onboarding real users, complete production build verification, backups (database plus disk plus separately protected encryption key), load checks, production media storage planning and the live payment-partner work. Staging `noindex` prevents indexing requests; it is not a password or access-control system.
