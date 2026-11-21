
import {
  findSession,
  requireOrigin,
  requireSession,
  isUniqueError,
} from "../middleware/session.js";

import {
  issueVerification,
  tokenHash,
  queueEmail,
} from "../lib/email.js";

import {
  hashPassword,
  verifyPassword,
} from "../lib/passwords.js";

import { Router } from "express";
import { z } from "zod";
import {
  randomBytes,
  createHash,
} from "node:crypto";

import { rateLimit } from "express-rate-limit";

// ==================================================
// VALIDATION
// ==================================================

const email = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254);

const password = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(128);

const registerInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(100),

    email,

    password,

    phone: z
      .string()
      .regex(
        /^\+[1-9][0-9]{7,14}$/,
        "Use international format, for example +2348012345678."
      )
      .optional(),

    termsAgreed: z.literal(true),

    accountType: z
      .enum([
        "BUYER",
        "SELLER",
        "LOGISTICS",
      ])
      .default("BUYER"),
  })
  .strict();

const loginInput = z
  .object({
    email,
    password: z.string().min(1).max(128),
    rememberMe: z.boolean().default(false),
  })
  .strict();

const resendInput = z
  .object({ email })
  .strict();

const verificationInput = z
  .object({
    token: z
      .string()
      .regex(/^[a-f0-9]{64}$/i),
  })
  .strict();

// ==================================================
// HELPERS
// ==================================================

const hash = (value) =>
  createHash("sha256")
    .update(value)
    .digest("hex");

// Keep synchronized with middleware/session.js.
const cookieName = "nostra_session";

const cookieOptions = () => ({
  httpOnly: true,
  secure:
    process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api",
});

const fail = (
  res,
  status,
  code,
  message
) =>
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
  roles: (user.roles || []).map(
    (entry) => entry.role
  ),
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
      "Too many attempts. Please try again later."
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
        .slice(0, 254)
    ),

  handler: (_req, res) =>
    fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many attempts for this account. Please try again later."
    ),
});

// ==================================================
// AUTH ROUTER
// ==================================================

export function authRouter({
  db,
  origins,
}) {
  const router = Router();

  router.use(
    requireOrigin(origins)
  );

  // ----------------------------------------------
  // EMAIL SERVICE STATUS
  // ----------------------------------------------

  router.get(
    "/email-status",
    (_req, res) => {
      res.json({
        data: {
          configured: Boolean(
            process.env.EMAIL_DELIVERY_ENABLED !== "false" &&
            process.env.RESEND_API_KEY &&
            process.env.EMAIL_FROM &&
            process.env.EMAIL_SITE_URL &&
            (
              process.env.EMAIL_TOKEN_KEY ||
              process.env.VERIFICATION_ENCRYPTION_KEY
            )
          ),
        },
      });
    }
  );

  // ----------------------------------------------
  // HTTPS ENFORCEMENT
  // ----------------------------------------------

  router.use((req, res, next) => {
    if (
      process.env.NODE_ENV === "production" &&
      !req.secure
    ) {
      return fail(
        res,
        400,
        "HTTPS_REQUIRED",
        "Use the secure HTTPS website to sign in."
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
      dummyHash = hashPassword(
        randomBytes(32).toString("hex")
      ).catch((error) => {
        dummyHash = undefined;
        throw error;
      });
    }

    return dummyHash;
  };

  // ----------------------------------------------
  // REVOKE CURRENT SESSION
  // ----------------------------------------------

  const revokeCurrent = async (req) => {
    const current =
      await findSession(db, req);

    if (!current) return;

    await db.orm.public.RefreshToken
      .where({
        id: current.id,
      })
      .update({
        revokedAt: new Date(),
      });
  };

  // ----------------------------------------------
  // START SESSION
  // ----------------------------------------------

  const startSession = async (
    req,
    res,
    user,
    rememberMe
  ) => {
    const token = randomBytes(32).toString("hex");

    const duration =
      (rememberMe ? 30 * 24 : 12) *
      60 *
      60 *
      1000;

    await db.transaction(async (tx) => {
      const old =
        req.cookies?.[cookieName];

      if (
        typeof old === "string" &&
        /^[a-f0-9]{64}$/.test(old)
      ) {
        const session =
          await tx.orm.public.RefreshToken
            .where({
              tokenHash: hash(old),
            })
            .first();

        if (session) {
          await tx.orm.public.RefreshToken
            .where({
              id: session.id,
            })
            .update({
              revokedAt: new Date(),
            });
        }
      }

      await tx.orm.public.RefreshToken.create({
        userId: user.id,
        tokenHash: hash(token),
        expiresAt: new Date(
          Date.now() + duration
        ),
        userAgent:
          (
            req.get("user-agent") || ""
          ).slice(0, 512) || null,
      });
    });

    res.cookie(
      cookieName,
      token,
      {
        ...cookieOptions(),
        ...(rememberMe
          ? { maxAge: duration }
          : {}),
      }
    );
  };

  // ----------------------------------------------
  // REGISTER
  // ----------------------------------------------

  router.post(
    "/register",
    limiter,
    async (req, res) => {
      const input =
        registerInput.parse(req.body);

      const passwordHash =
        await hashPassword(
          input.password
        );

      let user;

      try {
        user = await db.transaction(
          async (tx) => {
            const created =
              await tx.orm.public.User.create({
                name: input.name,
                email: input.email,
                phone:
                  input.phone ?? null,
                primaryWorkspace:
                  input.accountType,
                passwordHash,
              });

            // Buyer role is immediately available.
            // Seller and logistics roles are
            // managed through their onboarding.
            if (
              input.accountType === "BUYER"
            ) {
              await tx.orm.public.UserRole.create({
                userId: created.id,
                role: "BUYER",
              });
            }

            await issueVerification(
              tx,
              created
            );

            return tx.orm.public.User
              .where({
                id: created.id,
              })
              .include("roles")
              .first();
          }
        );
      } catch (error) {
        if (
          isUniqueError(error)
        ) {
          return fail(
            res,
            409,
            "ACCOUNT_EXISTS",
            "An account with those contact details already exists."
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
    }
  );

  // ----------------------------------------------
  // LOGIN
  // ----------------------------------------------

  router.post(
    "/login",
    limiter,
    accountLimiter,
    async (req, res) => {
      const input =
        loginInput.parse(req.body);

      const user =
        await db.orm.public.User
          .where({
            email: input.email,
          })
          .include("roles")
          .first();

      const storedHash =
        user?.passwordHash ??
        await dummy();

      const valid =
        await verifyPassword(
          storedHash,
          input.password
        );

      if (
        !valid ||
        !user?.isActive
      ) {
        return fail(
          res,
          401,
          "INVALID_CREDENTIALS",
          "Email or password is incorrect."
        );
      }

      if (
        !user.emailVerifiedAt
      ) {
        return fail(
          res,
          403,
          "EMAIL_NOT_VERIFIED",
          "Verify your email before signing in. Request another verification email if needed."
        );
      }

      await startSession(
        req,
        res,
        user,
        input.rememberMe
      );

      res.json({
        data: {
          user: publicUser(user),
        },
      });
    }
  );

  // ----------------------------------------------
  // CURRENT USER
  // ----------------------------------------------

  router.get(
    "/me",
    async (req, res) => {
      const session =
        await findSession(
          db,
          req
        );

      if (
        !session?.user?.isActive ||
        !session.user.emailVerifiedAt
      ) {
        res.clearCookie(
          cookieName,
          cookieOptions()
        );

        return fail(
          res,
          401,
          "UNAUTHENTICATED",
          "Please sign in."
        );
      }

      res.json({
        data: {
          user: publicUser(
            session.user
          ),
        },
      });
    }
  );

  // ----------------------------------------------
  // ENABLE BUYER ROLE
  // ----------------------------------------------

  router.post(
    "/enable-buying",
    requireSession(db),
    async (req, res) => {
      z.object({})
        .strict()
        .parse(req.body);

      await db.transaction(
        async (tx) => {
          await tx.orm.public.User
            .where({
              id: req.account.id,
            })
            .forNoKeyUpdate()
            .first();

          const existing =
            await tx.orm.public.UserRole
              .where({
                userId:
                  req.account.id,
                role: "BUYER",
              })
              .first();

          if (!existing) {
            await tx.orm.public.UserRole.create({
              userId:
                req.account.id,
              role: "BUYER",
            });
          }
        }
      );

      const user =
        await db.orm.public.User
          .where({
            id: req.account.id,
          })
          .include("roles")
          .first();

      res.json({
        data: {
          user: publicUser(user),
        },
      });
    }
  );

  // ----------------------------------------------
  // LOGOUT
  // ----------------------------------------------

  router.post(
    "/logout",
    async (req, res) => {
      await revokeCurrent(req);

      res.clearCookie(
        cookieName,
        cookieOptions()
      );

      res.status(204).end();
    }
  );

  // ----------------------------------------------
  // RESEND VERIFICATION
  // ----------------------------------------------

  router.post(
    "/resend-verification",
    limiter,
    async (req, res) => {
      const input =
        resendInput.parse(req.body);

      await db.transaction(
        async (tx) => {
          const user =
            await tx.orm.public.User
              .where({
                email: input.email,
              })
              .first();

          if (
            user?.isActive &&
            !user.emailVerifiedAt
          ) {
            await issueVerification(
              tx,
              user
            );
          }
        }
      );

      // Do not disclose whether an account exists.
      res.json({
        data: {
          message:
            "If this address has an unverified account, a verification email has been queued. Check your inbox and spam folder.",
        },
      });
    }
  );

  // ----------------------------------------------
  // VERIFY EMAIL
  // ----------------------------------------------

  router.post(
    "/verify-email",
    limiter,
    async (req, res) => {
      const { token } =
        verificationInput.parse(
          req.body
        );

      const verified =
        await db.transaction(
          async (tx) => {
            const initial =
              await tx.orm.public.EmailVerification
                .where({
                  tokenHash:
                    tokenHash(token.toLowerCase()),
                })
                .first();

            if (!initial) {
              return false;
            }

            // Lock user first, matching the lock
            // order in issueVerification().
            const user =
              await tx.orm.public.User
                .where({
                  id: initial.userId,
                })
                .forNoKeyUpdate()
                .first();

            if (
              !user ||
              !user.isActive ||
              user.emailVerifiedAt
            ) {
              return false;
            }

            const row =
              await tx.orm.public.EmailVerification
                .where({
                  id: initial.id,
                })
                .forNoKeyUpdate()
                .first();

            if (
              !row ||
              row.usedAt ||
              new Date(
                row.expiresAt
              ) <= new Date() ||
              user.email !== row.email ||
              row.userId !== user.id
            ) {
              return false;
            }

            const now =
              new Date();

            await tx.orm.public.EmailVerification
              .where({
                id: row.id,
              })
              .update({
                usedAt: now,
              });

            await tx.orm.public.User
              .where({
                id: user.id,
              })
              .update({
                emailVerifiedAt: now,
              });

            await queueEmail(
              tx,
              {
                userId: user.id,
                eventKey:
                  `verified:${row.id}`,
                kind: "UPDATE",
                payload: {
                  title:
                    "Email verified — welcome to ABARO",
                  href:
                    "/dashboard",
                  detail:
                    "Your email address is verified. You can now sign in. Seller and logistics access still require their separate reviews.",
                },
              }
            );

            return true;
          }
        );

      if (!verified) {
        return fail(
          res,
          400,
          "INVALID_VERIFICATION",
          "This verification link is invalid, expired or already used. Request a new link."
        );
      }

      res.json({
        data: {
          message:
            "Email verified. You can now sign in.",
        },
      });
    }
  );

  return router;
}
