import test from "node:test";
import assert from "node:assert/strict";
import {
  emailIdentity,
  validateEmailIdentities,
} from "../src/lib/email-identities.js";
import { processEmails } from "../src/lib/email.js";
import express from "express";
import { authRouter } from "../src/routes/auth.js";

const env = {
  EMAIL_FROM: "ABAROVIA <noreply@abarovia.com>",
  EMAIL_ORDERS_FROM: "ABAROVIA Orders <orders@abarovia.com>",
  EMAIL_REPLY_TO: "customersupport@abarovia.com",
};

test("account and order emails use the intended sender and a working support reply address", () => {
  assert.deepEqual(
    emailIdentity({ kind: "VERIFY", payload: { emailCategory: "ORDER" } }, env),
    {
      from: env.EMAIL_FROM,
      reply_to: env.EMAIL_REPLY_TO,
    },
  );
  assert.equal(
    emailIdentity(
      { kind: "UPDATE", payload: JSON.stringify({ emailCategory: "ORDER" }) },
      env,
    ).from,
    env.EMAIL_ORDERS_FROM,
  );
  assert.equal(
    emailIdentity({ kind: "UPDATE", payload: {} }, env).from,
    env.EMAIL_FROM,
  );
  assert.equal(
    emailIdentity(
      { kind: "UPDATE", payload: { emailCategory: "ORDER" } },
      { EMAIL_FROM: env.EMAIL_FROM },
    ).from,
    env.EMAIL_FROM,
  );
});

test("sender settings reject malformed addresses and injected headers", () => {
  assert.doesNotThrow(() => validateEmailIdentities(env));
  for (const setting of ["EMAIL_FROM", "EMAIL_ORDERS_FROM", "EMAIL_REPLY_TO"]) {
    for (const value of [
      "not-an-email",
      "orders@abarovia.com\r\nBcc: outsider@example.invalid",
    ]) {
      assert.throws(() =>
        validateEmailIdentities({ ...env, [setting]: value }),
      );
    }
  }
});

test("the delivery switch prevents real sending before querying the outbox", async () => {
  const result = await processEmails(
    {},
    {
      env: { RESEND_API_KEY: "test-only-key", EMAIL_DELIVERY_ENABLED: "false" },
    },
  );
  assert.deepEqual(result, { enabled: false, processed: 0 });
});

test("public email readiness stays false while automatic delivery is paused", async () => {
  const names = [
    "RESEND_API_KEY",
    "EMAIL_FROM",
    "EMAIL_SITE_URL",
    "EMAIL_TOKEN_KEY",
    "EMAIL_DELIVERY_ENABLED",
  ];
  const previous = Object.fromEntries(
    names.map((name) => [name, process.env[name]]),
  );
  const app = express();
  app.use(authRouter({ db: {}, origins: [] }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    Object.assign(process.env, {
      RESEND_API_KEY: "test-only-key",
      EMAIL_FROM: env.EMAIL_FROM,
      EMAIL_SITE_URL: "https://abarovia.com",
      EMAIL_TOKEN_KEY: "a".repeat(64),
      EMAIL_DELIVERY_ENABLED: "false",
    });
    const url = `http://127.0.0.1:${server.address().port}/email-status`;
    assert.equal((await (await fetch(url)).json()).data.configured, false);
    process.env.EMAIL_DELIVERY_ENABLED = "true";
    assert.equal((await (await fetch(url)).json()).data.configured, true);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    await new Promise((resolve) => server.close(resolve));
  }
});
