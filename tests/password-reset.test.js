import { isolatedEmailDatabase } from "./email-test-isolation.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "../src/prisma/db.js";
import { createApp } from "../src/app.js";
import {
  issuePasswordReset,
  passwordResetToken,
  processEmails,
} from "../src/lib/email.js";
import { hashPassword, verifyPassword } from "../src/lib/passwords.js";
import { completePasswordReset } from "../src/lib/password-reset.js";
import { verifyFormBot, botCheckOptions } from "../src/lib/login-bot-check.js";
import { purgeUnverifiedAccounts } from "../scripts/purge-unverified-accounts.js";

const NEW_PASSWORD = "a brand new passphrase 42";
const OLD_PASSWORD = "the original passphrase 1";

test("password reset, change password, form bot checks and unverified-account cleanup", async (t) => {
  const saved = {
    EMAIL_TOKEN_KEY: process.env.EMAIL_TOKEN_KEY,
    LOGIN_BOT_CHECK_REQUIRED: process.env.LOGIN_BOT_CHECK_REQUIRED,
    SIGNUP_BOT_CHECK_REQUIRED: process.env.SIGNUP_BOT_CHECK_REQUIRED,
  };
  process.env.EMAIL_TOKEN_KEY = randomBytes(32).toString("hex");
  process.env.LOGIN_BOT_CHECK_REQUIRED = "false";
  delete process.env.SIGNUP_BOT_CHECK_REQUIRED;
  const users = [];
  const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
    .split(",")[0]
    .trim();
  const testDb = isolatedEmailDatabase(db);
  const app = createApp({ db: testDb });
  const post = (path) =>
    request(app).post(`/api/auth${path}`).set("Origin", origin);

  async function account({ verified = true } = {}) {
    const user = await db.orm.public.User.create({
      name: "Synthetic password reset fixture",
      email: `reset-${randomUUID()}@example.invalid`,
      passwordHash: await hashPassword(OLD_PASSWORD),
      ...(verified ? { emailVerifiedAt: new Date() } : {}),
    });
    users.push(user.id);
    return user;
  }
  async function session(user) {
    const token = randomBytes(32).toString("hex");
    const row = await db.orm.public.RefreshToken.create({
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    return { token, row };
  }
  const latestReset = (user) =>
    db.orm.public.OtpCode.where({ userId: user.id, purpose: "PASSWORD_RESET" })
      .orderBy((c) => c.createdAt.desc())
      .first();

  try {
    await t.test("a request never reveals whether the account exists", async () => {
      const user = await account();
      const known = await post("/password-reset/request")
        .send({ email: user.email })
        .expect(200);
      const unknown = await post("/password-reset/request")
        .send({ email: `nobody-${randomUUID()}@example.invalid` })
        .expect(200);
      assert.deepEqual(known.body, unknown.body);
      const record = await latestReset(user);
      assert(record);
      // Only a hash is stored, never the token itself.
      assert.notEqual(record.codeHash, passwordResetToken(record.id));
      const outbox = await db.orm.public.EmailOutbox.where({
        userId: user.id,
        kind: "PASSWORD_RESET",
      }).first();
      assert(outbox);
      assert(!outbox.payload.includes(passwordResetToken(record.id)));
    });

    await t.test("the reset email carries a working one-time link", async () => {
      const user = await account();
      await testDb.transaction((tx) => issuePasswordReset(tx, user));
      const record = await latestReset(user);
      const sent = [];
      await processEmails(db, {
        userId: user.id,
        env: {
          ...process.env,
          EMAIL_DELIVERY_START_AT: undefined,
          EMAIL_SITE_URL: "https://abaro.example",
          EMAIL_FROM: "ABAROVIA <notifications@abaro.example>",
        },
        send: async (body) => {
          sent.push(body);
          return { data: { id: "mock" } };
        },
      });
      const reset = sent.find((m) => m.subject.includes("Reset"));
      assert(reset);
      assert(
        reset.html.includes(
          `https://abaro.example/reset-password/#id=${record.id}&token=${passwordResetToken(record.id)}`,
        ),
      );
    });

    await t.test("a correct link changes the password, signs out everywhere and is single use", async () => {
      const user = await account();
      const { token: cookie } = await session(user);
      await testDb.transaction((tx) => issuePasswordReset(tx, user));
      const record = await latestReset(user);
      const token = passwordResetToken(record.id);

      await post("/password-reset/confirm")
        .send({ id: record.id, token, password: NEW_PASSWORD })
        .expect(200);

      const updated = await db.orm.public.User.where({ id: user.id }).first();
      assert(await verifyPassword(updated.passwordHash, NEW_PASSWORD));
      assert(!(await verifyPassword(updated.passwordHash, OLD_PASSWORD)));
      await request(app)
        .get("/api/auth/me")
        .set("Cookie", `nostra_session=${cookie}`)
        .expect(401);

      const reused = await post("/password-reset/confirm")
        .send({ id: record.id, token, password: "yet another passphrase 9" })
        .expect(400);
      assert.equal(reused.body.error.code, "INVALID_RESET_LINK");

      await post("/login")
        .send({ email: user.email, password: NEW_PASSWORD })
        .expect(200);
    });

    await t.test("wrong tokens are counted and lock the link after five", async () => {
      const user = await account();
      await testDb.transaction((tx) => issuePasswordReset(tx, user));
      const record = await latestReset(user);
      const wrong = "0".repeat(64);
      const passwordHash = await hashPassword(NEW_PASSWORD);
      // Concurrent guesses still stop at the limit.
      await Promise.all(
        Array.from({ length: 6 }, () =>
          completePasswordReset(testDb, { id: record.id, token: wrong, passwordHash }),
        ),
      );
      assert.equal((await db.orm.public.OtpCode.where({ id: record.id }).first()).attempts, 5);
      // Even the right token no longer works once the limit is reached.
      const locked = await completePasswordReset(testDb, {
        id: record.id,
        token: passwordResetToken(record.id),
        passwordHash,
      });
      assert.equal(locked.ok, false);
    });

    await t.test("expired links fail and a newer request replaces an older link", async () => {
      const user = await account();
      await testDb.transaction((tx) => issuePasswordReset(tx, user));
      const first = await latestReset(user);
      await db.orm.public.OtpCode.where({ id: first.id }).update({
        createdAt: new Date(Date.now() - 120000),
      });
      await testDb.transaction((tx) => issuePasswordReset(tx, user));
      const second = await latestReset(user);
      assert.notEqual(first.id, second.id);
      const passwordHash = await hashPassword(NEW_PASSWORD);
      const replaced = await completePasswordReset(testDb, {
        id: first.id,
        token: passwordResetToken(first.id),
        passwordHash,
      });
      assert.equal(replaced.ok, false);
      await db.orm.public.OtpCode.where({ id: second.id }).update({
        expiresAt: new Date(Date.now() - 1000),
      });
      const expired = await completePasswordReset(testDb, {
        id: second.id,
        token: passwordResetToken(second.id),
        passwordHash,
      });
      assert.equal(expired.ok, false);
    });

    await t.test("requests inside the cooldown do not send another email", async () => {
      const user = await account();
      assert.equal(await testDb.transaction((tx) => issuePasswordReset(tx, user)), true);
      assert.equal(await testDb.transaction((tx) => issuePasswordReset(tx, user)), false);
      const codes = await db.orm.public.OtpCode.where({
        userId: user.id,
        purpose: "PASSWORD_RESET",
      }).all();
      assert.equal(codes.length, 1);
    });

    await t.test("resetting an unverified account hands it to the inbox owner", async () => {
      const squatted = await account({ verified: false });
      await testDb.transaction((tx) => issuePasswordReset(tx, squatted));
      const record = await latestReset(squatted);
      await post("/password-reset/confirm")
        .send({ id: record.id, token: passwordResetToken(record.id), password: NEW_PASSWORD })
        .expect(200);
      const updated = await db.orm.public.User.where({ id: squatted.id }).first();
      assert(updated.emailVerifiedAt);
      await post("/login")
        .send({ email: squatted.email, password: OLD_PASSWORD })
        .expect(401);
    });

    await t.test("suspended accounts cannot be reset", async () => {
      const user = await account();
      await db.orm.public.User.where({ id: user.id }).update({ isActive: false });
      assert.equal(await testDb.transaction((tx) => issuePasswordReset(tx, user)), false);
      assert.equal(await latestReset(user), null);
    });

    await t.test("signed-in users change their password and other devices are signed out", async () => {
      const user = await account();
      const current = await session(user);
      const other = await session(user);
      const change = (body) =>
        post("/change-password").set("Cookie", `nostra_session=${current.token}`).send(body);

      const wrong = await change({ currentPassword: "not my password at all", newPassword: NEW_PASSWORD }).expect(401);
      assert.equal(wrong.body.error.code, "INVALID_CREDENTIALS");
      await change({ currentPassword: OLD_PASSWORD, newPassword: "short" }).expect(400);
      await change({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }).expect(200);

      await request(app).get("/api/auth/me").set("Cookie", `nostra_session=${current.token}`).expect(200);
      await request(app).get("/api/auth/me").set("Cookie", `nostra_session=${other.token}`).expect(401);
      const updated = await db.orm.public.User.where({ id: user.id }).first();
      assert(await verifyPassword(updated.passwordHash, NEW_PASSWORD));
      await post("/change-password").send({ currentPassword: NEW_PASSWORD, newPassword: OLD_PASSWORD }).expect(401);
    });

    await t.test("registration, resend and reset forms require the bot check once switched on", async () => {
      process.env.SIGNUP_BOT_CHECK_REQUIRED = "true";
      try {
        const register = await post("/register")
          .send({
            name: "Synthetic bot fixture",
            email: `bot-${randomUUID()}@example.invalid`,
            password: OLD_PASSWORD,
            termsAgreed: true,
            humanConfirmed: false,
          })
          .expect(403);
        assert.equal(register.body.error.code, "BOT_CHECK_REQUIRED");
        for (const path of ["/resend-verification", "/password-reset/request"]) {
          const response = await post(path)
            .send({ email: "synthetic@example.invalid" })
            .expect(403);
          assert.equal(response.body.error.code, "BOT_CHECK_REQUIRED");
        }
        const options = await request(app).get("/api/auth/login-options").set("Origin", origin).expect(200);
        assert.equal(options.body.data.forms.required, true);
        assert.equal(options.body.data.forms.actions.register, "register");
      } finally {
        delete process.env.SIGNUP_BOT_CHECK_REQUIRED;
      }
    });

    await t.test("a form token solved for one action is rejected for another", async () => {
      const env = {
        SIGNUP_BOT_CHECK_REQUIRED: "true",
        TURNSTILE_SITE_KEY: "synthetic-public-key",
        TURNSTILE_SECRET_KEY: "synthetic-private-key",
        FRONTEND_ORIGINS: "https://abarovia.com",
      };
      const provider = (action) => async () => ({
        ok: true,
        json: async () => ({ success: true, hostname: "abarovia.com", action }),
      });
      const input = { humanConfirmed: true, botToken: "synthetic-token" };
      await verifyFormBot(input, "register", { env, fetcher: provider("register") });
      for (const [action, solved] of [["register", "login"], ["password_reset", "register"]])
        await assert.rejects(
          verifyFormBot(input, action, { env, fetcher: provider(solved) }),
          (error) => error.code === "BOT_CHECK_FAILED",
        );
      // Off by default, even in production, until the website sends tokens.
      assert.equal(botCheckOptions({ NODE_ENV: "production" }).forms.required, false);
    });

    await t.test("stale unverified accounts are purged; recent or verified ones stay", async () => {
      const stale = await account({ verified: false });
      const recent = await account({ verified: false });
      const verified = await account();
      const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
      for (const id of [stale.id, verified.id])
        await db.orm.public.User.where({ id }).update({ createdAt: old });
      const dry = await purgeUnverifiedAccounts(db, { days: 7, userIds: users });
      assert.equal(dry.applied, false);
      assert(await db.orm.public.User.where({ id: stale.id }).first());
      await purgeUnverifiedAccounts(db, { days: 7, apply: true, userIds: users });
      assert.equal(await db.orm.public.User.where({ id: stale.id }).first(), null);
      assert(await db.orm.public.User.where({ id: recent.id }).first());
      assert(await db.orm.public.User.where({ id: verified.id }).first());
    });
  } finally {
    for (const id of users) {
      await db.orm.public.EmailOutbox.where({ userId: id }).deleteAll();
      await db.orm.public.UserRole.where({ userId: id }).deleteAll();
      await db.orm.public.User.where({ id }).deleteAll();
    }
    for (const [key, value] of Object.entries(saved))
      value === undefined ? delete process.env[key] : (process.env[key] = value);
    await db.close();
  }
});
