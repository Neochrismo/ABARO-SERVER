import { z } from "zod";

const nameSchema = z
  .string()
  .trim()
  .min(2, "Enter your full name.")
  .max(100, "Your name cannot exceed 100 characters.");

const displayNameSchema = z
  .string()
  .trim()
  .min(2, "Enter your seller or business name.")
  .max(100, "Your business name cannot exceed 100 characters.");

const descriptionSchema = z
  .string()
  .trim()
  .min(1, "Describe your farm or business.")
  .max(2000, "Description cannot exceed 2000 characters.");

const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z]{2}$/,
    "Use a two-letter country code, for example NG."
  );

const locationSchema = (field) =>
  z
    .string()
    .trim()
    .min(1, `Enter your ${field}.`)
    .max(100, `${field} cannot exceed 100 characters.`);

// SELLER PROFILE INPUT

export const profileInput = z
  .object({
    name: nameSchema,

    kind: z.enum([
      "INDIVIDUAL",
      "BUSINESS",
    ]),

    displayName: displayNameSchema,

    description: descriptionSchema,

    country: countrySchema,

    state: locationSchema("state or region"),

    lga: locationSchema("LGA or locality"),
  })
  .strict();

// APPLICATION ERROR

export class ShopError extends Error {
  constructor(code, message, status = 409) {
    super(message);

    this.name = "ShopError";
    this.code = code;
    this.status = status;

    Error.captureStackTrace?.(
      this,
      ShopError
    );
  }
}

// SELLER PROFILE SNAPSHOT

export const shopSnapshot = (profile, name) => ({
  name,

  kind: profile.kind,

  displayName: profile.displayName,

  description: profile.description,

  country: profile.country,

  state: profile.state,

  lga: profile.lga,

  verificationStatus:
    profile.verificationStatus,

  deletedAt: profile.deletedAt
    ? new Date(profile.deletedAt).toISOString()
    : null,

  updatedAt: new Date(
    profile.updatedAt
  ).toISOString(),
});

// SAFE SELLER PROFILE UPDATE

export const shopUpdate = (input) => ({
  kind: input.kind,

  displayName: input.displayName,

  description: input.description,

  country: input.country,

  state: input.state,

  lga: input.lga,
});
