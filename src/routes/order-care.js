
import { Router, raw } from "express";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import rateLimit from "express-rate-limit";

import {
  requireOrigin,
  requireSession,
} from "../middleware/session.js";

import {
  requireAdmin,
  audit,
  requireChanged,
} from "../lib/admin.js";

import {
  notifyOrderStatus,
  notify,
} from "../lib/notifications.js";

import { orderProgress } from "../lib/order-progress.js";

import {
  PRIVATE_MAX_BYTES,
  verificationEnabled,
  storePrivate,
  readPrivate,
} from "../lib/seller-verification.js";

import { mediaRange } from "../lib/media-range.js";

import {
  caseFields,
  openCase,
  openCaseFilter,
  subContext,
  caseContext,
  lockCase,
  caseNotification,
  caseView,
  ownCases,
  closeRetention,
  reviewCase,
  fail,
} from "../lib/order-care.js";

// --------------------------------------------------
// VALIDATION
// --------------------------------------------------

const uuid = z.string().uuid();
const version = z.string().datetime();

const pageInput = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
}).strict();

const problemType = z.enum([
  "NOT_RECEIVED",
  "DAMAGED",
  "WRONG_PRODUCT",
  "MISSING_ITEMS",
  "QUALITY",
  "OTHER",
]);

const reviewInput = z.union([
  z.object({
    status: z.enum([
      "REVIEWING",
      "WAITING_FOR_BUYER",
      "WAITING_FOR_SELLER",
    ]),
    note: z.string().trim().min(10).max(3000),
    expectedUpdatedAt: version,
  }).strict(),

  z.object({
    finding: z.enum([
      "BUYER",
      "SELLER",
      "SPLIT",
      "NO_ACTION",
    ]),
    note: z.string().trim().min(10).max(3000),
    expectedUpdatedAt: version,
  }).strict(),
]);

const receiptInput = z.object({
  confirmed: z.literal(true),
  expectedUpdatedAt: version,
}).strict();

const disputeInput = z.object({
  clientReference: uuid,
  problemType,
  description: z.string().trim().min(10).max(5000),
}).strict();

const replyInput = z.object({
  clientId: uuid,
  body: z.string().trim().min(3).max(3000),
}).strict();

const withdrawInput = z.object({
  expectedUpdatedAt: version,
  note: z.string().trim().min(10).max(3000),
}).strict();

const inactiveSellerStatuses = new Set([
  "CANCELLED",
  "REFUNDED",
]);

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function touch(db, id) {
  return db.orm.public.Dispute
    .where({ id })
    .update({ updatedAt: new Date() });
}

function assertActiveSellerOrder(sub) {
  if (!sub) {
    fail("NOT_FOUND", "Seller order not found.", 404);
  }

  if (inactiveSellerStatuses.has(sub.status)) {
    fail(
      "SELLER_ORDER_INACTIVE",
      "This seller order has been cancelled or refunded.",
      409
    );
  }
}

/**
 * Lock the parent order first, then the seller order.
 * Verify buyer ownership using the authenticated account.
 */
async function lockBuyerSellerOrder(tx, sellerOrderId, account) {
  const reference = await tx.orm.public.SellerOrder
    .where({ id: sellerOrderId })
    .select("id", "orderId")
    .first();

  if (!reference) {
    fail("NOT_FOUND", "Seller order not found.", 404);
  }

  const order = await tx.orm.public.Order
    .where({
      id: reference.orderId,
      buyerId: account.id,
    })
    .forNoKeyUpdate()
    .first();

  if (!order) {
    fail("NOT_FOUND", "Seller order not found.", 404);
  }

  const sub = await tx.orm.public.SellerOrder
    .where({
      id: sellerOrderId,
      orderId: order.id,
    })
    .forNoKeyUpdate()
    .first();

  if (!sub) {
    fail("NOT_FOUND", "Seller order not found.", 404);
  }

  return { order, sub };
}

async function documentBytes(bytes, type) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) {
    fail(
      "INVALID_EVIDENCE",
      "Choose a JPG, PNG or PDF file.",
      400
    );
  }

  if (
    type === "application/pdf" &&
    bytes.subarray(0, 5).toString() === "%PDF-"
  ) {
    return { bytes, contentType: type };
  }

  if (["image/jpeg", "image/png"].includes(type)) {
    const image = sharp(bytes, {
      limitInputPixels: 24000000,
    });

    const meta = await image.metadata().catch(() => null);

    if (
      meta &&
      ["jpeg", "png"].includes(meta.format) &&
      meta.width >= 64 &&
      meta.height >= 64
    ) {
      const result = await image
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#fff" })
        .jpeg({ quality: 88 })
        .toBuffer()
        .catch(() => null);

      if (result) {
        return {
          bytes: result,
          contentType: "image/jpeg",
        };
      }
    }
  }

  fail(
    "INVALID_EVIDENCE",
    "Use a readable JPG, PNG or PDF. Images must be at least 64 × 64 pixels.",
    400
  );
}

async function casesList(db, query, page, res) {
  const [data, total] = await Promise.all([
    query
      .select(...caseFields)
      .include("sellerOrder", (s) =>
        s.select(
          "orderId",
          "sellerNameSnapshot",
          "status",
          "receivedAt"
        )
      )
      .orderBy([
        (d) => d.createdAt.desc(),
        (d) => d.id.desc(),
      ])
      .limit(20)
      .offset((page - 1) * 20)
      .all(),

    query.aggregate((d) => ({
      total: d.count(),
    })),
  ]);

  res.json({
    data,
    pagination: {
      page,
      total: total.total,
      hasNextPage: page * 20 < total.total,
    },
  });
}

function assertEvidenceMatch(row, id, accountId, checksum) {
  if (
    row.disputeId !== id ||
    row.uploadedById !== accountId ||
    row.checksum !== checksum
  ) {
    fail(
      "EVIDENCE_CONFLICT",
      "This evidence reference was already used.",
      409
    );
  }
}

function evidenceResponse(row) {
  return {
    id: row.id,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
  };
}

// --------------------------------------------------
// USER ORDER CARE ROUTER
// --------------------------------------------------

export function orderCareRouter({ db, origins }) {
  const router = Router();

  router.use(
    requireOrigin(origins),
    requireSession(db)
  );

  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 40,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    })
  );

  // ------------------------------------------------
  // BUYER RECEIPT CONFIRMATION
  // ------------------------------------------------

  router.post(
    "/seller-orders/:id/receipt",
    async (req, res) => {
      const id = uuid.parse(req.params.id);
      const input = receiptInput.parse(req.body);

      const data = await db.transaction(async (tx) => {
        const { order, sub } = await lockBuyerSellerOrder(
          tx,
          id,
          req.account
        );

        assertActiveSellerOrder(sub);

        if (
          order.paymentStatus !== "PAID" ||
          ["CANCELLED", "REFUNDED"].includes(order.status)
        ) {
          fail(
            "ORDER_NOT_READY",
            "Only paid, active orders can be confirmed."
          );
        }

        if (sub.receivedAt) {
          return {
            id: sub.id,
            status: sub.status,
            receivedAt: sub.receivedAt,
          };
        }

        if (sub.status !== "DELIVERED") {
          fail(
            "DELIVERY_NOT_RECORDED",
            "The seller order must be delivered before confirmation."
          );
        }

        const dispute = await tx.orm.public.Dispute
          .where({ sellerOrderId: id })
          .where(openCaseFilter)
          .first();

        if (dispute) {
          fail(
            "CASE_OPEN",
            "Resolve the open problem report before confirming receipt."
          );
        }

        const changed = requireChanged(
          await tx.orm.public.SellerOrder
            .where({
              id,
              updatedAt: new Date(input.expectedUpdatedAt),
            })
            .update({
              receivedAt: new Date(),
              status: "COMPLETED",
            })
        );

        const statuses = (
          await tx.orm.public.SellerOrder
            .where({ orderId: order.id })
            .select("status")
            .all()
        ).map((s) => s.status);

        await tx.orm.public.Order
          .where({ id: order.id })
          .update({
            status: orderProgress(statuses),
          });

        await notifyOrderStatus(tx, order, {
          status: "COMPLETED",
          actorId: req.account.id,
          sellerId: sub.sellerId,
          eventKey: `receipt:${id}`,
        });

        const context = await subContext(
          tx,
          id,
          req.account
        );

        if (
          context.providerId &&
          context.providerId !== req.account.id &&
          context.providerId !== sub.sellerId
        ) {
          await notify(tx, {
            userId: context.providerId,
            type: "ORDER_STATUS",
            title: "Buyer confirmed receipt",
            body: "The buyer confirmed receipt of the assigned delivery.",
            href: "/logistics",
            entityId: id,
            orderId: order.id,
            eventKey: `receipt-provider:${id}`,
          });
        }

        await audit(
          tx,
          req.account.id,
          "BUYER_RECEIPT_CONFIRMED",
          "SellerOrder",
          id,
          {}
        );

        return {
          id,
          status: changed.status,
          receivedAt: changed.receivedAt,
        };
      });

      res.json({ data });
    }
  );

  // ------------------------------------------------
  // CREATE BUYER DISPUTE
  // ------------------------------------------------

  router.post(
    "/seller-orders/:id/problems",
    async (req, res) => {
      const id = uuid.parse(req.params.id);
      const input = disputeInput.parse(req.body);

      const row = await db.transaction(async (tx) => {
        const { order, sub } = await lockBuyerSellerOrder(
          tx,
          id,
          req.account
        );

        const previous = await tx.orm.public.Dispute
          .where({ clientReference: input.clientReference })
          .first();

        if (previous) {
          if (
            previous.sellerOrderId !== id ||
            previous.openedById !== req.account.id
          ) {
            fail(
              "NOT_FOUND",
              "Problem report not found.",
              404
            );
          }

          if (
            previous.problemType !== input.problemType ||
            previous.reason !== input.description
          ) {
            fail(
              "REQUEST_CHANGED",
              "This report reference was already used with different details."
            );
          }

          return previous;
        }

        assertActiveSellerOrder(sub);

        if (
          order.paymentStatus !== "PAID" ||
          ["CANCELLED", "REFUNDED"].includes(order.status)
        ) {
          fail(
            "PAID_ORDER_REQUIRED",
            "Problem reports require a paid, active order."
          );
        }

        const existing = await tx.orm.public.Dispute
          .where({ sellerOrderId: id })
          .where(openCaseFilter)
          .first();

        if (existing) {
          fail(
            "CASE_EXISTS",
            "An active problem report already exists."
          );
        }

        const context = await subContext(
          tx,
          id,
          req.account
        );

        if (context.role !== "BUYER") {
          fail(
            "BUYER_ONLY",
            "Only this order's buyer can open a problem report.",
            403
          );
        }

        const created = await tx.orm.public.Dispute.create({
          sellerOrderId: id,
          openedById: req.account.id,
          clientReference: input.clientReference,
          activeKey: id,
          problemType: input.problemType,
          reason: input.description,
          evidenceUrls: [],
        });

        await audit(
          tx,
          req.account.id,
          "ORDER_PROBLEM_OPEN",
          "Dispute",
          created.id,
          {
            sellerOrderId: id,
            problemType: input.problemType,
          }
        );

        await caseNotification(
          tx,
          { ...context, row: created },
          {
            actorId: req.account.id,
            title: "New order problem report",
            body: "The buyer reported a problem with a shop order. Open the case to review and respond.",
            eventKey: `case-open:${created.id}`,
          }
        );

        return created;
      });

      res.status(201).json({
        data: {
          id: row.id,
          status: row.status,
        },
      });
    }
  );

  // ------------------------------------------------
  // LIST CASES
  // ------------------------------------------------

  router.get("/cases", async (req, res) => {
    const { page } = pageInput.parse(req.query);

    await casesList(
      db,
      ownCases(db, req.account),
      page,
      res
    );
  });

  // ------------------------------------------------
  // CASE DETAILS
  // ------------------------------------------------

  router.get("/cases/:id", async (req, res) => {
    const context = await caseContext(
      db,
      uuid.parse(req.params.id),
      req.account
    );

    res.json({
      data: await caseView(db, context),
      uploadsEnabled: verificationEnabled(),
    });
  });

  // ------------------------------------------------
  // MARK CASE READ
  // ------------------------------------------------

  router.post("/cases/:id/read", async (req, res) => {
    z.object({}).strict().parse(req.body);

    const id = uuid.parse(req.params.id);

    await caseContext(db, id, req.account);

    await db.orm.public.Notification
      .where({
        userId: req.account.id,
        type: "ORDER_PROBLEM",
        entityId: id,
      })
      .where((n) => n.readAt.isNull())
      .updateAll({
        readAt: new Date(),
      });

    res.json({
      data: { read: true },
    });
  });

  // ------------------------------------------------
  // GET CASE REPLIES
  // ------------------------------------------------

  router.get("/cases/:id/replies", async (req, res) => {
    const context = await caseContext(
      db,
      uuid.parse(req.params.id),
      req.account
    );

    const { page } = pageInput.parse(req.query);

    const query = db.orm.public.DisputeReply
      .where({ disputeId: context.row.id });

    const [data, total] = await Promise.all([
      query
        .select(
          "id",
          "authorId",
          "authorRole",
          "body",
          "kind",
          "statusSnapshot",
          "createdAt"
        )
        .include("author", (u) =>
          u.select("name")
        )
        .orderBy([
          (r) => r.createdAt.desc(),
          (r) => r.id.desc(),
        ])
        .limit(30)
        .offset((page - 1) * 30)
        .all(),

      query.aggregate((r) => ({
        total: r.count(),
      })),
    ]);

    res.json({
      data: data.reverse(),
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * 30 < total.total,
      },
    });
  });

  // ------------------------------------------------
  // POST CASE REPLY
  // ------------------------------------------------

  router.post("/cases/:id/replies", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = replyInput.parse(req.body);

    const row = await db.transaction(async (tx) => {
      const context = await lockCase(
        tx,
        id,
        req.account
      );

      const previous = await tx.orm.public.DisputeReply
        .where({
          disputeId: id,
          clientId: input.clientId,
        })
        .first();

      if (previous) {
        if (
          previous.authorId !== req.account.id ||
          previous.body !== input.body
        ) {
          fail(
            "REPLY_CONFLICT",
            "This reply reference has already been used."
          );
        }

        return previous;
      }

      if (!openCase(context.row)) {
        fail(
          "CASE_CLOSED",
          "This case review is closed."
        );
      }

      const reply = await tx.orm.public.DisputeReply.create({
        disputeId: id,
        authorId: req.account.id,
        authorRole: context.role,
        body: input.body,
        clientId: input.clientId,
      });

      await touch(tx, id);

      await audit(
        tx,
        req.account.id,
        "ORDER_PROBLEM_REPLY",
        "Dispute",
        id,
        {
          replyId: reply.id,
          role: context.role,
        }
      );

      await caseNotification(
        tx,
        context,
        {
          actorId: req.account.id,
          title: "New problem-report response",
          body: "A participant added a response to your order case.",
          eventKey: `case-reply:${reply.id}`,
        }
      );

      return reply;
    });

    res.status(201).json({
      data: { id: row.id },
    });
  });

  // ------------------------------------------------
  // WITHDRAW CASE
  // ------------------------------------------------

  router.post("/cases/:id/withdraw", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = withdrawInput.parse(req.body);

    const data = await db.transaction(async (tx) => {
      const context = await lockCase(
        tx,
        id,
        req.account
      );

      if (context.role !== "BUYER") {
        fail(
          "BUYER_ONLY",
          "Only the buyer can withdraw this report.",
          403
        );
      }

      if (!openCase(context.row)) {
        fail(
          "CASE_CLOSED",
          "This case is already closed."
        );
      }

      const changed = requireChanged(
        await tx.orm.public.Dispute
          .where({
            id,
            updatedAt: new Date(input.expectedUpdatedAt),
          })
          .update({
            status: "CLOSED",
            finding: "WITHDRAWN",
            activeKey: null,
            resolvedAt: new Date(),
            resolvedById: req.account.id,
            resolutionNote: input.note,
          })
      );

      const entry = await tx.orm.public.DisputeReply.create({
        disputeId: id,
        authorId: req.account.id,
        authorRole: "BUYER",
        kind: "WITHDRAWAL",
        body: input.note,
        statusSnapshot: "CLOSED",
        clientId: randomUUID(),
      });

      await closeRetention(tx, id);

      await audit(
        tx,
        req.account.id,
        "ORDER_PROBLEM_WITHDRAW",
        "Dispute",
        id,
        {}
      );

      await caseNotification(
        tx,
        context,
        {
          actorId: req.account.id,
          title: "Problem report withdrawn",
          body: "The buyer withdrew their order problem report.",
          eventKey: `case-withdraw:${entry.id}`,
        }
      );

      return changed;
    });

    res.json({
      data: {
        id: data.id,
        status: data.status,
      },
    });
  });

  // ------------------------------------------------
  // UPLOAD PRIVATE EVIDENCE
  // ------------------------------------------------

  router.put(
    "/cases/:id/evidence/:evidenceId",
    raw({
      type: "application/octet-stream",
      limit: PRIVATE_MAX_BYTES,
    }),
    async (req, res) => {
      if (!verificationEnabled()) {
        fail(
          "EVIDENCE_UNAVAILABLE",
          "Private evidence upload is temporarily unavailable.",
          503
        );
      }

      const id = uuid.parse(req.params.id);
      const evidenceId = uuid.parse(req.params.evidenceId);

      const type = z.enum([
        "image/jpeg",
        "image/png",
        "application/pdf",
      ]).parse(req.get("X-Evidence-Type"));

      // Authorize before reading or storing evidence.
      await caseContext(db, id, req.account);

      const document = await documentBytes(
        req.body,
        type
      );

      const checksum = createHash("sha256")
        .update(document.bytes)
        .digest("hex");

      const existing = await db.orm.public.DisputeEvidence
        .where({ id: evidenceId })
        .first();

      if (existing) {
        assertEvidenceMatch(
          existing,
          id,
          req.account.id,
          checksum
        );

        return res.json({
          data: evidenceResponse(existing),
        });
      }

      const storageKey = randomUUID();
      const scope = `dispute:${id}:${evidenceId}`;

      // Store under a unique key, never overwrite
      // another upload or an existing evidence file.
      await storePrivate(
        storageKey,
        document.bytes,
        scope
      );

      let row;

      try {
        row = await db.transaction(async (tx) => {
          const context = await lockCase(
            tx,
            id,
            req.account
          );

          const previous =
            await tx.orm.public.DisputeEvidence
              .where({ id: evidenceId })
              .first();

          if (previous) {
            assertEvidenceMatch(
              previous,
              id,
              req.account.id,
              checksum
            );

            return previous;
          }

          if (!openCase(context.row)) {
            fail(
              "CASE_CLOSED",
              "Evidence cannot be added to a closed case."
            );
          }

          const count =
            await tx.orm.public.DisputeEvidence
              .where({ disputeId: id })
              .aggregate((e) => ({
                total: e.count(),
              }));

          if (count.total >= 8) {
            fail(
              "EVIDENCE_LIMIT",
              "A case can contain up to eight evidence files."
            );
          }

          const created =
            await tx.orm.public.DisputeEvidence.create({
              id: evidenceId,
              disputeId: id,
              uploadedById: req.account.id,
              storageKey,
              contentType: document.contentType,
              sizeBytes: document.bytes.length,
              checksum,
            });

          await touch(tx, id);

          await audit(
            tx,
            req.account.id,
            "ORDER_PROBLEM_EVIDENCE_UPLOAD",
            "Dispute",
            id,
            {
              evidenceId,
              contentType: document.contentType,
            }
          );

          await caseNotification(
            tx,
            context,
            {
              actorId: req.account.id,
              title: "New case evidence",
              body: "A participant added private evidence to your order problem report.",
              eventKey: `case-evidence:${evidenceId}`,
            }
          );

          return created;
        });
      } catch (error) {
        // A failed transaction can have an uncertain
        // commit outcome. Do not delete storage here.
        // Reconcile unreferenced uploads after a grace period.
        console.error(
          "Evidence upload requires reconciliation",
          {
            evidenceId,
            storageKey,
            error,
          }
        );

        throw error;
      }

      if (row.storageKey !== storageKey) {
        // Another idempotent request created the record.
        // Our unused storage key must be reconciled later.
        console.warn(
          "Unreferenced evidence upload",
          {
            evidenceId,
            storageKey,
          }
        );
      }

      res.json({
        data: evidenceResponse(row),
      });
    }
  );

  // ------------------------------------------------
  // DOWNLOAD PRIVATE EVIDENCE
  // ------------------------------------------------

  router.get(
    "/cases/:id/evidence/:evidenceId",
    async (req, res) => {
      const id = uuid.parse(req.params.id);
      const evidenceId = uuid.parse(req.params.evidenceId);

      await caseContext(db, id, req.account);

      const file = await db.orm.public.DisputeEvidence
        .where({
          id: evidenceId,
          disputeId: id,
        })
        .first();

      if (
        !file ||
        file.purgedAt ||
        !file.storageKey
      ) {
        fail(
          "NOT_FOUND",
          "Evidence not available.",
          404
        );
      }

      const bytes = await readPrivate(
        file.storageKey,
        `dispute:${id}:${evidenceId}`
      ).catch(() =>
        fail(
          "EVIDENCE_UNAVAILABLE",
          "This private file is temporarily unavailable.",
          503
        )
      );

      await audit(
        db,
        req.account.id,
        "ORDER_PROBLEM_EVIDENCE_VIEW",
        "Dispute",
        id,
        { evidenceId }
      );

      res.set({
        "Content-Type": file.contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition":
          file.contentType === "application/pdf"
            ? 'attachment; filename="case-evidence.pdf"'
            : "inline",
        "Accept-Ranges": "bytes",
      });

      const range = mediaRange(
        req.headers.range,
        bytes.length
      );

      if (!range) {
        return res.status(416).end();
      }

      if (range.partial) {
        res.status(206).set(
          "Content-Range",
          `bytes ${range.start}-${range.end}/${bytes.length}`
        );
      }

      res.set(
        "Content-Length",
        String(range.end - range.start + 1)
      );

      res.end(
        bytes.subarray(
          range.start,
          range.end + 1
        )
      );
    }
  );

  return router;
}

// --------------------------------------------------
// ADMIN ORDER CARE ROUTER
// --------------------------------------------------

export function adminOrderCareRouter({ db, origins }) {
  const router = Router();

  router.use(
    requireOrigin(origins),
    requireSession(db),
    requireAdmin
  );

  router.get("/cases", async (req, res) => {
    const { page, status } = z.object({
      page: z.coerce.number()
        .int()
        .min(1)
        .max(10000)
        .default(1),

      status: z.enum([
        "ALL",
        "OPEN",
        "REVIEWING",
        "SELLER_RESPONDED",
        "WAITING_FOR_BUYER",
        "WAITING_FOR_SELLER",
        "RESOLVED_FOR_BUYER",
        "RESOLVED_FOR_SELLER",
        "RESOLVED_SPLIT",
        "CLOSED",
      ]).default("ALL"),
    }).strict().parse(req.query);

    let query = db.orm.public.Dispute;

    if (status !== "ALL") {
      query = query.where({ status });
    }

    await casesList(
      db,
      query,
      page,
      res
    );
  });

  router.get("/cases/:id", async (req, res) => {
    const context = await caseContext(
      db,
      uuid.parse(req.params.id),
      req.account,
      { review: true }
    );

    res.json({
      data: await caseView(db, context),
      uploadsEnabled: verificationEnabled(),
    });
  });

  router.patch("/cases/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = reviewInput.parse(req.body);

    const data = await reviewCase(
      db,
      req.account,
      id,
      input
    );

    res.json({ data });
  });

  return router;
}
