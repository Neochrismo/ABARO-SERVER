
import argon2 from "argon2";
import { ShopError } from "./shop-settings.js";

// --------------------------------------------------
// PASSWORD HASHING CONFIGURATION
// --------------------------------------------------

export const passwordOptions = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
});

// Maximum concurrent Argon2 operations per Node process.
const MAX_CONCURRENT_OPERATIONS = 2;

let activeOperations = 0;

// --------------------------------------------------
// ERROR HELPERS
// --------------------------------------------------

function authError(code, message, status = 500) {
  return new ShopError(code, message, status);
}

// --------------------------------------------------
// PASSWORD WORK LIMITER
// --------------------------------------------------

async function passwordWork(operation) {
  if (activeOperations >= MAX_CONCURRENT_OPERATIONS) {
    throw authError(
      "AUTH_BUSY",
      "Authentication is temporarily busy. Please try again shortly.",
      503
    );
  }

  activeOperations++;

  try {
    return await operation();
  } finally {
    activeOperations--;
  }
}

// --------------------------------------------------
// PASSWORD VALIDATION
// --------------------------------------------------

function validatePassword(password) {
  if (
    typeof password !== "string" ||
    password.length === 0
  ) {
    throw authError(
      "INVALID_PASSWORD",
      "A valid password is required.",
      400
    );
  }
}

// --------------------------------------------------
// HASH PASSWORD
// --------------------------------------------------

export async function hashPassword(password) {
  validatePassword(password);

  return passwordWork(async () => {
    try {
      return await argon2.hash(
        password,
        passwordOptions
      );
    } catch (error) {
      console.error("Password hashing error:", error);

      throw authError(
        "PASSWORD_HASH_FAILED",
        "Unable to process your password right now.",
        500
      );
    }
  });
}

// --------------------------------------------------
// VERIFY PASSWORD
// --------------------------------------------------

export async function verifyPassword(hash, password) {
  // Invalid credentials should not disclose
  // whether the stored password hash is valid.
  if (
    typeof password !== "string" ||
    typeof hash !== "string" ||
    !hash.startsWith("$argon2")
  ) {
    return false;
  }

  return passwordWork(async () => {
    try {
      return await argon2.verify(hash, password);
    } catch (error) {
      console.error("Password verification error:", error);

      throw authError(
        "PASSWORD_VERIFY_FAILED",
        "Unable to verify credentials right now.",
        500
      );
    }
  });
}

// --------------------------------------------------
// CHECK WHETHER PASSWORD NEEDS REHASHING
// --------------------------------------------------

export function passwordNeedsRehash(hash) {
  if (
    typeof hash !== "string" ||
    !hash.startsWith("$argon2")
  ) {
    return true;
  }

  try {
    return argon2.needsRehash(
      hash,
      passwordOptions
    );
  } catch {
    return true;
  }
}
