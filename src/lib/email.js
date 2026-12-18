import { createHash, createHmac, randomUUID } from "node:crypto";

import { ShopError } from "./shop-settings.js";
import { emailIdentity, validateEmailIdentities } from "./email-identities.js";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { testNotificationsEnabled } from "./admin-recipients.js";
import { markEmailQueued } from "./request-work.js";

// ==================================================
// CONFIGURATION
// ==================================================

const VERIFICATION_EXPIRY_MS = 30 * 60 * 1000;
const VERIFICATION_COOLDOWN_MS = 60 * 1000;

const MAX_EMAIL_ATTEMPTS = 10;
const MAX_BATCH_SIZE = 100;

const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;

const RESEND_ENDPOINT = "https://api.resend.com/emails";

const PASSWORD_RESET_EXPIRY_MS = 30 * 60 * 1000;
const PASSWORD_RESET_COOLDOWN_MS = 60 * 1000;

const EMAIL_KINDS = new Set(["VERIFY", "UPDATE", "PASSWORD_RESET"]);

const fail = (code, message, status = 409) => {
  throw new ShopError(code, message, status);
};

const validUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const safeText = (value, fallback, maxLength) =>
  String(value ?? fallback)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, maxLength);

function parsePayload(value) {
  try {
    const parsed = JSON.parse(value);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function retryDelay(attempts) {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attempts, 7));
}

function safeHref(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    !/^\/[a-zA-Z0-9/_-]*$/.test(value)
  ) {
    return "/dashboard";
  }

  return value;
}

// ==================================================
// TOKEN HASHING
// ==================================================

export const tokenHash = (value) =>
  createHash("sha256").update(value).digest("hex");

// ==================================================
// VERIFICATION TOKEN
// ==================================================

export function verificationToken(id, env = process.env) {
  const key = env.EMAIL_TOKEN_KEY || env.VERIFICATION_ENCRYPTION_KEY;

  if (!/^[a-f0-9]{64}$/i.test(key || "")) {
    fail(
      "EMAIL_SETUP_REQUIRED",
      "Email verification is not configured yet. Please contact support.",
      503,
    );
  }

  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(`abaro-email-verification-v1:${id}`)
    .digest("hex");
}

export function verificationCode(id, env = process.env) {
  const digest = createHmac(
    "sha256",
    Buffer.from(verificationToken(id, env), "hex"),
  )
    .update("abarovia-email-display-code-v1")
    .digest();
  return String(digest.readUInt32BE(0) % 1000000).padStart(6, "0");
}

export function verificationCodeHash(id, code, env = process.env) {
  return createHmac("sha256", Buffer.from(verificationToken(id, env), "hex"))
    .update(`abarovia-email-code-hash-v1:${code}`)
    .digest("hex");
}

// ==================================================
// PASSWORD RESET TOKEN
// ==================================================

// Derived from the server key and the reset record's ID, so the raw token is
// never stored: the database keeps only its SHA-256 hash.
export function passwordResetToken(id, env = process.env) {
  const key = env.EMAIL_TOKEN_KEY || env.VERIFICATION_ENCRYPTION_KEY;

  if (!/^[a-f0-9]{64}$/i.test(key || "")) {
    fail(
      "EMAIL_SETUP_REQUIRED",
      "Password reset is not configured yet. Please contact support.",
      503,
    );
  }

  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(`abaro-password-reset-v1:${id}`)
    .digest("hex");
}

export async function issuePasswordReset(tx, user, env = process.env) {
  const now = new Date();

  const currentUser = await tx.orm.public.User.where({ id: user.id })
    .forNoKeyUpdate()
    .first();

  if (!currentUser?.isActive || !currentUser.email) return false;

  const last = await tx.orm.public.OtpCode.where({
    userId: currentUser.id,
    channel: "EMAIL",
    purpose: "PASSWORD_RESET",
  })
    .orderBy((code) => code.createdAt.desc())
    .first();

  if (
    last &&
    new Date(last.createdAt).getTime() >
      now.getTime() - PASSWORD_RESET_COOLDOWN_MS
  ) {
    return false;
  }

  const id = randomUUID();
  // Validate configuration before invalidating earlier links.
  const token = passwordResetToken(id, env);

  await tx.orm.public.OtpCode.where({
    userId: currentUser.id,
    channel: "EMAIL",
    purpose: "PASSWORD_RESET",
  })
    .where((code) => code.consumedAt.isNull())
    .updateAll({ consumedAt: now });

  await tx.orm.public.OtpCode.create({
    id,
    userId: currentUser.id,
    channel: "EMAIL",
    purpose: "PASSWORD_RESET",
    destination: currentUser.email,
    codeHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + PASSWORD_RESET_EXPIRY_MS),
    maxAttempts: 5,
  });

  await queueEmail(tx, {
    userId: currentUser.id,
    eventKey: `password-reset:${id}`,
    kind: "PASSWORD_RESET",
    payload: { resetId: id },
  });

  return true;
}

async function ensureEmailOtp(tx, record, env = process.env) {
  if (await tx.orm.public.OtpCode.where({ id: record.id }).first()) return;
  await tx.orm.public.OtpCode.create({
    id: record.id,
    userId: record.userId,
    channel: "EMAIL",
    purpose: "VERIFY_EMAIL",
    destination: record.email,
    codeHash: verificationCodeHash(
      record.id,
      verificationCode(record.id, env),
      env,
    ),
    expiresAt: record.expiresAt,
    maxAttempts: 5,
  });
}

// ==================================================
// TRUSTED WEBSITE ORIGIN
// ==================================================

export function emailOrigin(env = process.env) {
  const value = env.EMAIL_SITE_URL;

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Set EMAIL_SITE_URL to the website origin.");
  }

  const localHttp =
    env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname);

  if (
    (url.protocol !== "https:" && !localHttp) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "EMAIL_SITE_URL must be a trusted website origin using HTTPS.",
    );
  }

  return url.origin;
}

// ==================================================
// QUEUE EMAIL
// ==================================================

export async function queueEmail(tx, { userId, eventKey, kind, payload = {} }) {
  if (!userId || !eventKey) {
    fail(
      "INVALID_EMAIL_EVENT",
      "Email event is missing required information.",
      400,
    );
  }

  if (typeof eventKey !== "string" || eventKey.length > 200) {
    fail("INVALID_EMAIL_EVENT", "Invalid email event key.", 400);
  }

  if (!EMAIL_KINDS.has(kind)) {
    fail("INVALID_EMAIL_KIND", "Unsupported email type.", 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    fail("INVALID_EMAIL_PAYLOAD", "Invalid email payload.", 400);
  }

  if (testNotificationsEnabled()) {
    const recipient = await tx.orm.public.User.where({ id: userId })
      .select("email")
      .first();
    if (!recipient?.email?.toLowerCase().endsWith(".invalid")) return null;
  }

  const queued = await tx.orm.public.EmailOutbox.create({
    userId,
    eventKey,
    kind,
    payload: JSON.stringify({
      ...payload,
      ...(testNotificationsEnabled() ? { testDelivery: true } : {}),
    }),
    // Even an older hosted worker cannot pick up mail queued by these tests.
    ...(testNotificationsEnabled()
      ? { nextAttemptAt: new Date("2100-01-01T00:00:00Z") }
      : {}),
  });
  markEmailQueued();
  return queued;
}

// ==================================================
// ISSUE EMAIL VERIFICATION
// ==================================================

export async function issueVerification(tx, user) {
  const now = new Date();

  const currentUser = await tx.orm.public.User.where({ id: user.id })
    .forNoKeyUpdate()
    .first();

  if (!currentUser || !currentUser.isActive) {
    fail("ACCOUNT_UNAVAILABLE", "Account is unavailable.", 403);
  }

  if (currentUser.emailVerifiedAt) {
    return false;
  }

  const last = await tx.orm.public.EmailVerification.where({ userId: user.id })
    .orderBy((v) => v.createdAt.desc())
    .first();

  if (
    last &&
    new Date(last.createdAt).getTime() >
      now.getTime() - VERIFICATION_COOLDOWN_MS
  ) {
    return false;
  }

  const id = randomUUID();

  // Validate configuration before invalidating
  // previously issued tokens.
  const token = verificationToken(id);

  const unused = await tx.orm.public.EmailVerification.where({
    userId: user.id,
  })
    .where((v) => v.usedAt.isNull())
    .all();

  for (const record of unused) {
    await tx.orm.public.EmailVerification.where({ id: record.id }).update({
      usedAt: now,
    });
  }

  const oldCodes = await tx.orm.public.OtpCode.where({
    userId: currentUser.id,
    channel: "EMAIL",
    purpose: "VERIFY_EMAIL",
  })
    .where((code) => code.consumedAt.isNull())
    .all();
  for (const code of oldCodes)
    await tx.orm.public.OtpCode.where({ id: code.id }).update({
      consumedAt: now,
    });

  const record = await tx.orm.public.EmailVerification.create({
    id,
    userId: currentUser.id,
    email: currentUser.email,
    tokenHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + VERIFICATION_EXPIRY_MS),
  });
  await ensureEmailOtp(tx, record);

  await queueEmail(tx, {
    userId: currentUser.id,
    eventKey: `verify:${id}`,
    kind: "VERIFY",
    payload: {
      verificationId: id,
    },
  });

  return true;
}

// ==================================================
// EMAIL CONTENT
// ==================================================

export function emailContent(row, { origin, token, code } = {}) {
  const payload = parsePayload(row.payload);

  if (!payload) {
    throw new Error("Invalid email payload.");
  }

  if (row.kind === "VERIFY") {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new Error("Invalid verification token.");
    }

    if (!/^\d{6}$/.test(code || ""))
      throw new Error("Invalid verification code.");
    const verificationUrl = `${origin}/verify-email/#token=${token}`;

    return {
      subject: "Verify your ABAROVIA email",
      text: [
        "Welcome to ABAROVIA!",
        "",
        `Your verification code is: ${code}`,
        "",
        "Enter this code on the ABAROVIA email verification page. It expires in 30 minutes and can only be used once.",
        "",
        "If your email app displays the Verify email button, you can use it instead of entering the code.",
        "",
        "If you did not create an ABAROVIA account, you can safely ignore this email.",
        "",
        "ABAROVIA Team",
      ].join("\n"),
      html: `<div style="font-family:Arial,sans-serif;color:#183329;max-width:560px;margin:auto;padding:28px"><h1 style="color:#065f46">Verify your ABAROVIA email</h1><p>Enter this verification code on the website:</p><p style="font-size:34px;font-weight:bold;letter-spacing:8px;background:#ecfdf5;padding:18px;text-align:center">${code}</p><p>Or use this button to verify automatically:</p><p style="margin:28px 0"><a href="${verificationUrl}" style="background:#065f46;color:#fff;padding:15px 24px;text-decoration:none;border-radius:8px;display:inline-block;font-weight:bold">Verify email</a></p><p>The code and button expire in 30 minutes. After verification, sign in with your email and password.</p><p>If you did not create an ABAROVIA account, ignore this email.</p><p>ABAROVIA Team</p></div>`,
    };
  }

  if (row.kind === "PASSWORD_RESET") {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new Error("Invalid password reset token.");
    }

    if (!validUuid(payload.resetId)) {
      throw new Error("Invalid password reset record.");
    }

    // The fragment keeps the token out of server logs and Referer headers.
    const resetUrl = `${origin}/reset-password/#id=${payload.resetId}&token=${token}`;

    return {
      subject: "Reset your ABAROVIA password",
      text: [
        "We received a request to reset the password for your ABAROVIA account.",
        "",
        "Open this link to choose a new password:",
        resetUrl,
        "",
        "The link expires in 30 minutes and can only be used once. Resetting your password signs you out on every device.",
        "",
        "If you did not ask to reset your password, you can ignore this email. Your password will not change.",
        "",
        "ABAROVIA Team",
      ].join("\n"),
      html: `<div style="font-family:Arial,sans-serif;color:#183329;max-width:560px;margin:auto;padding:28px"><h1 style="color:#065f46">Reset your ABAROVIA password</h1><p>We received a request to reset the password for your ABAROVIA account.</p><p style="margin:28px 0"><a href="${resetUrl}" style="background:#065f46;color:#fff;padding:15px 24px;text-decoration:none;border-radius:8px;display:inline-block;font-weight:bold">Choose a new password</a></p><p>The link expires in 30 minutes and can only be used once. Resetting your password signs you out on every device.</p><p>If you did not ask to reset your password, ignore this email. Your password will not change.</p><p>ABAROVIA Team</p></div>`,
    };
  }

  if (row.kind !== "UPDATE") {
    throw new Error("Unsupported email type.");
  }

  const title = safeText(payload.title, "Account update", 200);

  const detail = safeText(
    payload.detail,
    "Open your account to see the details.",
    2500,
  );

  const href = safeHref(payload.href);
  const alert =
    payload.alert &&
    typeof payload.alert === "object" &&
    !Array.isArray(payload.alert)
      ? payload.alert
      : null;
  const category = safeText(alert?.category, "Account update", 60);
  const lines = alert
    ? [
        `Category: ${category}`,
        `Priority: ${safeText(alert.severity, "Information", 60)}`,
        "",
        safeText(alert.summary, detail, 2500),
        ...(alert.reference
          ? ["", `Reference: ${safeText(alert.reference, "", 250)}`]
          : []),
        ...(alert.status ? [`Status: ${safeText(alert.status, "", 150)}`] : []),
        ...(Number.isFinite(Date.parse(alert.occurredAt))
          ? [
              `Time (Africa/Lagos): ${new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "long" }).format(new Date(alert.occurredAt))}`,
            ]
          : []),
        "",
        `Next step: ${safeText(alert.action, "Open ABAROVIA to review this update.", 1000)}`,
        "",
        "Private messages, passwords, identity numbers and documents are not included in this email.",
      ]
    : [detail];
  const escape = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char],
    );

  return {
    subject: `ABAROVIA${alert ? " [" + category + "]" : ""}: ${title}`,
    text: [
      title,
      "",
      ...lines,
      "",
      `${origin}${href}`,
      "",
      "This is a service email about your ABAROVIA account.",
      "Never share your password or verification code.",
      "",
      "ABAROVIA Team",
    ].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;color:#183329;max-width:600px;margin:auto;padding:24px"><h1>${escape(title)}</h1>${lines.map((line) => (line ? "<p>" + escape(line) + "</p>" : "")).join("")}<p><a href="${escape(origin + href)}" style="display:inline-block;padding:12px 20px;background:#065f46;color:white;text-decoration:none;border-radius:6px">Open ABAROVIA</a></p><p>Never share your password or verification code.</p><p>ABAROVIA Team</p></div>`,
  };
}

// ==================================================
// RESEND PROVIDER
// ==================================================

function createResendProvider(env) {
  if (!env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is missing.");
  }

  return async (message, idempotencyKey) => {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(message),
    });

    if (!response.ok) {
      const error = new Error(
        `Email provider returned HTTP ${response.status}`,
      );

      error.status = response.status;

      throw error;
    }

    const result = await response.json();

    if (!result?.id) {
      throw new Error("Email provider did not accept the message.");
    }

    return {
      data: result,
    };
  };
}

// ==================================================
// OUTBOX PROCESSING
// ==================================================

export async function processEmails(
  db,
  { send, env = process.env, limit = 20, userId } = {},
) {
  if (
    !send &&
    (env.EMAIL_DELIVERY_ENABLED === "false" || !env.RESEND_API_KEY)
  ) {
    return {
      enabled: false,
      processed: 0,
    };
  }

  const origin = emailOrigin(env);

  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    fail(
      "INVALID_EMAIL_LIMIT",
      `Email batch limit must be between 1 and ${MAX_BATCH_SIZE}.`,
      400,
    );
  }

  if (!env.EMAIL_FROM || /[\r\n]/.test(env.EMAIL_FROM)) {
    throw new Error("Configure an authorised EMAIL_FROM sender.");
  }

  if (env.EMAIL_REPLY_TO && /[\r\n]/.test(env.EMAIL_REPLY_TO)) {
    throw new Error("EMAIL_REPLY_TO contains invalid characters.");
  }

  const provider = send || createResendProvider(env);

  validateEmailIdentities(env);
  const deliveryStart = env.EMAIL_DELIVERY_START_AT
    ? new Date(env.EMAIL_DELIVERY_START_AT)
    : null;
  if (deliveryStart && !Number.isFinite(deliveryStart.getTime())) {
    throw new Error("EMAIL_DELIVERY_START_AT must be a valid date and time.");
  }

  const now = new Date();

  let query = db.orm.public.EmailOutbox.where((e) => e.sentAt.isNull())
    .where((e) => e.failedAt.isNull())
    .where((e) =>
      send
        ? or(
            e.nextAttemptAt.lte(now),
            and(e.attempts.eq(0), e.payload.ilike('%"testDelivery":true%')),
          )
        : e.nextAttemptAt.lte(now),
    );

  if (userId) {
    query = query.where({
      userId,
    });
  }

  // Enabling a new sender must not unexpectedly release old development mail.
  if (deliveryStart)
    query = query.where((email) => email.createdAt.gte(deliveryStart));

  const rows = await query
    .orderBy((e) => e.createdAt.asc())
    .limit(limit)
    .all();

  let processed = 0;
  let sent = 0;
  let deferred = 0;
  let failed = 0;

  for (const candidate of rows) {
    await db.transaction(async (tx) => {
      // Lock the outbox row to prevent
      // simultaneous workers from processing it.
      const row = await tx.orm.public.EmailOutbox.where({ id: candidate.id })
        .forNoKeyUpdate()
        .first();

      if (
        !row ||
        row.sentAt ||
        row.failedAt ||
        (new Date(row.nextAttemptAt) > new Date() &&
          !(
            send &&
            row.attempts === 0 &&
            parsePayload(row.payload)?.testDelivery === true
          ))
      ) {
        return;
      }

      processed++;

      const payload = parsePayload(row.payload);
      // Test records can be delivered only through an explicitly injected sender.
      if (payload?.testDelivery === true && !send) {
        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          failedAt: new Date(),
        });
        failed++;
        return;
      }

      if (!payload) {
        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          failedAt: new Date(),
        });

        failed++;
        return;
      }

      const user = await tx.orm.public.User.where({ id: row.userId }).first();

      if (!user || !user.isActive || !user.email) {
        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          failedAt: new Date(),
        });

        failed++;
        return;
      }

      let token;
      let code;

      // ------------------------------------------
      // VERIFY EMAIL
      // ------------------------------------------

      if (row.kind === "VERIFY") {
        if (!validUuid(payload.verificationId)) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }

        const record = await tx.orm.public.EmailVerification.where({
          id: payload.verificationId,
        }).first();

        if (
          !record ||
          record.userId !== user.id ||
          record.usedAt ||
          new Date(record.expiresAt) <= new Date() ||
          user.email !== record.email ||
          user.emailVerifiedAt
        ) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }

        token = verificationToken(record.id, env);
        await ensureEmailOtp(tx, record, env);
        code = verificationCode(record.id, env);
      } else if (row.kind === "PASSWORD_RESET") {
        const record = validUuid(payload.resetId)
          ? await tx.orm.public.OtpCode.where({ id: payload.resetId }).first()
          : null;

        if (
          !record ||
          record.userId !== user.id ||
          record.purpose !== "PASSWORD_RESET" ||
          record.consumedAt ||
          new Date(record.expiresAt) <= new Date() ||
          record.destination !== user.email
        ) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }

        token = passwordResetToken(record.id, env);
      } else if (row.kind === "UPDATE") {
        if (!user.emailVerifiedAt) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }
      } else {
        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          failedAt: new Date(),
        });

        failed++;
        return;
      }

      // ------------------------------------------
      // ORDER-RELATED EMAILS
      // ------------------------------------------

      if (payload.orderId) {
        const order = await tx.orm.public.Order.where({
          id: payload.orderId,
        }).first();

        if (!order) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }

        // Do not automatically suppress all
        // notifications for cancelled orders.
        // Cancellation messages may still be valid.
        const isCancellationNotice = payload.allowCancelledOrder === true;

        if (order.status === "CANCELLED" && !isCancellationNotice) {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            failedAt: new Date(),
          });

          failed++;
          return;
        }

        const requiresPayment =
          payload.requiresPaidOrder !== false && !isCancellationNotice;

        if (requiresPayment && order.paymentStatus !== "PAID") {
          await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
            nextAttemptAt: new Date(Date.now() + 60000),
          });

          deferred++;
          return;
        }
      }

      // ------------------------------------------
      // BUILD EMAIL
      // ------------------------------------------

      let content;

      try {
        content = emailContent(row, {
          origin,
          token,
          code,
        });
      } catch {
        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          failedAt: new Date(),
        });

        failed++;
        return;
      }

      const message = {
        ...emailIdentity(row, env),
        to: [user.email],
        ...content,
      };

      // ------------------------------------------
      // SEND EMAIL
      // ------------------------------------------

      try {
        const result = await provider(message, row.id);

        if (result?.error || !result) {
          throw new Error("Email provider rejected message.");
        }

        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          sentAt: new Date(),
          attempts: row.attempts + 1,
          payload: "{}",
        });

        sent++;
      } catch (error) {
        const attempts = row.attempts + 1;

        const permanentFailure =
          error?.status === 400 ||
          error?.status === 401 ||
          error?.status === 403 ||
          error?.status === 422;

        const exhausted = attempts >= MAX_EMAIL_ATTEMPTS;

        await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
          attempts,
          nextAttemptAt: new Date(Date.now() + retryDelay(attempts)),
          failedAt: permanentFailure || exhausted ? new Date() : null,
        });

        if (permanentFailure || exhausted) {
          failed++;
        } else {
          deferred++;
        }
      }
    });
  }

  return {
    enabled: true,
    processed,
    sent,
    deferred,
    failed,
  };
}

// ==================================================
// AUDIT EMAIL NOTIFICATIONS
// ==================================================

export async function queueAuditEmail(
  tx,
  { action, entityId, details = {}, eventId },
) {
  let userId;
  let title;
  let href;

  // ----------------------------------------------
  // LISTING NOTIFICATIONS
  // ----------------------------------------------

  if (action.startsWith("LISTING_")) {
    const row = await tx.orm.public.Product.where({
      id: entityId,
    }).first();

    userId = row?.sellerId;

    href = `/sell/listings/${entityId}`;

    title = {
      LISTING_SUBMIT: "Listing submitted for approval",
      LISTING_APPROVE: "Listing approved and published",
      LISTING_RETURN: "Listing needs changes",
      LISTING_SUSPEND: "Listing suspended",
      LISTING_RESTORE: "Listing restored to draft",
    }[action];
  }

  // ----------------------------------------------
  // LOGISTICS NOTIFICATIONS
  // ----------------------------------------------
  else if (action.startsWith("LOGISTICS_APPLICATION_")) {
    const row = await tx.orm.public.LogisticsApplication.where({
      id: entityId,
    })
      .include("provider")
      .first();

    userId = row?.provider?.userId;

    href = "/logistics/register";

    title = {
      LOGISTICS_APPLICATION_SUBMIT: "Logistics application submitted",
      LOGISTICS_APPLICATION_APPROVE: "Logistics application approved",
      LOGISTICS_APPLICATION_RETURN: "Logistics application needs changes",
      LOGISTICS_APPLICATION_CANCEL: "Logistics application cancelled",
    }[action];
  }

  // ----------------------------------------------
  // SELLER VERIFICATION NOTIFICATIONS
  // ----------------------------------------------
  else if (
    [
      "VERIFICATION_SUBMIT",
      "VERIFICATION_APPROVE",
      "VERIFICATION_RETURN",
    ].includes(action)
  ) {
    const row = await tx.orm.public.SellerVerificationSubmission.where({
      id: entityId,
    })
      .include("profile")
      .first();

    userId = row?.profile?.sellerId;

    href = "/profile";

    title = {
      VERIFICATION_SUBMIT: "Seller verification submitted",
      VERIFICATION_APPROVE: "Seller verification approved",
      VERIFICATION_RETURN: "Seller verification needs changes",
    }[action];
  }

  // ----------------------------------------------
  // QUEUE NOTIFICATION
  // ----------------------------------------------

  if (userId && title && eventId) {
    await queueEmail(tx, {
      userId,
      eventKey: `audit:${eventId}`,
      kind: "UPDATE",
      payload: {
        title,
        href,
        detail: details?.note || "Sign in to see the status and next steps.",
      },
    });
  }
}
