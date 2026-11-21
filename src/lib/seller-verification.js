import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { resolve } from "node:path";
import { objectStorage } from "./object-storage.js";
import { ShopError } from "./shop-settings.js";

export const CONSENT_VERSION = "seller-verification-2026-11-v1";
export const PRIVATE_MAX_BYTES = 12 * 1024 * 1024;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENCRYPTION_OVERHEAD = IV_LENGTH + TAG_LENGTH;

export const privateDirectory = () =>
  resolve(
    process.env.VERIFICATION_STORAGE_DIR ||
      "work/private-verification"
  );

function unavailable() {
  return new ShopError(
    "VERIFICATION_UNAVAILABLE",
    "Seller verification is temporarily unavailable.",
    503
  );
}

function encryptionKey() {
  const value = process.env.VERIFICATION_ENCRYPTION_KEY;

  if (!/^[a-f0-9]{64}$/i.test(value || "")) {
    throw unavailable();
  }

  return Buffer.from(value, "hex");
}

export function verificationEnabled() {
  return /^[a-f0-9]{64}$/i.test(
    process.env.VERIFICATION_ENCRYPTION_KEY || ""
  );
}

function assertContext(context) {
  if (
    typeof context !== "string" ||
    context.length === 0 ||
    context.length > 512
  ) {
    throw new TypeError("Invalid encryption context");
  }

  return Buffer.from(context, "utf8");
}

function assertPrivateId(id) {
  if (
    typeof id !== "string" ||
    !UUID_PATTERN.test(id)
  ) {
    throw new Error("Invalid private evidence key");
  }
}

function assertPlaintext(bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > PRIVATE_MAX_BYTES
  ) {
    throw new ShopError(
      "INVALID_EVIDENCE",
      "Invalid private evidence size.",
      400
    );
  }
}

export function encryptPrivate(bytes, context) {
  assertPlaintext(bytes);

  const aad = assertContext(context);
  const iv = randomBytes(IV_LENGTH);

  const cipher = createCipheriv(
    "aes-256-gcm",
    encryptionKey(),
    iv
  );

  cipher.setAAD(aad);

  const encrypted = Buffer.concat([
    cipher.update(bytes),
    cipher.final(),
  ]);

  return Buffer.concat([
    iv,
    cipher.getAuthTag(),
    encrypted,
  ]);
}

export function decryptPrivate(bytes, context) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length <= ENCRYPTION_OVERHEAD ||
    bytes.length >
      PRIVATE_MAX_BYTES + ENCRYPTION_OVERHEAD
  ) {
    throw new ShopError(
      "INVALID_ENCRYPTED_EVIDENCE",
      "Encrypted evidence is invalid.",
      422
    );
  }

  const aad = assertContext(context);

  const iv = bytes.subarray(0, IV_LENGTH);

  const tag = bytes.subarray(
    IV_LENGTH,
    ENCRYPTION_OVERHEAD
  );

  const ciphertext = bytes.subarray(
    ENCRYPTION_OVERHEAD
  );

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      iv
    );

    decipher.setAAD(aad);
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
  } catch {
    throw new ShopError(
      "EVIDENCE_DECRYPTION_FAILED",
      "Private evidence could not be decrypted.",
      422
    );
  }
}

export async function storePrivate(id, bytes, context) {
  assertPrivateId(id);
  assertPlaintext(bytes);

  const encrypted = encryptPrivate(bytes, context);

  await objectStorage("private").put(
    `${id}.enc`,
    encrypted,
    { exclusive: true }
  );
}

export async function readPrivate(id, context) {
  assertPrivateId(id);

  const encrypted = await objectStorage("private").read(
    `${id}.enc`
  );

  return decryptPrivate(encrypted, context);
}

export async function removePrivate(id) {
  assertPrivateId(id);

  await objectStorage("private").remove(`${id}.enc`);
}

export function profileSnapshot(profile, name) {
  return JSON.stringify({
    name,
    kind: profile.kind,
    displayName: profile.displayName,
    description: profile.description,
    country: profile.country,
    state: profile.state,
    lga: profile.lga,
  });
}

export function parseEvidence(value) {
  try {
    const result =
      typeof value === "string"
        ? JSON.parse(value)
        : value;

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid evidence");
    }

    const allowed = new Set([
      "identityPhoto",
      "selfieVideo",
      "businessDocument",
    ]);

    for (const [slot, item] of Object.entries(result)) {
      if (
        !allowed.has(slot) ||
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        !UUID_PATTERN.test(item.key || "") ||
        typeof item.contentType !== "string" ||
        !Number.isSafeInteger(item.size) ||
        item.size <= 0 ||
        item.size > PRIVATE_MAX_BYTES
      ) {
        throw new Error("Invalid evidence metadata");
      }
    }

    return result;
  } catch {
    throw new ShopError(
      "INVALID_EVIDENCE_METADATA",
      "Verification evidence metadata is invalid.",
      422
    );
  }
}

export function submissionView(
  row,
  prefix = "/api/seller/verification"
) {
  if (!row) return null;

  const evidence = parseEvidence(row.evidence);

  let snapshot;

  try {
    snapshot =
      typeof row.profileSnapshot === "string"
        ? JSON.parse(row.profileSnapshot)
        : row.profileSnapshot;
  } catch {
    throw new ShopError(
      "INVALID_PROFILE_SNAPSHOT",
      "Verification profile snapshot is invalid.",
      422
    );
  }

  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    Array.isArray(snapshot)
  ) {
    throw new ShopError(
      "INVALID_PROFILE_SNAPSHOT",
      "Verification profile snapshot is invalid.",
      422
    );
  }

  return {
    id: row.id,
    state: row.state,
    country: row.country,
    sellerKind: row.sellerKind,
    challenge: row.state === "DRAFT"
      ? row.challenge
      : null,
    challengeExpiresAt:
      row.state === "DRAFT"
        ? row.challengeExpiresAt
        : null,
    numberLast4: row.numberLast4,
    submittedAt: row.submittedAt,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    updatedAt: row.updatedAt,
    retentionExpiresAt: row.retentionExpiresAt,
    purgedAt: row.purgedAt,
    profileSnapshot: snapshot,
    evidence: Object.fromEntries(
      Object.entries(evidence).map(([slot, item]) => [
        slot,
        {
          contentType: item.contentType,
          size: item.size,
          uploadedAt: item.uploadedAt,
          durationSeconds: item.durationSeconds,
          url: `${prefix}/${row.id}/evidence/${slot}`,
        },
      ])
    ),
  };
}

export async function requireVerifiedProfile(
  db,
  sellerId,
  { lock = false } = {}
) {
  let query = db.orm.public.SellerProfile.where({
    sellerId,
  });

  if (lock) {
    query = query.forNoKeyUpdate();
  }

  const profile = await query.first();

  if (
    !profile ||
    profile.deletedAt ||
    profile.verificationStatus !== "VERIFIED"
  ) {
    throw new ShopError(
      "SELLER_VERIFICATION_REQUIRED",
      "Complete seller verification in Profile Settings before submitting a listing for approval.",
      403
    );
  }

  if (!profile.dashboardEnabled) {
    throw new ShopError(
      "SELLER_DASHBOARD_INACTIVE",
      "An administrator must activate your seller dashboard before submitting listings.",
      403
    );
  }

  return profile;
}

export function listingMonth(date = new Date()) {
  if (
    !(date instanceof Date) ||
    !Number.isFinite(date.getTime())
  ) {
    throw new TypeError("Invalid listing date");
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);

  const year = parts.find(
    (part) => part.type === "year"
  )?.value;

  const month = parts.find(
    (part) => part.type === "month"
  )?.value;

  return `${year}-${month}`;
}

/*
 * This function must be called inside a PostgreSQL
 * transaction. It locks the seller profile row before
 * checking the quota.
 *
 * Every code path that creates ListingQuotaEvent rows
 * must follow the same locking convention.
 */
export async function consumeListingSlot(
  tx,
  profile,
  product
) {
  if (profile.kind !== "INDIVIDUAL") return;

  const lockedProfile =
    await tx.orm.public.SellerProfile.where({
      id: profile.id,
    })
      .forNoKeyUpdate()
      .first();

  if (
    !lockedProfile ||
    lockedProfile.deletedAt ||
    lockedProfile.kind !== "INDIVIDUAL"
  ) {
    throw new ShopError(
      "SELLER_PROFILE_CHANGED",
      "Seller profile changed. Please retry.",
      409
    );
  }

  const existing =
    await tx.orm.public.ListingQuotaEvent.where({
      productId: product.id,
    }).first();

  if (existing) return;

  const period = listingMonth();

  const { total } =
    await tx.orm.public.ListingQuotaEvent.where({
      profileId: lockedProfile.id,
      subcategoryId: product.subcategoryId,
      period,
    }).aggregate((a) => ({
      total: a.count(),
    }));

  if (Number(total) >= 5) {
    throw new ShopError(
      "MONTHLY_LISTING_LIMIT",
      "Individual sellers can submit five new listings per subcategory each calendar month (Lagos time). Edit an existing listing or wait until next month.",
      409
    );
  }

  await tx.orm.public.ListingQuotaEvent.create({
    profileId: lockedProfile.id,
    productId: product.id,
    subcategoryId: product.subcategoryId,
    period,
  });
}

export function newPrivateEvidenceId() {
  return randomUUID();
}
