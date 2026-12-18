import { timingSafeEqual } from "node:crypto";
import { tokenHash, queueEmail } from "./email.js";

const invalid = {
  ok: false,
  code: "INVALID_RESET_LINK",
  message:
    "This password reset link is invalid, expired or already used. Request a new one.",
};

const sameHash = (a, b) =>
  /^[a-f0-9]{64}$/i.test(a || "") &&
  /^[a-f0-9]{64}$/i.test(b || "") &&
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

/**
 * Completes a password reset. The caller hashes the new password first, so the
 * slow Argon2 work happens outside the transaction.
 *
 * On success the password changes, every session is revoked, outstanding reset
 * and verification links stop working, and the email counts as verified: the
 * person has just proved they control the inbox. That also hands an account
 * that someone else registered with this address back to the inbox owner.
 */
export async function completePasswordReset(db, { id, token, passwordHash }) {
  return db.transaction(async (tx) => {
    const initial = await tx.orm.public.OtpCode.where({ id }).first();
    if (!initial || initial.purpose !== "PASSWORD_RESET") return invalid;

    const user = await tx.orm.public.User.where({ id: initial.userId })
      .forNoKeyUpdate()
      .first();
    if (!user?.isActive || !user.email) return invalid;

    const row = await tx.orm.public.OtpCode.where({ id })
      .forNoKeyUpdate()
      .first();
    if (
      !row ||
      row.consumedAt ||
      row.userId !== user.id ||
      row.channel !== "EMAIL" ||
      row.destination !== user.email ||
      new Date(row.expiresAt) <= new Date()
    )
      return invalid;

    if (row.attempts >= row.maxAttempts) return invalid;

    if (!sameHash(tokenHash(token.toLowerCase()), row.codeHash)) {
      await tx.orm.public.OtpCode.where({ id: row.id }).update({
        attempts: row.attempts + 1,
      });
      return invalid;
    }

    const now = new Date();

    await tx.orm.public.User.where({ id: user.id }).update({
      passwordHash,
      ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: now }),
    });

    await tx.orm.public.OtpCode.where({ userId: user.id })
      .where((code) => code.consumedAt.isNull())
      .updateAll({ consumedAt: now });

    await tx.orm.public.EmailVerification.where({ userId: user.id })
      .where((record) => record.usedAt.isNull())
      .updateAll({ usedAt: now });

    await tx.orm.public.RefreshToken.where({ userId: user.id })
      .where((session) => session.revokedAt.isNull())
      .updateAll({ revokedAt: now });

    await tx.orm.public.AuditLog.create({
      actorId: user.id,
      action: "PASSWORD_RESET",
      entityType: "User",
      entityId: user.id,
      details: JSON.stringify({ verifiedEmail: !user.emailVerifiedAt }),
    });

    await queueEmail(tx, {
      userId: user.id,
      eventKey: `password-changed:${row.id}`,
      kind: "UPDATE",
      payload: {
        title: "Your ABAROVIA password was changed",
        href: "/login",
        detail:
          "Your password was reset and you were signed out on every device. If you did not do this, reset your password again straight away and contact customer support.",
      },
    });

    return { ok: true, email: user.email };
  });
}
