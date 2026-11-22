import { reviewCase } from "../lib/order-care.js";
import { Router } from "express";
import { z } from "zod";
import { or } from "@prisma/orm-postgres/orm-client";
import {
  requireOrigin,
  requireSession,
  isUniqueError,
} from "../middleware/session.js";
import { ShopError } from "../lib/shop-settings.js";
import {
  requireAdmin,
  audit,
  requireChanged,
  assertIndependent,
} from "../lib/admin.js";
const uuid = z.string().uuid();
const note = z.string().trim().min(3).max(2000);
const version = z.string().datetime();
const pageInput = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    q: z.string().trim().max(100).default(""),
    status: z.string().max(40).default("ALL"),
  })
  .strict();
const contact = (q) =>
  q.select(
    "id",
    "name",
    "email",
    "phone",
    "isActive",
    "createdAt",
    "updatedAt",
  );
const mask = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
async function page(query, page, res) {
  const [data, totals] = await Promise.all([
    query
      .limit(20)
      .offset((page - 1) * 20)
      .all(),
    query.aggregate((a) => ({ total: a.count() })),
  ]);
  res.json({
    data,
    pagination: {
      page,
      total: totals.total,
      hasNextPage: page * 20 < totals.total,
    },
  });
}
export function adminRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db), requireAdmin);
  router.get("/overview", async (_req, res) => {
    const queries = {
      users: db.orm.public.User,
      inactiveAccounts: db.orm.public.User.where({ isActive: false }),
      sellersPending: db.orm.public.SellerProfile.where({
        verificationStatus: "PENDING",
      }).where((p) => p.deletedAt.isNull()),
      productsPending: db.orm.public.Product.where({ reviewStatus: "PENDING" }),
      publishedProducts: db.orm.public.Product.where({
        status: "ACTIVE",
        reviewStatus: "APPROVED",
      }),
      shopRequests: db.orm.public.ShopChangeRequest.where({
        status: "PENDING",
      }),
      sellerDeletionRequests: db.orm.public.ShopChangeRequest.where({
        status: "PENDING",
        type: "DELETE",
      }),
      openReports: db.orm.public.Report.where((r) =>
        or(r.status.eq("OPEN"), r.status.eq("REVIEWING")),
      ),
      orders: db.orm.public.Order,
      catalogueProducts: db.orm.public.CatalogueProduct,
      logisticsPending: db.orm.public.LogisticsApplication.where({
        state: "PENDING",
      }),
    };
    const result = await Promise.all(
      Object.entries(queries).map(async ([name, query]) => [
        name,
        (await query.aggregate((a) => ({ total: a.count() }))).total,
      ]),
    );
    res.json({ data: Object.fromEntries(result) });
  });
  router.get("/users", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.User;
    if (input.q)
      query = query.where((u) =>
        or(
          u.name.ilike(mask(input.q)),
          u.email.ilike(mask(input.q)),
          u.phone.ilike(mask(input.q)),
        ),
      );
    if (input.status !== "ALL")
      query = query.where({
        isActive:
          z.enum(["ACTIVE", "SUSPENDED"]).parse(input.status) === "ACTIVE",
      });
    await page(
      contact(query)
        .include("roles", (r) => r.select("role"))
        .orderBy((u) => u.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.patch("/users/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .object({ isActive: z.boolean(), expectedUpdatedAt: version, note })
      .strict()
      .parse(req.body);
    const data = await db.transaction(async (tx) => {
      const user = await tx.orm.public.User.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!user) throw new ShopError("NOT_FOUND", "Account not found.", 404);
      assertIndependent(req.account.id, id);
      // Relation includes cannot be combined with row locks in this ORM.
      const administratorRole = await tx.orm.public.UserRole.where({
        userId: id,
        role: "ADMIN",
      }).first();
      if (administratorRole)
        throw new ShopError(
          "ADMIN_PROTECTED",
          "Administrator accounts cannot be suspended from this screen.",
          403,
        );
      const updated = requireChanged(
        await contact(
          tx.orm.public.User.where({
            id,
            updatedAt: new Date(input.expectedUpdatedAt),
          }),
        ).update({ isActive: input.isActive }),
      );
      if (!input.isActive)
        await tx.orm.public.RefreshToken.where({ userId: id })
          .where((t) => t.revokedAt.isNull())
          .updateAll({ revokedAt: new Date() });
      await audit(
        tx,
        req.account.id,
        input.isActive ? "ACCOUNT_RESTORE" : "ACCOUNT_SUSPEND",
        "User",
        id,
        { note: input.note, name: user.name },
      );
      return updated;
    });
    res.json({ data });
  });
  router.get("/sellers", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.SellerProfile;
    if (input.q) query = query.where((s) => s.displayName.ilike(mask(input.q)));
    if (input.status === "CLOSED")
      query = query.where((s) => s.deletedAt.isNotNull());
    else {
      query = query.where((s) => s.deletedAt.isNull());
      if (input.status !== "ALL")
        query = query.where({
          verificationStatus: z
            .enum(["PENDING", "VERIFIED", "REJECTED"])
            .parse(input.status),
        });
    }
    await page(
      query
        .select(
          "dashboardEnabled",
          "id",
          "sellerId",
          "displayName",
          "kind",
          "description",
          "country",
          "state",
          "lga",
          "verificationStatus",
          "verificationNote",
          "verifiedAt",
          "deletedAt",
          "updatedAt",
          "createdAt",
        )
        .include("seller", contact)
        .orderBy((s) => s.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.patch("/sellers/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        verificationStatus: z.enum(["VERIFIED", "REJECTED", "PENDING"]),
        expectedUpdatedAt: version,
        note,
      })
      .strict()
      .parse(req.body);
    if (input.verificationStatus === "VERIFIED")
      throw new ShopError(
        "EVIDENCE_REVIEW_REQUIRED",
        "Open the private verification submission to approve identity evidence.",
        409,
      );
    const data = await db.transaction(async (tx) => {
      const profile = await tx.orm.public.SellerProfile.where({ id })
        .forNoKeyUpdate()
        .first();
      const pending = await tx.orm.public.SellerVerificationSubmission.where({
        profileId: id,
        state: "PENDING",
      }).first();
      if (pending)
        throw new ShopError(
          "EVIDENCE_REVIEW_REQUIRED",
          "Review the pending identity submission before changing verification status.",
          409,
        );
      if (!profile || profile.deletedAt)
        throw new ShopError("NOT_FOUND", "An open shop was not found.", 404);
      assertIndependent(req.account.id, profile.sellerId);
      const changed = requireChanged(
        await tx.orm.public.SellerProfile.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        })
          .select("id", "verificationStatus")
          .update({
            verificationStatus: input.verificationStatus,
            dashboardEnabled: false,
            verificationNote: input.note,
            verifiedById: req.account.id,
            verifiedAt: new Date(),
          }),
      );
      await audit(tx, req.account.id, "SHOP_VERIFY", "SellerProfile", id, {
        from: profile.verificationStatus,
        to: input.verificationStatus,
        note: input.note,
        displayName: profile.displayName,
      });
      return changed;
    });
    res.json({ data });
  });
  router.patch("/sellers/:id/access", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = z
        .object({
          dashboardEnabled: z.boolean(),
          expectedUpdatedAt: version,
          note,
        })
        .strict()
        .parse(req.body);
    const data = await db.transaction(async (tx) => {
      const profile = await tx.orm.public.SellerProfile.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!profile || profile.deletedAt)
        throw new ShopError("NOT_FOUND", "Open shop not found.", 404);
      assertIndependent(req.account.id, profile.sellerId);
      if (input.dashboardEnabled) {
        if (
          profile.verificationStatus !== "VERIFIED" ||
          !(await tx.orm.public.SellerVerificationSubmission.where({
            profileId: id,
            state: "APPROVED",
          }).first())
        )
          throw new ShopError(
            "EVIDENCE_REVIEW_REQUIRED",
            "Approve seller identity evidence before activation.",
            409,
          );
        if (
          !(await tx.orm.public.User.where({ id: profile.sellerId }).first())
            .isActive
        )
          throw new ShopError(
            "ACCOUNT_INACTIVE",
            "Restore the account before activating this dashboard.",
            409,
          );
      }
      const changed = requireChanged(
        await tx.orm.public.SellerProfile.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        }).update({ dashboardEnabled: input.dashboardEnabled }),
      );
      await audit(
        tx,
        req.account.id,
        "SELLER_DASHBOARD_ACCESS",
        "SellerProfile",
        id,
        { enabled: input.dashboardEnabled, note: input.note },
      );
      return { id: changed.id, dashboardEnabled: changed.dashboardEnabled };
    });
    res.json({ data });
  });
  router.get("/activity", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.AuditLog;
    if (input.q)
      query = query.where((a) =>
        or(
          a.entityId.eq(input.q),
          a.action.ilike(mask(input.q)),
          a.entityType.ilike(mask(input.q)),
        ),
      );
    await page(
      query
        .select(
          "id",
          "action",
          "entityType",
          "entityId",
          "details",
          "createdAt",
        )
        .include("actor", (u) => u.select("name", "email"))
        .orderBy((a) => a.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.get("/reports", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.Report;
    if (input.status !== "ALL")
      query = query.where({
        status: z
          .enum(["OPEN", "REVIEWING", "UPHELD", "DISMISSED"])
          .parse(input.status),
      });
    await page(
      query
        .select(
          "id",
          "reporterId",
          "targetSellerId",
          "reason",
          "comment",
          "status",
          "resolutionNote",
          "resolvedAt",
          "updatedAt",
          "createdAt",
        )
        .include("reporter", contact)
        .include("targetSeller", contact)
        .orderBy((r) => r.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.patch("/reports/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        status: z.enum(["REVIEWING", "UPHELD", "DISMISSED"]),
        note,
        expectedUpdatedAt: version,
      })
      .strict()
      .parse(req.body);
    const data = await db.transaction(async (tx) => {
      const row = await tx.orm.public.Report.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!row) throw new ShopError("NOT_FOUND", "Report not found.", 404);
      assertIndependent(req.account.id, row.reporterId);
      assertIndependent(req.account.id, row.targetSellerId);
      if (["UPHELD", "DISMISSED"].includes(row.status))
        throw new ShopError(
          "CASE_CLOSED",
          "This report has already been resolved.",
          409,
        );
      const changed = requireChanged(
        await tx.orm.public.Report.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        })
          .select("id", "status")
          .update({
            status: input.status,
            resolutionNote: input.note,
            resolvedById: req.account.id,
            resolvedAt: input.status === "REVIEWING" ? null : new Date(),
          }),
      );
      await audit(tx, req.account.id, "REPORT_REVIEW", "Report", id, {
        from: row.status,
        to: input.status,
        note: input.note,
      });
      return changed;
    });
    res.json({ data });
  });
  router.get("/logistics", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.LogisticsProvider;
    if (input.status !== "ALL")
      query = query.where({
        verificationStatus: z
          .enum(["PENDING", "VERIFIED", "REJECTED"])
          .parse(input.status),
      });
    if (input.q) query = query.where((p) => p.displayName.ilike(mask(input.q)));
    await page(
      query
        .select(
          "id",
          "userId",
          "displayName",
          "verificationStatus",
          "isActive",
          "ratingAvg",
          "ratingCount",
          "updatedAt",
          "createdAt",
        )
        .include("user", contact)
        .include("serviceAreas", (s) => s.select("destinationCode", "isActive"))
        .orderBy((p) => p.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.patch("/logistics/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        verificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED"]),
        isActive: z.boolean(),
        note,
        expectedUpdatedAt: version,
      })
      .strict()
      .parse(req.body);
    const data = await db.transaction(async (tx) => {
      const row = await tx.orm.public.LogisticsProvider.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!row) throw new ShopError("NOT_FOUND", "Provider not found.", 404);
      assertIndependent(req.account.id, row.userId);
      if (
        input.verificationStatus === "VERIFIED" &&
        !(await tx.orm.public.LogisticsApplication.where({
          providerId: id,
          state: "APPROVED",
        }).first())
      )
        throw new ShopError(
          "APPLICATION_REQUIRED",
          "Review the official logistics application before verification.",
          409,
        );
      const changed = requireChanged(
        await tx.orm.public.LogisticsProvider.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        })
          .select("id", "verificationStatus", "isActive")
          .update({
            verificationStatus: input.verificationStatus,
            isActive: input.isActive,
          }),
      );
      await audit(
        tx,
        req.account.id,
        "LOGISTICS_REVIEW",
        "LogisticsProvider",
        id,
        {
          note: input.note,
          verificationStatus: input.verificationStatus,
          isActive: input.isActive,
        },
      );
      return changed;
    });
    res.json({ data });
  });
  router.get("/orders", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.Order;
    if (input.status !== "ALL")
      query = query.where({
        status: z
          .enum([
            "PENDING",
            "PAID",
            "PROCESSING",
            "PARTIALLY_SHIPPED",
            "SHIPPED",
            "PARTIALLY_DELIVERED",
            "DELIVERED",
            "COMPLETED",
            "CANCELLED",
            "PARTIALLY_REFUNDED",
            "REFUNDED",
            "DISPUTED",
          ])
          .parse(input.status),
      });
    if (input.q) query = query.where({ id: uuid.parse(input.q) });
    await page(
      query
        .select(
          "paymentEnvironment",
          "id",
          "status",
          "paymentStatus",
          "reservationExpiresAt",
          "currency",
          "total",
          "createdAt",
          "updatedAt",
        )
        .include("buyer", contact)
        .include("sellerOrders", (s) =>
          s
            .select("id", "status", "total", "currency")
            .include("seller", (u) => u.select("name", "email")),
        )
        .orderBy((o) => o.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.get("/orders/:id", async (req, res) => {
    const data = await db.orm.public.Order.where({
      id: uuid.parse(req.params.id),
    })
      .select(
        "paymentEnvironment",
        "id",
        "status",
        "currency",
        "total",
        "subtotal",
        "shippingTotal",
        "taxTotal",
        "discountTotal",
        "shippingName",
        "shippingPhone",
        "shippingAddress1",
        "shippingAddress2",
        "shippingLandmark",
        "shippingCity",
        "shippingRegion",
        "shippingCountry",
        "createdAt",
      )
      .include("buyer", contact)
      .include("sellerOrders", (s) =>
        s
          .select("id", "status", "total", "currency")
          .include("items")
          .include("seller", (u) => u.select("name", "email")),
      )
      .first();
    if (!data) throw new ShopError("NOT_FOUND", "Order not found.", 404);
    res.json({ data });
  });
  router.get("/disputes", async (req, res) => {
    const input = pageInput.parse(req.query);
    let query = db.orm.public.Dispute;
    if (input.status !== "ALL")
      query = query.where({
        status: z
          .enum([
            "OPEN",
            "REVIEWING",
            "SELLER_RESPONDED",
            "WAITING_FOR_BUYER",
            "WAITING_FOR_SELLER",
            "RESOLVED_FOR_BUYER",
            "RESOLVED_FOR_SELLER",
            "RESOLVED_SPLIT",
            "CLOSED",
          ])
          .parse(input.status),
      });
    await page(
      query
        .select(
          "id",
          "sellerOrderId",
          "openedById",
          "status",
          "reason",
          "evidenceUrls",
          "resolutionNote",
          "resolvedAt",
          "updatedAt",
          "createdAt",
        )
        .include("openedBy", contact)
        .include("sellerOrder", (s) =>
          s.select("id", "orderId", "sellerId", "status", "total", "currency"),
        )
        .orderBy((d) => d.createdAt.desc()),
      input.page,
      res,
    );
  });
  router.patch("/disputes/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        status: z.enum([
          "REVIEWING",
          "WAITING_FOR_BUYER",
          "WAITING_FOR_SELLER",
        ]),
        note,
        expectedUpdatedAt: version,
      })
      .strict()
      .parse(req.body);
    const data = await reviewCase(db, req.account, id, input);
    res.json({ data });
  });
  router.get("/finance", async (req, res) => {
    const { page: pageNumber, status } = pageInput.parse(req.query);
    const view =
      status === "ALL"
        ? "REFUNDS"
        : z
            .enum([
              "REFUNDS",
              "FUNDINGS",
              "WITHDRAWALS",
              "TRANSFERS",
              "ESCROWS",
            ])
            .parse(status);
    const specs = {
      REFUNDS: [
        "Refund",
        [
          "id",
          "escrowId",
          "amount",
          "currency",
          "status",
          "reason",
          "createdAt",
        ],
      ],
      FUNDINGS: [
        "WalletFunding",
        [
          "id",
          "walletId",
          "amount",
          "currency",
          "status",
          "provider",
          "createdAt",
        ],
      ],
      WITHDRAWALS: [
        "WalletWithdrawal",
        [
          "id",
          "walletId",
          "amount",
          "currency",
          "status",
          "provider",
          "createdAt",
        ],
      ],
      TRANSFERS: [
        "WalletTransfer",
        [
          "id",
          "reference",
          "senderWalletId",
          "recipientWalletId",
          "amount",
          "currency",
          "status",
          "createdAt",
        ],
      ],
      ESCROWS: [
        "Escrow",
        [
          "id",
          "sellerOrderId",
          "grossAmount",
          "platformFee",
          "sellerNetAmount",
          "currency",
          "status",
          "createdAt",
        ],
      ],
    };
    const [model, fields] = specs[view];
    await page(
      db.orm.public[model].select(...fields).orderBy((r) => r.createdAt.desc()),
      pageNumber,
      res,
    );
  });
  router.use((error, _req, _res, next) => {
    if (isUniqueError(error))
      return next(
        new ShopError(
          "DUPLICATE",
          "A record with that name or slug already exists.",
          409,
        ),
      );
    next(error);
  });
  return router;
}
