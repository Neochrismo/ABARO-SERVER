
import { z } from "zod";
import { removePrivate } from "./seller-verification.js";
import { audit } from "./admin.js";

export const LOGISTICS_CONSENT = "nostra-logistics-2026-11-v1";

export const scopeRank = {
  LOCAL: 1,
  NATIONAL: 2,
  INTERNATIONAL: 3,
};

const countryInput = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a two-letter country code.");

const regionInput = z.string().trim().max(100);

const currencyInput = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code.");

export const detailsInput = z
  .object({
    displayName: z.string().trim().min(2).max(100),
    contactName: z.string().trim().min(2).max(100),
    contactPhone: z
      .string()
      .trim()
      .regex(
        /^\+[1-9][0-9]{7,14}$/,
        "Use an international phone number, for example +2348012345678."
      ),
    contactEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(254),
    description: z.string().trim().min(10).max(2000),
    country: countryInput,
    region: z.string().trim().min(1).max(100),
    city: z.string().trim().min(1).max(100),
    address: z.string().trim().min(5).max(250),
  })
  .strict();

const area = z
  .object({
    originCountry: countryInput.optional(),
    originRegion: regionInput.default(""),
    originCity: regionInput.default(""),
    country: countryInput,
    region: regionInput.default(""),
    city: regionInput.default(""),
    currency: currencyInput,
    fee: z
      .string()
      .regex(
        /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/
      ),
    estimatedDaysMin: z.number().int().min(1).max(180),
    estimatedDaysMax: z.number().int().min(1).max(180),
  })
  .strict()
  .refine(
    (value) =>
      value.estimatedDaysMax >= value.estimatedDaysMin,
    {
      message:
        "Maximum days must be at least minimum days.",
      path: ["estimatedDaysMax"],
    }
  )
  .refine(
    (value) => !value.city || Boolean(value.region),
    {
      message: "City coverage requires a region.",
      path: ["region"],
    }
  )
  .refine(
    (value) =>
      !value.originCity || Boolean(value.originRegion),
    {
      message: "Pickup city requires a pickup region.",
      path: ["originRegion"],
    }
  );

const folded = (value) =>
  String(value || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export const areaCode = (value) =>
  `${value.originCountry || ""}:${folded(
    value.originRegion
  )}:${folded(value.originCity)}>${value.country}:${folded(
    value.region
  )}:${folded(value.city)}`;

export const applicationInput = z
  .object({
    details: detailsInput,
    requestedScope: z.enum([
      "LOCAL",
      "NATIONAL",
      "INTERNATIONAL",
    ]),
    areas: z.array(area).min(1).max(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    const codes = new Set();

    value.areas.forEach((route, index) => {
      const baseCountry = value.details.country;
      const baseRegion = folded(value.details.region);
      const originCountry =
        route.originCountry || baseCountry;

      const normalizedRoute = {
        ...route,
        originCountry,
      };

      const code = areaCode(normalizedRoute);

      if (codes.has(code)) {
        ctx.addIssue({
          code: "custom",
          message:
            "Do not repeat the same service area.",
          path: ["areas", index],
        });
      }

      codes.add(code);

      if (value.requestedScope !== "INTERNATIONAL") {
        if (
          originCountry !== baseCountry ||
          route.country !== baseCountry
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "Local and national services must stay within your base country.",
            path: ["areas", index, "country"],
          });
        }
      }

      if (value.requestedScope === "LOCAL") {
        if (
          !route.originRegion ||
          folded(route.originRegion) !== baseRegion
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "Local pickup coverage must stay within your base region.",
            path: ["areas", index, "originRegion"],
          });
        }

        if (
          !route.region ||
          folded(route.region) !== baseRegion
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "Local delivery coverage must stay within your base region.",
            path: ["areas", index, "region"],
          });
        }
      }
    });
  });

// =====================================================
// PROVIDER FIELDS
// =====================================================

export const providerFields = [
  "id",
  "userId",
  "displayName",
  "description",
  "contactName",
  "contactPhone",
  "contactEmail",
  "country",
  "region",
  "city",
  "address",
  "verificationStatus",
  "dashboardEnabled",
  "isActive",
  "approvedScope",
  "reviewNote",
  "updatedAt",
];

// =====================================================
// SAFE JSON PARSING
// =====================================================

function parseStoredObject(value, fallback = {}) {
  try {
    const parsed =
      typeof value === "string"
        ? JSON.parse(value)
        : value;

    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      return parsed;
    }
  } catch {
    // Malformed stored JSON.
  }

  return fallback;
}

function parseStoredArray(value) {
  try {
    const parsed =
      typeof value === "string"
        ? JSON.parse(value)
        : value;

    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// =====================================================
// APPLICATION VIEW
// =====================================================

export function applicationView(
  row,
  prefix = "/api/logistics/applications"
) {
  if (!row) return null;

  const evidence = parseStoredObject(row.evidence);

  const safeEvidence = Object.fromEntries(
    Object.entries(evidence)
      .filter(
        ([slot, file]) =>
          typeof slot === "string" &&
          file &&
          typeof file === "object" &&
          !Array.isArray(file)
      )
      .map(([slot, file]) => [
        slot,
        {
          contentType: file.contentType,
          size: file.size,
          url: `${prefix}/${encodeURIComponent(
            String(row.id)
          )}/evidence/${encodeURIComponent(slot)}`,
        },
      ])
  );

  return {
    id: row.id,
    providerId: row.providerId,
    state: row.state,
    requestType: row.requestType,
    requestedScope: row.requestedScope,
    details: parseStoredObject(row.details),
    areas: parseStoredArray(row.areas),
    reviewNote: row.reviewNote,
    submittedAt: row.submittedAt,
    reviewedAt: row.reviewedAt,
    updatedAt: row.updatedAt,
    retentionExpiresAt: row.retentionExpiresAt,
    purgedAt: row.purgedAt,
    evidence: safeEvidence,
  };
}

// =====================================================
// REQUIRED VERIFICATION DOCUMENTS
// =====================================================

export const requiredLogisticsSlots = (scope) => [
  "registrationDocument",
  "operatingPermit",
  ...(scope === "LOCAL" ? [] : ["scopeEvidence"]),
];

// =====================================================
// EVIDENCE PURGING
// =====================================================

export async function purgeLogisticsEvidence(
  db,
  {
    profileId,
    now = new Date(),
  } = {}
) {
  let query = db.orm.public.LogisticsApplication
    .where((row) => row.retentionExpiresAt.lte(now))
    .where((row) => row.purgedAt.isNull());

  if (profileId) {
    query = query.where({
      providerId: profileId,
    });
  }

  const rows = await query
    .select("id", "providerId")
    .limit(100)
    .all();

  let purged = 0;

  for (const row of rows) {
    // Read the current evidence metadata.
    const current =
      await db.orm.public.LogisticsApplication
        .where({ id: row.id })
        .first();

    if (
      !current ||
      current.purgedAt ||
      !current.retentionExpiresAt ||
      new Date(current.retentionExpiresAt) > now
    ) {
      continue;
    }

    const evidence = parseStoredObject(
      current.evidence
    );

    const files = Object.values(evidence);

    // Delete storage objects outside the database
    // transaction. This prevents holding database
    // locks while waiting for object storage.
    //
    // IMPORTANT: The application must not permit
    // evidence changes after retention expiry.
    // Otherwise a concurrent update could create
    // a race with this deletion process.
    let deletionFailed = false;

    for (const file of files) {
      if (
        !file ||
        typeof file.key !== "string" ||
        !file.key
      ) {
        deletionFailed = true;
        break;
      }

      try {
        await removePrivate(file.key);
      } catch {
        deletionFailed = true;
        break;
      }
    }

    if (deletionFailed) {
      // Leave the database record unchanged so
      // a later scheduled purge can retry.
      continue;
    }

    await db.transaction(async (tx) => {
      await tx.orm.public.LogisticsProvider
        .where({ id: row.providerId })
        .forNoKeyUpdate()
        .first();

      const locked =
        await tx.orm.public.LogisticsApplication
          .where({ id: row.id })
          .forNoKeyUpdate()
          .first();

      if (
        !locked ||
        locked.purgedAt ||
        !locked.retentionExpiresAt ||
        new Date(locked.retentionExpiresAt) > now
      ) {
        return;
      }

      // Never mark a changed evidence set as
      // purged when only the old files were deleted.
      if (locked.evidence !== current.evidence) {
        return;
      }

      await tx.orm.public.LogisticsApplication
        .where({ id: row.id })
        .update({
          evidence: "{}",
          purgedAt: now,
          activeKey: null,
          state: ["DRAFT", "PENDING"].includes(
            locked.state
          )
            ? "EXPIRED"
            : locked.state,
        });

      await audit(
        tx,
        null,
        "LOGISTICS_EVIDENCE_PURGE",
        "LogisticsApplication",
        row.id,
        {}
      );

      purged++;
    });
  }

  return purged;
}