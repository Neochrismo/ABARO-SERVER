
import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";

import {
  requireOrigin,
  requireSession,
} from "../middleware/session.js";

import { requireAdmin } from "../lib/admin.js";

import {
  beginPayment,
  simulatePayment,
  simulationEnabled,
  paymentFields,
  paymentFail,
} from "../lib/order-payments.js";

const uuid = z.string().uuid();

const pageInput = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();

const beginPaymentInput = z
  .object({
    idempotencyKey: uuid,
  })
  .strict();

const simulationInput = z
  .object({
    outcome: z.enum([
      "SUCCEEDED",
      "FAILED",
      "CANCELLED",
      "PENDING",
    ]),
  })
  .strict();

const PAYMENT_PAGE_SIZE = 20;

function createPaymentLimiter() {
  return rateLimit({
    windowMs: 60_000,
    limit: 30,

    keyGenerator: (req) => req.account.id,

    skip: (req) =>
      req.method === "GET" || req.method === "HEAD",

    standardHeaders: "draft-8",
    legacyHeaders: false,

    message: {
      error: {
        code: "PAYMENT_RATE_LIMIT",
        message:
          "Too many payment requests. Please wait a moment and retry.",
      },
    },
  });
}

/**
 * Verify that an order belongs to the authenticated buyer.
 *
 * Never accept buyerId from req.body or req.query.
 */
async function requireBuyerOrder(db, orderId, buyerId) {
  const order = await db.orm.public.Order
    .where({
      id: orderId,
      buyerId,
    })
    .select(
      "id",
      "buyerId",
      "currency",
      "total",
      "paymentEnvironment",
      "paymentStatus",
      "status",
      "reservationExpiresAt"
    )
    .first();

  if (!order) {
    paymentFail(
      "NOT_FOUND",
      "Order not found.",
      404
    );
  }

  return order;
}

/**
 * Check whether an attempt belongs to this buyer.
 *
 * The payment service must repeat this authorization
 * inside its transaction before changing any state.
 */
async function requireBuyerAttempt(db, attemptId, buyerId) {
  const attempt = await db.orm.public.OrderPaymentAttempt
    .where({ id: attemptId })
    .select("id", "orderId")
    .first();

  if (!attempt) {
    paymentFail(
      "NOT_FOUND",
      "Payment attempt not found.",
      404
    );
  }

  const order = await requireBuyerOrder(
    db,
    attempt.orderId,
    buyerId
  );

  return { attempt, order };
}

function requireSimulationMode() {
  if (!simulationEnabled()) {
    paymentFail(
      "SIMULATION_DISABLED",
      "Simulated payments are not available.",
      403
    );
  }
}

/**
 * Buyer payment routes.
 */
export function orderPaymentsRouter({ db, origins }) {
  const router = Router();

  router.use(
    requireOrigin(origins),
    requireSession(db)
  );

  router.use(createPaymentLimiter());

  /**
   * GET /config
   *
   * Returns payment capabilities.
   */
  router.get("/config", (_req, res) => {
    const simulated = simulationEnabled();

    res.json({
      data: {
        mode: simulated
          ? "SIMULATION"
          : "UNAVAILABLE",
        livePaymentsEnabled: false,
      },
    });
  });

  /**
   * GET /orders/:id
   *
   * Buyer can see payment details for their own order.
   */
  router.get("/orders/:id", async (req, res) => {
    const orderId = uuid.parse(req.params.id);

    const order = await requireBuyerOrder(
      db,
      orderId,
      req.account.id
    );

    const attempts = await db.orm.public.OrderPaymentAttempt
      .where({ orderId: order.id })
      .select(...paymentFields)
      .orderBy([
        (attempt) => attempt.createdAt.desc(),
        (attempt) => attempt.id.desc(),
      ])
      .limit(PAYMENT_PAGE_SIZE)
      .all();

    res.json({
      data: {
        order,
        attempts,
        simulationEnabled: simulationEnabled(),
        livePaymentsEnabled: false,
      },
    });
  });

  /**
   * POST /orders/:id
   *
   * Begin payment for an order owned by this buyer.
   *
   * beginPayment must perform the final checks under
   * a transaction lock.
   */
  router.post("/orders/:id", async (req, res) => {
    const orderId = uuid.parse(req.params.id);

    const input = beginPaymentInput.parse(req.body);

    await requireBuyerOrder(
      db,
      orderId,
      req.account.id
    );

    const result = await beginPayment(
      db,
      req.account.id,
      orderId,
      input.idempotencyKey
    );

    res.status(201).json({
      data: result,
    });
  });

  /**
   * POST /attempts/:id/simulate
   *
   * Simulate a payment outcome.
   *
   * Only available when simulation is enabled.
   * Buyer must own the payment attempt.
   */
  router.post(
    "/attempts/:id/simulate",
    async (req, res) => {
      requireSimulationMode();

      const attemptId = uuid.parse(req.params.id);

      const input = simulationInput.parse(req.body);

      const { order } = await requireBuyerAttempt(
        db,
        attemptId,
        req.account.id
      );

      if (order.paymentEnvironment !== "SIMULATION") {
        paymentFail(
          "INVALID_PAYMENT_ENVIRONMENT",
          "This payment cannot be simulated.",
          403
        );
      }

      const result = await simulatePayment(
        db,
        req.account.id,
        attemptId,
        input.outcome
      );

      const safeAttempt = Object.fromEntries(
        paymentFields.map((field) => [
          field,
          result.attempt?.[field],
        ])
      );

      res.json({
        data: {
          ...result,
          attempt: safeAttempt,
        },
      });
    }
  );

  return router;
}

/**
 * Administrator payment routes.
 *
 * These routes must be mounted under an admin-only
 * path, such as /api/admin/payments.
 */
export function adminOrderPaymentsRouter({
  db,
  origins,
}) {
  const router = Router();

  router.use(
    requireOrigin(origins),
    requireSession(db),
    requireAdmin
  );

  router.get("/", async (req, res) => {
    const { page } = pageInput.parse(req.query);

    const query = db.orm.public.OrderPaymentAttempt;

    const [data, total] = await Promise.all([
      query
        .select(...paymentFields)
        .include("order", (order) =>
          order
            .select(
              "paymentEnvironment",
              "paymentStatus",
              "status"
            )
            .include("buyer", (buyer) =>
              buyer.select("name")
            )
        )
        .orderBy([
          (attempt) => attempt.createdAt.desc(),
          (attempt) => attempt.id.desc(),
        ])
        .limit(PAYMENT_PAGE_SIZE)
        .offset((page - 1) * PAYMENT_PAGE_SIZE)
        .all(),

      query.aggregate((attempt) => ({
        total: attempt.count(),
      })),
    ]);

    res.json({
      data,
      pagination: {
        page,
        total: total.total,
        hasNextPage:
          page * PAYMENT_PAGE_SIZE < total.total,
      },
    });
  });

  return router;
}
