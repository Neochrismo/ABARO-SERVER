import { isAbsolute, resolve, sep } from "node:path";

import { storageConfiguration } from "./object-storage.js";

// =====================================================
// PUBLIC HTTPS ORIGIN VALIDATION
// =====================================================

export function publicHttpsOrigin(value) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();

    if (url.protocol !== "https:") return false;

    if (url.username || url.password) return false;

    if (url.search || url.hash) return false;

    if (url.pathname !== "/") return false;

    if (host.includes("*")) return false;

    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".invalid")
    ) {
      return false;
    }

    if (/^\d+(?:\.\d+){3}$/.test(host)) {
      return false;
    }

    if (host.startsWith("[")) {
      return false;
    }

    return Boolean(host);
  } catch {
    return false;
  }
}

// =====================================================
// POSTGRESQL CONNECTION VALIDATION
// =====================================================

function validDatabaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      Boolean(url.hostname) &&
      Boolean(url.pathname.slice(1))
    );
  } catch {
    return false;
  }
}

// =====================================================
// PRODUCTION DEPLOYMENT VALIDATION
// =====================================================

export function validateDeployment(env = process.env) {
  if (env.NODE_ENV !== "production") {
    return;
  }

  const errors = [];

  // -----------------------------------------------
  // FRONTEND ORIGINS
  // -----------------------------------------------

  const origins = (env.FRONTEND_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (
    !origins.length ||
    origins.some(
      (origin) =>
        !publicHttpsOrigin(origin) || origin !== new URL(origin).origin,
    )
  ) {
    errors.push(
      "FRONTEND_ORIGINS must contain exact public HTTPS origins without trailing slashes.",
    );
  }

  // -----------------------------------------------
  // EMAIL CONFIGURATION
  // -----------------------------------------------

  if (env.RESEND_API_KEY) {
    let emailSiteValid = false;

    try {
      const mailSite = new URL(env.EMAIL_SITE_URL);

      emailSiteValid =
        publicHttpsOrigin(env.EMAIL_SITE_URL) &&
        origins.includes(mailSite.origin);
    } catch {
      emailSiteValid = false;
    }

    if (!emailSiteValid) {
      errors.push(
        "EMAIL_SITE_URL must match a configured HTTPS frontend origin.",
      );
    }

    if (!env.EMAIL_FROM || /[\r\n]/.test(env.EMAIL_FROM)) {
      errors.push("EMAIL_FROM must be an authorised Resend sender.");
    }
  }

  // -----------------------------------------------
  // DATABASE CONFIGURATION
  // -----------------------------------------------

  if (!validDatabaseUrl(env.DATABASE_URL)) {
    errors.push("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  // -----------------------------------------------
  // OBJECT STORAGE CONFIGURATION
  // -----------------------------------------------

  let storage;

  try {
    storage = storageConfiguration(env);
  } catch (error) {
    errors.push(error.message || "Object storage configuration is invalid.");
  }

  const media = env.MEDIA_STORAGE_DIR;

  const privateFiles = env.VERIFICATION_STORAGE_DIR;

  if (!["s3", "split"].includes(storage?.driver)) {
    if (
      !media ||
      !isAbsolute(media) ||
      !privateFiles ||
      !isAbsolute(privateFiles)
    ) {
      errors.push(
        "MEDIA_STORAGE_DIR and VERIFICATION_STORAGE_DIR must be absolute persistent-storage paths.",
      );
    } else {
      const mediaPath = resolve(media);

      const privatePath = resolve(privateFiles);

      const overlapping =
        mediaPath === privatePath ||
        mediaPath.startsWith(privatePath + sep) ||
        privatePath.startsWith(mediaPath + sep);

      if (overlapping) {
        errors.push(
          "Public media and private verification storage must use separate directories.",
        );
      }
    }
  }

  // -----------------------------------------------
  // VERIFICATION ENCRYPTION
  // -----------------------------------------------

  if (!/^[a-f0-9]{64}$/i.test(env.VERIFICATION_ENCRYPTION_KEY || "")) {
    errors.push(
      "VERIFICATION_ENCRYPTION_KEY must be a stable 64-character hexadecimal key.",
    );
  }

  // -----------------------------------------------
  // PAYMENT CONFIGURATION
  // -----------------------------------------------

  const disabledPaymentModes = ["disabled", "unconfigured", "none"];

  if (env.PAYMENT_MODE && !disabledPaymentModes.includes(env.PAYMENT_MODE)) {
    errors.push(
      "Hosted payments must remain disabled until a live payment provider is implemented.",
    );
  }

  // -----------------------------------------------
  // REVERSE PROXY CONFIGURATION
  // -----------------------------------------------

  if (
    env.TRUST_PROXY_HOPS !== undefined &&
    !/^[0-3]$/.test(env.TRUST_PROXY_HOPS)
  ) {
    errors.push("TRUST_PROXY_HOPS must be an integer from 0 to 3.");
  }

  // -----------------------------------------------
  // FAIL CLOSED
  // -----------------------------------------------

  if (errors.length) {
    throw new Error(
      "Hosting configuration is incomplete:\n" + errors.join("\n"),
    );
  }
}
