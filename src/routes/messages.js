import { Router } from "express";
import { z } from "zod";
import { or, and } from "@prisma/orm-postgres/orm-client";
import rateLimit from "express-rate-limit";

import { requireOrigin, requireSession } from "../middleware/session.js";

import { ShopError } from "../lib/shop-settings.js";
import { notify } from "../lib/notifications.js";

const uuid = z.string().uuid();

const pageInput = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();

const messagePageInput = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    before: uuid.optional(),
    after: uuid.optional(),
  })
  .strict()
  .refine(
    (value) => !(value.before && value.after),
    "Use only one message cursor.",
  );

const conversationInput = z.union([
  z
    .object({
      sellerOrderId: uuid,
    })
    .strict(),

  z
    .object({
      productId: uuid,
    })
    .strict(),
]);

const sendMessageInput = z
  .object({
    clientId: uuid,
    body: z.string().trim().min(1).max(2000),
  })
  .strict();

const fields = [
  "id",
  "buyerId",
  "sellerId",
  "productId",
  "sellerOrderId",
  "createdAt",
  "updatedAt",
];

const messageFields = [
  "id",
  "conversationId",
  "clientId",
  "senderId",
  "body",
  "readAt",
  "createdAt",
];

const PAGE_SIZE = 20;
const MESSAGE_PAGE_SIZE = 40;

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function conversations(db, userId) {
  return db.orm.public.Conversation.where((c) =>
    or(c.buyerId.eq(userId), c.sellerId.eq(userId)),
  );
}

/**
 * Keep product and order context on each message while presenting one
 * history for the authenticated buyer–seller pair. Call own() first.
 */
function threadMessages(db, row) {
  return db.orm.public.Message.where((message) =>
    message.conversation.some((conversation) =>
      and(
        conversation.buyerId.eq(row.buyerId),
        conversation.sellerId.eq(row.sellerId),
      ),
    ),
  );
}

/**
 * Verify that the authenticated account participates
 * in the requested conversation.
 */
async function own(db, req, lock = false) {
  const id = uuid.parse(req.params.id);

  let query = conversations(db, req.account.id).where({ id });

  if (lock) {
    query = query.forNoKeyUpdate();
  }

  const row = await query.first();

  if (!row) {
    throw new ShopError("NOT_FOUND", "Conversation not found.", 404);
  }

  return row;
}

/**
 * Show the most recently updated context once per buyer–seller pair.
 * The ID breaks ties so pagination remains deterministic.
 */
function visibleThreads(db, userId) {
  return conversations(db, userId).where((conversation) =>
    conversation.buyer.some((buyer) =>
      buyer.buyerConversations.none((other) =>
        and(
          other.sellerId.eq(conversation.sellerId),
          or(
            other.updatedAt.gt(conversation.updatedAt),
            and(
              other.updatedAt.eq(conversation.updatedAt),
              other.id.gt(conversation.id),
            ),
          ),
        ),
      ),
    ),
  );
}

function conversationDetails(query) {
  return query
    .select(...fields)
    .include("buyer", (u) => u.select("name"))
    .include("seller", (u) =>
      u.select("name").include("sellerProfile", (p) => p.select("displayName")),
    )
    .include("product", (p) => p.select("title"));
}

function messageDetails(query) {
  return query.select(...messageFields);
}

function conflict(code, message) {
  throw new ShopError(code, message, 409);
}

// --------------------------------------------------
// MESSAGES ROUTER
// --------------------------------------------------

export function messagesRouter({ db, origins }) {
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

  // ------------------------------------------------
  // CREATE OR REUSE CONVERSATION
  // ------------------------------------------------

  router.post("/conversations", async (req, res) => {
    const input = conversationInput.parse(req.body);

    const result = await db.transaction(async (tx) => {
      const actor = await tx.orm.public.User.where({ id: req.account.id })
        .forNoKeyUpdate()
        .first();

      if (!actor?.isActive) {
        conflict(
          "ACCOUNT_INACTIVE",
          "Your account cannot start conversations.",
        );
      }

      let buyerId;
      let sellerId;
      let productId = null;
      let sellerOrderId = null;

      if (input.sellerOrderId) {
        // An order conversation belongs to one
        // specific SellerOrder, not the parent order.
        const sub = await tx.orm.public.SellerOrder.where({
          id: input.sellerOrderId,
        })
          .include("order", (o) => o.select("buyerId"))
          .first();

        if (
          !sub ||
          !sub.order ||
          ![sub.sellerId, sub.order.buyerId].includes(req.account.id)
        ) {
          throw new ShopError("NOT_FOUND", "Seller order not found.", 404);
        }

        buyerId = sub.order.buyerId;
        sellerId = sub.sellerId;
        sellerOrderId = sub.id;

        if (buyerId === sellerId) {
          conflict(
            "INVALID_PARTICIPANTS",
            "A conversation requires different buyer and seller accounts.",
          );
        }

        const existing = await tx.orm.public.Conversation.where({
          orderKey: sub.id,
        }).first();

        if (existing) {
          return {
            row: existing,
            created: false,
          };
        }

        await tx.orm.public.SellerOrder.where({ id: sub.id })
          .forNoKeyUpdate()
          .first();

        const again = await tx.orm.public.Conversation.where({
          orderKey: sub.id,
        }).first();

        if (again) {
          return {
            row: again,
            created: false,
          };
        }
      } else {
        // Product conversations belong to the buyer
        // and the seller who owns the product.
        const product = await tx.orm.public.Product.where({
          id: input.productId,
          status: "ACTIVE",
          reviewStatus: "APPROVED",
          mediaReady: true,
        })
          .include("seller", (s) =>
            s
              .select("id", "isActive")
              .include("sellerProfile", (p) =>
                p.select("verificationStatus", "dashboardEnabled", "deletedAt"),
              ),
          )
          .first();

        if (
          !product ||
          !product.seller?.isActive ||
          !product.seller.sellerProfile ||
          !product.seller.sellerProfile.dashboardEnabled ||
          product.seller.sellerProfile.verificationStatus !== "VERIFIED" ||
          product.seller.sellerProfile.deletedAt
        ) {
          throw new ShopError("NOT_FOUND", "Listing not available.", 404);
        }

        buyerId = req.account.id;
        sellerId = product.sellerId;
        productId = product.id;

        if (buyerId === sellerId) {
          throw new ShopError(
            "OWN_LISTING",
            "You cannot message yourself about your listing.",
            400,
          );
        }

        const existing = await tx.orm.public.Conversation.where({
          buyerId,
          sellerId,
          productId,
        }).first();

        if (existing) {
          return {
            row: existing,
            created: false,
          };
        }
      }

      const recipientId = req.account.id === buyerId ? sellerId : buyerId;

      const recipient = await tx.orm.public.User.where({
        id: recipientId,
      }).first();

      if (!recipient?.isActive) {
        conflict(
          "RECIPIENT_UNAVAILABLE",
          "This account cannot receive messages right now.",
        );
      }

      const created = await tx.orm.public.Conversation.create({
        buyerId,
        sellerId,
        productId,
        sellerOrderId,
        orderKey: sellerOrderId,
      });

      return {
        row: created,
        created: true,
      };
    });

    res.status(result.created ? 201 : 200).json({
      data: {
        id: result.row.id,
      },
    });
  });

  // ------------------------------------------------
  // LIST USER CONVERSATIONS
  // ------------------------------------------------

  router.get("/conversations", async (req, res) => {
    const { page } = pageInput.parse(req.query);

    const query = visibleThreads(db, req.account.id);

    const [data, count] = await Promise.all([
      conversationDetails(query)
        .include("messages", (m) =>
          m
            .select(...messageFields)
            .orderBy([(m) => m.createdAt.desc(), (m) => m.id.desc()])
            .limit(1),
        )
        .orderBy([(c) => c.updatedAt.desc(), (c) => c.id.desc()])
        .limit(PAGE_SIZE)
        .offset((page - 1) * PAGE_SIZE)
        .all(),

      query.aggregate((c) => ({
        total: c.count(),
      })),
    ]);

    res.json({
      data,
      pagination: {
        page,
        total: count.total,
        hasNextPage: page * PAGE_SIZE < count.total,
      },
    });
  });

  // ------------------------------------------------
  // GET ONE CONVERSATION
  // ------------------------------------------------

  router.get("/conversations/:id", async (req, res) => {
    const row = await own(db, req);

    const data = await conversationDetails(
      conversations(db, req.account.id).where({ id: row.id }),
    ).first();

    res.json({ data });
  });

  // ------------------------------------------------
  // GET MESSAGES
  // ------------------------------------------------

  router.get("/conversations/:id/messages", async (req, res) => {
    const row = await own(db, req);

    const input = messagePageInput.parse(req.query);

    let query = threadMessages(db, row);

    const cursorId = input.before || input.after;

    if (cursorId) {
      const cursor = await threadMessages(db, row)
        .where({ id: cursorId })
        .first();

      if (!cursor) {
        throw new ShopError("NOT_FOUND", "Message position not found.", 404);
      }

      query = query.where((m) =>
        input.before
          ? or(
              m.createdAt.lt(cursor.createdAt),
              and(m.createdAt.eq(cursor.createdAt), m.id.lt(cursor.id)),
            )
          : or(
              m.createdAt.gt(cursor.createdAt),
              and(m.createdAt.eq(cursor.createdAt), m.id.gt(cursor.id)),
            ),
      );
    }

    const ascending = Boolean(input.after);

    const rows = await messageDetails(query)
      .include("conversation", (c) =>
        c
          .select("productId", "sellerOrderId")
          .include("product", (p) => p.select("title")),
      )
      .orderBy(
        ascending
          ? [(m) => m.createdAt.asc(), (m) => m.id.asc()]
          : [(m) => m.createdAt.desc(), (m) => m.id.desc()],
      )
      .limit(MESSAGE_PAGE_SIZE + 1)
      .offset(cursorId ? 0 : (input.page - 1) * MESSAGE_PAGE_SIZE)
      .all();

    const hasMore = rows.length > MESSAGE_PAGE_SIZE;

    const data = rows.slice(0, MESSAGE_PAGE_SIZE);

    if (!ascending) {
      data.reverse();
    }

    res.json({
      data,
      pagination: {
        page: input.page,
        hasNextPage: hasMore,
        hasMore,
        before: data[0]?.id || null,
        after: data.at(-1)?.id || null,
      },
    });
  });

  // ------------------------------------------------
  // SEND MESSAGE
  // ------------------------------------------------

  router.post("/conversations/:id/messages", async (req, res) => {
    const input = sendMessageInput.parse(req.body);

    const result = await db.transaction(async (tx) => {
      const convo = await own(tx, req, true);

      const otherId =
        convo.buyerId === req.account.id ? convo.sellerId : convo.buyerId;

      const recipient = await tx.orm.public.User.where({ id: otherId }).first();

      if (!recipient?.isActive) {
        conflict(
          "RECIPIENT_UNAVAILABLE",
          "This account cannot receive messages right now.",
        );
      }

      const existing = await tx.orm.public.Message.where({
        conversationId: convo.id,
        clientId: input.clientId,
      })
        .select(...messageFields)
        .first();

      if (existing) {
        if (
          existing.senderId !== req.account.id ||
          existing.body !== input.body
        ) {
          conflict(
            "MESSAGE_CONFLICT",
            "This message reference was already used.",
          );
        }

        return {
          message: existing,
          created: false,
        };
      }

      const message = await tx.orm.public.Message.select(
        ...messageFields,
      ).create({
        conversationId: convo.id,
        senderId: req.account.id,
        clientId: input.clientId,
        body: input.body,
      });

      await tx.orm.public.Conversation.where({ id: convo.id }).update({
        updatedAt: new Date(),
      });

      await notify(tx, {
        userId: otherId,
        type: "MESSAGE",
        title: "New message",
        body: "You have a new buyer–seller message.",
        href: `/messages/${convo.id}`,
        entityId: convo.id,
        eventKey: `message:${message.id}:${otherId}`,
      });

      return {
        message,
        created: true,
      };
    });

    res.status(result.created ? 201 : 200).json({
      data: result.message,
    });
  });

  // ------------------------------------------------
  // MARK MESSAGES AS READ
  // ------------------------------------------------

  router.post("/conversations/:id/read", async (req, res) => {
    z.object({}).strict().parse(req.body);

    const row = await own(db, req);

    const threads = await db.orm.public.Conversation.where({
      buyerId: row.buyerId,
      sellerId: row.sellerId,
    })
      .select("id")
      .all();

    await threadMessages(db, row)
      .where((m) => and(m.readAt.isNull(), m.senderId.neq(req.account.id)))
      .updateAll({
        readAt: new Date(),
      });

    // Only clear message alerts for this participant pair.
    await db.orm.public.Notification.where({
      userId: req.account.id,
      type: "MESSAGE",
    })
      .where((n) =>
        and(
          n.entityId.in(threads.map((thread) => thread.id)),
          n.readAt.isNull(),
        ),
      )
      .updateAll({
        readAt: new Date(),
      });

    res.json({
      data: {
        read: true,
      },
    });
  });

  return router;
}
