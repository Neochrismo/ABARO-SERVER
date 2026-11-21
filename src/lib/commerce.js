
import { notifyOrderStatus } from "./notifications.js";
import { audit } from "./admin.js";
import { createHash } from "node:crypto";
import { ShopError } from "./shop-settings.js";

// =====================================================
// DECIMAL AND MONEY HELPERS
// =====================================================

export function scaled(value, places = 3) {
  const text = String(value);

  if (
    !new RegExp(
      `^[0-9]{1,10}(?:\\.[0-9]{1,${places}})?$`
    ).test(text)
  ) {
    throw new ShopError(
      "INVALID_AMOUNT",
      "Invalid decimal amount.",
      400
    );
  }

  const [whole, fraction = ""] = text.split(".");

  return (
    BigInt(whole) * 10n ** BigInt(places) +
    BigInt(fraction.padEnd(places, "0"))
  );
}

export function decimal(value, places = 3) {
  const factor = 10n ** BigInt(places);

  return `${value / factor}.${String(
    value % factor
  ).padStart(places, "0")}`;
}

export const cents = (value) => scaled(value, 2);

export function lineAmount(price, quantity) {
  const amount =
    (cents(price) * scaled(quantity) + 500n) /
    1000n;

  if (amount <= 0n) {
    throw new ShopError(
      "LINE_TOO_SMALL",
      "Increase the quantity: the line value must be at least 0.01.",
      400
    );
  }

  return amount;
}

export const digest = (value) =>
  createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");

// =====================================================
// PRODUCT QUERY FIELDS
// =====================================================

export const productFields = [
  "deliveryMode",
  "id",
  "sellerId",
  "title",
  "slug",
  "description",
  "grade",
  "sku",
  "price",
  "currency",
  "unit",
  "unitLabel",
  "stockQuantity",
  "reservedQuantity",
  "minOrderQuantity",
  "status",
  "reviewStatus",
  "mediaReady",
  "expiryDate",
  "originCountry",
  "originState",
  "originLga",
];

export const sellerInclude = (seller) =>
  seller
    .select("id", "isActive")
    .include("sellerProfile", (profile) =>
      profile.select(
        "id",
        "displayName",
        "verificationStatus",
        "dashboardEnabled",
        "deletedAt"
      )
    );

// =====================================================
// PRODUCT AVAILABILITY
// =====================================================

export function unavailable(
  product,
  buyerId,
  quantity
) {
  if (
    !product ||
    product.status !== "ACTIVE" ||
    product.reviewStatus !== "APPROVED" ||
    !product.mediaReady ||
    !product.seller?.isActive ||
    !product.seller.sellerProfile ||
    product.seller.sellerProfile.deletedAt ||
    product.seller.sellerProfile
      .verificationStatus !== "VERIFIED" ||
    !product.seller.sellerProfile.dashboardEnabled
  ) {
    return "This listing is no longer available.";
  }

  if (product.sellerId === buyerId) {
    return "You cannot buy your own listing.";
  }

  if (
    product.expiryDate &&
    new Date(product.expiryDate) <= new Date()
  ) {
    return "This product has expired.";
  }

  if (
    scaled(quantity) <
    scaled(product.minOrderQuantity)
  ) {
    return `Minimum order is ${
      product.minOrderQuantity
    } ${
      product.unitLabel ||
      product.unit.toLowerCase()
    }.`;
  }

  if (
    scaled(quantity) >
    scaled(product.stockQuantity) -
      scaled(product.reservedQuantity)
  ) {
    return "The requested quantity exceeds available stock.";
  }

  return null;
}

// =====================================================
// CART VIEW
// =====================================================

export async function cartView(db, buyerId) {
  const cart = await db.orm.public.Cart
    .where({ userId: buyerId })
    .include("items", (items) =>
      items
        .orderBy((item) => item.productId.asc())
        .include("product", (product) =>
          product
            .select(...productFields)
            .include("seller", sellerInclude)
            .include("catalogueProduct", (catalogue) =>
              catalogue.select("slug")
            )
            .include("media", (media) =>
              media
                .where({
                  status: "READY",
                  captureSource: "CAMERA",
                  mediaType: "IMAGE",
                })
                .select("id")
                .orderBy((image) =>
                  image.createdAt.asc()
                )
                .limit(1)
            )
        )
    )
    .first();

  const items = (cart?.items || []).map((item) => {
    const product = item.product;

    const reason = unavailable(
      product,
      buyerId,
      item.quantity
    );

    let amount = null;

    try {
      amount = decimal(
        lineAmount(product.price, item.quantity),
        2
      );
    } catch {
      // Invalid cart lines are reported to the buyer.
    }

    return {
      deliveryMode: product.deliveryMode,
      id: item.id,
      productId: product.id,
      title: product.title,
      catalogueSlug:
        product.catalogueProduct?.slug,
      sellerId: product.sellerId,
      sellerName:
        product.seller?.sellerProfile?.displayName ||
        "Seller",
      quantity: String(item.quantity),
      price: String(product.price),
      currency: product.currency,
      unit: product.unit,
      unitLabel: product.unitLabel,
      grade: product.grade,
      availableQuantity: decimal(
        scaled(product.stockQuantity) -
          scaled(product.reservedQuantity)
      ),
      minOrderQuantity: String(
        product.minOrderQuantity
      ),
      image: product.media?.[0]
        ? `/api/media/${product.media[0].id}`
        : null,
      lineTotal: amount,
      unavailableReason:
        reason ||
        (!amount
          ? "Increase the quantity: the line value must be at least 0.01."
          : null),
    };
  });

  const currencies = [
    ...new Set(items.map((item) => item.currency)),
  ];

  return {
    id: cart?.id || null,
    items,
    currency:
      currencies.length === 1
        ? currencies[0]
        : null,
    subtotal:
      currencies.length === 1
        ? decimal(
            items.reduce(
              (sum, item) =>
                sum +
                (item.lineTotal
                  ? cents(item.lineTotal)
                  : 0n),
              0n
            ),
            2
          )
        : null,
    canCheckout:
      items.length > 0 &&
      currencies.length === 1 &&
      items.every((item) => !item.unavailableReason),
  };
}

// =====================================================
// CHECKOUT QUOTE ITEMS
// =====================================================

export function quoteItems(cart) {
  return cart.items.map((item) => ({
    deliveryMode:
      item.deliveryMode || "FLEXIBLE",
    productId: item.productId,
    quantity: decimal(scaled(item.quantity)),
    unitPrice: decimal(cents(item.price), 2),
    currency: item.currency,
    unit: item.unit,
    unitLabel: item.unitLabel,
    grade: item.grade,
    title: item.title,
    sellerId: item.sellerId,
    sellerName: item.sellerName,
    lineTotal: item.lineTotal,
  }));
}

// =====================================================
// INTERNAL INVENTORY RELEASE HELPER
// =====================================================

async function releaseReservations(
  tx,
  lines,
  status
) {
  for (const line of lines) {
    const reservation = line.reservation;

    if (!reservation) {
      throw new ShopError(
        "RESERVATION_MISSING",
        "An inventory reservation is missing. Contact support.",
        409
      );
    }

    if (reservation.status !== "ACTIVE") {
      throw new ShopError(
        "RESERVATION_CHANGED",
        "An inventory reservation is no longer active.",
        409
      );
    }

    const product = await tx.orm.public.Product
      .where({ id: line.productId })
      .forNoKeyUpdate()
      .first();

    if (!product) {
      throw new ShopError(
        "PRODUCT_NOT_FOUND",
        "A reserved product no longer exists.",
        409
      );
    }

    const reserved = scaled(
      product.reservedQuantity
    );

    const amount = scaled(
      reservation.quantity
    );

    if (reserved < amount) {
      throw new ShopError(
        "RESERVATION_MISMATCH",
        "Stock reservation needs administrator review.",
        409
      );
    }

    await tx.orm.public.Product
      .where({ id: product.id })
      .update({
        reservedQuantity: decimal(
          reserved - amount
        ),
      });

    await tx.orm.public.InventoryReservation
      .where({ id: reservation.id })
      .update({
        status,
      });
  }
}

// =====================================================
// CANCEL COMPLETE ORDER
// =====================================================

export async function releaseOrder(
  db,
  id,
  {
    buyerId,
    sellerId,
    reason = "Cancelled",
    expired = false,
    now = new Date(),
  } = {}
) {
  return db.transaction(async (tx) => {
    const order = await tx.orm.public.Order
      .where({ id })
      .forNoKeyUpdate()
      .first();

    if (
      !order ||
      (buyerId && order.buyerId !== buyerId)
    ) {
      throw new ShopError(
        "NOT_FOUND",
        "Order not found.",
        404
      );
    }

    const sellerOrders =
      await tx.orm.public.SellerOrder
        .where({ orderId: id })
        .orderBy((sellerOrder) =>
          sellerOrder.id.asc()
        )
        .all();

    if (
      sellerId &&
      !sellerOrders.some(
        (sellerOrder) =>
          sellerOrder.sellerId === sellerId
      )
    ) {
      throw new ShopError(
        "NOT_FOUND",
        "Order not found.",
        404
      );
    }

    // A seller cannot cancel the complete
    // multi-seller checkout using this helper.
    if (
      sellerId &&
      sellerOrders.some(
        (sellerOrder) =>
          sellerOrder.sellerId !== sellerId
      )
    ) {
      throw new ShopError(
        "SELLER_ORDER_REQUIRED",
        "Use seller-specific cancellation for this order.",
        403
      );
    }

    if (order.status === "CANCELLED") {
      return order;
    }

    if (
      expired &&
      (
        !order.reservationExpiresAt ||
        order.reservationExpiresAt > now
      )
    ) {
      return order;
    }

    if (
      order.paymentStatus !== "UNPAID" ||
      order.status !== "PENDING"
    ) {
      if (expired) {
        return order;
      }

      throw new ShopError(
        "ORDER_LOCKED",
        "Only unpaid pending orders can be cancelled here.",
        409
      );
    }

    // Ensure payment cannot be captured concurrently
    // without payment-state reconciliation.
    // Expiry must remain able to clean up abandoned
    // unpaid orders, so payment handlers must lock
    // and recheck the parent order before capture.

    const lines =
      await tx.orm.public.OrderItem
        .where((item) =>
          item.sellerOrder.some((sellerOrder) =>
            sellerOrder.orderId.eq(id)
          )
        )
        .orderBy((item) =>
          item.productId.asc()
        )
        .include("reservation")
        .all();

    // Preserve idempotency for a partially cancelled
    // order: previously released reservations must
    // not be released twice.
    const activeLines = lines.filter(
      (line) =>
        line.reservation?.status === "ACTIVE"
    );

    await releaseReservations(
      tx,
      activeLines,
      expired ? "EXPIRED" : "RELEASED"
    );

    await tx.orm.public.SellerOrder
      .where({ orderId: id })
      .updateAll({
        status: "CANCELLED",
        fulfilmentNote: reason,
      });

    await tx.orm.public.OrderPaymentAttempt
      .where({
        orderId: id,
        status: "PENDING",
      })
      .updateAll({
        status: "EXPIRED",
        completedAt: now,
      });

    await audit(
      tx,
      buyerId || sellerId || null,
      expired ? "ORDER_EXPIRE" : "ORDER_CANCEL",
      "Order",
      id,
      { reason }
    );

    const cancelled =
      await tx.orm.public.Order
        .where({ id })
        .update({
          status: "CANCELLED",
          cancellationReason: reason,
        });

    await notifyOrderStatus(
      tx,
      order,
      {
        status: "CANCELLED",
        actorId: buyerId || sellerId,
        eventKey: `cancelled:${id}`,
      }
    );

    return cancelled;
  });
}

// =====================================================
// CANCEL ONE SELLER ORDER
// =====================================================

export async function releaseSellerOrder(
  db,
  sellerOrderId,
  {
    sellerId,
    expectedUpdatedAt,
    reason = "Seller declined the order.",
    now = new Date(),
  } = {}
) {
  if (!sellerId || !expectedUpdatedAt) {
    throw new ShopError(
      "INVALID_CANCELLATION",
      "Seller identity and expected order version are required.",
      400
    );
  }

  const expectedDate =
    new Date(expectedUpdatedAt);

  if (
    Number.isNaN(expectedDate.getTime())
  ) {
    throw new ShopError(
      "INVALID_VERSION",
      "Invalid expected order version.",
      400
    );
  }

  return db.transaction(async (tx) => {
    // Find the seller-owned order.
    const initial =
      await tx.orm.public.SellerOrder
        .where({
          id: sellerOrderId,
          sellerId,
        })
        .select("id", "orderId")
        .first();

    if (!initial) {
      throw new ShopError(
        "NOT_FOUND",
        "Seller order not found.",
        404
      );
    }

    // Lock parent first, consistently with
    // checkout and payment operations.
    const order =
      await tx.orm.public.Order
        .where({
          id: initial.orderId,
        })
        .forNoKeyUpdate()
        .first();

    if (!order) {
      throw new ShopError(
        "NOT_FOUND",
        "Order not found.",
        404
      );
    }

    const sub =
      await tx.orm.public.SellerOrder
        .where({
          id: sellerOrderId,
          sellerId,
          orderId: order.id,
        })
        .forNoKeyUpdate()
        .first();

    if (!sub) {
      throw new ShopError(
        "NOT_FOUND",
        "Seller order not found.",
        404
      );
    }

    // Optimistic concurrency protection.
    if (
      new Date(sub.updatedAt).getTime() !==
      expectedDate.getTime()
    ) {
      throw new ShopError(
        "ORDER_CHANGED",
        "This seller order changed. Refresh before cancelling.",
        409
      );
    }

    if (sub.status === "CANCELLED") {
      return {
        id: sub.id,
        orderId: order.id,
        status: "CANCELLED",
        alreadyCancelled: true,
      };
    }

    if (
      order.paymentStatus !== "UNPAID" ||
      order.status !== "PENDING" ||
      sub.status !== "PENDING"
    ) {
      throw new ShopError(
        "ORDER_LOCKED",
        "Only unpaid pending seller orders can be cancelled here.",
        409
      );
    }

    // Do not modify an order with an outstanding
    // payment attempt. Payment reconciliation
    // must finish before seller cancellation.
    const pendingAttempt =
      await tx.orm.public.OrderPaymentAttempt
        .where({
          orderId: order.id,
          status: "PENDING",
        })
        .first();

    if (pendingAttempt) {
      throw new ShopError(
        "PAYMENT_ATTEMPT_PENDING",
        "A payment attempt is pending. Wait for payment reconciliation before cancelling.",
        409
      );
    }

    // Only the selected seller order's items.
    const lines =
      await tx.orm.public.OrderItem
        .where({
          sellerOrderId: sub.id,
        })
        .orderBy((item) =>
          item.productId.asc()
        )
        .include("reservation")
        .all();

    await releaseReservations(
      tx,
      lines,
      "RELEASED"
    );

    // Cancel only this seller's portion.
    await tx.orm.public.SellerOrder
      .where({
        id: sub.id,
        sellerId,
      })
      .update({
        status: "CANCELLED",
        fulfilmentNote: reason,
      });

    // Re-read all seller order statuses.
    const sellerOrders =
      await tx.orm.public.SellerOrder
        .where({
          orderId: order.id,
        })
        .select("id", "status")
        .all();

    const allCancelled =
      sellerOrders.length > 0 &&
      sellerOrders.every(
        (item) =>
          item.status === "CANCELLED"
      );

    if (allCancelled) {
      await tx.orm.public.Order
        .where({ id: order.id })
        .update({
          status: "CANCELLED",
          cancellationReason: reason,
        });
    }

    // Do not recalculate monetary totals here.
    // A partial cancellation invalidates the
    // original checkout; the payment workflow
    // must refuse payment and require a new order.
    await audit(
      tx,
      sellerId,
      "SELLER_ORDER_CANCEL",
      "SellerOrder",
      sub.id,
      {
        orderId: order.id,
        reason,
        allCancelled,
      }
    );

    if (allCancelled) {
      await notifyOrderStatus(
        tx,
        order,
        {
          status: "CANCELLED",
          actorId: sellerId,
          eventKey:
            `cancelled:${order.id}`,
        }
      );
    }

    return {
      id: sub.id,
      orderId: order.id,
      status: "CANCELLED",
      parentStatus: allCancelled
        ? "CANCELLED"
        : order.status,
      paymentRecalculationRequired:
        !allCancelled,
    };
  });
}

// =====================================================
// EXPIRE UNPAID ORDERS
// =====================================================

export async function expireUnpaidOrders(
  db,
  {
    now = new Date(),
    buyerId,
    sellerId,
  } = {}
) {
  let query =
    db.orm.public.Order
      .where({
        status: "PENDING",
        paymentStatus: "UNPAID",
      })
      .where((order) =>
        order.reservationExpiresAt.lte(now)
      );

  if (buyerId) {
    query = query.where({ buyerId });
  }

  if (sellerId) {
    query = query.where((order) =>
      order.sellerOrders.some(
        (sellerOrder) =>
          sellerOrder.sellerId.eq(sellerId)
      )
    );
  }

  const rows =
    await query
      .select("id")
      .limit(50)
      .all();

  for (const row of rows) {
    await releaseOrder(
      db,
      row.id,
      {
        expired: true,
        now,
        reason:
          "Unpaid reservation expired.",
      }
    );
  }

  return rows.length;
}

// =====================================================
// ORDER QUERY FIELDS
// =====================================================

export const orderFields = [
  "paymentEnvironment",
  "id",
  "status",
  "paymentStatus",
  "currency",
  "subtotal",
  "shippingTotal",
  "total",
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
  "cancellationReason",
  "createdAt",
  "updatedAt",
];

export const lineFields = [
  "id",
  "productId",
  "productTitle",
  "gradeSnapshot",
  "unit",
  "unitLabel",
  "unitPrice",
  "quantity",
  "lineTotal",
  "currency",
];

export const sellerOrderFields = [
  "receivedAt",
  "id",
  "orderId",
  "sellerId",
  "sellerNameSnapshot",
  "deliverySnapshot",
  "status",
  "currency",
  "subtotal",
  "shippingAmount",
  "total",
  "trackingReference",
  "fulfilmentNote",
  "updatedAt",
  "createdAt",
];

// =====================================================
// BUYER ORDER QUERY
// =====================================================

export function buyerOrderQuery(query) {
  return query
    .select(...orderFields)
    .include("sellerOrders", (sellerOrders) =>
      sellerOrders
        .select(...sellerOrderFields)
        .orderBy((sellerOrder) =>
          sellerOrder.id.asc()
        )
        .include("disputes", (disputes) =>
          disputes
            .select(
              "id",
              "status",
              "problemType",
              "financialActionRequired",
              "createdAt",
              "resolvedAt"
            )
            .orderBy((dispute) =>
              dispute.createdAt.desc()
            )
            .limit(3)
        )
        .include("deliveryPlan", (plan) =>
          plan.select(
            "id",
            "bookingStatus",
            "bookingNote",
            "bookingHistory",
            "providerNameSnapshot",
            "updatedAt"
          )
        )
        .include("items", (items) =>
          items
            .select(...lineFields)
            .orderBy((item) =>
              item.createdAt.asc()
            )
        )
    );
}
