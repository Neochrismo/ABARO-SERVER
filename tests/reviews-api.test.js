import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { createApp } from "../src/app.js";
import { db } from "../src/prisma/db.js";
import { cleanupPaymentFixtures } from "./payment-fixtures.js";
const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
  .split(",")[0]
  .trim();
test("verified purchase reviews, test isolation, seller responses and moderation", async (t) => {
  const users = [],
    orders = [],
    reviewIds = [];
  let product, profile;
  const app = createApp(),
    call = (u, m, p) =>
      request(app)
        [m]("/api" + p)
        .set("Cookie", u.cookie)
        .set("Origin", origin);
  async function account(role = "BUYER") {
    const u = await db.orm.public.User.create({
      name: "Synthetic payment tester",
      email: "payment-" + randomUUID() + "@example.invalid",
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
    });
    users.push(u.id);
    await db.orm.public.UserRole.create({ userId: u.id, role });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: u.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    return { ...u, cookie: "nostra_session=" + token };
  }
  let buyer, seller, other, admin;
  async function purchase(environment = "SIMULATION", received = true) {
    const order = await db.orm.public.Order.create({
      idempotencyKey: randomUUID(),
      buyerId: buyer.id,
      paymentEnvironment: environment,
      paymentStatus: "PAID",
      status: received ? "COMPLETED" : "DELIVERED",
      currency: "NGN",
      subtotal: "100",
      total: "100",
      shippingName: "Test buyer",
      shippingPhone: "+2348000000000",
      shippingAddress1: "Synthetic test address",
      shippingCity: "Lagos",
      shippingCountry: "NG",
    });
    orders.push(order.id);
    const sub = await db.orm.public.SellerOrder.create({
      orderId: order.id,
      sellerId: seller.id,
      receivedAt: received ? new Date() : null,
      status: received ? "COMPLETED" : "DELIVERED",
      currency: "NGN",
      subtotal: "100",
      total: "100",
    });
    const line = await db.orm.public.OrderItem.create({
      sellerOrderId: sub.id,
      sellerOrderCurrency: "NGN",
      productId: product.id,
      productSellerId: seller.id,
      productCurrency: "NGN",
      sellerId: seller.id,
      quantity: "1",
      unit: "KG",
      unitPrice: "100",
      lineTotal: "100",
      currency: "NGN",
      productTitle: "Synthetic reviewed crop",
    });
    return { sub, line };
  }
  const body = {
    rating: 4,
    comment: "The items matched the listing and arrived in good condition.",
  };
  let real, realReview, sellerReview, testOrder;
  try {
    buyer = await account();
    seller = await account("SELLER");
    other = await account();
    admin = await account("ADMIN");
    profile = await db.orm.public.SellerProfile.create({
      sellerId: seller.id,
      slug: "review-" + randomUUID(),
      kind: "INDIVIDUAL",
      displayName: "Synthetic review farm",
      description: "Temporary review test.",
      country: "NG",
      state: "Lagos",
      lga: "Ikeja",
      verificationStatus: "VERIFIED",
      dashboardEnabled: true,
    });
    const entry = await db.orm.public.CatalogueProduct.where({
      slug: "food-crops-cereals-maize",
    }).first();
    product = await db.orm.public.Product.create({
      sellerId: seller.id,
      catalogueProductId: entry.id,
      subcategoryId: entry.subcategoryId,
      title: "Synthetic reviewed crop",
      slug: "review-" + randomUUID(),
      description: "Temporary review test.",
      price: "100",
      currency: "NGN",
      unit: "KG",
      stockQuantity: "10",
      images: [],
      originCountry: "NG",
      status: "ACTIVE",
      reviewStatus: "APPROVED",
      mediaReady: true,
    });
    await t.test(
      "receipt, ownership and validation protect review creation",
      async () => {
        const pending = await purchase("LIVE", false);
        await call(buyer, "post", "/reviews/PRODUCT/" + pending.line.id)
          .send(body)
          .expect(409);
        real = await purchase("LIVE");
        await request(app)
          .post("/api/reviews/PRODUCT/" + real.line.id)
          .send(body)
          .expect(403);
        await call(other, "post", "/reviews/PRODUCT/" + real.line.id)
          .send(body)
          .expect(404);
        await call(buyer, "post", "/reviews/PRODUCT/" + real.line.id)
          .send({ ...body, rating: 6 })
          .expect(400);
        await call(buyer, "get", "/reviews/orders/" + real.sub.id).expect(200);
        await call(other, "get", "/reviews/orders/" + real.sub.id).expect(404);
      },
    );
    await t.test(
      "simulation feedback stays private and does not affect averages",
      async () => {
        testOrder = await purchase();
        const r = (
          await call(buyer, "post", "/reviews/PRODUCT/" + testOrder.line.id)
            .send({ ...body, rating: 5 })
            .expect(201)
        ).body.data;
        reviewIds.push(r.id);
        assert.equal(r.isTest, true);
        await call(other, "post", "/reviews/PRODUCT/" + r.id + "/report")
          .send({
            reason: "Test feedback must not be exposed through reporting.",
          })
          .expect(404);
        assert.equal(
          (
            await request(app)
              .get("/api/public-reviews/PRODUCT/" + product.id)
              .expect(200)
          ).body.summary.count,
          0,
        );
        assert.equal(
          (await db.orm.public.Product.where({ id: product.id }).first())
            .ratingCount,
          0,
        );
        const own = (
          await call(
            buyer,
            "get",
            "/reviews/orders/" + testOrder.sub.id,
          ).expect(200)
        ).body.data;
        assert.equal(own.items[0].review.id, r.id);
      },
    );
    await t.test(
      "verified reviews are idempotent, private in detail and update ratings",
      async () => {
        const results = await Promise.all([
          call(buyer, "post", "/reviews/PRODUCT/" + real.line.id).send(body),
          call(buyer, "post", "/reviews/PRODUCT/" + real.line.id).send(body),
        ]);
        results.forEach((r) => assert.equal(r.status, 201));
        realReview = results[0].body.data;
        reviewIds.push(realReview.id);
        assert.equal(results[1].body.data.id, realReview.id);
        assert.equal(realReview.isTest, false);
        await call(buyer, "post", "/reviews/PRODUCT/" + real.line.id)
          .send({ ...body, rating: 1 })
          .expect(409);
        sellerReview = (
          await call(buyer, "post", "/reviews/SELLER/" + real.sub.id)
            .send({ ...body, rating: 5 })
            .expect(201)
        ).body.data;
        reviewIds.push(sellerReview.id);
        const visible = (
          await request(app)
            .get("/api/public-reviews/PRODUCT/" + product.id)
            .expect(200)
        ).body;
        assert.equal(visible.summary.count, 1);
        assert.equal(visible.summary.average, 4);
        assert.equal(visible.data[0].authorName, "Synthetic");
        assert(!JSON.stringify(visible).includes(buyer.email));
        assert(!JSON.stringify(visible).includes(real.sub.id));
        assert.equal(
          (await db.orm.public.SellerProfile.where({ id: profile.id }).first())
            .ratingAvg,
          5,
        );
      },
    );
    await t.test(
      "only the seller replies and stale responses are rejected",
      async () => {
        let r = await db.orm.public.ProductReview.where({
          id: realReview.id,
        }).first();
        const input = {
          reply: "Thank you for sharing your experience.",
          expectedUpdatedAt: new Date(r.updatedAt).toISOString(),
        };
        await call(other, "post", "/reviews/PRODUCT/" + r.id + "/reply")
          .send(input)
          .expect(404);
        await call(seller, "post", "/reviews/PRODUCT/" + r.id + "/reply")
          .send(input)
          .expect(200);
        await call(seller, "post", "/reviews/PRODUCT/" + r.id + "/reply")
          .send({
            ...input,
            reply: "A different response with a stale version.",
          })
          .expect(409);
        const visible = (
          await request(app)
            .get("/api/public-reviews/PRODUCT/" + product.id)
            .expect(200)
        ).body.data;
        assert.equal(visible[0].sellerReply, input.reply);
      },
    );
    await t.test(
      "reports reach admins; independent moderation updates public ratings",
      async () => {
        await call(
          buyer,
          "post",
          "/reviews/PRODUCT/" + realReview.id + "/report",
        )
          .send({ reason: "A buyer cannot report their own review." })
          .expect(403);
        const reportBody = {
          reason: "Please inspect this review and the seller response.",
        };
        await call(
          other,
          "post",
          "/reviews/PRODUCT/" + realReview.id + "/report",
        )
          .send(reportBody)
          .expect(201);
        await call(
          other,
          "post",
          "/reviews/PRODUCT/" + realReview.id + "/report",
        )
          .send(reportBody)
          .expect(200);
        const queue = (
          await call(admin, "get", "/admin/reviews/reports").expect(200)
        ).body.data;
        assert(queue.some((r) => r.id === realReview.id));
        await call(other, "get", "/admin/reviews").expect(403);
        await db.orm.public.UserRole.create({
          userId: seller.id,
          role: "ADMIN",
        });
        let row = await db.orm.public.ProductReview.where({
          id: realReview.id,
        }).first();
        const input = {
          visibility: "HIDDEN",
          note: "Synthetic moderation test, hidden pending investigation.",
          removeReply: true,
          expectedUpdatedAt: new Date(row.updatedAt).toISOString(),
        };
        await call(seller, "patch", "/admin/reviews/PRODUCT/" + row.id)
          .send(input)
          .expect(403);
        await call(admin, "patch", "/admin/reviews/PRODUCT/" + row.id)
          .send(input)
          .expect(200);
        await call(other, "post", "/reviews/PRODUCT/" + row.id + "/report")
          .send(reportBody)
          .expect(404);
        assert.equal(
          (
            await request(app)
              .get("/api/public-reviews/PRODUCT/" + product.id)
              .expect(200)
          ).body.summary.count,
          0,
        );
        assert.equal(
          (await db.orm.public.Product.where({ id: product.id }).first())
            .ratingCount,
          0,
        );
        row = await db.orm.public.ProductReview.where({ id: row.id }).first();
        await call(admin, "patch", "/admin/reviews/PRODUCT/" + row.id)
          .send({
            ...input,
            visibility: "PUBLISHED",
            expectedUpdatedAt: new Date(row.updatedAt).toISOString(),
          })
          .expect(200);
        assert.equal(
          (await db.orm.public.Product.where({ id: product.id }).first())
            .ratingCount,
          1,
        );
        await call(
          admin,
          "get",
          "/admin/reviews?type=SELLER&visibility=ALL&page=1",
        ).expect(200);
      },
    );
  } finally {
    await db.transaction(async (tx) => {
      for (const id of reviewIds)
        await tx.orm.public.ReviewReport.where({ reviewId: id }).deleteAll();
      for (const id of orders) {
        const subs = await tx.orm.public.SellerOrder.where({ orderId: id })
          .select("id")
          .all();
        for (const sub of subs) {
          const lines = await tx.orm.public.OrderItem.where({
            sellerOrderId: sub.id,
          })
            .select("id")
            .all();
          for (const line of lines)
            await tx.orm.public.ProductReview.where({
              orderItemId: line.id,
            }).deleteAll();
          await tx.orm.public.SellerReview.where({
            sellerOrderId: sub.id,
          }).deleteAll();
        }
      }
    });
    await cleanupPaymentFixtures(db, users);
    await db.close();
  }
});
