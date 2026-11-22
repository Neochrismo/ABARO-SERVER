import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { createApp } from "../src/app.js";
import { db } from "../src/prisma/db.js";

const origin = (process.env.FRONTEND_ORIGINS ?? "http://localhost:5173")
  .split(",")[0]
  .trim();

test("privileged decisions remain independent and atomic across two administrators", async (t) => {
  const app = createApp(),
    users = [];
  let report, category;
  async function account(role) {
    const row = await db.orm.public.User.create({
      name: "Synthetic admin integrity fixture",
      email: `admin-race-${randomUUID()}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
    });
    users.push(row.id);
    await db.orm.public.UserRole.create({ userId: row.id, role });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: row.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 1200000),
    });
    return { ...row, cookie: `nostra_session=${token}` };
  }
  const call = (user, method, path) =>
    request(app)
      [method]("/api/admin" + path)
      .set("Origin", origin)
      .set("Cookie", user.cookie);
  try {
    const first = await account("ADMIN"),
      second = await account("ADMIN"),
      buyer = await account("BUYER"),
      seller = await account("SELLER");
    await t.test(
      "roles and trusted origins are enforced before sensitive actions",
      async () => {
        const id = randomUUID();
        for (const path of [
          `/verification/${id}/evidence/idFront`,
          `/logistics/applications/${id}/evidence/businessRegistration`,
        ]) {
          await request(app)
            .get("/api/admin" + path)
            .expect(401);
          await call(buyer, "get", path).expect(403);
        }
        await call(buyer, "patch", `/users/${seller.id}`)
          .send({
            roles: ["ADMIN"],
            isActive: false,
            note: "Role escalation must fail",
            expectedUpdatedAt: new Date(seller.updatedAt).toISOString(),
          })
          .expect(403);
        await request(app)
          .post(`/api/admin/verification/${id}/identity-number`)
          .set("Cookie", first.cookie)
          .set("Origin", "https://untrusted.example.invalid")
          .send({ reason: "Must not expose identity information" })
          .expect(403);
      },
    );
    await t.test(
      "two conflicting report decisions commit once and audit once",
      async () => {
        report = await db.orm.public.Report.create({
          reporterId: buyer.id,
          targetSellerId: seller.id,
          reason: "POOR_QUALITY",
          comment: "Synthetic concurrent decision fixture",
        });
        const expectedUpdatedAt = new Date(report.updatedAt).toISOString();
        const results = await Promise.all([
          call(first, "patch", `/reports/${report.id}`).send({
            status: "UPHELD",
            note: "First independent report review",
            expectedUpdatedAt,
          }),
          call(second, "patch", `/reports/${report.id}`).send({
            status: "DISMISSED",
            note: "Second independent report review",
            expectedUpdatedAt,
          }),
        ]);
        assert.deepEqual(
          results.map((result) => result.status).sort(),
          [200, 409],
        );
        const winner = results.find((result) => result.status === 200);
        const saved = await db.orm.public.Report.where({
          id: report.id,
        }).first();
        assert.equal(saved.status, winner.body.data.status);
        const audits = await db.orm.public.AuditLog.where({
          entityId: report.id,
          action: "REPORT_REVIEW",
        }).all();
        assert.equal(audits.length, 1);
      },
    );
    await t.test(
      "conflicting account restrictions cannot overwrite the same version",
      async () => {
        const expectedUpdatedAt = new Date(seller.updatedAt).toISOString();
        const results = await Promise.all([
          call(first, "patch", `/users/${seller.id}`).send({
            isActive: false,
            note: "Synthetic account suspension review",
            expectedUpdatedAt,
          }),
          call(second, "patch", `/users/${seller.id}`).send({
            isActive: true,
            note: "Synthetic account restoration review",
            expectedUpdatedAt,
          }),
        ]);
        assert.deepEqual(
          results.map((result) => result.status).sort(),
          [200, 409],
        );
        const saved = await db.orm.public.User.where({ id: seller.id }).first();
        assert.equal(
          saved.isActive,
          results.find((result) => result.status === 200).body.data.isActive,
        );
        assert.equal(
          (await db.orm.public.AuditLog.where({ entityId: seller.id }).all())
            .length,
          1,
        );
      },
    );
    await t.test(
      "two catalogue editors cannot overwrite the same version",
      async () => {
        const slug = "admin-race-" + randomUUID();
        category = await db.orm.public.Category.create({
          name: "Synthetic concurrent category",
          slug,
        });
        const fields = {
          slug,
          expectedUpdatedAt: new Date(category.updatedAt).toISOString(),
          note: "Synthetic simultaneous catalogue edit",
        };
        const results = await Promise.all([
          call(first, "patch", `/catalogue/categories/${category.id}`).send({
            ...fields,
            name: "First category edit",
          }),
          call(second, "patch", `/catalogue/categories/${category.id}`).send({
            ...fields,
            name: "Second category edit",
          }),
        ]);
        assert.deepEqual(
          results.map((result) => result.status).sort(),
          [200, 409],
        );
        const saved = await db.orm.public.Category.where({
          id: category.id,
        }).first();
        assert.equal(
          saved.name,
          results.find((result) => result.status === 200).body.data.name,
        );
        const audits = await db.orm.public.AuditLog.where({
          entityId: category.id,
        }).all();
        assert.equal(audits.length, 1);
      },
    );
  } finally {
    await db.transaction(async (tx) => {
      if (report) await tx.orm.public.Report.where({ id: report.id }).delete();
      if (category)
        await tx.orm.public.Category.where({ id: category.id }).delete();
      for (const id of users) {
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        await tx.orm.public.RefreshToken.where({ userId: id }).deleteAll();
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).delete();
      }
    });
    await db.close();
  }
});
