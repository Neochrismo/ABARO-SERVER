import { isolatedEmailDatabase } from "./email-test-isolation.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "../src/prisma/db.js";
import { createApp } from "../src/app.js";
import {
  issueVerification,
  verificationCode,
  verificationToken,
} from "../src/lib/email.js";
import { verifyEmailChallenge } from "../src/lib/email-verification.js";

test("email codes and email buttons share one verification, enforce persisted attempt limits, and allow corrected signup", async (t) => {
  const previousKey = process.env.EMAIL_TOKEN_KEY;
  const previousBot = process.env.LOGIN_BOT_CHECK_REQUIRED;
  process.env.EMAIL_TOKEN_KEY = randomBytes(32).toString("hex");
  process.env.LOGIN_BOT_CHECK_REQUIRED = "false";
  const users = [];
  const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
    .split(",")[0]
    .trim();
  const testDb = isolatedEmailDatabase(db);
  const app = createApp({ db: testDb });
  const post = (path) =>
    request(app).post(`/api/auth${path}`).set("Origin", origin);
  async function fixture() {
    const user = await db.orm.public.User.create({
      name: "Synthetic code verification fixture",
      email: `code-${randomUUID()}@example.invalid`,
      passwordHash: "not-a-login-hash",
    });
    users.push(user.id);
    await testDb.transaction((tx) => issueVerification(tx, user));
    const record = await db.orm.public.EmailVerification.where({
      userId: user.id,
    })
      .orderBy((row) => row.createdAt.desc())
      .first();
    return { user, record, code: verificationCode(record.id) };
  }
  try {
    await t.test(
      "a wrong code can be corrected; the code and button cannot be reused afterward",
      async () => {
        const { user, record, code } = await fixture();
        const otp = await db.orm.public.OtpCode.where({
          id: record.id,
        }).first();
        assert.match(code, /^\d{6}$/);
        assert.match(otp.codeHash, /^[a-f0-9]{64}$/);
        assert.notEqual(otp.codeHash, code);
        const wrong = code === "000000" ? "000001" : "000000";
        await post("/verify-email")
          .send({ email: user.email, code: wrong })
          .expect(400);
        assert.equal(
          (await db.orm.public.OtpCode.where({ id: record.id }).first())
            .attempts,
          1,
        );
        const response = await post("/verify-email")
          .send({ email: user.email, code })
          .expect(200);
        assert.equal(response.body.data.email, user.email);
        assert.equal(response.headers["set-cookie"], undefined);
        assert(
          (await db.orm.public.OtpCode.where({ id: record.id }).first())
            .consumedAt,
        );
        await post("/verify-email")
          .send({ token: verificationToken(record.id) })
          .expect(400);
        await post("/verify-email")
          .send({ email: user.email, code })
          .expect(400);
      },
    );
    await t.test(
      "concurrent wrong guesses stop at five; the strong email button still provides recovery",
      async () => {
        const { user, record, code } = await fixture();
        const wrong = code === "000000" ? "000001" : "000000";
        await Promise.all(
          Array.from({ length: 6 }, () =>
            verifyEmailChallenge(testDb, { email: user.email, code: wrong }),
          ),
        );
        assert.equal(
          (await db.orm.public.OtpCode.where({ id: record.id }).first())
            .attempts,
          5,
        );
        assert.equal(
          (await verifyEmailChallenge(testDb, { email: user.email, code }))
            .code,
          "CODE_ATTEMPTS_EXCEEDED",
        );
        assert.equal(
          (
            await verifyEmailChallenge(testDb, {
              token: verificationToken(record.id),
            })
          ).ok,
          true,
        );
      },
    );
    await t.test(
      "resending invalidates both earlier methods and expired codes are rejected",
      async () => {
        const { user, record } = await fixture();
        await db.orm.public.EmailVerification.where({ id: record.id }).update({
          createdAt: new Date(Date.now() - 120000),
        });
        await testDb.transaction((tx) => issueVerification(tx, user));
        assert(
          (await db.orm.public.OtpCode.where({ id: record.id }).first())
            .consumedAt,
        );
        assert.equal(
          (
            await verifyEmailChallenge(testDb, {
              token: verificationToken(record.id),
            })
          ).ok,
          false,
        );
        const fresh = await db.orm.public.EmailVerification.where({
          userId: user.id,
        })
          .orderBy((row) => row.createdAt.desc())
          .first();
        await db.orm.public.EmailVerification.where({ id: fresh.id }).update({
          expiresAt: new Date(Date.now() - 1000),
        });
        assert.equal(
          (
            await verifyEmailChallenge(testDb, {
              email: user.email,
              code: verificationCode(fresh.id),
            })
          ).ok,
          false,
        );
      },
    );
    await t.test(
      "correcting an invalid phone format succeeds without starting registration again",
      async () => {
        const email = `phone-retry-${randomUUID()}@example.invalid`;
        const body = {
          name: "Synthetic phone retry fixture",
          email,
          password: "Synthetic-retry-password-123",
          termsAgreed: true,
          accountType: "BUYER",
        };
        await post("/register")
          .send({ ...body, phone: "not a phone" })
          .expect(400);
        assert(!(await db.orm.public.User.where({ email }).first()));
        const digits = "2348" + String(Date.now()).slice(-8);
        await post("/register")
          .send({
            ...body,
            phone: `+${digits.slice(0, 3)} ${digits.slice(3, 7)}-${digits.slice(7)}`,
          })
          .expect(201);
        const user = await db.orm.public.User.where({ email }).first();
        users.push(user.id);
        assert.equal(user.phone, `+${digits}`);
        assert(
          await db.orm.public.OtpCode.where({
            userId: user.id,
            purpose: "VERIFY_EMAIL",
          }).first(),
        );
      },
    );
    await t.test(
      "login rejects an unchecked robot checkbox before authentication",
      async () => {
        process.env.LOGIN_BOT_CHECK_REQUIRED = "true";
        const response = await post("/login")
          .send({
            email: "synthetic@example.invalid",
            password: "not-a-real-password",
            humanConfirmed: false,
          })
          .expect(403);
        assert.equal(response.body.error.code, "BOT_CHECK_REQUIRED");
        assert.equal(response.headers["set-cookie"], undefined);
      },
    );
  } finally {
    for (const id of users) {
      await db.orm.public.UserRole.where({ userId: id }).deleteAll();
      await db.orm.public.User.where({ id }).delete();
    }
    previousKey === undefined
      ? delete process.env.EMAIL_TOKEN_KEY
      : (process.env.EMAIL_TOKEN_KEY = previousKey);
    previousBot === undefined
      ? delete process.env.LOGIN_BOT_CHECK_REQUIRED
      : (process.env.LOGIN_BOT_CHECK_REQUIRED = previousBot);
    await db.close();
  }
});
