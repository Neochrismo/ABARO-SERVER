import { testShippingDetails } from './shipping-fixtures.js';
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  unlink,
  rmdir,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import request from "supertest";
import { createApp } from "../src/app.js";
import { db } from "../src/prisma/db.js";
import { CONSENT_VERSION } from "../src/lib/seller-verification.js";
import { cleanupPaymentFixtures } from "./payment-fixtures.js";
import { verificationToken } from "../src/lib/email.js";

test("registered seller verification → live-media listing approval → buyer chat → checkout → simulated payment → fulfilment → receipt → review", async (t) => {
  const users = [],
    orders = [],
    previous = Object.fromEntries(
      [
        "PAYMENT_MODE",
        "NODE_ENV",
        "VERIFICATION_STORAGE_DIR",
        "VERIFICATION_ENCRYPTION_KEY",
        "MEDIA_STORAGE_DIR",
      ].map((key) => [key, process.env[key]]),
    );
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), "abaro-purchase-journey-"),
  );
  process.env.NODE_ENV = "test";
  process.env.PAYMENT_MODE = "simulation";
  process.env.VERIFICATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.VERIFICATION_STORAGE_DIR = directory;
  process.env.MEDIA_STORAGE_DIR = directory;
  const app = createApp(),
    origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
      .split(",")[0]
      .trim();
  const call = (user, method, path) =>
    request(app)
      [method]("/api" + path)
      .set("Origin", origin)
      .set("Cookie", user.cookie);
  let buyer, seller, admin, product, catalogue, order, sub;
  const video = await readFile(
    new URL("./fixtures/verification-synthetic.webm", import.meta.url),
  );
  // Generated colour frames and silent audio exercise real container validation without personal data.
  async function account(accountType = "BUYER") {
    const email = "payment-" + randomUUID() + "@example.invalid",
      password = randomBytes(24).toString("hex");
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({
        name: "Synthetic payment tester",
        email,
        password,
        termsAgreed: true,
        accountType,
      })
      .expect(201);
    const user = registered.body.data.user;
    users.push(user.id);
    const verification = await db.orm.public.EmailVerification.where({
      userId: user.id,
    })
      .orderBy((v) => v.createdAt.desc())
      .first();
    await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", origin)
      .send({ token: verificationToken(verification.id) })
      .expect(200);
    const logged = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({ email, password })
      .expect(200);
    return {
      ...user,
      cookie: logged.headers["set-cookie"]
        .map((value) => value.split(";")[0])
        .join("; "),
    };
  }
  try {
    await t.test(
      "register accounts and approve the seller through verification endpoints",
      async () => {
        buyer = await account();
        seller = await account("SELLER");
        admin = await account();
        await db.orm.public.UserRole.create({
          userId: admin.id,
          role: "ADMIN",
        });
        await call(seller, "post", "/seller/profile")
          .send({
            name: seller.name,
            kind: "INDIVIDUAL",
            displayName: "Synthetic journey farm",
            description: "Temporary farm for the complete purchase regression.",
            country: "NG",
            state: "Lagos",
            lga: "Ikeja",
          })
          .expect(201);
        let verification = (
          await call(seller, "post", "/seller/verification")
            .send({})
            .expect(201)
        ).body.data;
        const photo = await sharp({
          create: {
            width: 128,
            height: 128,
            channels: 3,
            background: "#238548",
          },
        })
          .jpeg()
          .toBuffer();
        for (const [slot, bytes, type] of [
          ["identityPhoto", photo, "image/jpeg"],
          ["selfieVideo", video, "video/webm"],
        ])
          verification = (
            await call(
              seller,
              "put",
              `/seller/verification/${verification.id}/evidence/${slot}`,
            )
              .set("Content-Type", "application/octet-stream")
              .set("X-Evidence-Type", type)
              .set("X-Capture-Duration", "6")
              .set("X-Verification-Challenge", verification.challenge)
              .send(bytes)
              .expect(200)
          ).body.data;
        verification = (
          await call(
            seller,
            "post",
            `/seller/verification/${verification.id}/submit`,
          )
            .send({
              nationalIdentityNumber: "12345678901",
              consentVersion: CONSENT_VERSION,
            })
            .expect(200)
        ).body.data;
        await call(admin, "patch", `/admin/verification/${verification.id}`)
          .send({
            decision: "APPROVE",
            note: "Synthetic evidence reviewed for the automated purchase journey only.",
            expectedUpdatedAt: verification.updatedAt,
          })
          .expect(200);
        await call(seller, "get", "/seller/dashboard").expect(200);
      },
    );
    await t.test(
      "upload four captures and approve the listing before exposing it publicly",
      async () => {
        catalogue = await db.orm.public.CatalogueProduct.where({
          slug: "food-crops-cereals-maize",
        })
          .include("subcategory")
          .first();
        product = (
          await call(seller, "post", "/seller/products")
            .send({
              clientDraftId: randomUUID(),
              categoryId: catalogue.subcategory.categoryId,
              subcategoryId: catalogue.subcategoryId,
              catalogueProductId: catalogue.id,
              title: "Synthetic journey maize",
              description: "Temporary product for complete purchase testing.",
              grade: "Grade A",
              price: "100",
              currency: "NGN",
              shippingDetails: testShippingDetails, unit: "KG",
              stockQuantity: "10",
              minOrderQuantity: "1",
              originCountry: "NG",
              originState: "Lagos",
              originLga: "Ikeja",
              status: "DRAFT",
            })
            .expect(201)
        ).body.data;
        for (let index = 0; index < 4; index++) {
          const bytes =
              index === 3
                ? video
                : await sharp({
                    create: {
                      width: 128,
                      height: 128,
                      channels: 3,
                      background: { r: 40 + index * 60, g: 120, b: 70 },
                    },
                  })
                    .jpeg()
                    .toBuffer(),
            contentType = index === 3 ? "video/webm" : "image/jpeg";
          const metadata = {
            id: randomUUID(),
            contentType,
            sizeBytes: bytes.length,
            checksumSha256: createHash("sha256").update(bytes).digest("hex"),
            capturedAt: new Date().toISOString(),
            captureSource: "CAMERA",
            ...(index === 3 ? { durationSeconds: 2 } : {}),
          };
          await call(
            seller,
            "post",
            `/seller/products/${product.id}/media/direct`,
          )
            .set("Content-Type", "application/octet-stream")
            .set("X-Nostra-Capture", JSON.stringify(metadata))
            .send(bytes)
            .expect(200);
        }
        product = (
          await call(seller, "patch", `/seller/products/${product.id}/status`)
            .send({ status: "ACTIVE" })
            .expect(200)
        ).body.data;
        assert(
          !(
            await request(app)
              .get("/api/catalogue-products/" + catalogue.slug)
              .expect(200)
          ).body.data.listings.some((item) => item.id === product.id),
        );
        await call(admin, "patch", `/admin/listings/${product.id}`)
          .send({
            decision: "APPROVE",
            reviewNote: "Synthetic listing and four captures checked.",
            expectedUpdatedAt: product.updatedAt,
          })
          .expect(200);
        assert(
          (
            await request(app)
              .get("/api/catalogue-products/" + catalogue.slug + "?limit=100")
              .expect(200)
          ).body.data.listings.some((item) => item.id === product.id),
        );
      },
    );
    await t.test(
      "buyer and seller discuss direct delivery, then the buyer checks out",
      async () => {
        const chat = (
          await call(buyer, "post", "/messages/conversations")
            .send({ productId: product.id })
            .expect(201)
        ).body.data;
        await call(buyer, "post", `/messages/conversations/${chat.id}/messages`)
          .send({
            clientId: randomUUID(),
            body: "Can we agree delivery before I place this test order?",
          })
          .expect(201);
        await call(
          seller,
          "post",
          `/messages/conversations/${chat.id}/messages`,
        )
          .send({
            clientId: randomUUID(),
            body: "Yes, our synthetic direct delivery arrangement is agreed.",
          })
          .expect(201);
        await call(buyer, "post", "/cart/items")
          .send({ productId: product.id, quantity: "2" })
          .expect(200);
        const quote = (
          await call(buyer, "post", "/checkout/quote")
            .send({
              destination: { country: "NG", region: "Lagos", city: "Ikeja" },
            })
            .expect(201)
        ).body.data;
        const body = {
          idempotencyKey: randomUUID(),
          quoteId: quote.id,
          shipping: {
            shippingName: "Synthetic recipient",
            shippingPhone: "+2348000000000",
            shippingAddress1: "24 Synthetic Buyer Road",
            shippingCountry: "NG",
            shippingRegion: "Lagos",
            shippingCity: "Ikeja",
          },
          deliverySelections: [
            {
              sellerId: seller.id,
              optionId: "direct",
              directArrangementConfirmed: true,
            },
          ],
        };
        order = (
          await call(buyer, "post", "/checkout/orders").send(body).expect(201)
        ).body.data;
        orders.push(order.id);
        sub = order.sellerOrders[0];
        assert.equal(order.paymentEnvironment, "SIMULATION");
        assert.equal(order.total, "200.00");
        assert.equal(order.paymentStatus, "UNPAID");
        assert.equal(sub.deliveryPlan, null);
        assert.equal(
          (await call(buyer, "post", "/checkout/orders").send(body).expect(201))
            .body.data.id,
          order.id,
        );
        await call(seller, "patch", `/seller-orders/${sub.id}`)
          .send({
            status: "PROCESSING",
            expectedUpdatedAt: sub.updatedAt,
            note: "Unpaid dispatch must be blocked.",
          })
          .expect(409);
      },
    );
    await t.test(
      "test payment unlocks fulfilment; receipt completes the same checkout order",
      async () => {
        const attempt = (
          await call(buyer, "post", `/payments/orders/${order.id}`)
            .send({ idempotencyKey: randomUUID() })
            .expect(201)
        ).body.data;
        await call(buyer, "post", `/payments/attempts/${attempt.id}/simulate`)
          .send({ outcome: "SUCCEEDED" })
          .expect(200);
        for (const status of ["PROCESSING", "SHIPPED", "DELIVERED"]) {
          sub = await db.orm.public.SellerOrder.where({ id: sub.id }).first();
          await call(seller, "patch", `/seller-orders/${sub.id}`)
            .send({
              status,
              expectedUpdatedAt: new Date(sub.updatedAt).toISOString(),
              note: "Synthetic complete purchase progress.",
              ...(status === "SHIPPED"
                ? { trackingReference: "QA-JOURNEY" }
                : {}),
            })
            .expect(200);
        }
        sub = await db.orm.public.SellerOrder.where({ id: sub.id }).first();
        const receipt = {
          confirmed: true,
          expectedUpdatedAt: new Date(sub.updatedAt).toISOString(),
        };
        await call(buyer, "post", `/order-care/seller-orders/${sub.id}/receipt`)
          .send(receipt)
          .expect(200);
        await call(buyer, "post", `/order-care/seller-orders/${sub.id}/receipt`)
          .send(receipt)
          .expect(200);
        const finished = (
          await call(buyer, "get", "/orders/" + order.id).expect(200)
        ).body.data;
        assert.equal(finished.status, "COMPLETED");
        assert.equal(finished.paymentStatus, "PAID");
        const stock = await db.orm.public.Product.where({
          id: product.id,
        }).first();
        assert.equal(Number(stock.stockQuantity), 8);
        assert.equal(Number(stock.reservedQuantity), 0);
        const review = (
          await call(
            buyer,
            "post",
            "/reviews/PRODUCT/" + finished.sellerOrders[0].items[0].id,
          )
            .send({
              rating: 5,
              comment:
                "Synthetic order completed successfully for the test journey.",
            })
            .expect(201)
        ).body.data;
        assert.equal(review.isTest, true);
        assert.equal(
          (
            await request(app)
              .get("/api/public-reviews/PRODUCT/" + product.id)
              .expect(200)
          ).body.summary.count,
          0,
        );
        assert.equal(
          (
            await db.orm.public.LedgerTransaction.where({
              orderId: order.id,
            }).all()
          ).length,
          0,
        );
        const alerts = (await call(seller, "get", "/notifications").expect(200))
          .body.data;
        assert(alerts.some((item) => item.type === "ORDER_CREATED"));
        assert(alerts.some((item) => item.type === "ORDER_STATUS"));
      },
    );
  } finally {
    try {
      await db.transaction(async (tx) => {
        for (const id of orders) {
          const subs = await tx.orm.public.SellerOrder.where({ orderId: id })
            .select("id")
            .all();
          for (const item of subs) {
            const lines = await tx.orm.public.OrderItem.where({
              sellerOrderId: item.id,
            })
              .select("id")
              .all();
            for (const line of lines)
              await tx.orm.public.ProductReview.where({
                orderItemId: line.id,
              }).deleteAll();
            await tx.orm.public.SellerReview.where({
              sellerOrderId: item.id,
            }).deleteAll();
          }
        }
        for (const id of users) {
          const profiles = await tx.orm.public.SellerProfile.where({
            sellerId: id,
          })
            .select("id")
            .all();
          for (const profile of profiles) {
            await tx.orm.public.ListingQuotaEvent.where({
              profileId: profile.id,
            }).deleteAll();
            await tx.orm.public.SellerVerificationSubmission.where({
              profileId: profile.id,
            }).deleteAll();
          }
          await tx.orm.public.ProductMedia.where({
            uploadedById: id,
          }).deleteAll();
        }
      });
      await cleanupPaymentFixtures(db, users);
      for (const id of users)
        assert.equal(await db.orm.public.User.where({ id }).first(), null);
    } finally {
      await db.close();
      // Delete only the flat files created in the exact temporary directory from this test.
      if ((await realpath(directory)) !== directory)
        throw Error("Unexpected test directory");
      for (const file of await readdir(directory))
        await unlink(join(directory, file));
      await rmdir(directory);
      for (const [key, value] of Object.entries(previous))
        value === undefined
          ? delete process.env[key]
          : (process.env[key] = value);
    }
  }
});
