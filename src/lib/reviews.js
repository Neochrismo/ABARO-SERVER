
import { and } from "@prisma/orm-postgres/orm-client";

import { ShopError } from "./shop-settings.js";

import {
  audit,
  assertIndependent,
  requireChanged,
} from "./admin.js";

import { notify } from "./notifications.js";

// --------------------------------------------------
// FIELDS AND MODELS
// --------------------------------------------------

export const reviewFields = [
  "id",
  "rating",
  "comment",
  "isTest",
  "visibility",
  "sellerReply",
  "repliedAt",
  "createdAt",
  "updatedAt",
];

export const reviewModel = (db, type) => {
  if (type === "PRODUCT") {
    return db.orm.public.ProductReview;
  }

  if (type === "SELLER") {
    return db.orm.public.SellerReview;
  }

  reviewError(
    "INVALID_REVIEW_TYPE",
    "Invalid review type.",
    400
  );
};

export const reviewError = (
  code,
  message,
  status = 409
) => {
  throw new ShopError(code, message, status);
};

// --------------------------------------------------
// PURCHASE CONTEXT
// --------------------------------------------------

export function purchaseQuery(query) {
  return query
    .select(
      "id",
      "orderId",
      "sellerId",
      "status",
      "receivedAt"
    )
    .include("order", (o) =>
      o
        .select(
          "buyerId",
          "paymentStatus",
          "paymentEnvironment"
        )
        .include("buyer", (u) =>
          u.select("name")
        )
    );
}

export const eligiblePurchase = (s) =>
  and(
    s.receivedAt.isNotNull(),
    s.status.eq("COMPLETED"),
    s.order.some((o) =>
      and(
        o.paymentStatus.eq("PAID"),
        o.paymentEnvironment.eq("LIVE")
      )
    )
  );

// --------------------------------------------------
// PUBLIC REVIEWS
// --------------------------------------------------

export function publicReviews(
  db,
  type,
  targetId
) {
  const query = reviewModel(db, type)
    .where({
      isTest: false,
      visibility: "PUBLISHED",
    });

  if (type === "PRODUCT") {
    return query.where((r) =>
      r.orderItem.some((i) =>
        and(
          i.productId.eq(targetId),
          i.sellerOrder.some(
            eligiblePurchase
          )
        )
      )
    );
  }

  return query.where((r) =>
    r.sellerOrder.some((s) =>
      and(
        s.sellerId.eq(targetId),
        eligiblePurchase(s)
      )
    )
  );
}

export function includeReviewContext(
  query,
  type
) {
  if (type === "PRODUCT") {
    return query.include(
      "orderItem",
      (i) =>
        i
          .select(
            "id",
            "productId",
            "productTitle",
            "sellerOrderId"
          )
          .include(
            "sellerOrder",
            purchaseQuery
          )
    );
  }

  return query.include(
    "sellerOrder",
    purchaseQuery
  );
}

// --------------------------------------------------
// REVIEW CONTEXT
// --------------------------------------------------

export async function reviewContext(
  db,
  type,
  id,
  { lock = false } = {}
) {
  const initial = await includeReviewContext(
    reviewModel(db, type).where({ id }),
    type
  ).first();

  if (!initial) {
    reviewError(
      "NOT_FOUND",
      "Review not found.",
      404
    );
  }

  let sub =
    type === "PRODUCT"
      ? initial.orderItem?.sellerOrder
      : initial.sellerOrder;

  if (!sub) {
    reviewError(
      "NOT_FOUND",
      "Associated seller order not found.",
      404
    );
  }

  if (lock) {
    await db.orm.public.Order
      .where({ id: sub.orderId })
      .forNoKeyUpdate()
      .first();

    await db.orm.public.SellerOrder
      .where({ id: sub.id })
      .forNoKeyUpdate()
      .first();

    sub = await purchaseQuery(
      db.orm.public.SellerOrder
        .where({ id: sub.id })
    ).first();

    if (!sub) {
      reviewError(
        "NOT_FOUND",
        "Associated seller order not found.",
        404
      );
    }

    await db.orm.public.SellerProfile
      .where({ sellerId: sub.sellerId })
      .forNoKeyUpdate()
      .first();

    if (type === "PRODUCT") {
      await db.orm.public.Product
        .where({
          id: initial.orderItem.productId,
        })
        .forNoKeyUpdate()
        .first();
    }
  }

  const row = lock
    ? await reviewModel(db, type)
        .where({ id })
        .forNoKeyUpdate()
        .first()
    : initial;

  if (!row) {
    reviewError(
      "NOT_FOUND",
      "Review not found.",
      404
    );
  }

  return {
    row,
    sub,
    productId:
      initial.orderItem?.productId,
  };
}

// --------------------------------------------------
// PUBLIC REVIEW RESPONSE
// --------------------------------------------------

export function publicReview(row, type) {
  const sub =
    type === "PRODUCT"
      ? row.orderItem.sellerOrder
      : row.sellerOrder;

  const buyerName =
    sub.order.buyer?.name
      ?.trim()
      .split(/\s+/)[0] || "Buyer";

  return {
    id: row.id,
    type,
    rating: row.rating,
    comment: row.comment,
    sellerReply: row.sellerReply,
    repliedAt: row.repliedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    verifiedPurchase: true,
    authorName: buyerName,
  };
}

// --------------------------------------------------
// REFRESH RATING
// --------------------------------------------------

export async function refreshRating(
  db,
  type,
  targetId
) {
  const totals = await publicReviews(
    db,
    type,
    targetId
  ).aggregate((r) => ({
    total: r.count(),
    average: r.avg("rating"),
  }));

  const rating = Number(
    totals.average || 0
  );

  if (type === "PRODUCT") {
    await db.orm.public.Product
      .where({ id: targetId })
      .update({
        averageRating: rating,
        ratingCount: totals.total,
      });
  } else {
    await db.orm.public.SellerProfile
      .where({ sellerId: targetId })
      .update({
        ratingAvg: rating,
        ratingCount: totals.total,
      });
  }
}

// --------------------------------------------------
// CREATE VERIFIED PURCHASE REVIEW
// --------------------------------------------------

export async function writeReview(
  db,
  account,
  type,
  targetId,
  input
) {
  return db.transaction(async (tx) => {
    let line = null;
    let subId = targetId;

    if (type === "PRODUCT") {
      line = await tx.orm.public.OrderItem
        .where({ id: targetId })
        .select(
          "id",
          "sellerOrderId",
          "productId"
        )
        .first();

      if (!line) {
        reviewError(
          "NOT_FOUND",
          "Purchased item not found.",
          404
        );
      }

      subId = line.sellerOrderId;
    }

    const initial = await purchaseQuery(
      tx.orm.public.SellerOrder
        .where({ id: subId })
    ).first();

    if (
      !initial ||
      initial.order.buyerId !== account.id
    ) {
      reviewError(
        "NOT_FOUND",
        "Purchased order not found.",
        404
      );
    }

    // Lock the parent order and seller order.
    await tx.orm.public.Order
      .where({ id: initial.orderId })
      .forNoKeyUpdate()
      .first();

    await tx.orm.public.SellerOrder
      .where({ id: subId })
      .forNoKeyUpdate()
      .first();

    const sub = await purchaseQuery(
      tx.orm.public.SellerOrder
        .where({ id: subId })
    ).first();

    if (
      !sub ||
      sub.order.buyerId !== account.id
    ) {
      reviewError(
        "NOT_FOUND",
        "Purchased order not found.",
        404
      );
    }

    if (sub.sellerId === account.id) {
      reviewError(
        "SELF_REVIEW",
        "You cannot review your own shop.",
        403
      );
    }

    if (
      sub.order.paymentStatus !== "PAID" ||
      !sub.receivedAt ||
      sub.status !== "COMPLETED" ||
      !["LIVE", "SIMULATION"].includes(
        sub.order.paymentEnvironment
      )
    ) {
      reviewError(
        "RECEIPT_REQUIRED",
        "Only confirmed purchases can be reviewed. Confirm receipt after checking the delivered items."
      );
    }

    // Lock the seller's rating target before
    // creating the review.
    await tx.orm.public.SellerProfile
      .where({ sellerId: sub.sellerId })
      .forNoKeyUpdate()
      .first();

    if (line) {
      await tx.orm.public.Product
        .where({ id: line.productId })
        .forNoKeyUpdate()
        .first();
    }

    const key =
      type === "PRODUCT"
        ? { orderItemId: targetId }
        : { sellerOrderId: targetId };

    const previous = await reviewModel(
      tx,
      type
    )
      .where(key)
      .first();

    if (previous) {
      if (
        previous.rating === input.rating &&
        previous.comment === input.comment
      ) {
        return previous;
      }

      reviewError(
        "ALREADY_REVIEWED",
        "You already reviewed this purchase. Reviews cannot be replaced with another submission."
      );
    }

    const row = await reviewModel(
      tx,
      type
    ).create({
      ...key,
      ...input,
      isTest:
        sub.order.paymentEnvironment !== "LIVE",
    });

    if (!row.isTest) {
      await refreshRating(
        tx,
        type,
        line?.productId || sub.sellerId
      );
    }

    await audit(
      tx,
      account.id,
      "PURCHASE_REVIEW_CREATED",
      `${type}Review`,
      row.id,
      {
        isTest: row.isTest,
        rating: row.rating,
      }
    );

    await notify(tx, {
      userId: sub.sellerId,
      type: "REVIEW",
      title: row.isTest
        ? "New test review"
        : "New verified purchase review",
      body: row.isTest
        ? "A simulated purchase received test feedback. It does not affect your public rating."
        : "A buyer reviewed a confirmed purchase. Open the order to read the feedback.",
      href: "/sell/orders",
      entityId: row.id,
      orderId: sub.orderId,
      eventKey:
        `review-created:${type}:${row.id}`,
    });

    return row;
  });
}

// --------------------------------------------------
// SELLER REPLY
// --------------------------------------------------

export async function replyReview(
  db,
  account,
  type,
  id,
  input
) {
  return db.transaction(async (tx) => {
    const { row, sub } =
      await reviewContext(
        tx,
        type,
        id,
        { lock: true }
      );

    // Only the actual seller can reply.
    if (sub.sellerId !== account.id) {
      reviewError(
        "NOT_FOUND",
        "Review not found.",
        404
      );
    }

    if (row.visibility !== "PUBLISHED") {
      reviewError(
        "REVIEW_HIDDEN",
        "This review is hidden pending moderation."
      );
    }

    if (row.sellerReply === input.reply) {
      return row;
    }

    const changed = requireChanged(
      await reviewModel(tx, type)
        .where({
          id,
          updatedAt: new Date(
            input.expectedUpdatedAt
          ),
        })
        .update({
          sellerReply: input.reply,
          repliedAt: new Date(),
        })
    );

    await audit(
      tx,
      account.id,
      "REVIEW_SELLER_REPLY",
      `${type}Review`,
      id,
      {}
    );

    await notify(tx, {
      userId: sub.order.buyerId,
      type: "REVIEW",
      title: row.isTest
        ? "Seller replied to your test review"
        : "Seller replied to your review",
      body:
        "Open your order to read the seller's response.",
      href: `/orders/${sub.orderId}`,
      entityId: id,
      orderId: sub.orderId,
      eventKey:
        `review-reply:${type}:${id}:${new Date(
          changed.updatedAt
        ).toISOString()}`,
    });

    return changed;
  });
}

// --------------------------------------------------
// ADMIN MODERATION
// --------------------------------------------------

export async function moderateReview(
  db,
  account,
  type,
  id,
  input
) {
  return db.transaction(async (tx) => {
    const {
      row,
      sub,
      productId,
    } = await reviewContext(
      tx,
      type,
      id,
      { lock: true }
    );

    // Prevent conflicts of interest.
    assertIndependent(
      account.id,
      sub.sellerId
    );

    assertIndependent(
      account.id,
      sub.order.buyerId
    );

    const changed = requireChanged(
      await reviewModel(tx, type)
        .where({
          id,
          updatedAt: new Date(
            input.expectedUpdatedAt
          ),
        })
        .update({
          visibility: input.visibility,
          moderationNote: input.note,
          ...(input.removeReply
            ? {
                sellerReply: null,
                repliedAt: null,
              }
            : {}),
        })
    );

    await tx.orm.public.ReviewReport
      .where({
        reviewType: type,
        reviewId: id,
        status: "OPEN",
      })
      .updateAll({
        status:
          input.visibility === "HIDDEN" ||
          input.removeReply
            ? "UPHELD"
            : "DISMISSED",
        adminNote: input.note,
      });

    if (!row.isTest) {
      await refreshRating(
        tx,
        type,
        productId || sub.sellerId
      );
    }

    await audit(
      tx,
      account.id,
      "REVIEW_MODERATED",
      `${type}Review`,
      id,
      {
        from: row.visibility,
        to: input.visibility,
        note: input.note,
        removeReply: input.removeReply,
      }
    );

    return changed;
  });
}
