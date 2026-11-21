import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  assertFreeStaging,
  prismaCliPath,
} from "../src/lib/staging-startup.js";

const env = {
  NODE_ENV: "production",
  DEPLOYMENT_ENV: "staging",
  STORAGE_DRIVER: "s3",
  DATABASE_URL:
    "postgresql://postgres:fixture@db.eeyuuozolfkioirdmiyu.supabase.co/postgres?sslmode=verify-full",
  FRONTEND_ORIGINS: "https://abarovia.com",
  VERIFICATION_ENCRYPTION_KEY: "ab".repeat(32),
  S3_ENDPOINT: "https://fixture.storage.supabase.co/storage/v1/s3",
  S3_REGION: "eu-west-1",
  S3_ACCESS_KEY_ID: "fixture",
  S3_SECRET_ACCESS_KEY: "fixture",
  S3_MEDIA_BUCKET: "abaro-media",
  S3_PRIVATE_BUCKET: "abaro-private",
};

test("staging resolves the installed Prisma executable instead of assuming an obsolete path", () => {
  const filename = prismaCliPath();
  assert(existsSync(filename));
  assert(filename.endsWith("prisma.js"));
});
test("staging preparation rejects other databases before running any migrations", () => {
  assert.doesNotThrow(() => assertFreeStaging(env));
  assert.doesNotThrow(() =>
    assertFreeStaging({
      ...env,
      DATABASE_URL:
        "postgresql://postgres.eeyuuozolfkioirdmiyu:fixture@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    }),
  );
  for (const change of [
    { DEPLOYMENT_ENV: "production" },
    {
      DATABASE_URL:
        "postgresql://postgres:fixture@db.otherproject.supabase.co/postgres",
    },
    {
      DATABASE_URL:
        "postgresql://postgres.otherproject:fixture@aws-0-eu-west-1.pooler.supabase.com/postgres",
    },
    {
      STORAGE_DRIVER: "local",
      MEDIA_STORAGE_DIR: "/var/data/media",
      VERIFICATION_STORAGE_DIR: "/var/data/private",
    },
  ]) {
    assert.throws(() => assertFreeStaging({ ...env, ...change }));
  }
});
