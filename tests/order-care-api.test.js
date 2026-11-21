import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { createApp } from "../src/app.js";
import { db } from "../src/prisma/db.js";
import { orderProgress } from "../src/lib/order-progress.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { purgeCaseEvidence } from "../src/lib/order-care.js";
const origin = (process.env.FRONTEND_ORIGINS ?? "http://localhost:5173")
  .split(",")[0]
  .trim();
test("mixed receipt and delivery progress", () => {
  assert.equal(orderProgress(["COMPLETED", "DELIVERED"]), "DELIVERED");
  assert.equal(orderProgress(["COMPLETED", "SHIPPED"]), "PARTIALLY_DELIVERED");
  assert.equal(orderProgress(["COMPLETED", "COMPLETED"]), "COMPLETED");
  assert.equal(orderProgress(["CANCELLED", "COMPLETED"]), "COMPLETED");
});
test("private order problems, review findings and buyer receipt", async () => {
  const app = createApp(),
    users = [];
  let order, sub, second;
  const previousKey = process.env.VERIFICATION_ENCRYPTION_KEY,
    previousDir = process.env.VERIFICATION_STORAGE_DIR;
  const privateDir = await mkdtemp(join(tmpdir(), "nostra-care-"));
  process.env.VERIFICATION_STORAGE_DIR = privateDir;
  process.env.VERIFICATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const account = async (role = "BUYER") => {
    const user = await db.orm.public.User.create({
      name: "Order care test",
      email: `care-${randomUUID()}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
    });
    users.push(user.id);
    await db.orm.public.UserRole.create({ userId: user.id, role });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 1200000),
    });
    return { ...user, cookie: `nostra_session=${token}` };
  };
  const call = (u, method, path, admin = false) =>
    request(app)
      [method](`/api/${admin ? "admin/order-care" : "order-care"}${path}`)
      .set("Origin", origin)
      .set("Cookie", u.cookie);
  try {
    const buyer = await account(),
      seller = await account(),
      outsider = await account(),
      admin = await account("ADMIN");
    order = await db.orm.public.Order.create({
      idempotencyKey: randomUUID(),
      buyerId: buyer.id,
      currency: "NGN",
      subtotal: "200",
      total: "200",
      paymentStatus: "PAID",
      status: "DELIVERED",
      shippingName: "Test recipient",
      shippingPhone: "+2348000000000",
      shippingAddress1: "Test address",
      shippingCity: "Lagos",
      shippingCountry: "NG",
    });
    sub = await db.orm.public.SellerOrder.create({
      orderId: order.id,
      sellerId: seller.id,
      currency: "NGN",
      subtotal: "100",
      total: "100",
      status: "DELIVERED",
    });
    second = await db.orm.public.SellerOrder.create({
      orderId: order.id,
      sellerId: outsider.id,
      currency: "NGN",
      subtotal: "100",
      total: "100",
      status: "DELIVERED",
    });
    const receipt = () => ({
      confirmed: true,
      expectedUpdatedAt: new Date(sub.updatedAt).toISOString(),
    });
    await request(app).get("/api/order-care/cases").expect(401);
    await call(outsider, "post", `/seller-orders/${sub.id}/receipt`)
      .send(receipt())
      .expect(404);
    await call(seller, "post", `/seller-orders/${sub.id}/receipt`)
      .send(receipt())
      .expect(404);
    const body = {
      clientReference: randomUUID(),
      problemType: "DAMAGED",
      description: "The package arrived with damaged contents.",
    };
    const opened = await call(
        buyer,
        "post",
        `/seller-orders/${sub.id}/problems`,
      )
        .send(body)
        .expect(201),
      id = opened.body.data.id;
    assert.equal(
      (
        await call(buyer, "post", `/seller-orders/${sub.id}/problems`)
          .send(body)
          .expect(201)
      ).body.data.id,
      id,
    );
    await call(buyer, "post", `/seller-orders/${sub.id}/problems`)
      .send({ ...body, clientReference: randomUUID() })
      .expect(409);
    await call(buyer, "post", `/seller-orders/${sub.id}/receipt`)
      .send(receipt())
      .expect(409);
    await call(outsider, "get", `/cases/${id}`).expect(404);
    assert.equal(
      (await call(seller, "get", "/cases").expect(200)).body.data.some(
        (row) => row.id === id,
      ),
      true,
    );
    const detail = (await call(buyer, "get", `/cases/${id}`).expect(200)).body
      .data;
    assert.equal(detail.order.status, "DELIVERED");
    assert.equal(detail.viewerRole, "BUYER");
    assert(!JSON.stringify(detail).includes("passwordHash"));
    const evidenceId = randomUUID(),
      pdf = Buffer.from("%PDF-1.7\nprivate synthetic case evidence\n%%EOF");
    const upload = (who, bytes = pdf) =>
      call(who, "put", `/cases/${id}/evidence/${evidenceId}`)
        .set("Content-Type", "application/octet-stream")
        .set("X-Evidence-Type", "application/pdf")
        .send(bytes);
    await upload(outsider).expect(404);
    await upload(buyer).expect(200);
    await upload(buyer).expect(200);
    await call(outsider, "get", `/cases/${id}/evidence/${evidenceId}`).expect(
      404,
    );
    const proof = await call(
      seller,
      "get",
      `/cases/${id}/evidence/${evidenceId}`,
    )
      .set("Range", "bytes=0-4")
      .expect(206);
    assert.equal(proof.headers["cache-control"], "private, no-store");
    assert.equal(proof.headers["content-range"], `bytes 0-4/${pdf.length}`);
    const stored = await db.orm.public.DisputeEvidence.where({
      id: evidenceId,
    }).first();
    assert(
      !(await readFile(join(privateDir, stored.storageKey + ".enc"))).includes(
        Buffer.from("private synthetic"),
      ),
    );
    await upload(buyer, Buffer.from("invalid")).expect(400);
    const reply = {
      clientId: randomUUID(),
      body: "Please keep the packaging for review.",
    };
    await call(seller, "post", `/cases/${id}/replies`).send(reply).expect(201);
    await call(seller, "post", `/cases/${id}/replies`).send(reply).expect(201);
    assert.equal(
      (await call(buyer, "get", `/cases/${id}/replies`).expect(200)).body.data
        .length,
      1,
    );
    await call(admin, "patch", `/cases/${id}`, true)
      .send({
        finding: "BUYER",
        note: "Evidence supports the buyer concern.",
        expectedUpdatedAt: detail.updatedAt,
      })
      .expect(409);
    const fresh = (await call(admin, "get", `/cases/${id}`, true).expect(200))
      .body.data;
    const finding = (
      await call(admin, "patch", `/cases/${id}`, true)
        .send({
          finding: "BUYER",
          note: "Evidence supports the buyer concern.",
          expectedUpdatedAt: fresh.updatedAt,
        })
        .expect(200)
    ).body.data;
    assert.equal(finding.financialActionRequired, true);
    assert.equal(finding.status, "RESOLVED_FOR_BUYER");
    const retained = await db.orm.public.DisputeEvidence.where({
      id: evidenceId,
    }).first();
    assert(retained.retentionExpiresAt);
    await purgeCaseEvidence(db, {
      caseId: id,
      now: new Date(Date.now() + 91 * 86400000),
    });
    await call(buyer, "get", `/cases/${id}/evidence/${evidenceId}`).expect(404);
    await call(seller, "post", `/cases/${id}/replies`)
      .send({ clientId: randomUUID(), body: "Closed reply must fail." })
      .expect(409);
    sub = await db.orm.public.SellerOrder.where({ id: sub.id }).first();
    const confirmed = (
      await call(buyer, "post", `/seller-orders/${sub.id}/receipt`)
        .send(receipt())
        .expect(200)
    ).body.data;
    assert.equal(confirmed.status, "COMPLETED");
    assert(confirmed.receivedAt);
    await call(buyer, "post", `/seller-orders/${sub.id}/receipt`)
      .send(receipt())
      .expect(200);
    assert.equal(
      (await db.orm.public.Order.where({ id: order.id }).first()).status,
      "DELIVERED",
    );
    const withdrawnId = (
      await call(buyer, "post", `/seller-orders/${second.id}/problems`)
        .send({
          clientReference: randomUUID(),
          problemType: "NOT_RECEIVED",
          description: "A temporary delivery concern for withdrawal.",
        })
        .expect(201)
    ).body.data.id;
    let withdrawCase = (
      await call(buyer, "get", `/cases/${withdrawnId}`).expect(200)
    ).body.data;
    await call(outsider, "post", `/cases/${withdrawnId}/withdraw`)
      .send({
        note: "Seller cannot withdraw a buyer report.",
        expectedUpdatedAt: withdrawCase.updatedAt,
      })
      .expect(403);
    await call(buyer, "post", `/cases/${withdrawnId}/withdraw`)
      .send({
        note: "The delivery concern has been resolved.",
        expectedUpdatedAt: withdrawCase.updatedAt,
      })
      .expect(200);
    await call(buyer, "post", `/seller-orders/${second.id}/receipt`)
      .send({
        confirmed: true,
        expectedUpdatedAt: new Date(second.updatedAt).toISOString(),
      })
      .expect(200);
    const parent = await db.orm.public.Order.where({ id: order.id }).first();
    assert.equal(parent.status, "COMPLETED");
    assert.equal(parent.paymentStatus, "PAID");
  } finally {
    await db.transaction(async (tx) => {
      if (order) {
        const subs = await tx.orm.public.SellerOrder.where({
          orderId: order.id,
        })
          .select("id")
          .all();
        for (const row of subs) {
          const cases = await tx.orm.public.Dispute.where({
            sellerOrderId: row.id,
          })
            .select("id")
            .all();
          for (const report of cases) {
            const files = await tx.orm.public.DisputeEvidence.where({
              disputeId: report.id,
            })
              .select("id")
              .all();
            for (const file of files)
              await tx.orm.public.AuditLog.where({
                entityId: file.id,
              }).deleteAll();
          }
          await tx.orm.public.Dispute.where({
            sellerOrderId: row.id,
          }).deleteAll();
        }
        await tx.orm.public.SellerOrder.where({
          orderId: order.id,
        }).deleteAll();
        await tx.orm.public.Order.where({ id: order.id }).delete();
      }
      for (const id of users) {
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).delete();
      }
    });
    await db.close();
    if (previousKey === undefined)
      delete process.env.VERIFICATION_ENCRYPTION_KEY;
    else process.env.VERIFICATION_ENCRYPTION_KEY = previousKey;
    if (previousDir === undefined) delete process.env.VERIFICATION_STORAGE_DIR;
    else process.env.VERIFICATION_STORAGE_DIR = previousDir;
    if (privateDir.startsWith(join(tmpdir(), "nostra-care-")))
      await rm(privateDir, { recursive: true, force: true });
  }
});
