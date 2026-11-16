# Listing workflow audit — 15 November 2026

## Upload changes

- Captures up to 4 MiB use a single authenticated binary POST with bounded metadata.
  The server verifies size, SHA-256, live-capture metadata and image/container
  validity, writes atomically, and acknowledges READY in the same request.
- Two captures transfer concurrently. Large files retain three concurrent 256 KiB
  resumable pieces. Failed direct uploads fall back to the existing resumable
  protocol with the same UUID/checksum, including lost-response recovery.
- Confirmed READY media is skipped. A fresh listing no longer receives an
  immediately redundant metadata PATCH, and upload completion no longer requires
  an extra media GET. Checksums are cached for the lifetime of the Blob.
- XHR provides actual byte progress for direct browser uploads. The UI reports
  overall progress and server-acknowledged capture counts.
- Network requests and saved-Blob reads have separate timeouts. There is no
  blanket two-minute deadline that interrupts an otherwise progressing listing.
- Queued drafts start resuming as soon as recovery is complete rather than waiting
  for the periodic retry timer. A seller can pause an in-flight upload.

## Draft/capture integrity

- Each new listing has a unique physical capture key. The logical active-draft
  entry can change without moving or rewriting existing video Blobs.
- A capture and the latest draft/recovery metadata commit in one IndexedDB
  transaction. Uploading does not rewrite those recordings.
- A small device-draft index makes unfinished local drafts discoverable after
  switching listings, including drafts that never reached the server.
- Legacy draft keys remain readable. Canonical server draft aliases reference
  existing captures without copying video data.
- Cleanup checks the expected client draft ID before deleting metadata. Old
  cleanup cannot erase a newer draft. Server acknowledgement precedes cleanup.
- Clean drafts refresh stale server values/versions. Dirty unsent changes are
  preserved and conflicts require explicit resolution. Numeric normalization no
  longer treats punctuation changes to titles as identical.
- Server media responses also include the owner's current listing state, so a
  lost submission response can be recognized even when reopening the generic
  new-listing slot. Manual editing is still available after recovery.
- Starting another product opens empty fields with zero captures. Reopening a
  saved product restores its own captures and review state.

## Server consistency and media handling

- Product-level transaction locks serialize media registration, direct completion,
  submission and removal. Concurrent requests cannot exceed the twelve-capture
  limit or leave a submission pending after a required capture is removed.
- Draft-retry ownership is checked in the selected row; another account cannot
  reuse a client draft ID to retrieve its contents.
- Submitting an already pending/approved unchanged listing is idempotent. Deleting
  an already deleted capture does not withdraw a later submission again.
- Seller verification, current session, open shop, media ownership, stock bounds
  and review suspension checks remain in place.
- HTTP media ranges handle suffixes and oversized end positions correctly, and
  HEAD requests do not stream entire recordings.
- Camera/recording actions have immediate locks against double taps. Camera
  preview becomes visible before playback is awaited, and unfinished recordings
  retain their original draft association on component unmount.

## Validation

Frontend checks cover draft storage failures, atomic capture metadata, isolated
capture namespaces, stale-version reconciliation, lost submission responses,
minimum media requirements, direct uploads, chunk recovery, cancellation,
acknowledged-media skipping and bounded concurrency. Seller form/unit tests pass.

Backend checks cover seller ownership, session security, decimal/reserved stock,
custom products, live-media validation and resume, concurrent media limits,
idempotent submission/removal, shop review, admin moderation and public catalogue.

An isolated browser test used three real JPEG fixtures plus one synthetic WebM
transport fixture, then exercised save draft, full reload, edit, submission for
approval and starting a clean next listing. The synthetic video is for transfer
validation, not playback or physical-camera verification. Disposable server
fixtures were removed after testing.

## Timing evidence and limits

The original 1 MiB synthetic transport sample took 8.017 seconds. The earlier
parallel chunk sample took 3.817 seconds. The new direct path took 1.879 seconds
in one request. These samples use a local API and the real development database;
they exclude iPhone encoding, physical Wi-Fi/mobile transfer and production load.
They are development evidence, not guaranteed end-user completion times.

## Activate

Restart the NOSTRA-SERVER process with npm start, then refresh the HTTPS frontend.
No database migration or data reset is needed. Existing drafts/recordings are
preserved. Run npm run test:camera-drafts in the frontend and npm run
 test:listing-media in the backend for the focused regression suites.
