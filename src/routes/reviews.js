import { Router } from "express";
import { alertAdministrators } from "../lib/admin-alerts.js";
import { z } from "zod";
import rateLimit from "express-rate-limit";

import { requireOrigin, requireSession } from "../middleware/session.js";

import { requireAdmin, audit } from "../lib/admin.js";

import {
  publicReviews,
  reviewModel,
  reviewFields,
  includeReviewContext,
  purchaseQuery,
  publicReview,
  writeReview,
  replyReview,
  moderateReview,
  reviewContext,
  reviewError,
} from "../lib/reviews.js";

// --------------------------------------------------
// VALIDATION
// --------------------------------------------------

const uuid = z.string().uuid();

const kind = z.enum(["PRODUCT", "SELLER"]);

const reviewInput = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().min(10).max(2000),
  })
  .strict();

const replyInput = z
  .object({
    reply: z.string().trim().min(3).max(1500),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

const reportInput = z
  .object({
    reason: z.string().trim().min(10).max(1000),
  })
  .strict();

const moderationInput = z
  .object({
    visibility: z.enum(["PUBLISHED", "HIDDEN"]),
    note: z.string().trim().min(10).max(2000),
    removeReply: z.boolean().default(false),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

const paging = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();

const adminPaging = z
  .object({
    type: kind.default("PRODUCT"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    visibility: z.enum(["ALL", "PUBLISHED", "HIDDEN"]).default("ALL"),
  })
  .strict();

const PUBLIC_PAGE_SIZE = 10;
const ADMIN_PAGE_SIZE = 20;

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function paymentEligible(sub) {
  return (
    sub.order.paymentStatus === "PAID" &&
    Boolean(sub.receivedAt) &&
    sub.status === "COMPLETED" &&
    ["LIVE", "SIMULATION"].includes(sub.order.paymentEnvironment)
  );
}

async function requireReviewOrder(db, id, account) {
  // Check ownership before loading reviews.
  const sub = await db.orm.public.SellerOrder.where({ id })
    .select("id", "sellerId")
    .include("order", (o) => o.select("buyerId"))
    .first();

  if (
    !sub ||
    !sub.order ||
    ![sub.order.buyerId, sub.sellerId].includes(account.id)
  ) {
    reviewError("NOT_FOUND", "Order not found.", 404);
  }

  return sub;
}

async function requirePublicTarget(db, type, id) {
  let target;
  let profile;

  if (type === "PRODUCT") {
    target = await db.orm.public.Product.where({
      id,
      status: "ACTIVE",
      reviewStatus: "APPROVED",
    })
      .include("seller", (s) =>
        s
          .select("isActive")
          .include("sellerProfile", (p) =>
            p.select("deletedAt", "verificationStatus", "dashboardEnabled"),
          ),
      )
      .first();

    profile = target?.seller?.sellerProfile;

    if (!target?.seller?.isActive) {
      reviewError("NOT_FOUND", "Reviews not found.", 404);
    }
  } else {
    target = await db.orm.public.User.where({
      id,
      isActive: true,
    })
      .include("sellerProfile", (p) =>
        p.select("deletedAt", "verificationStatus", "dashboardEnabled"),
      )
      .first();

    profile = target?.sellerProfile;
  }

  if (
    !target ||
    !profile ||
    profile.deletedAt ||
    profile.verificationStatus !== "VERIFIED" ||
    !profile.dashboardEnabled
  ) {
    reviewError("NOT_FOUND", "Reviews not found.", 404);
  }

  return target;
}

function requireReportAccess(sub, account) {
  if (!sub) {
    reviewError("NOT_FOUND", "Review not found.", 404);
  }

  if (sub.order.buyerId === account.id) {
    reviewError("OWN_REVIEW", "You cannot report your own review.", 403);
  }
}

function safeReviewFields(row) {
  return Object.fromEntries(reviewFields.map((field) => [field, row[field]]));
}

// --------------------------------------------------
// PUBLIC REVIEWS
// --------------------------------------------------

export function publicReviewsRouter({ db }) {
  const router = Router();

  router.get("/:type/:id", async (req, res) => {
    const type = kind.parse(req.params.type);
    const id = uuid.parse(req.params.id);
    const { page } = paging.parse(req.query);

    await requirePublicTarget(db, type, id);

    // publicReviews() must filter:
    // visibility=PUBLISHED and isTest=false.
    const query = publicReviews(db, type, id);

    const [rows, totals] = await Promise.all([
      includeReviewContext(
        query.select(
          ...reviewFields,
          type === "PRODUCT" ? "orderItemId" : "sellerOrderId",
        ),
        type,
      )
        .orderBy([(r) => r.createdAt.desc(), (r) => r.id.desc()])
        .limit(PUBLIC_PAGE_SIZE)
        .offset((page - 1) * PUBLIC_PAGE_SIZE)
        .all(),

      query.aggregate((r) => ({
        total: r.count(),
        average: r.avg("rating"),
      })),
    ]);

    res.json({
      data: rows.map((row) => publicReview(row, type)),
      summary: {
        count: totals.total,
        average: Number(totals.average || 0),
      },
      pagination: {
        page,
        hasNextPage: page * PUBLIC_PAGE_SIZE < totals.total,
      },
    });
  });

  return router;
}

// --------------------------------------------------
// AUTHENTICATED REVIEWS
// --------------------------------------------------

export function reviewsRouter({ db, origins }) {
  const router = Router();

  router.use(requireOrigin(origins), requireSession(db));

  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 30,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );

  // ------------------------------------------------
  // GET SELLER ORDER REVIEWS
  // ------------------------------------------------

  router.get("/orders/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);

    await requireReviewOrder(db, id, req.account);

    const sub = await purchaseQuery(db.orm.public.SellerOrder.where({ id }))
      .include("items", (i) =>
        i
          .select("id", "productId", "productTitle")
          .include("review", (r) =>
            r.select(...reviewFields, "moderationNote"),
          ),
      )
      .include("review", (r) => r.select(...reviewFields, "moderationNote"))
      .first();

    if (!sub || ![sub.order.buyerId, sub.sellerId].includes(req.account.id)) {
      reviewError("NOT_FOUND", "Order not found.", 404);
    }

    // Moderation notes are administrative information.
    // Do not expose them to buyers or sellers.
    const items = sub.items.map((item) => {
      const { review, ...rest } = item;

      if (!review) {
        return {
          ...rest,
          review: null,
        };
      }

      const { moderationNote, ...safeReview } = review;

      return {
        ...rest,
        review: safeReview,
      };
    });

    let sellerReview = null;

    if (sub.review) {
      const { moderationNote, ...safeReview } = sub.review;

      sellerReview = safeReview;
    }

    res.json({
      data: {
        id: sub.id,
        items,
        sellerReview,
        isBuyer: sub.order.buyerId === req.account.id,
        isSeller: sub.sellerId === req.account.id,
        eligible: paymentEligible(sub),
        isTest: sub.order.paymentEnvironment !== "LIVE",
      },
    });
  });

  // ------------------------------------------------
  // CREATE REVIEW
  // ------------------------------------------------

  router.post("/:type/:targetId", async (req, res) => {
    const type = kind.parse(req.params.type);

    const targetId = uuid.parse(req.params.targetId);

    const input = reviewInput.parse(req.body);

    // writeReview() must verify buyer ownership,
    // purchase completion, and uniqueness.
    const row = await writeReview(db, req.account, type, targetId, input);

    res.status(201).json({
      data: {
        id: row.id,
        isTest: row.isTest,
        rating: row.rating,
        comment: row.comment,
      },
    });
  });

  // ------------------------------------------------
  // SELLER REPLY TO REVIEW
  // ------------------------------------------------

  router.post("/:type/:id/reply", async (req, res) => {
    const type = kind.parse(req.params.type);

    const id = uuid.parse(req.params.id);

    const input = replyInput.parse(req.body);

    // replyReview() must enforce seller ownership.
    const row = await replyReview(db, req.account, type, id, input);

    res.json({
      data: safeReviewFields(row),
    });
  });

  // ------------------------------------------------
  // REPORT REVIEW
  // ------------------------------------------------

  router.post("/:type/:id/report", async (req, res) => {
    const type = kind.parse(req.params.type);

    const id = uuid.parse(req.params.id);

    const input = reportInput.parse(req.body);

    const result = await db.transaction(async (tx) => {
      const { row, sub } = await reviewContext(tx, type, id, { lock: true });

      if (
        row.isTest ||
        row.visibility !== "PUBLISHED" ||
        sub.order.paymentEnvironment !== "LIVE"
      ) {
        reviewError("NOT_FOUND", "Review not found.", 404);
      }

      // Reporting a public review does not grant access to its order.
      // Hidden and test reviews remain unavailable to other accounts.
      await requirePublicTarget(
        tx,
        type,
        type === "PRODUCT" ? row.productId : row.sellerId,
      );
      requireReportAccess(sub, req.account);

      const previous = await tx.orm.public.ReviewReport.where({
        reviewType: type,
        reviewId: id,
        reporterId: req.account.id,
      }).first();

      if (previous) {
        return {
          row: previous,
          created: false,
        };
      }

      const report = await tx.orm.public.ReviewReport.create({
        reviewType: type,
        reviewId: id,
        reporterId: req.account.id,
        reason: input.reason,
      });

      await audit(
        tx,
        req.account.id,
        "REVIEW_REPORTED",
        `${type}Review`,
        id,
        {},
      );
      await alertAdministrators(tx, {
        type: "USER_COMPLAINT",
        title: "A user reported a public review",
        summary:
          "A user flagged a product or seller review for moderation. This is a content complaint, not a website failure or security incident.",
        action:
          "Open the review moderation queue, inspect the report and record a decision.",
        reference: `Review ${id}; report ${report.id}`,
        href: "/admin/reviews",
        eventKey: "review-report:" + report.id,
      });

      return {
        row: report,
        created: true,
      };
    });

    res.status(result.created ? 201 : 200).json({
      data: {
        id: result.row.id,
        status: result.row.status,
      },
    });
  });

  return router;
}

// --------------------------------------------------
// ADMIN REVIEWS
// --------------------------------------------------

export function adminReviewsRouter({ db, origins }) {
  const router = Router();

  router.use(requireOrigin(origins), requireSession(db), requireAdmin);

  // ------------------------------------------------
  // GET OPEN REPORTS
  // ------------------------------------------------

  router.get("/reports", async (req, res) => {
    const { page } = paging.parse(req.query);

    const query = db.orm.public.ReviewReport.where({ status: "OPEN" });

    const [reports, total] = await Promise.all([
      query
        .select("id", "reviewType", "reviewId", "reason", "createdAt")
        .orderBy([(r) => r.createdAt.desc(), (r) => r.id.desc()])
        .limit(ADMIN_PAGE_SIZE)
        .offset((page - 1) * ADMIN_PAGE_SIZE)
        .all(),

      query.aggregate((r) => ({
        total: r.count(),
      })),
    ]);

    const groups = await Promise.all(
      ["PRODUCT", "SELLER"].map(async (type) => {
        const ids = reports
          .filter((r) => r.reviewType === type)
          .map((r) => r.reviewId);

        if (!ids.length) {
          return [];
        }

        const rows = await reviewModel(db, type)
          .where((r) => r.id.in(ids))
          .select(...reviewFields, "moderationNote")
          .all();

        return rows.map((row) => ({
          ...row,
          type,
        }));
      }),
    );

    const reviews = groups.flat();

    const data = reports.map((report) => {
      const review = reviews.find(
        (row) => row.type === report.reviewType && row.id === report.reviewId,
      );

      if (!review) {
        return {
          reportId: report.id,
          reviewType: report.reviewType,
          reviewId: report.reviewId,
          reason: report.reason,
          createdAt: report.createdAt,
          review: null,
        };
      }

      return {
        ...review,
        reports: [report],
      };
    });

    res.json({
      data,
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * ADMIN_PAGE_SIZE < total.total,
      },
    });
  });

  // ------------------------------------------------
  // GET ALL REVIEWS
  // ------------------------------------------------

  router.get("/", async (req, res) => {
    const { type, page, visibility } = adminPaging.parse(req.query);

    let query = reviewModel(db, type);

    if (visibility !== "ALL") {
      query = query.where({
        visibility,
      });
    }

    const [data, totals] = await Promise.all([
      includeReviewContext(
        query.select(
          ...reviewFields,
          "moderationNote",
          type === "PRODUCT" ? "orderItemId" : "sellerOrderId",
        ),
        type,
      )
        .orderBy([(r) => r.createdAt.desc(), (r) => r.id.desc()])
        .limit(ADMIN_PAGE_SIZE)
        .offset((page - 1) * ADMIN_PAGE_SIZE)
        .all(),

      query.aggregate((r) => ({
        total: r.count(),
      })),
    ]);

    const reports = data.length
      ? await db.orm.public.ReviewReport.where({
          reviewType: type,
          status: "OPEN",
        })
          .where((r) => r.reviewId.in(data.map((row) => row.id)))
          .select("id", "reviewId", "reason", "createdAt")
          .all()
      : [];

    res.json({
      data: data.map((row) => ({
        ...row,
        type,
        reports: reports.filter((r) => r.reviewId === row.id),
      })),
      pagination: {
        page,
        total: totals.total,
        hasNextPage: page * ADMIN_PAGE_SIZE < totals.total,
      },
    });
  });

  // ------------------------------------------------
  // MODERATE REVIEW
  // ------------------------------------------------

  router.patch("/:type/:id", async (req, res) => {
    const type = kind.parse(req.params.type);

    const id = uuid.parse(req.params.id);

    const input = moderationInput.parse(req.body);

    const row = await moderateReview(db, req.account, type, id, input);

    res.json({
      data: {
        id: row.id,
        visibility: row.visibility,
      },
    });
  });

  return router;
}
