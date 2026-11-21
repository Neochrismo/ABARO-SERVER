import { isolatedEmailDatabase } from "./email-test-isolation.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import request from "supertest";
import { db } from "../src/prisma/db.js";
import { createApp } from "../src/app.js";
import {
  issueVerification,
  verificationToken,
  verificationCode,
  processEmails,
  emailContent,
  emailOrigin,
} from "../src/lib/email.js";

test("email links reject untrusted origins and never expose unvalidated redirect targets", () => {
  assert.throws(() =>
    emailOrigin({
      EMAIL_SITE_URL: "https://abaro.example/redirect",
      NODE_ENV: "production",
    }),
  );
  assert.throws(() =>
    emailOrigin({
      EMAIL_SITE_URL: "http://abaro.example",
      NODE_ENV: "production",
    }),
  );
  assert.equal(
    emailOrigin({
      EMAIL_SITE_URL: "https://abaro.example",
      NODE_ENV: "production",
    }),
    "https://abaro.example",
  );
  const content = emailContent(
    {
      kind: "UPDATE",
      payload: JSON.stringify({
        title: "Account update",
        href: "//untrusted.example",
      }),
    },
    { origin: "https://abaro.example" },
  );
  assert(content.text.includes("https://abaro.example/dashboard"));
  assert(!content.text.includes("untrusted.example"));
});

test("verification expiry, old sessions, resend privacy and durable email retries", async () => {
  const original = process.env.EMAIL_TOKEN_KEY;
  process.env.EMAIL_TOKEN_KEY = randomBytes(32).toString("hex");
  const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
    .split(",")[0]
    .trim();
  const testDb = isolatedEmailDatabase(db);
  const app = createApp({ db: testDb }),
    email = "email-security-" + randomUUID() + "@example.invalid";
  let user;
  const post = (path) =>
    request(app)
      .post("/api/auth" + path)
      .set("Origin", origin);
  const env = {
    ...process.env,
    EMAIL_DELIVERY_START_AT: undefined,
    EMAIL_SITE_URL: "https://abaro.example",
    EMAIL_FROM: "ABAROVIA <notifications@abaro.example>",
  };
  try {
    user = await db.orm.public.User.create({
      name: "Synthetic email security fixture",
      email,
      passwordHash: "not-a-login-hash",
    });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 60000),
    });
    await request(app)
      .get("/api/notifications")
      .set("Cookie", "nostra_session=" + token)
      .expect(403);
    await testDb.transaction((tx) => issueVerification(tx, user));
    const initial = await db.orm.public.EmailVerification.where({
      userId: user.id,
    }).first();
    let message = await db.orm.public.EmailOutbox.where({
      userId: user.id,
    }).first();
    assert(!message.payload.includes(verificationToken(initial.id)));
    await processEmails(db, {
      userId: user.id,
      env,
      send: async () => {
        throw Error("Synthetic provider failure");
      },
    });
    message = await db.orm.public.EmailOutbox.where({ id: message.id }).first();
    assert.equal(message.attempts, 1);
    assert.equal(message.sentAt, null);
    assert(message.nextAttemptAt > new Date());
    await db.orm.public.EmailOutbox.where({ id: message.id }).update({
      nextAttemptAt: new Date(Date.now() - 1000),
    });
    const sent = [];
    const send = async (body, key) => {
      sent.push({ body, key });
      return { data: { id: "mock" } };
    };
    await processEmails(db, { userId: user.id, env, send });
    await processEmails(db, { userId: user.id, env, send });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].key, message.id);
    assert.deepEqual(sent[0].body.to, [email]);
    assert(
      sent[0].body.html.includes("#token=" + verificationToken(initial.id)),
    );
    assert(sent[0].body.text.includes(verificationCode(initial.id)));
    assert(!sent[0].body.text.includes("#token="));
    assert.equal(
      (await db.orm.public.EmailOutbox.where({ id: message.id }).first())
        .payload,
      "{}",
    );
    await db.orm.public.EmailVerification.where({ id: initial.id }).update({
      createdAt: new Date(Date.now() - 120000),
    });
    const known = await post("/resend-verification")
      .send({ email })
      .expect(200);
    const unknown = await post("/resend-verification")
      .send({ email: "nonexistent-" + randomUUID() + "@example.invalid" })
      .expect(200);
    assert.deepEqual(known.body, unknown.body);
    assert(
      (await db.orm.public.EmailVerification.where({ id: initial.id }).first())
        .usedAt,
    );
    await post("/verify-email")
      .send({ token: verificationToken(initial.id) })
      .expect(400);
    const fresh = await db.orm.public.EmailVerification.where({
      userId: user.id,
    })
      .orderBy((v) => v.createdAt.desc())
      .first();
    await db.orm.public.EmailVerification.where({ id: fresh.id }).update({
      expiresAt: new Date(Date.now() - 1000),
    });
    await post("/verify-email")
      .send({ token: verificationToken(fresh.id) })
      .expect(400);
    assert.equal(
      (await db.orm.public.User.where({ id: user.id }).first()).emailVerifiedAt,
      null,
    );
  } finally {
    if (user) {
      await db.orm.public.RefreshToken.where({ userId: user.id }).deleteAll();
      await db.orm.public.User.where({ id: user.id }).delete();
    }
    original === undefined
      ? delete process.env.EMAIL_TOKEN_KEY
      : (process.env.EMAIL_TOKEN_KEY = original);
    await db.close();
  }
});
