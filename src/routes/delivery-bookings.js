import { orderProgress } from "../lib/order-progress.js";
import { notify, notifyOrderStatus } from "../lib/notifications.js";
import { Router } from "express";
import { z } from "zod";
import { requireOrigin, requireSession } from "../middleware/session.js";
import {
  requireAdmin,
  audit,
  requireChanged,
  assertIndependent,
} from "../lib/admin.js";
import { requireLogisticsDashboard } from "../lib/workspaces.js";
import { ShopError } from "../lib/shop-settings.js";
import { providerChoices } from "../lib/delivery.js";
import { cents } from "../lib/commerce.js";
import rateLimit from "express-rate-limit";
const uuid = z.string().uuid(),
  paging = z.object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
  });
export const bookingFields = [
  "id",
  "sellerOrderId",
  "currency",
  "logisticsProviderId",
  "providerNameSnapshot",
  "serviceNameSnapshot",
  "quotedAmount",
  "bookingStatus",
  "bookingNote",
  "bookingHistory",
  "routeSnapshot",
  "updatedAt",
  "selectedAt",
];
export function paidBookings(db) {
  return db.orm.public.DeliveryPlan.where((p) =>
    p.sellerOrder.some((s) => s.order.some((o) => o.paymentStatus.eq("PAID"))),
  );
}
export function bookingQuery(query) {
  return query
    .select(...bookingFields)
    .include("sellerOrder", (s) =>
      s
        .select("id", "sellerId", "status")
        .include("order", (o) =>
          o.select(
            "paymentEnvironment",
            "id",
            "buyerId",
            "paymentStatus",
            "status",
            "shippingName",
            "shippingPhone",
            "shippingAddress1",
            "shippingAddress2",
            "shippingLandmark",
            "shippingCity",
            "shippingRegion",
            "shippingCountry",
            "shippingPostalCode",
          ),
        ),
    );
}
const fail = (message, status = 409) => {
  throw new ShopError("BOOKING_ACTION_BLOCKED", message, status);
};
export function deliveryBookingRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db));
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 40,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.get("/", async (req, res) => {
    const provider = await requireLogisticsDashboard(db, req.account.id),
      { page } = paging.strict().parse(req.query),
      query = paidBookings(db).where({ logisticsProviderId: provider.id });
    const [data, total] = await Promise.all([
      bookingQuery(query)
        .orderBy((p) => p.selectedAt.desc())
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((p) => ({ total: p.count() })),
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
  router.patch("/:id", async (req, res) => {
    const input = z
        .object({
          action: z.enum([
            "ACCEPT",
            "DECLINE",
            "COLLECT",
            "IN_TRANSIT",
            "DELIVER",
            "ISSUE",
          ]),
          expectedUpdatedAt: z.string().datetime(),
          note: z.string().trim().min(3).max(500),
        })
        .strict()
        .parse(req.body),
      id = uuid.parse(req.params.id);
    const row = await db.transaction(async (tx) => {
      const provider = await requireLogisticsDashboard(tx, req.account.id);
      const initial = await tx.orm.public.DeliveryPlan.where({
        id,
        logisticsProviderId: provider.id,
      }).first();
      if (!initial) fail("Booking not found.", 404);
      const subInitial = await tx.orm.public.SellerOrder.where({
        id: initial.sellerOrderId,
      }).first();
      const order = await tx.orm.public.Order.where({ id: subInitial.orderId })
        .forNoKeyUpdate()
        .first();
      const sub = await tx.orm.public.SellerOrder.where({ id: subInitial.id })
        .forNoKeyUpdate()
        .first();
      await requireLogisticsDashboard(tx, req.account.id, { lock: true });
      const plan = await tx.orm.public.DeliveryPlan.where({
        id,
        logisticsProviderId: provider.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!plan) fail("Booking was reassigned. Refresh your list.");
      if (
        order.paymentStatus !== "PAID" ||
        order.status === "CANCELLED" ||
        sub.status === "CANCELLED"
      )
        fail("Only paid, open orders can be collected or delivered.");
      if (new Date(plan.updatedAt).toISOString() !== input.expectedUpdatedAt)
        fail("This booking changed. Refresh before updating.");
      const target = {
        ACCEPT: "ACCEPTED",
        DECLINE: "DECLINED",
        COLLECT: "COLLECTED",
        IN_TRANSIT: "IN_TRANSIT",
        DELIVER: "DELIVERED",
        ISSUE: "ISSUE",
      }[input.action];
      const allowed = {
        REQUESTED: ["ACCEPT", "DECLINE"],
        ACCEPTED: ["COLLECT", "ISSUE"],
        COLLECTED: ["IN_TRANSIT", "ISSUE"],
        IN_TRANSIT: ["DELIVER", "ISSUE"],
      };
      if (!allowed[plan.bookingStatus]?.includes(input.action))
        fail(
          "Follow delivery steps in order. Issues need administrator review.",
        );
      if (input.action === "COLLECT" && sub.status !== "PROCESSING")
        fail("The seller must mark the order as processing before collection.");
      if (input.action === "DELIVER" && sub.status !== "SHIPPED")
        fail("The order is not in transit.");
      const history = JSON.parse(plan.bookingHistory);
      history.push({
        status: target,
        at: new Date().toISOString(),
        note: input.note,
        providerName: plan.providerNameSnapshot,
      });
      const changed = await tx.orm.public.DeliveryPlan.where({ id }).update({
        bookingStatus: target,
        bookingNote: input.note,
        bookingHistory: JSON.stringify(history),
      });
      if (input.action === "COLLECT" || input.action === "DELIVER") {
        await tx.orm.public.SellerOrder.where({ id: sub.id }).update({
          status: input.action === "COLLECT" ? "SHIPPED" : "DELIVERED",
          trackingReference: plan.id,
          fulfilmentNote: input.note,
        });
        const statuses = (
          await tx.orm.public.SellerOrder.where({ orderId: order.id })
            .select("status")
            .all()
        ).map((s) => s.status);
        await tx.orm.public.Order.where({ id: order.id }).update({
          status: orderProgress(statuses),
        });
      }
      await notifyOrderStatus(tx, order, {
        status: target,
        actorId: req.account.id,
        delivery: true,
        sellerId: sub.sellerId,
        eventKey: `delivery:${id}:${new Date(changed.updatedAt).toISOString()}`,
      });
      await audit(
        tx,
        req.account.id,
        "DELIVERY_BOOKING_UPDATE",
        "DeliveryPlan",
        id,
        { from: plan.bookingStatus, to: target, note: input.note },
      );
      return changed;
    });
    res.json({ data: row });
  });
  return router;
}
export function adminDeliveryRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db), requireAdmin);
  router.get("/", async (req, res) => {
    const { status, page } = paging
      .extend({
        status: z
          .enum([
            "ALL",
            "REQUESTED",
            "ACCEPTED",
            "DECLINED",
            "COLLECTED",
            "IN_TRANSIT",
            "DELIVERED",
            "ISSUE",
            "CANCELLED",
          ])
          .default("ALL"),
      })
      .strict()
      .parse(req.query);
    let query = paidBookings(db);
    if (status !== "ALL") query = query.where({ bookingStatus: status });
    const [data, total] = await Promise.all([
      bookingQuery(query)
        .orderBy((p) => p.selectedAt.desc())
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((p) => ({ total: p.count() })),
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
  router.get("/:id/replacements", async (req, res) => {
    const plan = await bookingQuery(
      paidBookings(db).where({ id: uuid.parse(req.params.id) }),
    ).first();
    if (!plan) fail("Booking not found.", 404);
    if (!["DECLINED", "REQUESTED"].includes(plan.bookingStatus))
      fail("Only uncollected requests can be reassigned.");
    const route = JSON.parse(plan.routeSnapshot);
    const options = (
      await providerChoices(
        db,
        route.pickup,
        route.destination,
        plan.currency,
        route.shipment,
      )
    ).filter(
      (o) =>
        o.providerId !== plan.logisticsProviderId &&
        cents(o.fee) === cents(plan.quotedAmount),
    );
    res.json({ data: options });
  });
  router.patch("/:id", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = z
        .object({
          action: z.enum(["REASSIGN", "RESUME"]),
          optionId: z
            .string()
            .regex(/^provider:[0-9a-f-]{36}$/)
            .optional(),
          expectedUpdatedAt: z.string().datetime(),
          note: z.string().trim().min(3).max(500),
        })
        .strict()
        .parse(req.body);
    const row = await db.transaction(async (tx) => {
      const initial = await tx.orm.public.DeliveryPlan.where({ id }).first();
      if (!initial) fail("Booking not found.", 404);
      const initialSub = await tx.orm.public.SellerOrder.where({
        id: initial.sellerOrderId,
      }).first();
      const order = await tx.orm.public.Order.where({ id: initialSub.orderId })
        .forNoKeyUpdate()
        .first();
      const sub = await tx.orm.public.SellerOrder.where({ id: initialSub.id })
        .forNoKeyUpdate()
        .first();
      if (
        order.paymentStatus !== "PAID" ||
        order.status === "CANCELLED" ||
        sub.status === "CANCELLED"
      )
        fail("This order is not paid and open.");
      assertIndependent(req.account.id, order.buyerId);
      assertIndependent(req.account.id, sub.sellerId);
      const currentProvider = await tx.orm.public.LogisticsProvider.where({
        id: initial.logisticsProviderId,
      }).first();
      if (currentProvider)
        assertIndependent(req.account.id, currentProvider.userId);
      let replacement;
      const route = JSON.parse(initial.routeSnapshot);
      if (input.action === "REASSIGN") {
        if (!input.optionId)
          fail("Choose an approved replacement provider.", 400);
        const area = await tx.orm.public.LogisticsServiceArea.where({
          id: input.optionId.slice(9),
        }).first();
        if (!area) fail("Rate not found.");
        const provider = await tx.orm.public.LogisticsProvider.where({
          id: area.providerId,
        }).first();
        assertIndependent(req.account.id, provider.userId);
        await tx.orm.public.User.where({ id: provider.userId })
          .forNoKeyUpdate()
          .first();
        await tx.orm.public.LogisticsProvider.where({ id: provider.id })
          .forNoKeyUpdate()
          .first();
        await tx.orm.public.LogisticsServiceArea.where({ id: area.id })
          .forNoKeyUpdate()
          .first();
        replacement = (
          await providerChoices(
            tx,
            route.pickup,
            route.destination,
            initial.currency,
            route.shipment,
          )
        ).find((o) => o.optionId === input.optionId);
        if (
          !replacement ||
          replacement.providerId === initial.logisticsProviderId ||
          cents(replacement.fee) !== cents(initial.quotedAmount)
        )
          fail(
            "Choose a different approved provider at the existing agreed delivery price.",
          );
      }
      const plan = await tx.orm.public.DeliveryPlan.where({ id })
        .forNoKeyUpdate()
        .first();
      if (new Date(plan.updatedAt).toISOString() !== input.expectedUpdatedAt)
        fail("Booking changed. Refresh before deciding.");
      const history = JSON.parse(plan.bookingHistory);
      let changes;
      if (input.action === "REASSIGN") {
        if (!["REQUESTED", "DECLINED"].includes(plan.bookingStatus))
          fail(
            "Collected or accepted deliveries cannot be reassigned through this action.",
          );
        changes = {
          bookingStatus: "REQUESTED",
          logisticsProviderId: replacement.providerId,
          providerNameSnapshot: replacement.providerName,
          serviceNameSnapshot: replacement.name,
          routeSnapshot: JSON.stringify({
            ...replacement,
            pickup: route.pickup,
            destination: route.destination,
          }),
        };
      } else {
        if (plan.bookingStatus !== "ISSUE")
          fail("Only a delivery issue can be resumed.");
        const last = [...history]
          .reverse()
          .find((e) =>
            ["ACCEPTED", "COLLECTED", "IN_TRANSIT"].includes(e.status),
          );
        if (!last) fail("Delivery history needs support review.");
        changes = { bookingStatus: last.status };
      }
      history.push({
        status: changes.bookingStatus,
        at: new Date().toISOString(),
        note: input.note,
        providerName: changes.providerNameSnapshot || plan.providerNameSnapshot,
        admin: true,
      });
      const changed = requireChanged(
        await tx.orm.public.DeliveryPlan.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        }).update({
          ...changes,
          bookingNote: input.note,
          bookingHistory: JSON.stringify(history),
        }),
      );
      if (replacement) {
        const assigned = await tx.orm.public.LogisticsProvider.where({
          id: replacement.providerId,
        })
          .select("userId")
          .first();
        await notify(tx, {
          userId: assigned.userId,
          type: "DELIVERY_ASSIGNED",
          title: "Delivery assigned to you",
          body: "An administrator assigned a paid delivery request to your provider.",
          href: "/logistics",
          entityId: id,
          orderId: order.id,
          eventKey: `reassigned:${id}:${new Date(changed.updatedAt).toISOString()}`,
        });
        await notify(tx, {
          userId: currentProvider.userId,
          type: "DELIVERY_STATUS",
          title: "Delivery reassigned",
          body: "This delivery request has been reassigned to another provider.",
          href: "/logistics",
          entityId: id,
          orderId: order.id,
          eventKey: `unassigned:${id}:${new Date(changed.updatedAt).toISOString()}`,
        });
      }
      await notifyOrderStatus(tx, order, {
        status: changes.bookingStatus,
        actorId: req.account.id,
        delivery: true,
        sellerId: sub.sellerId,
        eventKey: `admin-delivery:${id}:${new Date(changed.updatedAt).toISOString()}`,
      });
      await audit(
        tx,
        req.account.id,
        "ADMIN_DELIVERY_ACTION",
        "DeliveryPlan",
        id,
        { action: input.action, note: input.note },
      );
      return changed;
    });
    res.json({ data: row });
  });
  return router;
}
