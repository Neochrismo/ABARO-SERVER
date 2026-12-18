import { normalizePhoneInput } from "../lib/phone-number.js";
import { verifyEmailChallenge } from "../lib/email-verification.js";
import {
  BOT_ACTIONS,
  botCheckOptions,
  verifyFormBot,
  verifyLoginBot,
} from "../lib/login-bot-check.js";
import { completePasswordReset } from "../lib/password-reset.js";
import {
  findSession,
  requireOrigin,
  requireSession,
  isUniqueError,
} from "../middleware/session.js";

import {
  issuePasswordReset,
  issueVerification,
  queueEmail,
} from "../lib/email.js";
import { ShopError } from "../lib/shop-settings.js";

import { hashPassword, verifyPassword } from "../lib/passwords.js";

import { Router } from "express";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";

import { rateLimit } from "express-rate-limit";

// ==================================================
// VALIDATION
// ==================================================

const email = z.string().trim().toLowerCase().email().max(254);

const password = z.string().min(12, "Use at least 12 characters.").max(128);

const registerInput = z
  .object({
    name: z.string().trim().min(2).max(100),

    email,

    password,

    phone: z.preprocess(
      normalizePhoneInput,
      z
        .string()
        .regex(
          /^\+[1-9][0-9]{7,14}$/,
          "Include the country code, for example +2348012345678.",
        )
        .optional(),
    ),

    termsAgreed: z.literal(true),

    accountType: z.enum(["BUYER", "SELLER", "LOGISTICS"]).default("BUYER"),

    humanConfirmed: z.boolean().optional(),
    botToken: z.string().max(2048).optional(),
  })
  .strict();

const loginInput = z
  .object({
    email,
    password: z.string().min(1).max(128),
    rememberMe: z.boolean().default(false),
    humanConfirmed: z.boolean().optional(),
    botToken: z.string().max(2048).optional(),
  })
  .strict();

const botFields = {
  humanConfirmed: z.boolean().optional(),
  botToken: z.string().max(2048).optional(),
};

const resendInput = z.object({ email, ...botFields }).strict();

const resetRequestInput = z.object({ email, ...botFields }).strict();

const resetConfirmInput = z
  .object({
    id: z.string().uuid(),
    token: z.string().regex(/^[a-f0-9]{64}$/i),
    password,
  })
  .strict();

const changePasswordInput = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: password,
  })
  .strict();

const verificationInput = z.union([
  z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i) }).strict(),
  z
    .object({
      email,
      code: z
        .string()
        .regex(/^\d{6}$/, "Enter the six-digit verification code."),
    })
    .strict(),
]);

// ==================================================
// HELPERS
// ==================================================

const hash = (value) => createHash("sha256").update(value).digest("hex");

// Keep synchronized with middleware/session.js.
const cookieName = "nostra_session";

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api",
});

const fail = (res, status, code, message) =>
  res.status(status).json({
    error: { code, message },
  });

const publicUser = (user) => ({
  primaryWorkspace: user.primaryWorkspace,
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  emailVerifiedAt: user.emailVerifiedAt,
  phoneVerifiedAt: user.phoneVerifiedAt,
  roles: (user.roles || []).map((entry) => entry.role),
});

// ==================================================
// RATE LIMITERS
// ==================================================

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) =>
    fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many attempts. Please try again later.",
    ),
});

const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,

  keyGenerator: (req) =>
    hash(
      String(req.body?.email || "")
        .trim()
        .toLowerCase()
        .slice(0, 254),
    ),

  handler: (_req, res) =>
    fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many attempts for this account. Please try again later.",
    ),
});

// ==================================================
// AUTH ROUTER
// ==================================================

export function authRouter({ db, origins }) {
  const router = Router();

  router.use(requireOrigin(origins));
  router.get("/login-options", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ data: botCheckOptions() });
  });

  // ----------------------------------------------
  // EMAIL SERVICE STATUS
  // ----------------------------------------------

  router.get("/email-status", (_req, res) => {
    res.json({
      data: {
        configured: Boolean(
          process.env.EMAIL_DELIVERY_ENABLED !== "false" &&
          process.env.RESEND_API_KEY &&
          process.env.EMAIL_FROM &&
          process.env.EMAIL_SITE_URL &&
          (process.env.EMAIL_TOKEN_KEY ||
            process.env.VERIFICATION_ENCRYPTION_KEY),
        ),
      },
    });
  });

  // ----------------------------------------------
  // HTTPS ENFORCEMENT
  // ----------------------------------------------

  router.use((req, res, next) => {
    if (process.env.NODE_ENV === "production" && !req.secure) {
      return fail(
        res,
        400,
        "HTTPS_REQUIRED",
        "Use the secure HTTPS website to sign in.",
      );
    }

    next();
  });

  // ----------------------------------------------
  // DUMMY PASSWORD HASH
  // ----------------------------------------------

  let dummyHash;

  const dummy = () => {
    if (!dummyHash) {
      dummyHash = hashPassword(randomBytes(32).toString("hex")).catch(
        (error) => {
          dummyHash = undefined;
          throw error;
        },
      );
    }

    return dummyHash;
  };

  // ----------------------------------------------
  // REVOKE CURRENT SESSION
  // ----------------------------------------------

  const revokeCurrent = async (req) => {
    const current = await findSession(db, req);

    if (!current) return;

    await db.orm.public.RefreshToken.where({
      id: current.id,
    }).update({
      revokedAt: new Date(),
    });
  };

  // ----------------------------------------------
  // START SESSION
  // ----------------------------------------------

  const startSession = async (req, res, user, rememberMe) => {
    const token = randomBytes(32).toString("hex");

    const duration = (rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000;

    await db.transaction(async (tx) => {
      const old = req.cookies?.[cookieName];

      if (typeof old === "string" && /^[a-f0-9]{64}$/.test(old)) {
        const session = await tx.orm.public.RefreshToken.where({
          tokenHash: hash(old),
        }).first();

        if (session) {
          await tx.orm.public.RefreshToken.where({
            id: session.id,
          }).update({
            revokedAt: new Date(),
          });
        }
      }

      await tx.orm.public.RefreshToken.create({
        userId: user.id,
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + duration),
        userAgent: (req.get("user-agent") || "").slice(0, 512) || null,
      });
    });

    res.cookie(cookieName, token, {
      ...cookieOptions(),
      ...(rememberMe ? { maxAge: duration } : {}),
    });
  };

  // ----------------------------------------------
  // REGISTER
  // ----------------------------------------------

  router.post("/register", limiter, async (req, res) => {
    const input = registerInput.parse(req.body);
    await verifyFormBot(input, BOT_ACTIONS.register);

    const passwordHash = await hashPassword(input.password);

    let user;

    try {
      user = await db.transaction(async (tx) => {
        const created = await tx.orm.public.User.create({
          name: input.name,
          email: input.email,
          phone: input.phone ?? null,
          primaryWorkspace: input.accountType,
          passwordHash,
        });

        // Buyer role is immediately available.
        // Seller and logistics roles are
        // managed through their onboarding.
        if (input.accountType === "BUYER") {
          await tx.orm.public.UserRole.create({
            userId: created.id,
            role: "BUYER",
          });
        }

        await issueVerification(tx, created);

        return tx.orm.public.User.where({
          id: created.id,
        })
          .include("roles")
          .first();
      });
    } catch (error) {
      if (isUniqueError(error)) {
        return fail(
          res,
          409,
          "ACCOUNT_EXISTS",
          "An account with those contact details already exists.",
        );
      }

      throw error;
    }

    // No automatic login after registration.
    res.status(201).json({
      data: {
        user: publicUser(user),
        verificationRequired: true,
      },
    });
  });

  // ----------------------------------------------
  // LOGIN
  // ----------------------------------------------

  router.post("/login", limiter, accountLimiter, async (req, res) => {
    const input = loginInput.parse(req.body);
    await verifyLoginBot(input);

    const user = await db.orm.public.User.where({
      email: input.email,
    })
      .include("roles")
      .first();

    const storedHash = user?.passwordHash ?? (await dummy());

    const valid = await verifyPassword(storedHash, input.password);

    if (!valid || !user?.isActive) {
      return fail(
        res,
        401,
        "INVALID_CREDENTIALS",
        "Email or password is incorrect.",
      );
    }

    if (!user.emailVerifiedAt) {
      return fail(
        res,
        403,
        "EMAIL_NOT_VERIFIED",
        "Verify your email before signing in. Request another verification email if needed.",
      );
    }

    await startSession(req, res, user, input.rememberMe);

    res.json({
      data: {
        user: publicUser(user),
      },
    });
  });

  // ----------------------------------------------
  // CURRENT USER
  // ----------------------------------------------

  router.get("/me", async (req, res) => {
    const session = await findSession(db, req);

    if (!session?.user?.isActive || !session.user.emailVerifiedAt) {
      res.clearCookie(cookieName, cookieOptions());

      return fail(res, 401, "UNAUTHENTICATED", "Please sign in.");
    }

    res.json({
      data: {
        user: publicUser(session.user),
      },
    });
  });

  // ----------------------------------------------
  // ENABLE BUYER ROLE
  // ----------------------------------------------

  router.post("/enable-buying", requireSession(db), async (req, res) => {
    z.object({}).strict().parse(req.body);

    await db.transaction(async (tx) => {
      await tx.orm.public.User.where({
        id: req.account.id,
      })
        .forNoKeyUpdate()
        .first();

      const existing = await tx.orm.public.UserRole.where({
        userId: req.account.id,
        role: "BUYER",
      }).first();

      if (!existing) {
        await tx.orm.public.UserRole.create({
          userId: req.account.id,
          role: "BUYER",
        });
      }
    });

    const user = await db.orm.public.User.where({
      id: req.account.id,
    })
      .include("roles")
      .first();

    res.json({
      data: {
        user: publicUser(user),
      },
    });
  });

  // ----------------------------------------------
  // LOGOUT
  // ----------------------------------------------

  router.post("/logout", async (req, res) => {
    await revokeCurrent(req);

    res.clearCookie(cookieName, cookieOptions());

    res.status(204).end();
  });

  // ----------------------------------------------
  // RESEND VERIFICATION
  // ----------------------------------------------

  router.post("/resend-verification", limiter, async (req, res) => {
    const input = resendInput.parse(req.body);
    await verifyFormBot(input, BOT_ACTIONS.resendVerification);

    await db.transaction(async (tx) => {
      const user = await tx.orm.public.User.where({
        email: input.email,
      }).first();

      if (user?.isActive && !user.emailVerifiedAt) {
        await issueVerification(tx, user);
      }
    });

    // Do not disclose whether an account exists.
    res.json({
      data: {
        message:
          "If this address has an unverified account, a verification email has been queued. Check your inbox and spam folder.",
      },
    });
  });

  // ----------------------------------------------
  // VERIFY EMAIL
  // ----------------------------------------------

  router.post("/verify-email", limiter, async (req, res) => {
    const input = verificationInput.parse(req.body);
    const result = await verifyEmailChallenge(db, input);
    if (!result.ok)
      return fail(
        res,
        result.code === "CODE_ATTEMPTS_EXCEEDED" ? 429 : 400,
        result.code,
        result.message,
      );
    res.json({
      data: {
        message: "Email verified. You can now sign in.",
        email: result.email,
      },
    });
  });

  // ----------------------------------------------
  // REQUEST PASSWORD RESET
  // ----------------------------------------------

  router.post("/password-reset/request", limiter, async (req, res) => {
    const input = resetRequestInput.parse(req.body);
    await verifyFormBot(input, BOT_ACTIONS.passwordReset);

    await db.transaction(async (tx) => {
      const user = await tx.orm.public.User.where({
        email: input.email,
      }).first();

      if (user?.isActive) {
        await issuePasswordReset(tx, user);
      }
    });

    // Do not disclose whether an account exists.
    res.json({
      data: {
        message:
          "If an account uses this address, a password reset link has been sent. Check your inbox and spam folder.",
      },
    });
  });

  // ----------------------------------------------
  // CONFIRM PASSWORD RESET
  // ----------------------------------------------

  router.post("/password-reset/confirm", limiter, async (req, res) => {
    const input = resetConfirmInput.parse(req.body);
    const passwordHash = await hashPassword(input.password);

    const result = await completePasswordReset(db, {
      id: input.id,
      token: input.token,
      passwordHash,
    });

    if (!result.ok) return fail(res, 400, result.code, result.message);

    // Every session was revoked, including any on this browser.
    res.clearCookie(cookieName, cookieOptions());

    res.json({
      data: {
        message: "Password changed. Sign in with your new password.",
        email: result.email,
      },
    });
  });

  // ----------------------------------------------
  // CHANGE PASSWORD (SIGNED IN)
  // ----------------------------------------------

  router.post(
    "/change-password",
    limiter,
    requireSession(db),
    async (req, res) => {
      const input = changePasswordInput.parse(req.body);

      const valid = await verifyPassword(
        req.account.passwordHash,
        input.currentPassword,
      );

      if (!valid) {
        return fail(
          res,
          401,
          "INVALID_CREDENTIALS",
          "Your current password is incorrect.",
        );
      }

      const passwordHash = await hashPassword(input.newPassword);
      const current = await findSession(db, req);

      await db.transaction(async (tx) => {
        const now = new Date();

        const user = await tx.orm.public.User.where({ id: req.account.id })
          .forNoKeyUpdate()
          .first();

        // Another request changed the password after it was checked.
        if (user.passwordHash !== req.account.passwordHash) {
          throw new ShopError(
            "PASSWORD_CHANGED",
            "Your password was just changed. Sign in again.",
            409,
          );
        }

        await tx.orm.public.User.where({ id: user.id }).update({
          passwordHash,
        });

        // Sign out every other device; keep this session.
        await tx.orm.public.RefreshToken.where({ userId: user.id })
          .where((session) => session.revokedAt.isNull())
          .where((session) => session.id.neq(current.id))
          .updateAll({ revokedAt: now });

        await tx.orm.public.OtpCode.where({
          userId: user.id,
          purpose: "PASSWORD_RESET",
        })
          .where((code) => code.consumedAt.isNull())
          .updateAll({ consumedAt: now });

        await tx.orm.public.AuditLog.create({
          actorId: user.id,
          action: "PASSWORD_CHANGE",
          entityType: "User",
          entityId: user.id,
          details: JSON.stringify({}),
        });

        await queueEmail(tx, {
          userId: user.id,
          eventKey: `password-changed:${current.id}:${now.getTime()}`,
          kind: "UPDATE",
          payload: {
            title: "Your ABAROVIA password was changed",
            href: "/login",
            detail:
              "Your password was changed and your other devices were signed out. If you did not do this, reset your password straight away and contact customer support.",
          },
        });
      });

      res.json({
        data: {
          message: "Password changed. Your other devices were signed out.",
        },
      });
    },
  );

  return router;
}
