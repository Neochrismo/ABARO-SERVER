# Listing edits and offline live-camera captures

Restart NOSTRA-SERVER after these changes. The additive migration
20261115T1102_offline_camera_listing_media has been applied to the development database.

Seller workflow
1. Open /sell. Use Edit listing & live captures on an existing listing, or create a draft.
2. Edit title, description, price, grade, stock, minimum order, unit and location.
   The catalogue identity stays fixed after creation. Stock cannot fall below reserved stock.
   Currency/unit changes are refused after an order or reservation exists.
3. Open live camera; Take photo or Record video. There is no gallery/file picker or image-link field.
4. At least four captures are required, including at least one photo and one video.
   Up to twelve captures are allowed. Clips stop after 30 seconds; audio is not recorded.
5. Save draft & captures, or Publish when uploaded. This persists the upload intention on-device.
   Queued uploads resume on the online event and retry every 15 seconds while this editor is open.
6. A listing becomes public only after the required captures are READY on the server.
   Saving metadata edits or removing an uploaded capture returns it to DRAFT.

Device persistence
- Completed capture Blobs and draft fields use IndexedDB, scoped to account and listing.
- The app requests persistent browser storage. Storage is still subject to browser support,
  quota and explicit site-data deletion. Private-mode data can disappear when private browsing ends.
- Finish recording before navigating away. Switching away stops the camera and recording.
- Captures remain local until publication is acknowledged; publication then releases local copies.
- Closing the page pauses uploads. Reopen the same browser/device and account to resume its draft.
- This is not a service-worker/PWA background uploader and does not promise upload after browser closure.
- Load latest server details replaces local text/stock only and preserves captures after a conflict.
- Start another listing keeps the saved draft and its captures under that listing for later editing.

Upload protocol
POST /api/seller/products/:id/media registers a capture UUID, SHA-256, content type, expected
size, capturedAt, CAMERA source and (for video) integer durationSeconds.
The response reports chunkSize=262144 and uploadedParts, allowing retry after an interrupted request.
PUT /api/seller/products/:id/media/:mediaId/chunks/:index sends application/octet-stream.
POST /api/seller/products/:id/media/:mediaId/complete checks all bytes and the checksum.
GET /api/seller/products/:id/media lists owned captures. DELETE on a capture marks it deleted
and returns the listing to draft. GET /api/media/:id serves READY content, with video ranges.
Draft captures are readable only by their owner or an administrator; public captures require
an active listing with mediaReady, an active seller account and an open shop.

Photos are decoded with Sharp, with pixel and size limits. Video containers are checked for
WebM/MP4 headers and checksums; this development implementation does not run a video
transcoding/inspection worker. Duration and capture timestamps come from the camera client.
Camera-only UI is not cryptographic attestation: a modified client or virtual camera can
submit other media. Do not claim this independently proves the goods' freshness.
Production camera access requires HTTPS (localhost is allowed for development).

Storage
No cloud-storage credentials were configured. Development uploads are stored in
NOSTRA-SERVER/work/media and served through the guarded media endpoint. This folder is ignored
by Git. Back it up and use a persistent media volume or add object storage before deployment;
do not rely on an ephemeral application filesystem for real seller media.
MEDIA_STORAGE_DIR can select an explicit persistent directory.

Existing listings
The new mediaReady field defaults to false. Old listings with gallery URLs or insufficient
camera captures no longer appear as available public offers. Sellers must edit, capture and
republish them. Catalogue reference illustrations are separate from actual seller captures.
No old photos or videos are relabelled as live captures.

Checks
- npm run test:live-media (backend): drafts, edits, owner/version/stock checks, resumable chunks,
  private reads, four-plus-photo/video enforcement, invalid claims and corrupt photo rejection.
  The upload test uses a synthetic video container for transport; it does not replace device playback QA.
- npm run test:camera-upload (frontend): simulated network interruption and missing-chunk retry.
- npm run test:seller-form (frontend): validation, category changes and unit formatting.
- Seller, authentication, shop-settings and catalogue regression suites.
A disposable browser account verified form rendering and IndexedDB draft restoration after reload.
No real camera or microphone was activated during automated checks. Verify recording/playback
and completed-Blob restoration on target phones/browsers before production.

References
https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder
https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria

## Listing submission and review
Seller requests for ACTIVE now submit for review rather than publishing directly.
Product.reviewStatus now explicitly stores PENDING for submissions. Ordinary
drafts use DRAFT; approved listings use APPROVED. See ADMIN-DASHBOARD.md.
Public APIs require ACTIVE, APPROVED and mediaReady, so pending rows are hidden.
The additive admin_dashboard_reviews migration stores the explicit review state.
Existing active and pending states are preserved by scripts/backfill-review-status.js.

Administrators use /admin/listings (linked from Profile Settings) to inspect live
media, approve and publish, or return a submission to draft. The API requires an
existing ADMIN role, disallows self-review and compares updatedAt before deciding.
Edits and capture removals withdraw the listing to draft and require resubmission.
No administrator account is created automatically.

The editor shows a confirmation view after saving locally. While offline it says
uploading is unfinished; it only confirms submission after the server accepts it.
The editor stays mounted on that view so resumable uploads can continue. Leaving
pauses uploads. A successful draft offers Continue draft; successful draft saves
and submissions offer List a new product with a fresh form and Go back to home.
Unsent captures are retained on the device until acknowledged by the server.

## Upload responsiveness (15 November 2026)

The frontend uploads at most three 256 KiB pieces concurrently per capture and
waits for those workers to settle before reporting failure. It checks the
server's uploaded-parts list on retry, keeps the same part geometry, caches the
checksum after registration, and does not complete a cancelled upload. Captures
remain on the device until their server acknowledgement.

Saving a new capture appends that capture to the visible list after the local
transaction commits. It no longer rereads every stored photo/video. Video
previews use preload=none, and the camera does not wait for a persistence-permission
request before making the camera controls available.

Seller authentication includes the current shop profile in the session query.
Media mutation ownership and product state are read together. The server still
checks session validity, active account, open/complete shop, ownership and current
listing/media state on each request. There is no cross-request authorization cache.

A temporary 1 MiB synthetic-container transport check using the local API and real
development database measured 8017 ms before and 3817 ms after. Piece transfer
was 4403 ms before and 1043 ms after. This single sample excludes phone encoding,
Wi-Fi transfer and playback and is not a production load test or speed guarantee.
The reproducible command is node scripts/benchmark-live-upload.js --parallel;
fixtures and temporary media are cleaned up after the run. It does not use real
seller uploads. No schema migration is needed for this optimization.
