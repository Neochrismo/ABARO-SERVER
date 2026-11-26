import { paymentEnvironment } from "../lib/order-payments.js";
import { orderProgress } from "../lib/order-progress.js";
import { notify, notifyOrderStatus } from "../lib/notifications.js";
import { requireSellerDashboard } from "../lib/workspaces.js";
import {
  destinationInput,
  deliveryChoices,
  validateDeliverySelections,
} from "../lib/delivery.js";
import { audit } from "../lib/admin.js";
import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { requireOrigin, requireSession } from "../middleware/session.js";
import { ShopError } from "../lib/shop-settings.js";
import {
  scaled,
  decimal,
  cents,
  digest,
  productFields,
  sellerInclude,
  unavailable,
  cartView,
  quoteItems,
  releaseOrder,
  expireUnpaidOrders,
  buyerOrderQuery,
  sellerOrderFields,
  lineFields,
} from "../lib/commerce.js";
const uuid = z.string().uuid();
const quantity = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/)
  .refine((v) => scaled(v) > 0n, "Enter a quantity greater than zero.");
const shipping = z
  .object({
    shippingLatitude: z.number().finite().min(-90).max(90).optional(),
    shippingLongitude: z.number().finite().min(-180).max(180).optional(),
    shippingName: z.string().trim().min(2).max(100),
    shippingPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,25}$/),
    shippingAddress1: z.string().trim().min(5).max(200),
    shippingAddress2: z.string().trim().max(200).optional(),
    shippingLandmark: z.string().trim().max(200).optional(),
    shippingCity: z.string().trim().min(2).max(100),
    shippingRegion: z.string().trim().min(2).max(100),
    shippingCountry: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
    shippingPostalCode: z.string().trim().max(30).optional(),
  })
  .strict()
  .refine(
    (v) => (v.shippingLatitude == null) === (v.shippingLongitude == null),
    {
      message: "Provide both location coordinates.",
      path: ["shippingLatitude"],
    },
  );
const pageInput = z
  .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
  .strict();
const fail = (code, message, status = 409) => {
  throw new ShopError(code, message, status);
};
async function lockedCart(tx, userId) {
  await tx.orm.public.User.where({ id: userId }).forNoKeyUpdate().first();
  return (
    (await tx.orm.public.Cart.where({ userId }).first()) ||
    (await tx.orm.public.Cart.create({ userId }))
  );
}
export function commerceRouter({ db, origins }) {
  const router = Router();
  router.use((req, _res, next) =>
    /^\/(cart|checkout|orders|seller-orders)(?:\/|$)/.test(req.path)
      ? next()
      : next("router"),
  );
  router.use(requireOrigin(origins), requireSession(db));
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 60,
      keyGenerator: (req) => req.account.id,
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        error: {
          code: "COMMERCE_RATE_LIMIT",
          message: "Too many requests. Please wait a moment and retry.",
        },
      },
    }),
  );
  router.use((req, _res, next) => {
    if (
      /^\/(cart|checkout)(?:\/|$)/.test(req.path) &&
      !req.account.roles.some((r) => r.role === "BUYER")
    )
      throw new ShopError(
        "BUYER_ROLE_REQUIRED",
        "Enable buying from Your dashboards before using a cart or checkout.",
        403,
      );
    next();
  });
  router.get("/cart", async (req, res) =>
    res.json({ data: await cartView(db, req.account.id) }),
  );
  async function saveItem(req, res, add) {
    const input = z
      .object({ productId: uuid, quantity })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const cart = await lockedCart(tx, req.account.id);
      const items = await tx.orm.public.CartItem.where({ cartId: cart.id })
        .include("product", (p) => p.select("currency"))
        .all();
      const existing = items.find((i) => i.productId === input.productId);
      if (!existing && items.length >= 40)
        fail("CART_LIMIT", "Your cart can contain up to 40 listings.");
      const product = await tx.orm.public.Product.where({ id: input.productId })
        .select(...productFields)
        .include("seller", sellerInclude)
        .first();
      const amount =
        add && existing
          ? scaled(existing.quantity) + scaled(input.quantity)
          : scaled(input.quantity);
      if (amount > 999999999999n)
        fail("QUANTITY_LIMIT", "The quantity is too large.", 400);
      const q = decimal(amount),
        reason = unavailable(product, req.account.id, q);
      if (reason) fail("LISTING_UNAVAILABLE", reason);
      if (
        items.some(
          (i) =>
            i.productId !== input.productId &&
            i.product.currency !== product.currency,
        )
      )
        fail(
          "CURRENCY_MISMATCH",
          "Checkout one currency at a time. Remove the other currency from your cart first.",
        );
      if (existing)
        await tx.orm.public.CartItem.where({ id: existing.id }).update({
          quantity: q,
        });
      else
        await tx.orm.public.CartItem.create({
          cartId: cart.id,
          productId: product.id,
          quantity: q,
        });
    });
    res.json({ data: await cartView(db, req.account.id) });
  }
  router.post("/cart/items", (req, res) => saveItem(req, res, true));
  router.put("/cart/items", (req, res) => saveItem(req, res, false));
  router.delete("/cart/items/:id", async (req, res) => {
    const productId = uuid.parse(req.params.id);
    await db.transaction(async (tx) => {
      const cart = await lockedCart(tx, req.account.id);
      await tx.orm.public.CartItem.where({
        cartId: cart.id,
        productId,
      }).deleteAll();
    });
    res.json({ data: await cartView(db, req.account.id) });
  });
  router.delete("/cart", async (req, res) => {
    await db.transaction(async (tx) => {
      const cart = await lockedCart(tx, req.account.id);
      await tx.orm.public.CartItem.where({ cartId: cart.id }).deleteAll();
    });
    res.json({ data: await cartView(db, req.account.id) });
  });
  router.post("/checkout/quote", async (req, res) => {
    const { destination } = z
      .object({ destination: destinationInput })
      .strict()
      .parse(req.body);
    await expireUnpaidOrders(db, { buyerId: req.account.id });
    const result = await db.transaction(async (tx) => {
      await lockedCart(tx, req.account.id);
      const cart = await cartView(tx, req.account.id);
      if (!cart.canCheckout)
        fail(
          "CART_NOT_READY",
          cart.items.find((i) => i.unavailableReason)?.unavailableReason ||
            "Your cart is empty or contains different currencies.",
        );
      if (cents(cart.subtotal) > 999999999999n)
        fail("ORDER_LIMIT", "This order total exceeds the supported limit.");
      const items = quoteItems(cart);
      const delivery = await deliveryChoices(tx, items, destination);
      if (delivery.groups.some((group) => !group.options.length))
        return {
          id: null,
          items,
          currency: cart.currency,
          subtotal: cart.subtotal,
          delivery,
          available: false,
          paymentStatus: "UNPAID",
        };
      const quote = await tx.orm.public.CheckoutQuote.create({
        buyerId: req.account.id,
        payload: JSON.stringify(items),
        deliveryPayload: JSON.stringify(delivery),
        fingerprint: digest(items),
        currency: cart.currency,
        subtotal: cart.subtotal,
        expiresAt: new Date(Date.now() + 10 * 60000),
      });
      return {
        id: quote.id,
        items,
        currency: quote.currency,
        subtotal: String(quote.subtotal),
        expiresAt: quote.expiresAt,
        delivery,
        available: true,
        paymentStatus: "UNPAID",
      };
    });
    res.status(201).json({ data: result });
  });
  router.post("/checkout/orders", async (req, res) => {
    const input = z
      .object({
        idempotencyKey: uuid,
        quoteId: uuid,
        shipping,
        deliverySelections: z
          .array(
            z
              .object({
                sellerId: uuid,
                directArrangementConfirmed: z.boolean().optional(),
                optionId: z.union([
                  uuid,
                  z.literal("direct"),
                  z.string().regex(/^provider:[0-9a-f-]{36}$/),
                ]),
              })
              .strict(),
          )
          .min(1)
          .max(40),
      })
      .strict()
      .parse(req.body);
    const fingerprint = digest({
      quoteId: input.quoteId,
      shipping: input.shipping,
      deliverySelections: [...input.deliverySelections].sort((a, b) =>
        a.sellerId.localeCompare(b.sellerId),
      ),
    });
    const result = await db.transaction(async (tx) => {
      const cart = await lockedCart(tx, req.account.id);
      const previous = await tx.orm.public.Order.where({
        idempotencyKey: input.idempotencyKey,
      }).first();
      if (previous) {
        if (previous.buyerId !== req.account.id)
          fail("NOT_FOUND", "Order not found.", 404);
        if (previous.checkoutFingerprint !== fingerprint)
          fail(
            "IDEMPOTENCY_CONFLICT",
            "This checkout reference was already used for different order details.",
          );
        return buyerOrderQuery(
          tx.orm.public.Order.where({ id: previous.id }),
        ).first();
      }
      const quote = await tx.orm.public.CheckoutQuote.where({
        id: input.quoteId,
        buyerId: req.account.id,
      }).first();
      if (!quote)
        fail(
          "QUOTE_NOT_FOUND",
          "Review your cart again before placing the order.",
          404,
        );
      if (quote.expiresAt <= new Date())
        fail(
          "QUOTE_EXPIRED",
          "Your checkout quote expired. Review the current prices again.",
        );
      if (
        await tx.orm.public.Order.where({ checkoutQuoteId: quote.id }).first()
      )
        fail(
          "QUOTE_USED",
          "This checkout quote has already been used. Check your order history.",
        );
      const expected = JSON.parse(quote.payload),
        ids = expected.map((i) => i.productId).sort();
      for (const sellerId of [
        ...new Set(expected.map((i) => i.sellerId)),
      ].sort())
        await tx.orm.public.SellerProfile.where({ sellerId })
          .forNoKeyUpdate()
          .first();
      for (const id of ids)
        await tx.orm.public.Product.where({ id }).forNoKeyUpdate().first();
      const current = await cartView(tx, req.account.id);
      if (digest(quoteItems(current)) !== quote.fingerprint)
        fail(
          "CHECKOUT_CHANGED",
          "Your cart or listing details changed. Review the current prices before placing the order.",
        );
      if (!current.canCheckout)
        fail(
          "STOCK_CHANGED",
          current.items.find((i) => i.unavailableReason)?.unavailableReason ||
            "Your cart is no longer available.",
        );
      const delivery = await validateDeliverySelections(
        tx,
        quote,
        expected,
        input.deliverySelections,
        input.shipping,
      );
      const expiresAt = new Date(Date.now() + 15 * 60000);
      const order = await tx.orm.public.Order.create({
        paymentEnvironment: paymentEnvironment(),
        buyerId: req.account.id,
        idempotencyKey: input.idempotencyKey,
        checkoutQuoteId: quote.id,
        checkoutFingerprint: fingerprint,
        currency: quote.currency,
        subtotal: quote.subtotal,
        shippingTotal: delivery.total,
        total: delivery.orderTotal,
        reservationExpiresAt: expiresAt,
        ...input.shipping,
      });
      for (const sellerId of [
        ...new Set(expected.map((i) => i.sellerId)),
      ].sort()) {
        const lines = expected.filter((i) => i.sellerId === sellerId),
          subtotal = decimal(
            lines.reduce((sum, i) => sum + cents(i.lineTotal), 0n),
            2,
          );
        const chosen = delivery.selected[sellerId];
        const sub = await tx.orm.public.SellerOrder.create({
          orderId: order.id,
          sellerId,
          currency: quote.currency,
          subtotal,
          shippingAmount: chosen.fee,
          total: decimal(cents(subtotal) + cents(chosen.fee), 2),
          deliverySnapshot: JSON.stringify(chosen),
          sellerNameSnapshot: lines[0].sellerName,
        });
        if (chosen.method === "BUYER_SELECTED_LOGISTICS")
          await tx.orm.public.DeliveryPlan.create({
            sellerOrderId: sub.id,
            currency: quote.currency,
            method: "BUYER_SELECTED_LOGISTICS",
            chargeMode: "PAID_ON_PLATFORM",
            logisticsProviderId: chosen.providerId,
            providerNameSnapshot: chosen.providerName,
            serviceNameSnapshot: chosen.name,
            quotedAmount: chosen.fee,
            checkoutAmount: chosen.fee,
            providerCreditAmount: chosen.fee,
            routeSnapshot: JSON.stringify(chosen),
            bookingHistory: JSON.stringify([
              {
                status: "REQUESTED",
                at: new Date().toISOString(),
                note: "Booking becomes actionable after confirmed payment.",
              },
            ]),
          });
        if (chosen.method === "DIRECT_ARRANGEMENT")
          await tx.orm.public.Conversation.create({
            buyerId: req.account.id,
            sellerId,
            sellerOrderId: sub.id,
            orderKey: sub.id,
          });
        await notify(tx, {
          userId: sellerId,
          type: "ORDER_CREATED",
          title:
            order.paymentEnvironment === "SIMULATION"
              ? "New test shop order"
              : "New shop order",
          body: `${order.paymentEnvironment === "SIMULATION" ? "Test order only. Do not dispatch real goods. " : ""}A buyer placed order ${order.id.slice(0, 8).toUpperCase()}. Payment is awaiting confirmation.`,
          href: "/sell/orders",
          entityId: sub.id,
          orderId: order.id,
          eventKey: `order-created:${sub.id}`,
        });
        if (chosen.method === "BUYER_SELECTED_LOGISTICS") {
          const assigned = await tx.orm.public.LogisticsProvider.where({
            id: chosen.providerId,
          })
            .select("userId")
            .first();
          await notify(tx, {
            userId: assigned.userId,
            type: "DELIVERY_ASSIGNED",
            title:
              order.paymentEnvironment === "SIMULATION"
                ? "Test delivery assigned"
                : "Delivery assigned",
            body:
              order.paymentEnvironment === "SIMULATION"
                ? "Simulated payment confirmed. Practise this booking only; do not deliver real goods."
                : "A paid delivery request is ready for you to accept or decline.",
            href: "/logistics",
            entityId: sub.id,
            orderId: order.id,
            requiresPayment: true,
            eventKey: `delivery-assigned:${sub.id}`,
          });
        }
        for (const item of lines) {
          const product = await tx.orm.public.Product.where({
            id: item.productId,
          }).first();
          const line = await tx.orm.public.OrderItem.create({
            sellerOrderId: sub.id,
            sellerOrderCurrency: quote.currency,
            productId: product.id,
            productSellerId: sellerId,
            productCurrency: quote.currency,
            sellerId,
            quantity: item.quantity,
            unit: item.unit,
            unitLabel: item.unitLabel,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
            currency: quote.currency,
            productTitle: item.title,
            productSku: product.sku,
            gradeSnapshot: item.grade,
          });
          await tx.orm.public.InventoryReservation.create({
            orderItemId: line.id,
            quantity: item.quantity,
            expiresAt,
          });
          await tx.orm.public.Product.where({ id: product.id }).update({
            reservedQuantity: decimal(
              scaled(product.reservedQuantity) + scaled(item.quantity),
            ),
          });
        }
      }
      await tx.orm.public.CartItem.where({ cartId: cart.id }).deleteAll();
      await notify(tx, {
        userId: req.account.id,
        type: "ORDER_CREATED",
        title:
          order.paymentEnvironment === "SIMULATION"
            ? "Test order created"
            : "Order created",
        body: "Your order has been created. Payment is awaiting confirmation.",
        href: "/orders/" + order.id,
        entityId: order.id,
        orderId: order.id,
        eventKey: "buyer-order-created:" + order.id,
      });
      await audit(tx, req.account.id, "ORDER_CREATE", "Order", order.id, {
        paymentStatus: "UNPAID",
        currency: quote.currency,
      });
      return buyerOrderQuery(
        tx.orm.public.Order.where({ id: order.id }),
      ).first();
    });
    res.status(201).json({ data: result });
  });
  router.get("/orders", async (req, res) => {
    await expireUnpaidOrders(db, { buyerId: req.account.id });
    const { page } = pageInput.parse(req.query),
      query = db.orm.public.Order.where({ buyerId: req.account.id });
    const [data, total] = await Promise.all([
      buyerOrderQuery(query)
        .orderBy((o) => o.createdAt.desc())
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
  router.get("/orders/:id", async (req, res) => {
    await expireUnpaidOrders(db, { buyerId: req.account.id });
    const data = await buyerOrderQuery(
      db.orm.public.Order.where({
        id: uuid.parse(req.params.id),
        buyerId: req.account.id,
      }),
    ).first();
    if (!data) fail("NOT_FOUND", "Order not found.", 404);
    res.json({ data });
  });
  router.post("/orders/:id/cancel", async (req, res) => {
    const input = z
      .object({ reason: z.string().trim().min(3).max(500) })
      .strict()
      .parse(req.body);
    const id = uuid.parse(req.params.id);
    await releaseOrder(db, id, {
      buyerId: req.account.id,
      reason: input.reason,
    });
    res.json({
      data: await buyerOrderQuery(
        db.orm.public.Order.where({ id, buyerId: req.account.id }),
      ).first(),
    });
  });
  router.get("/seller-orders", async (req, res) => {
    await expireUnpaidOrders(db, { sellerId: req.account.id });
    const { page } = pageInput.parse(req.query),
      query = db.orm.public.SellerOrder.where({ sellerId: req.account.id });
    const [data, total] = await Promise.all([
      query
        .select(...sellerOrderFields)
        .include("disputes", (d) =>
          d
            .select(
              "id",
              "status",
              "problemType",
              "financialActionRequired",
              "createdAt",
              "resolvedAt",
            )
            .orderBy((d) => d.createdAt.desc())
            .limit(3),
        )
        .include("deliveryPlan", (p) =>
          p.select(
            "id",
            "bookingStatus",
            "bookingNote",
            "bookingHistory",
            "providerNameSnapshot",
            "updatedAt",
          ),
        )
        .include("items", (i) => i.select(...lineFields))
        .include("order", (o) =>
          o.select(
            "paymentEnvironment",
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
            "reservationExpiresAt",
          ),
        )
        .orderBy((s) => s.createdAt.desc())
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
  router.patch("/seller-orders/:id", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = z
        .object({
          status: z.enum(["PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"]),
          expectedUpdatedAt: z.string().datetime(),
          note: z.string().trim().min(3).max(500),
          trackingReference: z.string().trim().max(150).optional(),
        })
        .strict()
        .parse(req.body);
    await requireSellerDashboard(db, req.account.id);
    const existing = await db.orm.public.SellerOrder.where({
      id,
      sellerId: req.account.id,
    }).first();
    if (!existing) fail("NOT_FOUND", "Seller order not found.", 404);
    if (input.status === "CANCELLED") {
      await releaseOrder(db, existing.orderId, {
        sellerId: req.account.id,
        reason: `Seller declined: ${input.note}`,
      });
      return res.json({ data: { id, status: "CANCELLED" } });
    }
    await db.transaction(async (tx) => {
      const order = await tx.orm.public.Order.where({ id: existing.orderId })
        .forNoKeyUpdate()
        .first();
      if (order.paymentStatus !== "PAID" || order.status === "CANCELLED")
        fail(
          "PAYMENT_REQUIRED",
          "This order is unpaid. Payment must be confirmed before fulfilment.",
        );
      const sub = await tx.orm.public.SellerOrder.where({
        id,
        sellerId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (new Date(sub.updatedAt).toISOString() !== input.expectedUpdatedAt)
        fail(
          "ORDER_CHANGED",
          "This order changed. Refresh before updating it.",
        );
      const next = {
        PENDING: "PROCESSING",
        PROCESSING: "SHIPPED",
        SHIPPED: "DELIVERED",
      }[sub.status];
      if (next !== input.status)
        fail(
          "INVALID_TRANSITION",
          "Follow the order fulfilment steps in order.",
        );
      const plan = await tx.orm.public.DeliveryPlan.where({
        sellerOrderId: id,
      }).first();
      if (plan && ["SHIPPED", "DELIVERED"].includes(input.status))
        fail(
          "PROVIDER_MANAGED_DELIVERY",
          "The assigned logistics provider updates collection and delivery progress.",
        );
      if (input.status === "SHIPPED" && !input.trackingReference)
        fail(
          "TRACKING_REQUIRED",
          "Enter a dispatch or tracking reference.",
          400,
        );
      if (input.status === "PROCESSING") {
        const lines = await tx.orm.public.OrderItem.where({ sellerOrderId: id })
          .orderBy((i) => i.productId.asc())
          .include("reservation")
          .all();
        for (const line of lines) {
          if (line.reservation?.status === "COMMITTED") continue;
          if (line.reservation?.status !== "ACTIVE")
            fail(
              "RESERVATION_MISSING",
              "The order stock reservation is not active. Contact support.",
            );
          const product = await tx.orm.public.Product.where({
            id: line.productId,
          })
            .forNoKeyUpdate()
            .first();
          const amount = scaled(line.quantity);
          if (
            scaled(product.reservedQuantity) < amount ||
            scaled(product.stockQuantity) < amount
          )
            fail(
              "RESERVATION_MISMATCH",
              "Reserved stock needs administrator review.",
            );
          await tx.orm.public.Product.where({ id: product.id }).update({
            reservedQuantity: decimal(
              scaled(product.reservedQuantity) - amount,
            ),
            stockQuantity: decimal(scaled(product.stockQuantity) - amount),
          });
          await tx.orm.public.InventoryReservation.where({
            id: line.reservation.id,
          }).update({ status: "COMMITTED" });
        }
      }
      await tx.orm.public.SellerOrder.where({ id }).update({
        status: input.status,
        fulfilmentNote: input.note,
        trackingReference: input.trackingReference || sub.trackingReference,
      });
      const statuses = (
        await tx.orm.public.SellerOrder.where({ orderId: order.id })
          .select("status")
          .all()
      ).map((s) => s.status);
      const status = orderProgress(statuses);
      await tx.orm.public.Order.where({ id: order.id }).update({ status });
      await notifyOrderStatus(tx, order, {
        status: input.status,
        actorId: req.account.id,
        sellerId: sub.sellerId,
        eventKey: `fulfilment:${id}:${input.status}`,
      });
      await audit(tx, req.account.id, "ORDER_FULFILMENT", "SellerOrder", id, {
        from: sub.status,
        to: input.status,
        note: input.note,
      });
    });
    res.json({ data: { id, status: input.status } });
  });
  return router;
}
