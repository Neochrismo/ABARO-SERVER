import { normalizeCaptureContentType } from "../lib/capture-content-type.js";
import rateLimit from "express-rate-limit";
import { Router, raw } from "express";
import { randomUUID, randomInt } from "node:crypto";
import { spawn } from "node:child_process";
import ffprobe from "@ffprobe-installer/ffprobe";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";

import { requireOrigin, requireSession } from "../middleware/session.js";

import {
  requireAdmin,
  assertIndependent,
  audit,
  requireChanged,
} from "../lib/admin.js";

import { profileInput, ShopError } from "../lib/shop-settings.js";

import { mediaRange } from "../lib/media-range.js";

import {
  CONSENT_VERSION,
  PRIVATE_MAX_BYTES,
  verificationEnabled,
  encryptPrivate,
  decryptPrivate,
  storePrivate,
  readPrivate,
  removePrivate,
  profileSnapshot,
  submissionView,
  listingMonth,
  parseEvidence,
} from "../lib/seller-verification.js";

const uuid = z.string().uuid();

const slotInput = z.enum(["identityPhoto", "selfieVideo", "businessDocument"]);

const typeInput = z.preprocess(
  normalizeCaptureContentType,
  z.enum(
    ["image/jpeg", "image/png", "application/pdf", "video/webm", "video/mp4"],
    {
      error:
        "This evidence format is not supported. Use a JPEG/PNG image, PDF document, or MP4/WebM recording.",
    },
  ),
);

const MIN_VIDEO_SECONDS = 5;
const MAX_VIDEO_SECONDS = 20;

const challengeExpiry = () => new Date(Date.now() + 10 * 60_000);

const daysFromNow = (days) => new Date(Date.now() + days * 86_400_000);

function nextChallenge(previous) {
  let value;

  do {
    value = String(randomInt(100000, 1000000));
  } while (value === previous);

  return value;
}

function fail(code, message, status = 400) {
  throw new ShopError(code, message, status);
}

function ensureEnabled() {
  if (!verificationEnabled()) {
    fail(
      "VERIFICATION_UNAVAILABLE",
      "Seller verification is temporarily unavailable.",
      503,
    );
  }
}

async function ownProfile(tx, req, lock = false) {
  let query = tx.orm.public.SellerProfile.where({
    sellerId: req.account.id,
  });

  if (lock) query = query.forNoKeyUpdate();

  const profile = await query.first();

  if (!profile || profile.deletedAt) {
    fail("SHOP_NOT_FOUND", "Create an open seller profile first.", 404);
  }

  return profile;
}

async function ownSubmission(tx, req, profile) {
  const id = uuid.parse(req.params.id);

  const row = await tx.orm.public.SellerVerificationSubmission.where({
    id,
    profileId: profile.id,
  }).first();

  if (!row) {
    fail("NOT_FOUND", "Verification submission not found.", 404);
  }

  return row;
}

function editable(row, requireChallenge = false) {
  if (row.state !== "DRAFT") {
    fail("VERIFICATION_LOCKED", "This submission cannot be edited.", 409);
  }

  if (row.purgedAt || new Date(row.retentionExpiresAt) <= new Date()) {
    fail(
      "VERIFICATION_EXPIRED",
      "This verification submission is no longer available.",
      409,
    );
  }

  if (requireChallenge && new Date(row.challengeExpiresAt) <= new Date()) {
    fail(
      "CHALLENGE_EXPIRED",
      "Your recording challenge expired. Start a new verification submission.",
      409,
    );
  }
}

function runProbe(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.FFPROBE_PATH || ffprobe.path,
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", file],
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    let output = "";
    let errorOutput = "";
    let settled = false;

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      const error = new Error("Media inspection timed out");
      error.code = "ETIMEDOUT";
      finish(error);
    }, 15000);

    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (error) reject(error);
      else resolve(value);
    }

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();

      if (output.length > 1_000_000) {
        child.kill("SIGKILL");
      }
    });

    child.stderr.on("data", (chunk) => {
      errorOutput += chunk.toString();

      if (errorOutput.length > 100_000) {
        child.kill("SIGKILL");
      }
    });

    child.on("error", (error) => {
      finish(error);
    });

    child.on("close", (code) => {
      if (code !== 0 || output.length > 1_000_000) {
        finish(new Error("Media probe failed"));
        return;
      }

      try {
        finish(null, JSON.parse(output));
      } catch {
        finish(new Error("Invalid media metadata"));
      }
    });
  });
}

async function inspectVideo(bytes, type) {
  const directory = await mkdtemp(join(tmpdir(), "seller-video-"));

  const extension = type === "video/mp4" ? "mp4" : "webm";

  const file = join(directory, `capture.${extension}`);

  try {
    await writeFile(file, bytes, { flag: "wx" });

    let probe;

    try {
      probe = await runProbe(file);
    } catch (error) {
      if (["ENOENT", "EPERM", "EACCES", "ETIMEDOUT"].includes(error.code)) {
        fail(
          "VIDEO_VALIDATION_UNAVAILABLE",
          "The server could not validate this video. Please try again later.",
          503,
        );
      }
      fail(
        "INVALID_VIDEO",
        "This recording could not be read. Please record a new verification video.",
      );
    }

    const formatName = String(probe.format?.format_name || "").toLowerCase();

    const correctContainer =
      type === "video/mp4"
        ? formatName
            .split(",")
            .some((name) =>
              ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"].includes(name),
            )
        : formatName.split(",").includes("matroska") ||
          formatName.split(",").includes("webm");

    if (!correctContainer) {
      fail(
        "INVALID_VIDEO",
        "The video format does not match its declared type.",
      );
    }

    const streams = probe.streams || [];

    const videoStreams = streams.filter(
      (stream) => stream.codec_type === "video",
    );

    const audioStreams = streams.filter(
      (stream) => stream.codec_type === "audio",
    );

    if (videoStreams.length !== 1 || audioStreams.length < 1) {
      fail(
        "INVALID_VIDEO",
        "The verification video must contain one video stream and an audio stream.",
      );
    }

    const video = videoStreams[0];

    if (
      !Number.isFinite(Number(video.width)) ||
      !Number.isFinite(Number(video.height)) ||
      Number(video.width) < 128 ||
      Number(video.height) < 128 ||
      Number(video.width) * Number(video.height) > 24_000_000
    ) {
      fail("INVALID_VIDEO", "The verification video resolution is invalid.");
    }

    const allowedVideoCodecs =
      type === "video/webm" ? ["vp8", "vp9", "av1"] : ["h264", "hevc", "av1"];

    const allowedAudioCodecs =
      type === "video/webm" ? ["opus", "vorbis"] : ["aac", "mp3", "alac"];

    if (
      !allowedVideoCodecs.includes(video.codec_name) ||
      !audioStreams.every((stream) =>
        allowedAudioCodecs.includes(stream.codec_name),
      )
    ) {
      fail("INVALID_VIDEO", "The video contains unsupported media codecs.");
    }

    const duration = Number(probe.format?.duration || video.duration);

    if (
      !Number.isFinite(duration) ||
      duration < MIN_VIDEO_SECONDS ||
      duration > MAX_VIDEO_SECONDS + 0.5
    ) {
      fail(
        "INVALID_VIDEO_DURATION",
        "Record a selfie video between 5 and 20 seconds.",
      );
    }

    return {
      durationSeconds: Math.round(duration * 100) / 100,
    };
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function validateEvidence(bytes, type, slot) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > PRIVATE_MAX_BYTES
  ) {
    fail("INVALID_EVIDENCE", "Choose a file smaller than 12 MiB.");
  }

  if (slot === "selfieVideo") {
    if (!["video/webm", "video/mp4"].includes(type)) {
      fail("INVALID_EVIDENCE", "Upload an MP4 or WebM selfie video.");
    }

    return inspectVideo(bytes, type);
  }

  if (["image/jpeg", "image/png"].includes(type)) {
    let metadata;

    try {
      const image = sharp(bytes, {
        limitInputPixels: 24_000_000,
        failOn: "error",
      });

      metadata = await image.metadata();

      await sharp(bytes, {
        limitInputPixels: 24_000_000,
        failOn: "error",
      })
        .resize(1, 1)
        .toBuffer();
    } catch {
      fail("INVALID_EVIDENCE", "The image is invalid or damaged.");
    }

    const expectedFormat = type === "image/jpeg" ? "jpeg" : "png";

    if (
      metadata.format !== expectedFormat ||
      metadata.width < 128 ||
      metadata.height < 128
    ) {
      fail(
        "INVALID_EVIDENCE",
        "Use a valid JPG or PNG image at least 128 by 128 pixels.",
      );
    }

    return { durationSeconds: null };
  }

  if (slot === "businessDocument" && type === "application/pdf") {
    if (
      bytes.length < 8 ||
      bytes.subarray(0, 5).toString("ascii") !== "%PDF-"
    ) {
      fail("INVALID_EVIDENCE", "Upload a valid PDF document.");
    }

    // A PDF header alone is not sufficient for
    // production-grade PDF validation.
    // Use a sandboxed PDF parser and malware scanner
    // before allowing administrators to open it.
    return { durationSeconds: null };
  }

  fail("INVALID_EVIDENCE", "Unsupported evidence format.");
}

async function serveEvidence(db, req, res, admin) {
  const row = await db.orm.public.SellerVerificationSubmission.where({
    id: uuid.parse(req.params.id),
  })
    .include("profile")
    .first();

  if (
    !row ||
    row.purgedAt ||
    new Date(row.retentionExpiresAt) <= new Date() ||
    (!admin && row.profile.sellerId !== req.account.id)
  ) {
    fail("NOT_FOUND", "Evidence not found.", 404);
  }

  if (admin) {
    assertIndependent(req.account.id, row.profile.sellerId);
  }

  const slot = slotInput.parse(req.params.slot);
  const evidence = parseEvidence(row.evidence)[slot];

  if (!evidence) {
    fail("NOT_FOUND", "Evidence not found.", 404);
  }

  let bytes;

  try {
    bytes = await readPrivate(evidence.key, `${row.id}:${slot}`);
  } catch {
    fail(
      "EVIDENCE_UNAVAILABLE",
      "Private evidence is temporarily unavailable.",
      503,
    );
  }

  await audit(
    db,
    req.account.id,
    "VERIFICATION_EVIDENCE_VIEW",
    "SellerVerificationSubmission",
    row.id,
    { slot, reviewer: admin },
  );

  res.set({
    "Cache-Control": "private, no-store",
    "Content-Type": evidence.contentType,
    "Content-Disposition": "attachment",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Accept-Ranges": "bytes",
  });

  const range = mediaRange(req.headers.range, bytes.length);

  if (!range) {
    return res
      .status(416)
      .set("Content-Range", `bytes */${bytes.length}`)
      .end();
  }

  if (range.partial) {
    res
      .status(206)
      .set(
        "Content-Range",
        `bytes ${range.start}-${range.end}/${bytes.length}`,
      );
  }

  res.set("Content-Length", String(range.end - range.start + 1));

  return req.method === "HEAD"
    ? res.end()
    : res.end(bytes.subarray(range.start, range.end + 1));
}

export function sellerVerificationRouter({ db }) {
  const router = Router();

  // This router must be mounted after
  // requireOrigin and requireSession middleware.
  router.use(
    rateLimit({
      windowMs: 3_600_000,
      limit: 100,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        error: {
          code: "VERIFICATION_RATE_LIMIT",
          message: "Too many verification attempts. Please try again later.",
        },
      },
    }),
  );

  router.get("/", async (req, res) => {
    const profile = await ownProfile(db, req);

    const row = await db.orm.public.SellerVerificationSubmission.where({
      profileId: profile.id,
    })
      .orderBy((s) => s.createdAt.desc())
      .first();

    const period = listingMonth();

    const usage = await db.orm.public.ListingQuotaEvent.where({
      profileId: profile.id,
      period,
    })
      .select("subcategoryId")
      .all();

    const usedBySubcategory = {};

    for (const item of usage) {
      usedBySubcategory[item.subcategoryId] =
        (usedBySubcategory[item.subcategoryId] || 0) + 1;
    }

    res.json({
      data: {
        enabled: verificationEnabled(),
        profileStatus: profile.verificationStatus,
        profileChanged: Boolean(
          row &&
          row.profileSnapshot !== profileSnapshot(profile, req.account.name),
        ),
        submission: submissionView(row),
        consentVersion: CONSENT_VERSION,
        quota: {
          limit: 5,
          period,
          timeZone: "Africa/Lagos",
          kind: profile.kind,
          usedBySubcategory,
        },
      },
    });
  });

  router.get("/eligibility", async (req, res) => {
    const input = z
      .object({
        subcategoryId: uuid,
        productId: uuid.optional(),
      })
      .strict()
      .parse(req.query);

    const profile = await ownProfile(db, req);

    if (
      profile.verificationStatus !== "VERIFIED" ||
      !profile.dashboardEnabled
    ) {
      return res.json({
        data: {
          allowed: false,
          message:
            "Complete seller verification and activate your dashboard before submitting for approval.",
        },
      });
    }

    if (input.productId) {
      const product = await db.orm.public.Product.where({
        id: input.productId,
        sellerId: req.account.id,
        subcategoryId: input.subcategoryId,
      })
        .select("id")
        .first();

      if (!product) {
        fail("NOT_FOUND", "Listing not found.", 404);
      }

      const counted = await db.orm.public.ListingQuotaEvent.where({
        productId: product.id,
      }).first();

      if (counted) {
        return res.json({
          data: { allowed: true },
        });
      }
    }

    if (profile.kind === "BUSINESS") {
      return res.json({
        data: { allowed: true },
      });
    }

    const { total } = await db.orm.public.ListingQuotaEvent.where({
      profileId: profile.id,
      subcategoryId: input.subcategoryId,
      period: listingMonth(),
    }).aggregate((a) => ({
      total: a.count(),
    }));

    const remaining = Math.max(0, 5 - Number(total));

    res.json({
      data: {
        allowed: remaining > 0,
        remaining,
        message:
          remaining === 0
            ? "You have used all five new listing submissions for this subcategory this month."
            : null,
      },
    });
  });

  router.post("/", async (req, res) => {
    ensureEnabled();

    z.object({}).strict().parse(req.body);

    const result = await db.transaction(async (tx) => {
      const profile = await ownProfile(tx, req, true);

      profileInput.parse({
        name: req.account.name,
        kind: profile.kind,
        displayName: profile.displayName,
        description: profile.description,
        country: profile.country,
        state: profile.state,
        lga: profile.lga,
      });

      if (profile.verificationStatus === "VERIFIED") {
        fail("ALREADY_VERIFIED", "Your shop is already verified.", 409);
      }

      if (profile.country !== "NG") {
        fail(
          "COUNTRY_NOT_SUPPORTED",
          "Online verification currently supports Nigerian sellers.",
          400,
        );
      }

      const active = await tx.orm.public.SellerVerificationSubmission.where({
        activeDraftKey: profile.id,
      }).first();

      if (active?.state === "PENDING") {
        return active;
      }

      const snapshot = profileSnapshot(profile, req.account.name);

      if (
        active?.state === "DRAFT" &&
        new Date(active.challengeExpiresAt) > new Date() &&
        active.profileSnapshot === snapshot
      ) {
        return active;
      }

      if (active) {
        await tx.orm.public.SellerVerificationSubmission.where({
          id: active.id,
        }).update({
          activeDraftKey: null,
          state: active.state === "DRAFT" ? "EXPIRED" : active.state,
        });
      }

      return tx.orm.public.SellerVerificationSubmission.create({
        profileId: profile.id,
        activeDraftKey: profile.id,
        profileSnapshot: snapshot,
        country: profile.country,
        sellerKind: profile.kind,
        challenge: nextChallenge(),
        challengeExpiresAt: challengeExpiry(),
        retentionExpiresAt: daysFromNow(180),
      });
    });

    res.status(201).json({
      data: submissionView(result),
    });
  });

  router.post("/:id/challenge", async (req, res) => {
    const input = z
      .object({
        expectedChallenge: z.string().regex(/^[0-9]{6}$/),
      })
      .strict()
      .parse(req.body);

    let removedKey = null;

    const result = await db.transaction(async (tx) => {
      const profile = await ownProfile(tx, req, true);

      const row = await ownSubmission(tx, req, profile);

      editable(row);

      if (row.profileSnapshot !== profileSnapshot(profile, req.account.name)) {
        fail(
          "PROFILE_CHANGED",
          "Shop details changed. Start a fresh submission.",
          409,
        );
      }

      if (row.challenge !== input.expectedChallenge) {
        return row;
      }

      const evidence = parseEvidence(row.evidence);

      removedKey = evidence.selfieVideo?.key || null;

      delete evidence.selfieVideo;

      return tx.orm.public.SellerVerificationSubmission.where({
        id: row.id,
      }).update({
        challenge: nextChallenge(row.challenge),
        challengeExpiresAt: challengeExpiry(),
        evidence: JSON.stringify(evidence),
      });
    });

    // Do not make successful challenge rotation
    // depend on storage deletion.
    if (removedKey) {
      await removePrivate(removedKey).catch(() => {});
    }

    res.json({
      data: submissionView(result),
    });
  });

  router.put(
    "/:id/evidence/:slot",
    raw({
      type: "application/octet-stream",
      limit: PRIVATE_MAX_BYTES,
    }),
    async (req, res) => {
      ensureEnabled();

      const slot = slotInput.parse(req.params.slot);

      const type = typeInput.parse(req.get("X-Evidence-Type"));

      // This is informational only.
      // Actual duration is obtained using ffprobe.
      if (slot === "selfieVideo") {
        z.coerce.number().min(0).max(120).parse(req.get("X-Capture-Duration"));
      }

      const validation = await validateEvidence(req.body, type, slot);

      let savedKey = null;
      let oldKey = null;

      try {
        const row = await db.transaction(async (tx) => {
          const profile = await ownProfile(tx, req, true);

          const current = await ownSubmission(tx, req, profile);

          editable(current, slot === "selfieVideo");

          if (
            slot === "selfieVideo" &&
            req.get("X-Verification-Challenge") !== current.challenge
          ) {
            fail(
              "CHALLENGE_CHANGED",
              "The recording challenge changed. Record a new selfie video.",
              409,
            );
          }

          if (
            current.profileSnapshot !==
            profileSnapshot(profile, req.account.name)
          ) {
            fail(
              "PROFILE_CHANGED",
              "Shop details changed. Start a new verification submission.",
              409,
            );
          }

          if (slot === "businessDocument" && profile.kind !== "BUSINESS") {
            fail(
              "UNEXPECTED_DOCUMENT",
              "Business documents are only required for business sellers.",
            );
          }

          const evidence = parseEvidence(current.evidence);

          oldKey = evidence[slot]?.key || null;

          savedKey = randomUUID();

          await storePrivate(savedKey, req.body, `${current.id}:${slot}`);

          evidence[slot] = {
            key: savedKey,
            contentType: type,
            size: req.body.length,
            uploadedAt: new Date().toISOString(),
            durationSeconds: validation.durationSeconds,
          };

          return tx.orm.public.SellerVerificationSubmission.where({
            id: current.id,
          }).update({
            evidence: JSON.stringify(evidence),
          });
        });

        if (oldKey) {
          await removePrivate(oldKey).catch(() => {});
        }

        res.json({
          data: submissionView(row),
        });
      } catch (error) {
        if (savedKey) {
          await removePrivate(savedKey).catch(() => {});
        }

        throw error;
      }
    },
  );

  router.post("/:id/submit", async (req, res) => {
    const input = z
      .object({
        nationalIdentityNumber: z
          .string()
          .regex(/^[0-9]{11}$/, "Enter your 11-digit Nigerian NIN."),
        consentVersion: z.literal(CONSENT_VERSION),
      })
      .strict()
      .parse(req.body);

    const result = await db.transaction(async (tx) => {
      const profile = await ownProfile(tx, req, true);

      const row = await ownSubmission(tx, req, profile);

      if (row.state === "PENDING") {
        return row;
      }

      editable(row, true);

      if (row.profileSnapshot !== profileSnapshot(profile, req.account.name)) {
        fail(
          "PROFILE_CHANGED",
          "Shop details changed. Start a new verification submission.",
          409,
        );
      }

      const evidence = parseEvidence(row.evidence);

      const requiredSlots = [
        "identityPhoto",
        "selfieVideo",
        ...(profile.kind === "BUSINESS" ? ["businessDocument"] : []),
      ];

      for (const slot of requiredSlots) {
        if (!evidence[slot]) {
          fail("EVIDENCE_REQUIRED", `Provide ${slot} before submitting.`);
        }

        try {
          await readPrivate(evidence[slot].key, `${row.id}:${slot}`);
        } catch {
          fail(
            "EVIDENCE_UNAVAILABLE",
            "An uploaded document is unavailable. Upload it again.",
            409,
          );
        }
      }

      const updated = await tx.orm.public.SellerVerificationSubmission.where({
        id: row.id,
      }).update({
        state: "PENDING",
        numberCiphertext: encryptPrivate(
          Buffer.from(input.nationalIdentityNumber),
          `${row.id}:number`,
        ).toString("base64"),
        numberLast4: input.nationalIdentityNumber.slice(-4),
        consentVersion: input.consentVersion,
        submittedAt: new Date(),
        retentionExpiresAt: daysFromNow(180),
      });

      await tx.orm.public.SellerProfile.where({
        id: profile.id,
      }).update({
        verificationStatus: "PENDING",
        verificationNote: null,
        verifiedAt: null,
        verifiedById: null,
      });

      await audit(
        tx,
        req.account.id,
        "VERIFICATION_SUBMIT",
        "SellerVerificationSubmission",
        row.id,
        {
          profileId: profile.id,
          kind: profile.kind,
          consentVersion: CONSENT_VERSION,
        },
      );

      return updated;
    });

    res.json({
      data: submissionView(result),
    });
  });

  router.get("/:id/evidence/:slot", (req, res) =>
    serveEvidence(db, req, res, false),
  );

  return router;
}

export function adminVerificationRouter({ db, origins }) {
  const router = Router();

  router.use(requireOrigin(origins), requireSession(db), requireAdmin);

  router.get("/profiles/:profileId", async (req, res) => {
    const profile = await db.orm.public.SellerProfile.where({
      id: uuid.parse(req.params.profileId),
    }).first();

    if (!profile) {
      fail("NOT_FOUND", "Shop not found.", 404);
    }

    assertIndependent(req.account.id, profile.sellerId);

    const rows = await db.orm.public.SellerVerificationSubmission.where({
      profileId: profile.id,
    })
      .orderBy((s) => s.createdAt.desc())
      .limit(10)
      .all();

    await audit(
      db,
      req.account.id,
      "VERIFICATION_REVIEW_OPEN",
      "SellerProfile",
      profile.id,
      {},
    );

    res.json({
      data: rows.map((row) => submissionView(row, "/api/admin/verification")),
    });
  });

  router.get("/:id/evidence/:slot", (req, res) =>
    serveEvidence(db, req, res, true),
  );

  router.post("/:id/identity-number", async (req, res) => {
    const input = z
      .object({
        reason: z.string().trim().min(10).max(500),
      })
      .strict()
      .parse(req.body);

    const row = await db.orm.public.SellerVerificationSubmission.where({
      id: uuid.parse(req.params.id),
    })
      .include("profile")
      .first();

    if (
      !row ||
      !row.numberCiphertext ||
      row.purgedAt ||
      new Date(row.retentionExpiresAt) <= new Date()
    ) {
      fail("NOT_FOUND", "Identity number not available.", 404);
    }

    assertIndependent(req.account.id, row.profile.sellerId);

    await audit(
      db,
      req.account.id,
      "VERIFICATION_NUMBER_VIEW",
      "SellerVerificationSubmission",
      row.id,
      {
        purpose: "identity-review",
        reason: input.reason,
      },
    );

    let number;

    try {
      number = decryptPrivate(
        Buffer.from(row.numberCiphertext, "base64"),
        `${row.id}:number`,
      ).toString("utf8");
    } catch {
      fail("EVIDENCE_UNAVAILABLE", "Identity information is unavailable.", 503);
    }

    res.set("Cache-Control", "no-store");

    res.json({
      data: { number },
    });
  });

  router.patch("/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);

    const input = z
      .object({
        decision: z.enum(["APPROVE", "RETURN"]),
        expectedUpdatedAt: z.string().datetime(),
        note: z.string().trim().min(10).max(2000),
      })
      .strict()
      .parse(req.body);

    const result = await db.transaction(async (tx) => {
      const first = await tx.orm.public.SellerVerificationSubmission.where({
        id,
      }).first();

      if (!first) {
        fail("NOT_FOUND", "Verification submission not found.", 404);
      }

      const profile = await tx.orm.public.SellerProfile.where({
        id: first.profileId,
      })
        .forNoKeyUpdate()
        .first();

      if (!profile) {
        fail("NOT_FOUND", "Seller profile not found.", 404);
      }

      const row = await tx.orm.public.SellerVerificationSubmission.where({
        id,
      }).first();

      assertIndependent(req.account.id, profile.sellerId);

      if (
        profile.deletedAt ||
        row.state !== "PENDING" ||
        new Date(row.retentionExpiresAt) <= new Date()
      ) {
        fail(
          "NOT_PENDING",
          "This submission is no longer available for review.",
          409,
        );
      }

      const user = await tx.orm.public.User.where({
        id: profile.sellerId,
      }).first();

      if (!user) {
        fail("NOT_FOUND", "Seller account not found.", 404);
      }

      if (input.decision === "APPROVE" && !user.isActive) {
        fail("ACCOUNT_INACTIVE", "An inactive seller cannot be verified.", 409);
      }

      if (
        input.decision === "APPROVE" &&
        row.profileSnapshot !== profileSnapshot(profile, user.name)
      ) {
        fail(
          "PROFILE_CHANGED",
          "Shop details changed. Request a fresh submission.",
          409,
        );
      }

      if (input.decision === "APPROVE") {
        const evidence = parseEvidence(row.evidence);

        if (!row.numberCiphertext || !row.consentVersion) {
          fail("EVIDENCE_REQUIRED", "Identity information is incomplete.", 409);
        }

        for (const slot of [
          "identityPhoto",
          "selfieVideo",
          ...(profile.kind === "BUSINESS" ? ["businessDocument"] : []),
        ]) {
          if (!evidence[slot]) {
            fail("EVIDENCE_REQUIRED", "Required evidence is missing.", 409);
          }

          try {
            await readPrivate(evidence[slot].key, `${row.id}:${slot}`);
          } catch {
            fail(
              "EVIDENCE_UNAVAILABLE",
              "Required evidence could not be opened.",
              409,
            );
          }
        }
      }

      const approved = input.decision === "APPROVE";

      const changed = requireChanged(
        await tx.orm.public.SellerVerificationSubmission.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        }).update({
          state: approved ? "APPROVED" : "CHANGES_REQUESTED",
          activeDraftKey: null,
          reviewNote: input.note,
          reviewedById: req.account.id,
          reviewedAt: new Date(),
          retentionExpiresAt: daysFromNow(90),
        }),
      );

      await tx.orm.public.SellerProfile.where({
        id: profile.id,
      }).update({
        verificationStatus: approved ? "VERIFIED" : "REJECTED",
        dashboardEnabled: approved,
        verificationNote: input.note,
        verifiedAt: approved ? new Date() : null,
        verifiedById: req.account.id,
      });

      await audit(
        tx,
        req.account.id,
        approved ? "VERIFICATION_APPROVE" : "VERIFICATION_RETURN",
        "SellerVerificationSubmission",
        id,
        {
          profileId: profile.id,
          note: input.note,
        },
      );

      return changed;
    });

    res.json({
      data: submissionView(result, "/api/admin/verification"),
    });
  });

  return router;
}
