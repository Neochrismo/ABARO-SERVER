import { ShopError } from "./shop-settings.js";

export function loginBotOptions(env = process.env) {
  const required =
    env.LOGIN_BOT_CHECK_REQUIRED === "true" ||
    (env.NODE_ENV === "production" && env.LOGIN_BOT_CHECK_REQUIRED !== "false");
  return {
    required,
    siteKey: required ? env.TURNSTILE_SITE_KEY || null : null,
  };
}

export async function verifyLoginBot(
  input,
  { env = process.env, fetcher = fetch } = {},
) {
  const options = loginBotOptions(env);
  if (!options.required) return;
  const fail = (message, code = "BOT_CHECK_REQUIRED", status = 403) => {
    throw new ShopError(code, message, status);
  };
  if (!input.humanConfirmed)
    fail("Please check I’m not a robot and complete the security check.");
  if (!options.siteKey || !env.TURNSTILE_SECRET_KEY)
    fail(
      "The security check is temporarily unavailable. Please try again shortly.",
      "BOT_CHECK_UNAVAILABLE",
      503,
    );
  if (!input.botToken || input.botToken.length > 2048)
    fail("Please complete the I’m not a robot security check.");
  let result;
  try {
    const response = await fetcher(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: env.TURNSTILE_SECRET_KEY,
          response: input.botToken,
        }),
      },
    );
    if (!response.ok) throw Error("Bot provider unavailable.");
    result = await response.json();
  } catch {
    fail(
      "The security check could not connect. Please try it again.",
      "BOT_CHECK_UNAVAILABLE",
      503,
    );
  }
  const hosts = (env.FRONTEND_ORIGINS || "").split(",").flatMap((value) => {
    try {
      return [new URL(value.trim()).hostname];
    } catch {
      return [];
    }
  });
  if (
    result?.success !== true ||
    result.action !== "login" ||
    !hosts.includes(result.hostname)
  )
    fail(
      "The security check expired or failed. Please complete it again.",
      "BOT_CHECK_FAILED",
    );
}
