import { ShopError } from "./shop-settings.js";

// Turnstile action names. Each form renders its widget with its own action so a
// token solved for one form cannot be replayed against another.
export const BOT_ACTIONS = Object.freeze({
  login: "login",
  register: "register",
  resendVerification: "resend_verification",
  passwordReset: "password_reset",
});

export function loginBotOptions(env = process.env) {
  const required =
    env.LOGIN_BOT_CHECK_REQUIRED === "true" ||
    (env.NODE_ENV === "production" && env.LOGIN_BOT_CHECK_REQUIRED !== "false");
  return {
    required,
    siteKey: required ? env.TURNSTILE_SITE_KEY || null : null,
  };
}

// Registration, verification resends and password-reset requests send email to
// an address the caller chooses. Their check is switched on separately so it
// can be enabled only once the website renders the widget on those forms.
export function signupBotOptions(env = process.env) {
  const required = env.SIGNUP_BOT_CHECK_REQUIRED === "true";
  return {
    required,
    siteKey: required ? env.TURNSTILE_SITE_KEY || null : null,
  };
}

export function botCheckOptions(env = process.env) {
  const login = loginBotOptions(env);
  const forms = signupBotOptions(env);
  return {
    ...login,
    forms: {
      required: forms.required,
      siteKey: forms.siteKey,
      actions: {
        register: BOT_ACTIONS.register,
        resendVerification: BOT_ACTIONS.resendVerification,
        passwordReset: BOT_ACTIONS.passwordReset,
      },
    },
  };
}

async function verifyBot(input, options, action, env, fetcher) {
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
    result.action !== action ||
    !hosts.includes(result.hostname)
  )
    fail(
      "The security check expired or failed. Please complete it again.",
      "BOT_CHECK_FAILED",
    );
}

export async function verifyLoginBot(
  input,
  { env = process.env, fetcher = fetch } = {},
) {
  return verifyBot(input, loginBotOptions(env), BOT_ACTIONS.login, env, fetcher);
}

export async function verifyFormBot(
  input,
  action,
  { env = process.env, fetcher = fetch } = {},
) {
  if (!Object.values(BOT_ACTIONS).includes(action) || action === BOT_ACTIONS.login)
    throw new Error("Unknown bot-check action.");
  return verifyBot(input, signupBotOptions(env), action, env, fetcher);
}
