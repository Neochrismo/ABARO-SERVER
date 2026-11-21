import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { mkdtemp, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import {
  createObjectStorage,
  storageConfiguration,
  mediaStorageSelection,
} from "../src/lib/object-storage.js";
import {
  encryptPrivate,
  decryptPrivate,
} from "../src/lib/seller-verification.js";
import { validateDeployment } from "../src/lib/deployment-config.js";

const cloud = {
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "https://fixture.storage.supabase.co/storage/v1/s3",
  S3_REGION: "eu-west-1",
  S3_ACCESS_KEY_ID: "fixture-access",
  S3_SECRET_ACCESS_KEY: "fixture-secret",
  S3_MEDIA_BUCKET: "abaro-media",
  S3_PRIVATE_BUCKET: "abaro-private",
};
const splitCloud = {
  STORAGE_DRIVER: "split",
  SUPABASE_S3_ENDPOINT: "https://fixture.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "eu-west-1",
  SUPABASE_S3_ACCESS_KEY_ID: "fixture-photo-access",
  SUPABASE_S3_SECRET_ACCESS_KEY: "fixture-photo-secret",
  SUPABASE_PHOTO_BUCKET: "abaro-photos",
  SUPABASE_PRIVATE_BUCKET: "abaro-private",
  R2_ENDPOINT: "https://fixture.r2.cloudflarestorage.com",
  R2_ACCESS_KEY_ID: "fixture-video-access",
  R2_SECRET_ACCESS_KEY: "fixture-video-secret",
  R2_VIDEO_BUCKET: "abaro-videos",
};

test("split storage routes photos to Supabase, videos to R2 and evidence separately", async () => {
  const requests = [];
  const send = async (command) => {
    requests.push(command.input);
    return {};
  };
  const photo = createObjectStorage("photo", { env: splitCloud, send });
  const video = createObjectStorage("video", { env: splitCloud, send });
  const evidence = createObjectStorage("private", { env: splitCloud, send });
  await photo.put("photo.bin", Buffer.from("synthetic photo"));
  await video.put("video.bin", Buffer.from("synthetic video"));
  await evidence.put("document.enc", Buffer.from("synthetic ciphertext"));
  assert.deepEqual(
    requests.map((input) => input.Bucket),
    ["abaro-photos", "abaro-videos", "abaro-private"],
  );
  assert.equal(photo.provider, "SUPABASE");
  assert.equal(video.provider, "R2");
  assert.deepEqual(
    mediaStorageSelection({
      storageProvider: "LOCAL",
      mediaType: "SHORT_VIDEO",
    }),
    { kind: "video", driver: "local" },
  );
  assert.deepEqual(
    mediaStorageSelection({ storageProvider: "S3", mediaType: "IMAGE" }),
    { kind: "media", driver: "s3" },
  );
  assert.deepEqual(
    mediaStorageSelection({ storageProvider: "R2", mediaType: "SHORT_VIDEO" }),
    { kind: "video", driver: "split" },
  );
  assert.throws(() =>
    mediaStorageSelection({ storageProvider: "R2", mediaType: "IMAGE" }),
  );
  assert.throws(() =>
    storageConfiguration({ ...splitCloud, R2_SECRET_ACCESS_KEY: "" }),
  );
  assert.throws(() =>
    storageConfiguration({
      ...splitCloud,
      SUPABASE_PRIVATE_BUCKET: "abaro-photos",
    }),
  );
});

test("a maximum-size private document can be encrypted, stored and read without truncation", async () => {
  const prior = process.env.VERIFICATION_ENCRYPTION_KEY;
  process.env.VERIFICATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const root = await mkdtemp(join(tmpdir(), "abaro-evidence-limit-"));
  const store = createObjectStorage("private", {
    env: { VERIFICATION_STORAGE_DIR: root },
  });
  try {
    const plaintext = Buffer.alloc(12 * 1024 * 1024, 0x61);
    const encrypted = encryptPrivate(plaintext, "synthetic-evidence-limit");
    assert.equal(encrypted.length, plaintext.length + 28);
    await store.put("fixture.enc", encrypted);
    assert.deepEqual(
      decryptPrivate(
        await store.read("fixture.enc"),
        "synthetic-evidence-limit",
      ),
      plaintext,
    );
    await store.put("fixture.enc", Buffer.alloc(encrypted.length + 1));
    await assert.rejects(
      store.read("fixture.enc"),
      (error) => error.code === "STORAGE_SIZE_LIMIT",
    );
    assert.throws(
      () =>
        createObjectStorage("private", {
          env: { PRIVATE_STORAGE_MAX_READ_BYTES: String(10 * 1024 * 1024) },
        }),
      /12 MiB/,
    );
  } finally {
    await store.remove("fixture.enc");
    await rmdir(root);
    prior === undefined
      ? delete process.env.VERIFICATION_ENCRYPTION_KEY
      : (process.env.VERIFICATION_ENCRYPTION_KEY = prior);
  }
});
test("cloud deployment needs complete credentials and separate buckets, without a local disk", () => {
  assert.equal(storageConfiguration(cloud).driver, "s3");
  for (const invalid of [
    { STORAGE_DRIVER: "invalid" },
    { S3_ENDPOINT: "http://fixture.invalid" },
    { S3_SECRET_ACCESS_KEY: "" },
    { S3_PRIVATE_BUCKET: "abaro-media" },
  ])
    assert.throws(() => storageConfiguration({ ...cloud, ...invalid }));
  assert.doesNotThrow(() =>
    validateDeployment({
      ...cloud,
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://fixture:fixture@db.example/staging",
      FRONTEND_ORIGINS: "https://abarovia-preview.pages.dev",
      VERIFICATION_ENCRYPTION_KEY: "ab".repeat(32),
      PAYMENT_MODE: "disabled",
    }),
  );
});
test("local storage keeps existing filenames and supports resumable parts and exclusive evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "abaro-storage-test-")),
    store = createObjectStorage("media", { env: { MEDIA_STORAGE_DIR: root } });
  try {
    await store.put("fixture.0.part", Buffer.from("first"));
    await store.put("fixture.1.part", Buffer.from("second"));
    assert.deepEqual((await store.list("fixture.")).map((x) => x.key).sort(), [
      "fixture.0.part",
      "fixture.1.part",
    ]);
    assert.equal(await store.size("missing.bin"), null);
    assert.equal((await store.read("fixture.0.part")).toString(), "first");
    await store.put("fixture.enc", Buffer.from("encrypted"), {
      exclusive: true,
    });
    await assert.rejects(
      store.put("fixture.enc", Buffer.from("replacement"), { exclusive: true }),
    );
    for (const key of [
      "../escape",
      "/absolute",
      "nested/../../escape",
      "a\\escape",
    ])
      await assert.rejects(store.read(key));
  } finally {
    for (const key of ["fixture.0.part", "fixture.1.part", "fixture.enc"])
      await store.remove(key);
    await rmdir(root);
  }
});
test("cloud objects survive a new adapter, stream video ranges, isolate buckets and propagate outages", async () => {
  const objects = new Map(),
    requests = [];
  const send = async (command) => {
    const input = command.input,
      key = input.Bucket + "/" + input.Key;
    requests.push(command);
    if (command.constructor.name === "PutObjectCommand") {
      if (input.IfNoneMatch && objects.has(key)) throw Error("Already exists");
      objects.set(key, Buffer.from(input.Body));
      return {};
    }
    if (command.constructor.name === "ListObjectsV2Command")
      return {
        Contents: [...objects]
          .filter(([name]) =>
            name.startsWith(input.Bucket + "/" + input.Prefix),
          )
          .map(([name, bytes]) => ({
            Key: name.slice(input.Bucket.length + 1),
            Size: bytes.length,
          })),
      };
    if (command.constructor.name === "DeleteObjectCommand") {
      objects.delete(key);
      return {};
    }
    if (!objects.has(key)) {
      const error = Error("Not found");
      error.name = "NotFound";
      throw error;
    }
    const bytes = objects.get(key);
    if (command.constructor.name === "HeadObjectCommand")
      return { ContentLength: bytes.length };
    if (input.Range) {
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(input.Range);
      const end = Math.min(Number(b), bytes.length - 1);
      return {
        ContentLength: end - Number(a) + 1,
        ContentRange: `bytes ${a}-${end}/${bytes.length}`,
        $metadata: { httpStatusCode: 206 },
        Body: Readable.from([bytes.subarray(Number(a), end + 1)]),
      };
    }
    return { Body: { transformToByteArray: async () => bytes } };
  };
  const first = createObjectStorage("media", { env: cloud, send });
  await first.put("video.bin", Buffer.from("0123456789"));
  await first.put("capture.0.part", Buffer.from("chunk"));
  const restarted = createObjectStorage("media", { env: cloud, send });
  assert.equal((await restarted.read("video.bin")).toString(), "0123456789");
  assert.equal(await restarted.size("video.bin"), 10);
  const stream = await restarted.stream("video.bin", 2, 5),
    chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), "2345");
  const evidence = createObjectStorage("private", { env: cloud, send });
  await evidence.put("document.enc", Buffer.from("ciphertext"), {
    exclusive: true,
  });
  assert(objects.has("abaro-private/document.enc"));
  assert(!objects.has("abaro-media/document.enc"));
  await assert.rejects(
    evidence.put("document.enc", Buffer.from("other"), { exclusive: true }),
  );
  assert.deepEqual(await restarted.list("capture."), [
    { key: "capture.0.part", size: 5 },
  ]);
  assert.equal(await restarted.size("missing"), null);
  assert(
    requests
      .filter((r) => r.constructor.name === "PutObjectCommand")
      .every((r) => !r.input.ACL),
  );
  const offline = createObjectStorage("media", {
    env: cloud,
    send: async () => {
      throw Error("Service unavailable");
    },
  });
  await assert.rejects(offline.size("video.bin"), /Service unavailable/);
});
