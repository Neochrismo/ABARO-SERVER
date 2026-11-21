
import { createHash } from "node:crypto";

// ==================================================
// SESSION CONFIGURATION
// ==================================================

// Must match the cookie name in routes/auth.js.
export const SESSION_COOKIE_NAME = "nostra_session";

const SESSION_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

const sessionError = (
  res,
  status,
  code,
  message
) =>
  res.status(status).json({
    error: {
      code,
      message,
    },
  });

// ==================================================
// FIND AUTHENTICATED SESSION
// ==================================================

export async function findSession(
  db,
  req,
  { sellerProfile = false } = {}
) {
  const token =
    req.cookies?.[SESSION_COOKIE_NAME];

  if (
    typeof token !== "string" ||
    !SESSION_TOKEN_PATTERN.test(token)
  ) {
    return null;
  }

  const tokenHash = createHash("sha256")
    .update(token)
    .digest("hex");

  let userQuery = (user) =>
    user.include("roles");

  if (sellerProfile) {
    userQuery = (user) =>
      user
        .include("roles")
        .include("sellerProfile");
  }

  const session =
    await db.orm.public.RefreshToken
      .where({ tokenHash })
      .where((s) =>
        s.revokedAt.isNull()
      )
      .where((s) =>
        s.expiresAt.gt(new Date())
      )
      .include("user", userQuery)
      .first();

  return session ?? null;
}

// ==================================================
// REQUIRE AUTHENTICATED SESSION
// ==================================================

export function requireSession(
  db,
  options = {}
) {
  return async (
    req,
    res,
    next
  ) => {
    try {
      const session =
        await findSession(
          db,
          req,
          options
        );

      if (
        !session ||
        !session.user ||
        !session.user.isActive
      ) {
        return sessionError(
          res,
          401,
          "UNAUTHENTICATED",
          "Please sign in."
        );
      }

      if (
        !session.user.emailVerifiedAt
      ) {
        return sessionError(
          res,
          403,
          "EMAIL_NOT_VERIFIED",
          "Verify your email before using your account."
        );
      }

      // Only attach the authenticated user
      // returned by the database.
      req.account = session.user;

      next();
    } catch (error) {
      next(error);
    }
  };
}

// ==================================================
// REQUIRE TRUSTED REQUEST ORIGIN
// ==================================================

export function requireOrigin(
  origins
) {
  // Normalize configured trusted origins.
  const allowedOrigins = new Set(
    (Array.isArray(origins) ? origins : [])
      .filter(
        (origin) =>
          typeof origin === "string"
      )
      .map(
        (origin) =>
          origin.trim()
      )
      .filter(Boolean)
  );

  return (
    req,
    res,
    next
  ) => {
    res.set(
      "Cache-Control",
      "no-store"
    );

    const safeMethod = [
      "GET",
      "HEAD",
      "OPTIONS",
    ].includes(req.method);

    if (safeMethod) {
      return next();
    }

    const origin =
      req.get("origin");

    if (
      !origin ||
      !allowedOrigins.has(origin)
    ) {
      return sessionError(
        res,
        403,
        "ORIGIN_NOT_ALLOWED",
        "Request origin is not allowed."
      );
    }

    next();
  };
}

// ==================================================
// DATABASE UNIQUE CONSTRAINT DETECTION
// ==================================================

export function isUniqueError(
  error
) {
  const visited = new Set();

  for (
    let current = error, depth = 0;
    current &&
    typeof current === "object" &&
    depth < 8;
    current = current.cause, depth++
  ) {
    if (visited.has(current)) {
      break;
    }

    visited.add(current);

    if (
      current.sqlState === "23505" ||
      current.code === "23505"
    ) {
      return true;
    }
  }

  return false;
}
