import { testShippingDetails, testRateCard } from './shipping-fixtures.js';
import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { db } from "../src/prisma/db.js";
import { createApp } from "../src/app.js";
test("provider checkout, direct delivery, private chat and booking lifecycle", async (t) => {
  const users = [],
    products = [],
    orders = [];
  const app = createApp({ logger: { error: (e) => console.error(e.message) } }),
    origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173").split(
      ",",
    )[0];
  const call = (u, method, path) =>
    request(app)
      [method](`/api${path}`)
      .set("Origin", origin)
      .set("Cookie", u.cookie);
  const dest = { country: "NG", region: "Lagos", city: "Ikeja" },
    pickup = {
      ...dest,
      address: "12 Synthetic Farm Road",
      contactName: "Synthetic farmer",
      contactPhone: "+2348000000000",
    },
    shipping = {
      shippingName: "Synthetic recipient",
      shippingPhone: "+2348000000000",
      shippingAddress1: "24 Synthetic Buyer Road",
      shippingCountry: "NG",
      shippingRegion: "Lagos",
      shippingCity: "Ikeja",
    };
  let buyer,
    seller,
    outsider,
    admin,
    carrier,
    carrier2,
    product,
    provider,
    provider2,
    rate,
    rate2,
    profile,
    directOrder,
    providerOrder,
    plan,
    conversation;
  async function account(roles = []) {
    const u = await db.orm.public.User.create({
      name: "Synthetic booking fixture",
      email: `booking-${randomUUID()}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
    });
    users.push(u.id);
    for (const role of roles)
      await db.orm.public.UserRole.create({ userId: u.id, role });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: u.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    return { ...u, cookie: `nostra_session=${token}` };
  }
  async function quote() {
    return (
      await call(buyer, "post", "/checkout/quote")
        .send({ destination: dest })
        .expect(201)
    ).body.data;
  }
  async function add() {
    await call(buyer, "post", "/cart/items")
      .send({ productId: product.id, quantity: "1" })
      .expect(200);
  }
  async function place(q, optionId) {
    const body = {
      idempotencyKey: randomUUID(),
      quoteId: q.id,
      shipping,
      deliverySelections: [
        {
          sellerId: seller.id,
          optionId,
          ...(optionId === "direct"
            ? { directArrangementConfirmed: true }
            : {}),
        },
      ],
    };
    const order = (
      await call(buyer, "post", "/checkout/orders").send(body).expect(201)
    ).body.data;
    orders.push(order.id);
    return { order, body };
  }
  const update = (who, action, version = plan.updatedAt) =>
    call(who, "patch", `/logistics/bookings/${plan.id}`).send({
      action,
      note: "Synthetic delivery progress update",
      expectedUpdatedAt: version,
    });
  try {
    buyer = await account(["BUYER"]);
    seller = await account(["SELLER"]);
    outsider = await account(["BUYER"]);
    admin = await account(["ADMIN"]);
    carrier = await account(["LOGISTICS_PROVIDER"]);
    carrier2 = await account(["LOGISTICS_PROVIDER"]);
    profile = await db.orm.public.SellerProfile.create({
      sellerId: seller.id,
      kind: "INDIVIDUAL",
      displayName: "Synthetic pickup farm",
      slug: `booking-${randomUUID()}`,
      description: "Synthetic test farm for bookings.",
      country: "NG",
      state: "Lagos",
      lga: "Ikeja",
      verificationStatus: "VERIFIED",
      dashboardEnabled: true,
    });
    const catalogue = await db.orm.public.CatalogueProduct.where({
      slug: "food-crops-cereals-maize",
    }).first();
    product = await db.orm.public.Product.create({
      sellerId: seller.id,
      catalogueProductId: catalogue.id,
      subcategoryId: catalogue.subcategoryId,
      title: "Synthetic booking maize",
      slug: `booking-${randomUUID()}`,
      description: "Synthetic booking listing for checkout testing.",
      price: "100",
      currency: "NGN",
      shippingDetails:JSON.stringify(testShippingDetails), unit: "KG",
      stockQuantity: "20",
      reservedQuantity: "0",
      minOrderQuantity: "1",
      images: [],
      originCountry: "NG",
      status: "ACTIVE",
      reviewStatus: "APPROVED",
      mediaReady: true,
    });
    products.push(product.id);
    provider = await db.orm.public.LogisticsProvider.create({
      userId: carrier.id,
      displayName: "Synthetic Route One",
      approvedScope: "LOCAL",
      verificationStatus: "VERIFIED",
      dashboardEnabled: true,
      isActive: true,
    });
    provider2 = await db.orm.public.LogisticsProvider.create({
      userId: carrier2.id,
      displayName: "Synthetic Route Two",
      approvedScope: "LOCAL",
      verificationStatus: "VERIFIED",
      dashboardEnabled: true,
      isActive: true,
    });
    const fields = {rateCard:JSON.stringify(testRateCard()),
      originCountry: "NG",
      originRegion: "Lagos",
      originCity: "",
      country: "NG",
      region: "Lagos",
      city: "",
      currency: "NGN",
      fee: "500",
      estimatedDaysMin: 1,
      estimatedDaysMax: 3,
    };
    rate = await db.orm.public.LogisticsServiceArea.create({
      ...fields,
      providerId: provider.id,
      destinationCode: "synthetic-route",
    });
    rate2 = await db.orm.public.LogisticsServiceArea.create({
      ...fields,
      providerId: provider2.id,
      destinationCode: "synthetic-route",
    });
    await t.test(
      "buyers can bypass app logistics without claiming delivery is free or booked",
      async () => {
        await add();
        let q = await quote();
        assert.deepEqual(
          q.delivery.groups[0].options.map((o) => o.optionId),
          ["direct"],
        );
        assert.equal(q.available, true);
        await call(buyer, "post", "/checkout/orders")
          .send({
            idempotencyKey: randomUUID(),
            quoteId: q.id,
            shipping,
            deliverySelections: [{ sellerId: seller.id, optionId: "direct" }],
          })
          .expect(400);
        const result = await place(q, "direct");
        directOrder = result.order;
        assert.equal(Number(directOrder.shippingTotal), 0);
        assert.equal(Number(directOrder.total), 100);
        const sub = directOrder.sellerOrders[0],
          snapshot = JSON.parse(sub.deliverySnapshot);
        assert.equal(snapshot.method, "DIRECT_ARRANGEMENT");
        assert.equal(snapshot.deliveryCostAgreed, true);
        assert.equal(sub.deliveryPlan, null);
        conversation = await db.orm.public.Conversation.where({
          sellerOrderId: sub.id,
        }).first();
        assert(conversation);
        const retry = (
          await call(buyer, "post", "/checkout/orders")
            .send(result.body)
            .expect(201)
        ).body.data;
        assert.equal(retry.id, directOrder.id);
        const alerts = await call(seller, "get", "/notifications").expect(200);
        assert.equal(
          alerts.body.data.filter(
            (n) => n.type === "ORDER_CREATED" && n.entityId === sub.id,
          ).length,
          1,
        );
        const alert = alerts.body.data.find((n) => n.entityId === sub.id);
        await call(outsider, "post", `/notifications/${alert.id}/read`)
          .send({})
          .expect(404);
        assert.equal(
          (await db.orm.public.Conversation.where({ orderKey: sub.id }).all())
            .length,
          1,
        );
      },
    );
    await t.test(
      "chat is participant-only, order-linked, idempotent and supports read receipts",
      async () => {
        await request(app).get("/api/messages/conversations").expect(401);
        for (const path of [
          `/messages/conversations/${conversation.id}`,
          `/messages/conversations/${conversation.id}/messages`,
        ])
          await call(outsider, "get", path).expect(404);
        await call(outsider, "post", "/messages/conversations")
          .send({ sellerOrderId: directOrder.sellerOrders[0].id })
          .expect(404);
        const opened = await call(seller, "post", "/messages/conversations")
          .send({ sellerOrderId: directOrder.sellerOrders[0].id })
          .expect(200);
        assert.equal(opened.body.data.id, conversation.id);
        const body = {
          clientId: randomUUID(),
          body: "Can we arrange delivery directly for this order?",
        };
        const sent = await call(
          buyer,
          "post",
          `/messages/conversations/${conversation.id}/messages`,
        )
          .send(body)
          .expect(201);
        const retry = await call(
          buyer,
          "post",
          `/messages/conversations/${conversation.id}/messages`,
        )
          .send(body)
          .expect(200);
        assert.equal(retry.body.data.id, sent.body.data.id);
        const summary = (
          await call(seller, "get", "/notifications/summary").expect(200)
        ).body.data;
        assert.equal(summary.unreadMessages, 1);
        const incoming = (
          await call(seller, "get", "/notifications").expect(200)
        ).body.data.filter(
          (n) => n.type === "MESSAGE" && n.entityId === conversation.id,
        );
        assert.equal(incoming.length, 1);
        await call(outsider, "post", `/notifications/${incoming[0].id}/read`)
          .send({})
          .expect(404);
        await call(
          buyer,
          "post",
          `/messages/conversations/${conversation.id}/messages`,
        )
          .send({ ...body, body: "Different message" })
          .expect(409);
        await call(
          outsider,
          "post",
          `/messages/conversations/${conversation.id}/messages`,
        )
          .send({ ...body, clientId: randomUUID() })
          .expect(404);
        await call(
          seller,
          "post",
          `/messages/conversations/${conversation.id}/read`,
        )
          .send({})
          .expect(200);
        const listed = await call(
          buyer,
          "get",
          `/messages/conversations/${conversation.id}/messages`,
        ).expect(200);
        assert.equal(listed.body.data.length, 1);
        assert(listed.body.data[0].readAt);
        assert.equal(
          (await call(seller, "get", "/notifications/summary").expect(200)).body
            .data.unreadMessages,
          0,
        );
        const inbox = await call(
          seller,
          "get",
          "/messages/conversations",
        ).expect(200);
        assert(inbox.body.data.some((c) => c.id === conversation.id));
        assert(!JSON.stringify(inbox.body).includes("passwordHash"));
        await call(
          buyer,
          "post",
          `/messages/conversations/${conversation.id}/messages`,
        )
          .send({ clientId: randomUUID(), body: "x".repeat(2001) })
          .expect(400);
        const productChat = await call(buyer, "post", "/messages/conversations")
          .send({ productId: product.id })
          .expect(201);
        await call(buyer, "post", "/messages/conversations")
          .send({ productId: product.id })
          .expect(200)
          .then((r) => assert.equal(r.body.data.id, productChat.body.data.id));
        await call(seller, "post", "/messages/conversations")
          .send({ productId: product.id })
          .expect(400);
      },
    );
    await t.test(
      "seller pickup is private and matching requires an approved active route",
      async () => {
        await call(outsider, "put", "/seller/delivery-options/pickup")
          .send({
            location: pickup,
            expectedUpdatedAt: new Date(profile.updatedAt).toISOString(),
          })
          .expect(403);
        const p = await call(
          seller,
          "get",
          "/seller/delivery-options/pickup",
        ).expect(200);
        await call(seller, "put", "/seller/delivery-options/pickup")
          .send({ location: pickup, expectedUpdatedAt: p.body.updatedAt })
          .expect(200);
        await add();
        let q = await quote();
        assert.equal(
          q.delivery.groups[0].options.filter(
            (o) =>
              o.method === "BUYER_SELECTED_LOGISTICS" &&
              [provider.id, provider2.id].includes(o.providerId),
          ).length,
          2,
        );
        assert(!JSON.stringify(q.delivery).includes("Synthetic Farm Road"));
        await db.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          { isActive: false },
        );
        q = await quote();
        assert(
          !q.delivery.groups[0].options.some(
            (o) => o.providerId === provider.id,
          ),
        );
        await db.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          { isActive: true },
        );
        await db.orm.public.LogisticsServiceArea.where({ id: rate.id }).update({
          originRegion: "Ogun",
        });
        q = await quote();
        assert(
          !q.delivery.groups[0].options.some(
            (o) => o.providerId === provider.id,
          ),
        );
        await db.orm.public.LogisticsServiceArea.where({ id: rate.id }).update({
          originRegion: "Lagos",
        });
      },
    );
    await t.test(
      "delivery options and listing preference are available before ordering",
      async () => {
        const localRate = (
          await call(seller, "post", "/seller/delivery-options")
            .send({
              name: "Seller test delivery",
              country: "NG",
              region: "Lagos",
              city: "",
              currency: "NGN",
              fee: "300",
              estimatedDaysMin: 1,
              estimatedDaysMax: 2,
              isActive: true,
            })
            .expect(201)
        ).body.data;
        const preview = () =>
          request(app)
            .get(`/api/products/${product.id}/delivery-options`)
            .query(dest);
        let shown = (await preview().expect(200)).body.data;
        assert(shown.options.some((o) => o.optionId === localRate.id));
        await db.orm.public.Product.where({ id: product.id }).update({
          deliveryMode: "PLATFORM_OPTIONS",
        });
        shown = (await preview().expect(200)).body.data;
        assert(!shown.options.some((o) => o.optionId === localRate.id));
        assert(
          shown.options.some((o) => o.method === "BUYER_SELECTED_LOGISTICS"),
        );
        const edit = {
          title: product.title,
          description: product.description,
          grade: "",
          price: "100",
          currency: "NGN",
          shippingDetails:JSON.stringify(testShippingDetails), unit: "KG",
          unitLabel: "",
          stockQuantity: "20",
          minOrderQuantity: "1",
          originCountry: "NG",
          originState: "",
          originLga: "",
        };
        let current = await db.orm.public.Product.where({
          id: product.id,
        }).first();
        current = (
          await call(seller, "patch", `/seller/products/${product.id}`)
            .send({
              ...edit,
              deliveryMode: "FLEXIBLE",
              expectedUpdatedAt: new Date(current.updatedAt).toISOString(),
            })
            .expect(200)
        ).body.data;
        current = (
          await call(seller, "patch", `/seller/products/${product.id}`)
            .send({
              ...edit,
              deliveryMode: "SELLER_DELIVERY",
              expectedUpdatedAt: current.updatedAt,
            })
            .expect(200)
        ).body.data;
        assert.equal(current.deliveryMode, "SELLER_DELIVERY");
        await db.orm.public.Product.where({ id: product.id }).update({
          deliveryMode: "FLEXIBLE",
          status: "ACTIVE",
          reviewStatus: "APPROVED",
          mediaReady: true,
        });
      },
    );
    await t.test(
      "changed rates, pickup and provider suspension invalidate a quoted booking",
      async () => {
        let q = await quote();
        const attempt = () =>
          call(buyer, "post", "/checkout/orders").send({
            idempotencyKey: randomUUID(),
            quoteId: q.id,
            shipping,
            deliverySelections: [
              { sellerId: seller.id, optionId: `provider:${rate.id}` },
            ],
          });
        await db.orm.public.LogisticsServiceArea.where({ id: rate.id }).update({
          fee: "600",
        });
        await attempt().expect(409);
        await db.orm.public.LogisticsServiceArea.where({ id: rate.id }).update({
          fee: "500",
        });
        q = await quote();
        await db.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          { dashboardEnabled: false },
        );
        await attempt().expect(409);
        await db.orm.public.LogisticsProvider.where({ id: provider.id }).update(
          { dashboardEnabled: true },
        );
        q = await quote();
        await db.orm.public.SellerProfile.where({ id: profile.id }).update({
          pickupLocation: JSON.stringify({
            ...pickup,
            address: "Changed synthetic pickup road",
          }),
        });
        await attempt().expect(409);
        await db.orm.public.SellerProfile.where({ id: profile.id }).update({
          pickupLocation: JSON.stringify(pickup),
        });
      },
    );
    await t.test(
      "provider booking is immutable and idempotent; unpaid orders expose no jobs",
      async () => {
        const q = await quote(),
          result = await place(q, `provider:${rate.id}`);
        providerOrder = result.order;
        assert.equal(Number(providerOrder.shippingTotal), 500);
        assert.equal(Number(providerOrder.total), 600);
        plan = await db.orm.public.DeliveryPlan.where({
          sellerOrderId: providerOrder.sellerOrders[0].id,
        }).first();
        assert(plan);
        assert.equal(plan.logisticsProviderId, provider.id);
        const retry = (
          await call(buyer, "post", "/checkout/orders")
            .send(result.body)
            .expect(201)
        ).body.data;
        assert.equal(retry.id, providerOrder.id);
        assert.equal(
          (
            await db.orm.public.DeliveryPlan.where({
              sellerOrderId: plan.sellerOrderId,
            }).all()
          ).length,
          1,
        );
        const jobs = await call(carrier, "get", "/logistics/bookings").expect(
          200,
        );
        assert(!jobs.body.data.some((p) => p.id === plan.id));
        const alerts = await call(carrier, "get", "/notifications").expect(200);
        assert.equal(alerts.body.data.length, 0);
        await call(carrier, "post", "/notifications/read-all")
          .send({})
          .expect(200);
        assert.equal(
          (
            await db.orm.public.Notification.where({
              userId: carrier.id,
              type: "DELIVERY_ASSIGNED",
            }).first()
          ).readAt,
          null,
        );
        await update(
          carrier,
          "ACCEPT",
          new Date(plan.updatedAt).toISOString(),
        ).expect(409);
        await call(outsider, "get", "/admin/deliveries").expect(403);
      },
    );
    await t.test(
      "paid requests can be declined then reassigned without changing the agreed fee",
      async () => {
        await db.orm.public.Order.where({ id: providerOrder.id }).update({
          paymentStatus: "PAID",
          status: "PAID",
          reservationExpiresAt: null,
        });
        const jobs = await call(carrier, "get", "/logistics/bookings").expect(
          200,
        );
        assert(jobs.body.data.some((p) => p.id === plan.id));
        const notifications = (
          await call(carrier, "get", "/notifications").expect(200)
        ).body.data;
        assert(notifications.some((n) => n.type === "DELIVERY_ASSIGNED"));
        assert(
          (await call(carrier, "get", "/notifications/summary").expect(200))
            .body.data.unreadNotifications > 0,
        );
        await update(
          carrier2,
          "ACCEPT",
          new Date(plan.updatedAt).toISOString(),
        ).expect(404);
        await update(
          carrier,
          "COLLECT",
          new Date(plan.updatedAt).toISOString(),
        ).expect(409);
        plan = (
          await update(
            carrier,
            "DECLINE",
            new Date(plan.updatedAt).toISOString(),
          ).expect(200)
        ).body.data;
        const options = (
          await call(
            admin,
            "get",
            `/admin/deliveries/${plan.id}/replacements`,
          ).expect(200)
        ).body.data;
        assert(options.some((o) => o.providerId === provider2.id));
        await call(admin, "patch", `/admin/deliveries/${plan.id}`)
          .send({
            action: "REASSIGN",
            optionId: `provider:${rate2.id}`,
            expectedUpdatedAt: plan.updatedAt,
            note: "Synthetic replacement at agreed price",
          })
          .expect(200);
        plan = await db.orm.public.DeliveryPlan.where({ id: plan.id }).first();
        assert.equal(plan.logisticsProviderId, provider2.id);
        assert.equal(Number(plan.checkoutAmount), 500);
        await update(
          carrier,
          "ACCEPT",
          new Date(plan.updatedAt).toISOString(),
        ).expect(404);
      },
    );
    await t.test(
      "provider progress enforces stock processing, issue review and ordered transitions",
      async () => {
        plan = (
          await update(
            carrier2,
            "ACCEPT",
            new Date(plan.updatedAt).toISOString(),
          ).expect(200)
        ).body.data;
        await update(carrier2, "COLLECT").expect(409);
        const sub = await db.orm.public.SellerOrder.where({
          id: plan.sellerOrderId,
        }).first();
        await call(seller, "patch", `/seller-orders/${sub.id}`)
          .send({
            status: "PROCESSING",
            expectedUpdatedAt: new Date(sub.updatedAt).toISOString(),
            note: "Synthetic stock ready for collection",
          })
          .expect(200);
        plan = (await update(carrier2, "COLLECT").expect(200)).body.data;
        plan = (await update(carrier2, "ISSUE").expect(200)).body.data;
        await update(carrier2, "DELIVER").expect(409);
        plan = (
          await call(admin, "patch", `/admin/deliveries/${plan.id}`)
            .send({
              action: "RESUME",
              expectedUpdatedAt: plan.updatedAt,
              note: "Synthetic issue resolved safely",
            })
            .expect(200)
        ).body.data;
        assert.equal(plan.bookingStatus, "COLLECTED");
        plan = (await update(carrier2, "IN_TRANSIT").expect(200)).body.data;
        await update(carrier2, "DELIVER", "2000-01-01T00:00:00.000Z").expect(
          409,
        );
        plan = (await update(carrier2, "DELIVER").expect(200)).body.data;
        assert.equal(plan.bookingStatus, "DELIVERED");
        const order = (
          await call(buyer, "get", `/orders/${providerOrder.id}`).expect(200)
        ).body.data;
        assert.equal(order.status, "DELIVERED");
        const buyerAlerts = (
          await call(buyer, "get", "/notifications").expect(200)
        ).body.data;
        assert(
          buyerAlerts.some(
            (n) => n.type === "ORDER_STATUS" && n.body.includes("delivered"),
          ),
        );
        await call(buyer, "post", "/notifications/read-all")
          .send({})
          .expect(200);
        assert.equal(
          (await call(buyer, "get", "/notifications/summary").expect(200)).body
            .data.unreadNotifications,
          0,
        );
        assert.equal(
          order.sellerOrders[0].deliveryPlan.bookingStatus,
          "DELIVERED",
        );
        assert(
          JSON.parse(order.sellerOrders[0].deliveryPlan.bookingHistory).some(
            (e) => e.status === "ISSUE",
          ),
        );
        await update(carrier2, "DELIVER").expect(409);
      },
    );
  } finally {
    await db.transaction(async (tx) => {
      for (const id of users) {
        const conversations = await tx.orm.public.Conversation.where({
          buyerId: id,
        })
          .select("id")
          .all();
        for (const c of conversations) {
          await tx.orm.public.Message.where({
            conversationId: c.id,
          }).deleteAll();
          await tx.orm.public.Conversation.where({ id: c.id }).deleteAll();
        }
        const owned = await tx.orm.public.Order.where({ buyerId: id })
          .select("id")
          .all();
        for (const order of owned) {
          const subs = await tx.orm.public.SellerOrder.where({
            orderId: order.id,
          })
            .select("id")
            .all();
          for (const sub of subs) {
            await tx.orm.public.DeliveryPlan.where({
              sellerOrderId: sub.id,
            }).deleteAll();
            const lines = await tx.orm.public.OrderItem.where({
              sellerOrderId: sub.id,
            })
              .select("id")
              .all();
            for (const line of lines)
              await tx.orm.public.InventoryReservation.where({
                orderItemId: line.id,
              }).deleteAll();
            await tx.orm.public.OrderItem.where({
              sellerOrderId: sub.id,
            }).deleteAll();
            await tx.orm.public.SellerOrder.where({ id: sub.id }).deleteAll();
          }
          await tx.orm.public.Order.where({ id: order.id }).deleteAll();
        }
        const cart = await tx.orm.public.Cart.where({ userId: id }).first();
        if (cart) {
          await tx.orm.public.CartItem.where({ cartId: cart.id }).deleteAll();
          await tx.orm.public.Cart.where({ id: cart.id }).deleteAll();
        }
        await tx.orm.public.CheckoutQuote.where({ buyerId: id }).deleteAll();
      }
      for (const id of products)
        await tx.orm.public.Product.where({ id }).deleteAll();
      for (const id of users) {
        const p = await tx.orm.public.LogisticsProvider.where({
          userId: id,
        }).first();
        if (p) {
          await tx.orm.public.LogisticsServiceArea.where({
            providerId: p.id,
          }).deleteAll();
          await tx.orm.public.LogisticsProvider.where({ id: p.id }).deleteAll();
        }
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        const profile = await tx.orm.public.SellerProfile.where({
          sellerId: id,
        }).first();
        if (profile)
          await tx.orm.public.SellerDeliveryOption.where({
            profileId: profile.id,
          }).deleteAll();
        await tx.orm.public.SellerProfile.where({ sellerId: id }).deleteAll();
        await tx.orm.public.RefreshToken.where({ userId: id }).deleteAll();
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).deleteAll();
      }
    });
    await db.close();
  }
});
