import test from "node:test";
import assert from "node:assert/strict";
import { loginBotOptions, verifyLoginBot } from "../src/lib/login-bot-check.js";

const env = {
  NODE_ENV: "production",
  TURNSTILE_SITE_KEY: "synthetic-public-key",
  TURNSTILE_SECRET_KEY: "synthetic-private-key",
  FRONTEND_ORIGINS: "https://abarovia.com,https://www.abarovia.com",
};
const input = { humanConfirmed: true, botToken: "synthetic-token" };
const provider = (result) => async () => ({
  ok: true,
  json: async () => result,
});

test("production requires a real bot check and checkbox-only submissions fail", async () => {
  assert.equal(loginBotOptions(env).required, true);
  await assert.rejects(
    verifyLoginBot({ ...input, humanConfirmed: false }, { env }),
    (error) => error.code === "BOT_CHECK_REQUIRED",
  );
  await assert.rejects(
    verifyLoginBot({ humanConfirmed: true }, { env }),
    (error) => error.code === "BOT_CHECK_REQUIRED",
  );
  await assert.rejects(
    verifyLoginBot(input, {
      env,
      fetcher: provider({
        success: false,
        "error-codes": ["timeout-or-duplicate"],
      }),
    }),
    (error) => error.code === "BOT_CHECK_FAILED",
  );
});
test("tokens must belong to this hostname and the login action; network failure remains closed", async () => {
  for (const result of [
    { success: true, hostname: "other.example", action: "login" },
    { success: true, hostname: "abarovia.com", action: "other-form" },
  ]) {
    await assert.rejects(
      verifyLoginBot(input, { env, fetcher: provider(result) }),
      (error) => error.code === "BOT_CHECK_FAILED",
    );
  }
  await assert.rejects(
    verifyLoginBot(input, {
      env,
      fetcher: async () => {
        throw Error("offline");
      },
    }),
    (error) => error.code === "BOT_CHECK_UNAVAILABLE",
  );
  await verifyLoginBot(input, {
    env,
    fetcher: provider({
      success: true,
      hostname: "abarovia.com",
      action: "login",
    }),
  });
});
