import { timingSafeEqual } from "node:crypto";
import { tokenHash, verificationCodeHash, queueEmail } from "./email.js";

const invalid = {
  ok: false,
  code: "INVALID_VERIFICATION",
  message:
    "This code or verification button is invalid, expired or already used. Request a new code.",
};

export async function verifyEmailChallenge(db, input, env = process.env) {
  return db.transaction(async (tx) => {
    const initial = input.token
      ? await tx.orm.public.EmailVerification.where({
          tokenHash: tokenHash(input.token.toLowerCase()),
        }).first()
      : null;
    if (input.token && !initial) return invalid;
    const user = await tx.orm.public.User.where(
      input.token ? { id: initial.userId } : { email: input.email },
    )
      .forNoKeyUpdate()
      .first();
    if (!user?.isActive || user.emailVerifiedAt) return invalid;
    const row = input.token
      ? await tx.orm.public.EmailVerification.where({ id: initial.id })
          .forNoKeyUpdate()
          .first()
      : await tx.orm.public.EmailVerification.where({ userId: user.id })
          .orderBy((record) => record.createdAt.desc())
          .first();
    if (
      !row ||
      row.usedAt ||
      new Date(row.expiresAt) <= new Date() ||
      row.email !== user.email ||
      row.userId !== user.id
    )
      return invalid;

    const otp = await tx.orm.public.OtpCode.where({ id: row.id })
      .forNoKeyUpdate()
      .first();
    if (!input.token) {
      if (
        !otp ||
        otp.consumedAt ||
        otp.destination !== user.email ||
        otp.purpose !== "VERIFY_EMAIL" ||
        new Date(otp.expiresAt) <= new Date()
      )
        return invalid;
      if (otp.attempts >= otp.maxAttempts)
        return {
          ok: false,
          code: "CODE_ATTEMPTS_EXCEEDED",
          message:
            "Too many incorrect codes. Use the Verify email button in your email or request a new code.",
        };
      const expected = verificationCodeHash(row.id, input.code, env);
      const matches =
        /^[a-f0-9]{64}$/i.test(otp.codeHash) &&
        timingSafeEqual(
          Buffer.from(expected, "hex"),
          Buffer.from(otp.codeHash, "hex"),
        );
      if (!matches) {
        await tx.orm.public.OtpCode.where({ id: otp.id }).update({
          attempts: otp.attempts + 1,
        });
        return invalid;
      }
    }

    const now = new Date();
    await tx.orm.public.EmailVerification.where({ id: row.id }).update({
      usedAt: now,
    });
    if (otp)
      await tx.orm.public.OtpCode.where({ id: otp.id }).update({
        consumedAt: now,
      });
    await tx.orm.public.User.where({ id: user.id }).update({
      emailVerifiedAt: now,
    });
    await queueEmail(tx, {
      userId: user.id,
      eventKey: `verified:${row.id}`,
      kind: "UPDATE",
      payload: {
        title: "Email verified — welcome to ABAROVIA",
        href: "/login",
        detail:
          "Your email address is verified. You can now sign in. Seller and logistics access still require their separate reviews.",
      },
    });
    return { ok: true, email: user.email };
  });
}
