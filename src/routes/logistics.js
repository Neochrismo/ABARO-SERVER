import {
  activeReservations,
  fleetCapacity,
  readRateCard,
} from "../lib/shipment.js";
import { Router, raw } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import rateLimit from "express-rate-limit";
import { requireOrigin, requireSession } from "../middleware/session.js";
import {
  requireAdmin,
  assertIndependent,
  audit,
  requireChanged,
} from "../lib/admin.js";
import { ShopError } from "../lib/shop-settings.js";
import {
  verificationEnabled,
  storePrivate,
  readPrivate,
  removePrivate,
  PRIVATE_MAX_BYTES,
} from "../lib/seller-verification.js";
import { mediaRange } from "../lib/media-range.js";
import { requireLogisticsDashboard } from "../lib/workspaces.js";
import {
  LOGISTICS_CONSENT,
  scopeRank,
  applicationInput,
  applicationView,
  providerFields,
  requiredLogisticsSlots,
  areaCode,
} from "../lib/logistics.js";
const uuid = z.string().uuid(),
  slotInput = z.enum([
    "registrationDocument",
    "operatingPermit",
    "scopeEvidence",
  ]),
  days = (n) => new Date(Date.now() + n * 86400000);
const editable = (row) => {
  if (
    row.state !== "DRAFT" ||
    row.purgedAt ||
    row.retentionExpiresAt <= new Date()
  )
    throw new ShopError(
      "APPLICATION_LOCKED",
      "Start a fresh application or wait for its current review.",
      409,
    );
};
async function ownProvider(db, req, lock = false) {
  let query = db.orm.public.LogisticsProvider.where({ userId: req.account.id });
  if (lock) query = query.forNoKeyUpdate();
  const provider = await query.first();
  if (!provider)
    throw new ShopError(
      "NOT_FOUND",
      "Create your logistics application first.",
      404,
    );
  return provider;
}
async function ownApplication(db, req, provider) {
  const row = await db.orm.public.LogisticsApplication.where({
    id: uuid.parse(req.params.id),
    providerId: provider.id,
  }).first();
  if (!row) throw new ShopError("NOT_FOUND", "Application not found.", 404);
  return row;
}
async function validateDocument(bytes, type) {
  if (!Buffer.isBuffer(bytes) || !bytes.length)
    throw new ShopError(
      "INVALID_DOCUMENT",
      "Choose a JPG, PNG or PDF document.",
      400,
    );
  if (type === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-")
    return;
  if (["image/jpeg", "image/png"].includes(type)) {
    const meta = await sharp(bytes, { limitInputPixels: 24000000 })
      .metadata()
      .catch(() => null);
    if (
      meta &&
      meta.format === (type === "image/jpeg" ? "jpeg" : "png") &&
      meta.width >= 128 &&
      meta.height >= 128
    ) {
      await sharp(bytes, { limitInputPixels: 24000000 })
        .resize(1, 1)
        .toBuffer()
        .catch(() => {
          throw new ShopError(
            "INVALID_DOCUMENT",
            "The document image is damaged.",
            400,
          );
        });
      return;
    }
  }
  throw new ShopError(
    "INVALID_DOCUMENT",
    "Use a clear JPG, PNG or PDF document.",
    400,
  );
}
async function evidence(db, req, res, admin) {
  const row = await db.orm.public.LogisticsApplication.where({
    id: uuid.parse(req.params.id),
  })
    .include("provider", (p) => p.select("userId"))
    .first();
  if (
    !row ||
    row.purgedAt ||
    row.retentionExpiresAt <= new Date() ||
    (!admin && row.provider.userId !== req.account.id)
  )
    throw new ShopError("NOT_FOUND", "Document not found.", 404);
  if (admin) assertIndependent(req.account.id, row.provider.userId);
  const slot = slotInput.parse(req.params.slot),
    file = JSON.parse(row.evidence)[slot];
  if (!file) throw new ShopError("NOT_FOUND", "Document not found.", 404);
  const bytes = await readPrivate(
    file.key,
    `logistics:${row.id}:${slot}`,
  ).catch(() => {
    throw new ShopError(
      "DOCUMENT_UNAVAILABLE",
      "Private document is temporarily unavailable.",
      503,
    );
  });
  await audit(
    db,
    req.account.id,
    "LOGISTICS_DOCUMENT_VIEW",
    "LogisticsApplication",
    row.id,
    { slot, reviewer: admin },
  );
  res.set({
    "Content-Type": file.contentType,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Accept-Ranges": "bytes",
  });
  const range = mediaRange(req.headers.range, bytes.length);
  if (!range) return res.status(416).end();
  if (range.partial)
    res
      .status(206)
      .set(
        "Content-Range",
        `bytes ${range.start}-${range.end}/${bytes.length}`,
      );
  res.set("Content-Length", String(range.end - range.start + 1));
  return req.method === "HEAD"
    ? res.end()
    : res.end(bytes.subarray(range.start, range.end + 1));
}
export function logisticsRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db));
  router.use(
    rateLimit({
      windowMs: 3600000,
      limit: 100,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.get("/profile", async (req, res) => {
    const provider = await db.orm.public.LogisticsProvider.where({
      userId: req.account.id,
    })
      .select(...providerFields)
      .include("serviceAreas", (a) =>
        a.select(
          "id",
          "originCountry",
          "originRegion",
          "originCity",
          "country",
          "region",
          "city",
          "currency",
          "fee",
          "destinationCode",
          "estimatedDaysMin",
          "estimatedDaysMax",
          "estimatedMinutesMin",
          "estimatedMinutesMax",
          "rateCard",
          "isActive",
        ),
      )
      .first();
    const applications = provider
      ? await db.orm.public.LogisticsApplication.where({
          providerId: provider.id,
        })
          .orderBy((a) => a.createdAt.desc())
          .limit(20)
          .all()
      : [];
    res.json({
      data: {
        provider,
        applications: applications.map((a) => applicationView(a)),
        enabled: verificationEnabled(),
        consentVersion: LOGISTICS_CONSENT,
      },
    });
  });
  router.post("/applications", async (req, res) => {
    if (!verificationEnabled())
      throw new ShopError(
        "VERIFICATION_UNAVAILABLE",
        "Private document submission is temporarily unavailable.",
        503,
      );
    const input = applicationInput.parse(req.body);
    const row = await db.transaction(async (tx) => {
      await tx.orm.public.User.where({ id: req.account.id })
        .forNoKeyUpdate()
        .first();
      let provider = await tx.orm.public.LogisticsProvider.where({
        userId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!provider)
        provider = await tx.orm.public.LogisticsProvider.create({
          userId: req.account.id,
          displayName: input.details.displayName,
          isActive: false,
        });
      if (
        provider.approvedScope &&
        scopeRank[input.requestedScope] < scopeRank[provider.approvedScope]
      )
        throw new ShopError(
          "SCOPE_DOWNGRADE",
          "An expansion cannot reduce your existing approved scope.",
          400,
        );
      const active = await tx.orm.public.LogisticsApplication.where({
        activeKey: provider.id,
      }).first();
      if (active)
        throw new ShopError(
          "APPLICATION_EXISTS",
          "Finish or cancel your current application before starting another.",
          409,
        );
      return tx.orm.public.LogisticsApplication.create({
        providerId: provider.id,
        requestedScope: input.requestedScope,
        requestType: provider.approvedScope ? "EXPANSION" : "NEW",
        activeKey: provider.id,
        details: JSON.stringify(input.details),
        areas: JSON.stringify(input.areas),
        retentionExpiresAt: days(180),
      });
    });
    res.status(201).json({ data: applicationView(row) });
  });
  router.patch("/applications/:id", async (req, res) => {
    const { expectedUpdatedAt, ...input } = z
      .object({
        details: z.unknown(),
        requestedScope: z.unknown(),
        areas: z.unknown(),
        expectedUpdatedAt: z.string().datetime(),
      })
      .strict()
      .parse(req.body);
    const valid = applicationInput.parse(input);
    const row = await db.transaction(async (tx) => {
      const provider = await ownProvider(tx, req, true),
        current = await ownApplication(tx, req, provider);
      editable(current);
      if (
        provider.approvedScope &&
        scopeRank[valid.requestedScope] < scopeRank[provider.approvedScope]
      )
        throw new ShopError(
          "SCOPE_DOWNGRADE",
          "An expansion cannot reduce approved scope.",
          400,
        );
      return requireChanged(
        await tx.orm.public.LogisticsApplication.where({
          id: current.id,
          updatedAt: new Date(expectedUpdatedAt),
        }).update({
          requestedScope: valid.requestedScope,
          details: JSON.stringify(valid.details),
          areas: JSON.stringify(valid.areas),
        }),
      );
    });
    res.json({ data: applicationView(row) });
  });
  router.post("/applications/:id/cancel", async (req, res) => {
    z.object({}).strict().parse(req.body);
    const row = await db.transaction(async (tx) => {
      const provider = await ownProvider(tx, req, true),
        current = await ownApplication(tx, req, provider);
      if (!["DRAFT", "PENDING"].includes(current.state))
        throw new ShopError(
          "APPLICATION_LOCKED",
          "This application has already been reviewed.",
          409,
        );
      await audit(
        tx,
        req.account.id,
        "LOGISTICS_APPLICATION_CANCEL",
        "LogisticsApplication",
        current.id,
        {},
      );
      return tx.orm.public.LogisticsApplication.where({
        id: current.id,
      }).update({
        state: "EXPIRED",
        activeKey: null,
        retentionExpiresAt: days(1),
      });
    });
    res.json({ data: applicationView(row) });
  });
  router.put(
    "/applications/:id/evidence/:slot",
    raw({ type: "application/octet-stream", limit: PRIVATE_MAX_BYTES }),
    async (req, res) => {
      const slot = slotInput.parse(req.params.slot),
        type = z
          .enum(["image/jpeg", "image/png", "application/pdf"])
          .parse(req.get("X-Evidence-Type"));
      await validateDocument(req.body, type);
      let key, old;
      try {
        const row = await db.transaction(async (tx) => {
          const provider = await ownProvider(tx, req, true),
            current = await ownApplication(tx, req, provider);
          editable(current);
          const evidence = JSON.parse(current.evidence);
          old = evidence[slot]?.key;
          key = randomUUID();
          await storePrivate(key, req.body, `logistics:${current.id}:${slot}`);
          evidence[slot] = { key, contentType: type, size: req.body.length };
          return tx.orm.public.LogisticsApplication.where({
            id: current.id,
          }).update({ evidence: JSON.stringify(evidence) });
        });
        if (old) await removePrivate(old).catch(() => {});
        res.json({ data: applicationView(row) });
      } catch (error) {
        if (key) await removePrivate(key).catch(() => {});
        throw error;
      }
    },
  );
  router.get("/applications/:id/evidence/:slot", (req, res) =>
    evidence(db, req, res, false),
  );
  router.post("/applications/:id/submit", async (req, res) => {
    z.object({ consentVersion: z.literal(LOGISTICS_CONSENT) })
      .strict()
      .parse(req.body);
    const row = await db.transaction(async (tx) => {
      const provider = await ownProvider(tx, req, true),
        current = await ownApplication(tx, req, provider);
      if (current.state === "PENDING") return current;
      editable(current);
      const validated = applicationInput.parse({
        details: JSON.parse(current.details),
        areas: JSON.parse(current.areas),
        requestedScope: current.requestedScope,
      });
      if (validated.areas.some((a) => !a.rateCard))
        throw new ShopError(
          "RATE_CARD_REQUIRED",
          "Add vehicle capacities and a rate card for every service area before submitting.",
          400,
        );
      const documents = JSON.parse(current.evidence);
      for (const slot of requiredLogisticsSlots(current.requestedScope)) {
        if (!documents[slot])
          throw new ShopError(
            "DOCUMENT_REQUIRED",
            `Upload ${slot === "registrationDocument" ? "official business/operating registration" : slot === "operatingPermit" ? "your government operating permit" : "official evidence supporting the requested national/international coverage"} before submitting.`,
            400,
          );
        await readPrivate(
          documents[slot].key,
          `logistics:${current.id}:${slot}`,
        ).catch(() => {
          throw new ShopError(
            "DOCUMENT_UNAVAILABLE",
            "An uploaded document is unavailable. Upload it again.",
            409,
          );
        });
      }
      const updated = await tx.orm.public.LogisticsApplication.where({
        id: current.id,
      }).update({
        state: "PENDING",
        consentVersion: LOGISTICS_CONSENT,
        submittedAt: new Date(),
        retentionExpiresAt: days(180),
      });
      await audit(
        tx,
        req.account.id,
        "LOGISTICS_APPLICATION_SUBMIT",
        "LogisticsApplication",
        current.id,
        { scope: current.requestedScope, type: current.requestType },
      );
      return updated;
    });
    res.json({ data: applicationView(row) });
  });
  router.get("/dashboard", async (req, res) => {
    const provider = await requireLogisticsDashboard(db, req.account.id);
    const areas = await db.orm.public.LogisticsServiceArea.where({
      providerId: provider.id,
      isActive: true,
    }).all();
    const capacity = fleetCapacity(
      areas,
      await activeReservations(db, provider.id),
    );
    res.json({ data: { provider, areas, capacity } });
  });
  router.patch("/availability", async (req, res) => {
    const { isActive } = z
      .object({ isActive: z.boolean() })
      .strict()
      .parse(req.body);
    const result = await db.transaction(async (tx) => {
      const provider = await requireLogisticsDashboard(tx, req.account.id, {
        lock: true,
      });
      await audit(
        tx,
        req.account.id,
        "LOGISTICS_AVAILABILITY",
        "LogisticsProvider",
        provider.id,
        { isActive },
      );
      return tx.orm.public.LogisticsProvider.where({ id: provider.id })
        .select(...providerFields)
        .update({ isActive });
    });
    res.json({ data: result });
  });
  return router;
}
export function adminLogisticsRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db), requireAdmin);
  router.get("/applications", async (req, res) => {
    const { state, page } = z
      .object({
        state: z
          .enum([
            "PENDING",
            "APPROVED",
            "CHANGES_REQUESTED",
            "DRAFT",
            "EXPIRED",
            "ALL",
          ])
          .default("PENDING"),
        page: z.coerce.number().int().min(1).max(10000).default(1),
      })
      .strict()
      .parse(req.query);
    let query = db.orm.public.LogisticsApplication;
    if (state !== "ALL") query = query.where({ state });
    const [rows, total] = await Promise.all([
      query
        .include("provider", (p) =>
          p
            .select(
              "id",
              "userId",
              "displayName",
              "dashboardEnabled",
              "verificationStatus",
              "approvedScope",
            )
            .include("user", (u) => u.select("name", "email")),
        )
        .orderBy((a) => a.createdAt.desc())
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data: rows.map((row) => ({
        ...applicationView(row, "/api/admin/logistics/applications"),
        provider: row.provider,
      })),
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * 20 < total.total,
      },
    });
  });
  router.get("/applications/:id/evidence/:slot", (req, res) =>
    evidence(db, req, res, true),
  );
  router.patch("/applications/:id", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = z
        .object({
          decision: z.enum(["APPROVE", "RETURN"]),
          expectedUpdatedAt: z.string().datetime(),
          note: z.string().trim().min(10).max(2000),
        })
        .strict()
        .parse(req.body);
    const row = await db.transaction(async (tx) => {
      const first = await tx.orm.public.LogisticsApplication.where({
        id,
      }).first();
      if (!first)
        throw new ShopError("NOT_FOUND", "Application not found.", 404);
      const provider = await tx.orm.public.LogisticsProvider.where({
        id: first.providerId,
      })
        .forNoKeyUpdate()
        .first();
      assertIndependent(req.account.id, provider.userId);
      const current = await tx.orm.public.LogisticsApplication.where({
        id,
      }).first();
      if (
        current.state !== "PENDING" ||
        current.purgedAt ||
        current.retentionExpiresAt <= new Date()
      )
        throw new ShopError(
          "NOT_PENDING",
          "This application is no longer awaiting review.",
          409,
        );
      const approved = input.decision === "APPROVE";
      const details = JSON.parse(current.details),
        areas = JSON.parse(current.areas);
      if (approved) {
        const account = await tx.orm.public.User.where({
          id: provider.userId,
        }).first();
        if (!account.isActive)
          throw new ShopError(
            "ACCOUNT_INACTIVE",
            "Restore this account before approval.",
            409,
          );
        applicationInput.parse({
          details,
          areas,
          requestedScope: current.requestedScope,
        });
        if (areas.some((a) => !a.rateCard))
          throw new ShopError(
            "RATE_CARD_REQUIRED",
            "Add vehicle capacities and rate cards before approval.",
            400,
          );
        // Expansion keeps omitted routes active, so shared vehicles must not
        // gain conflicting capacities on one of those retained routes.
        const incomingCodes = new Set(areas.map(areaCode));
        const incomingFleet = new Map(
          areas
            .flatMap((a) => a.rateCard.vehicles)
            .map((v) => [
              v.id,
              JSON.stringify({ ...v, fee: undefined, perKg: undefined }),
            ]),
        );
        const retainedAreas = await tx.orm.public.LogisticsServiceArea.where({
          providerId: provider.id,
          isActive: true,
        })
          .select("destinationCode", "rateCard")
          .all();
        for (const existing of retainedAreas.filter(
          (a) => !incomingCodes.has(a.destinationCode),
        )) {
          for (const vehicle of readRateCard(existing.rateCard)?.vehicles ||
            []) {
            if (
              incomingFleet.has(vehicle.id) &&
              incomingFleet.get(vehicle.id) !==
                JSON.stringify({ ...vehicle, fee: undefined, perKg: undefined })
            ) {
              throw new ShopError(
                "FLEET_CAPACITY_CONFLICT",
                "Include all routes using this fleet when changing its capacity or capabilities.",
                409,
              );
            }
          }
        }
        if (
          provider.approvedScope &&
          scopeRank[current.requestedScope] < scopeRank[provider.approvedScope]
        )
          throw new ShopError(
            "SCOPE_DOWNGRADE",
            "Existing approved scope cannot be reduced by this application.",
            409,
          );
        const files = JSON.parse(current.evidence);
        for (const slot of requiredLogisticsSlots(current.requestedScope)) {
          if (!files[slot])
            throw new ShopError(
              "DOCUMENT_REQUIRED",
              "Required official evidence is missing.",
              409,
            );
          await readPrivate(files[slot].key, `logistics:${id}:${slot}`).catch(
            () => {
              throw new ShopError(
                "DOCUMENT_UNAVAILABLE",
                "Required evidence could not be opened.",
                409,
              );
            },
          );
        }
      }
      const changed = requireChanged(
        await tx.orm.public.LogisticsApplication.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        }).update({
          state: approved ? "APPROVED" : "CHANGES_REQUESTED",
          activeKey: null,
          reviewNote: input.note,
          reviewedById: req.account.id,
          reviewedAt: new Date(),
          retentionExpiresAt: days(90),
        }),
      );
      if (approved) {
        await tx.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          {
            ...details,
            approvedScope: current.requestedScope,
            verificationStatus: "VERIFIED",
            dashboardEnabled: true,
            isActive: true,
            reviewNote: input.note,
          },
        );
        for (const area of areas) {
          const destinationCode = areaCode(area),
            existing = await tx.orm.public.LogisticsServiceArea.where({
              providerId: provider.id,
              destinationCode,
            }).first();
          const fields = {
            ...area,
            rateCard: area.rateCard ? JSON.stringify(area.rateCard) : null,
            region: area.region || null,
            city: area.city || null,
            isActive: true,
          };
          if (existing)
            await tx.orm.public.LogisticsServiceArea.where({
              id: existing.id,
            }).update(fields);
          else
            await tx.orm.public.LogisticsServiceArea.create({
              ...fields,
              providerId: provider.id,
              destinationCode,
            });
        }
        if (
          !(await tx.orm.public.UserRole.where({
            userId: provider.userId,
            role: "LOGISTICS_PROVIDER",
          }).first())
        )
          await tx.orm.public.UserRole.create({
            userId: provider.userId,
            role: "LOGISTICS_PROVIDER",
          });
      } else if (!provider.approvedScope)
        await tx.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          {
            verificationStatus: "REJECTED",
            dashboardEnabled: false,
            isActive: false,
            reviewNote: input.note,
          },
        );
      await audit(
        tx,
        req.account.id,
        approved
          ? "LOGISTICS_APPLICATION_APPROVE"
          : "LOGISTICS_APPLICATION_RETURN",
        "LogisticsApplication",
        id,
        {
          providerId: provider.id,
          scope: current.requestedScope,
          note: input.note,
        },
      );
      return changed;
    });
    res.json({
      data: applicationView(row, "/api/admin/logistics/applications"),
    });
  });
  router.get("/providers", async (req, res) => {
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
      .strict()
      .parse(req.query);
    const query = db.orm.public.LogisticsProvider;
    const [data, total] = await Promise.all([
      query
        .select(...providerFields)
        .include("user", (u) => u.select("name", "email"))
        .orderBy((p) => p.createdAt.desc())
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data,
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * 20 < total.total,
      },
    });
  });
  router.patch("/providers/:id/access", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = z
        .object({
          dashboardEnabled: z.boolean(),
          expectedUpdatedAt: z.string().datetime(),
          note: z.string().trim().min(3).max(2000),
        })
        .strict()
        .parse(req.body);
    const row = await db.transaction(async (tx) => {
      const provider = await tx.orm.public.LogisticsProvider.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!provider)
        throw new ShopError("NOT_FOUND", "Provider not found.", 404);
      assertIndependent(req.account.id, provider.userId);
      if (
        input.dashboardEnabled &&
        !(await tx.orm.public.User.where({ id: provider.userId }).first())
          .isActive
      )
        throw new ShopError(
          "ACCOUNT_INACTIVE",
          "Restore the account before dashboard activation.",
          409,
        );
      if (
        input.dashboardEnabled &&
        (provider.verificationStatus !== "VERIFIED" ||
          !(await tx.orm.public.LogisticsApplication.where({
            providerId: id,
            state: "APPROVED",
          }).first()))
      )
        throw new ShopError(
          "APPLICATION_REQUIRED",
          "Approve official logistics evidence before activation.",
          409,
        );
      const changed = requireChanged(
        await tx.orm.public.LogisticsProvider.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        })
          .select(...providerFields)
          .update({
            dashboardEnabled: input.dashboardEnabled,
            isActive: input.dashboardEnabled,
            reviewNote: input.note,
          }),
      );
      await audit(
        tx,
        req.account.id,
        "LOGISTICS_DASHBOARD_ACCESS",
        "LogisticsProvider",
        id,
        { enabled: input.dashboardEnabled, note: input.note },
      );
      return changed;
    });
    res.json({ data: row });
  });
  return router;
}
