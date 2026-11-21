import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";

import {
  mkdir,
  writeFile,
  readFile,
  rename,
  stat,
  unlink,
  readdir,
} from "node:fs/promises";

import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve, dirname, sep } from "node:path";

const DEFAULT_MAX_READ_BYTES = 10 * 1024 * 1024;
// Private evidence allows 12 MiB of plaintext plus the AES-GCM IV and tag.
const DEFAULT_PRIVATE_READ_BYTES = 12 * 1024 * 1024 + 28;
const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const DEFAULT_TRANSFER_TIMEOUT_MS = 120_000;

function byteLimit(value, fallback, name) {
  if (value === undefined || value === "") return fallback;

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return number;
}

function tooLarge(operation, maximum) {
  const error = new Error(
    `${operation} exceeds the maximum allowed size of ${maximum} bytes.`,
  );
  error.code = "STORAGE_SIZE_LIMIT";
  error.status = 413;
  return error;
}

function validateRange(start, end) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start
  ) {
    throw new RangeError("Invalid storage byte range.");
  }
}

function missing(error) {
  return (
    ["ENOENT", "NoSuchKey", "NotFound"].includes(error?.code || error?.name) ||
    error?.$metadata?.httpStatusCode === 404
  );
}

function safeKey(key) {
  if (
    typeof key !== "string" ||
    !key ||
    key.length > 240 ||
    !/^[a-zA-Z0-9_./-]+$/.test(key) ||
    key.startsWith("/") ||
    key.includes("..") ||
    key.includes("//")
  ) {
    throw new Error("Invalid storage object key.");
  }

  return key;
}

function assertBuffer(bytes, maxBytes) {
  if (!(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array)) {
    throw new TypeError("Storage uploads must be a Buffer or Uint8Array.");
  }

  if (bytes.byteLength > maxBytes) {
    throw tooLarge("Upload", maxBytes);
  }
}

// Read a stream with a strict upper bound.
// The total retained data is at most maxBytes plus
// one incoming chunk, rather than the full object.
async function collectLimited(body, maxBytes) {
  if (!body) {
    throw new Error("Storage object response has no body.");
  }

  const chunks = [];
  let total = 0;

  try {
    for await (const chunk of body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);

      total += buffer.byteLength;

      if (total > maxBytes) {
        throw tooLarge("Read", maxBytes);
      }

      chunks.push(buffer);
    }
  } catch (error) {
    body.destroy?.();
    throw error;
  }

  return Buffer.concat(chunks, total);
}

// =====================================================
// STORAGE CONFIGURATION
// =====================================================

function requiredSetting(env, name) {
  if (typeof env[name] !== "string" || !env[name].trim()) {
    throw new Error(`Missing ${name}.`);
  }
  return env[name].trim();
}

function bucketSetting(env, name) {
  const bucket = requiredSetting(env, name);
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error(`Invalid bucket name in ${name}.`);
  }
  return bucket;
}

function cloudSettings(env, prefix, defaultRegion) {
  let endpoint;
  try {
    endpoint = new URL(requiredSetting(env, `${prefix}_ENDPOINT`));
  } catch {
    throw new Error(`Set a valid ${prefix}_ENDPOINT.`);
  }
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error(
      `${prefix}_ENDPOINT must use HTTPS without credentials or query parameters.`,
    );
  }
  return {
    driver: "s3",
    endpoint: endpoint.href,
    region:
      env[`${prefix}_REGION`] ||
      defaultRegion ||
      requiredSetting(env, `${prefix}_REGION`),
    credentials: {
      accessKeyId: requiredSetting(env, `${prefix}_ACCESS_KEY_ID`),
      secretAccessKey: requiredSetting(env, `${prefix}_SECRET_ACCESS_KEY`),
    },
  };
}

export function storageConfiguration(env = process.env) {
  const driver = env.STORAGE_DRIVER || "local";
  if (driver === "local") return { driver };

  if (driver === "s3") {
    const mediaBucket = bucketSetting(env, "S3_MEDIA_BUCKET");
    const privateBucket = bucketSetting(env, "S3_PRIVATE_BUCKET");
    if (mediaBucket === privateBucket) {
      throw new Error(
        "Media and verification evidence require separate private buckets.",
      );
    }
    return { ...cloudSettings(env, "S3"), mediaBucket, privateBucket };
  }

  if (driver === "split") {
    const supabase = cloudSettings(env, "SUPABASE_S3");
    const r2 = cloudSettings(env, "R2", "auto");
    const photoBucket = bucketSetting(env, "SUPABASE_PHOTO_BUCKET");
    const privateBucket = bucketSetting(env, "SUPABASE_PRIVATE_BUCKET");
    if (photoBucket === privateBucket) {
      throw new Error(
        "Product photos and private evidence require separate Supabase buckets.",
      );
    }
    return {
      driver,
      profiles: {
        photo: { ...supabase, bucket: photoBucket, provider: "SUPABASE" },
        video: {
          ...r2,
          bucket: bucketSetting(env, "R2_VIDEO_BUCKET"),
          provider: "R2",
        },
        private: { ...supabase, bucket: privateBucket, provider: "SUPABASE" },
      },
    };
  }

  throw new Error("STORAGE_DRIVER must be local, s3 or split.");
}

// =====================================================
// OBJECT STORAGE
// =====================================================

export function createObjectStorage(kind, { env = process.env, send } = {}) {
  if (!["media", "photo", "video", "private"].includes(kind)) {
    throw new Error("Invalid storage area.");
  }

  const settings = storageConfiguration(env);
  const config =
    settings.driver === "split" ? settings.profiles[kind] : settings;
  if (!config)
    throw new Error(
      "Split storage requires a photo, video or private storage area.",
    );
  const remote = config.driver === "s3";

  const maxReadBytes = byteLimit(
    kind === "private"
      ? env.PRIVATE_STORAGE_MAX_READ_BYTES
      : env.STORAGE_MAX_READ_BYTES,
    kind === "private" ? DEFAULT_PRIVATE_READ_BYTES : DEFAULT_MAX_READ_BYTES,
    kind === "private"
      ? "PRIVATE_STORAGE_MAX_READ_BYTES"
      : "STORAGE_MAX_READ_BYTES",
  );
  if (kind === "private" && maxReadBytes < DEFAULT_PRIVATE_READ_BYTES) {
    throw new Error(
      "PRIVATE_STORAGE_MAX_READ_BYTES must allow 12 MiB plus encryption overhead.",
    );
  }

  const maxUploadBytes = byteLimit(
    env.STORAGE_MAX_UPLOAD_BYTES,
    DEFAULT_MAX_UPLOAD_BYTES,
    "STORAGE_MAX_UPLOAD_BYTES",
  );

  const root = resolve(
    kind !== "private"
      ? env.MEDIA_STORAGE_DIR || "work/media"
      : env.VERIFICATION_STORAGE_DIR || "work/private-verification",
  );

  const bucket =
    config.bucket ||
    (kind !== "private" ? config.mediaBucket : config.privateBucket);

  const client =
    remote && !send
      ? new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          credentials: config.credentials,
          forcePathStyle: true,
          maxAttempts: 2,
          requestChecksumCalculation: "WHEN_REQUIRED",
          responseChecksumValidation: "WHEN_REQUIRED",
        })
      : null;

  const transferTimeout = byteLimit(
    env.STORAGE_TRANSFER_TIMEOUT_MS,
    DEFAULT_TRANSFER_TIMEOUT_MS,
    "STORAGE_TRANSFER_TIMEOUT_MS",
  );
  if (transferTimeout > 600_000) {
    throw new Error("STORAGE_TRANSFER_TIMEOUT_MS must not exceed ten minutes.");
  }

  const request = async (command) => {
    // Uploads and streamed downloads need time to move the actual file, not
    // just establish a connection. Keep metadata and list requests short.
    const transfersFile =
      command instanceof PutObjectCommand || command instanceof GetObjectCommand;
    const options = {
      abortSignal: AbortSignal.timeout(transfersFile ? transferTimeout : 20_000),
    };
    return send ? send(command, options) : client.send(command, options);
  };

  const file = (key) => {
    const path = resolve(root, safeKey(key));

    if (!path.startsWith(root + sep)) {
      throw new Error("Storage path escaped its area.");
    }

    return path;
  };

  return {
    driver: config.driver,
    provider: config.provider || (remote ? "S3" : "LOCAL"),
    bucket: bucket || "camera-captures",

    // -----------------------------------------------
    // PUT
    // -----------------------------------------------

    async put(key, bytes, { exclusive = false } = {}) {
      safeKey(key);
      assertBuffer(bytes, maxUploadBytes);

      if (remote) {
        await request(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: bytes,
            ContentLength: bytes.byteLength,
            ContentType: "application/octet-stream",
            ...(exclusive ? { IfNoneMatch: "*" } : {}),
          }),
        );
        return;
      }

      const target = file(key);

      await mkdir(dirname(target), {
        recursive: true,
      });

      if (exclusive) {
        await writeFile(target, bytes, {
          flag: "wx",
          mode: 0o600,
        });
        return;
      }

      const temporary = target + "." + randomUUID() + ".tmp";

      try {
        await writeFile(temporary, bytes, {
          mode: 0o600,
        });

        await rename(temporary, target);
      } finally {
        await unlink(temporary).catch((error) => {
          if (!missing(error)) throw error;
        });
      }
    },

    // -----------------------------------------------
    // READ — BOUNDED MEMORY
    // -----------------------------------------------

    async read(key) {
      safeKey(key);

      if (!remote) {
        const path = file(key);
        const info = await stat(path);

        if (info.size > maxReadBytes) {
          throw tooLarge("Read", maxReadBytes);
        }

        // Stream rather than relying on a size
        // check followed by an unbounded readFile.
        return collectLimited(createReadStream(path), maxReadBytes);
      }

      const response = await request(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          // Ask S3 for at most one byte beyond
          // the limit, allowing oversized objects
          // to be detected without downloading all.
          Range: `bytes=0-${maxReadBytes}`,
        }),
      );

      if (
        response.ContentLength != null &&
        Number(response.ContentLength) > maxReadBytes
      ) {
        response.Body?.destroy?.();
        throw tooLarge("Read", maxReadBytes);
      }

      const data = await collectLimited(response.Body, maxReadBytes);

      // For S3-compatible providers that ignore Range,
      // collectLimited still enforces the size limit.
      return data;
    },

    // -----------------------------------------------
    // SIZE
    // -----------------------------------------------

    async size(key) {
      safeKey(key);

      try {
        if (!remote) {
          return (await stat(file(key))).size;
        }

        const response = await request(
          new HeadObjectCommand({
            Bucket: bucket,
            Key: key,
          }),
        );

        return Number(response.ContentLength);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },

    // -----------------------------------------------
    // STREAM — CONSTANT-MEMORY TRANSFER
    // -----------------------------------------------

    async stream(key, start, end) {
      safeKey(key);
      validateRange(start, end);

      if (!remote) {
        return createReadStream(file(key), {
          start,
          end,
        });
      }

      const response = await request(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
      );

      if (
        response.ContentRange == null ||
        response.$metadata?.httpStatusCode !== 206
      ) {
        response.Body?.destroy?.();
        throw new Error(
          "Storage provider did not honor the requested byte range.",
        );
      }

      return response.Body;
    },

    // -----------------------------------------------
    // REMOVE
    // -----------------------------------------------

    async remove(key) {
      safeKey(key);

      if (remote) {
        await request(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: key,
          }),
        );
        return;
      }

      await unlink(file(key)).catch((error) => {
        if (!missing(error)) throw error;
      });
    },

    // -----------------------------------------------
    // LIST
    // -----------------------------------------------

    async list(prefix) {
      safeKey(prefix);

      if (!remote) {
        const path = file(prefix);
        const directory = dirname(path);
        const name = path.slice(directory.length + 1);

        try {
          const names = (await readdir(directory)).filter((entry) =>
            entry.startsWith(name),
          );

          const entries = await Promise.all(
            names.map(async (entry) => {
              try {
                const info = await stat(resolve(directory, entry));

                if (!info.isFile()) return null;

                return {
                  key: prefix.slice(0, prefix.lastIndexOf("/") + 1) + entry,
                  size: info.size,
                };
              } catch (error) {
                if (missing(error)) return null;
                throw error;
              }
            }),
          );

          return entries.filter(Boolean);
        } catch (error) {
          if (missing(error)) return [];
          throw error;
        }
      }

      const entries = [];
      let continuation;

      do {
        const result = await request(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: continuation,
            MaxKeys: 1000,
          }),
        );

        entries.push(
          ...(result.Contents || []).map((item) => ({
            key: item.Key,
            size: Number(item.Size),
          })),
        );

        continuation = result.IsTruncated
          ? result.NextContinuationToken
          : undefined;
      } while (continuation);

      return entries;
    },
  };
}

// =====================================================
// CACHED STORAGE INSTANCES
// =====================================================

const storageCache = new Map();
let settingsKey;

export function objectStorage(kind, { driver } = {}) {
  if (driver && !["local", "s3", "split"].includes(driver)) {
    throw new Error("Invalid stored media provider.");
  }
  const key = JSON.stringify(
    [
      "STORAGE_DRIVER",
      "STORAGE_TRANSFER_TIMEOUT_MS",
      "S3_ENDPOINT",
      "S3_REGION",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
      "S3_MEDIA_BUCKET",
      "S3_PRIVATE_BUCKET",
      "MEDIA_STORAGE_DIR",
      "VERIFICATION_STORAGE_DIR",
      "STORAGE_MAX_READ_BYTES",
      "STORAGE_MAX_UPLOAD_BYTES",
      "PRIVATE_STORAGE_MAX_READ_BYTES",
      "SUPABASE_S3_ENDPOINT",
      "SUPABASE_S3_REGION",
      "SUPABASE_S3_ACCESS_KEY_ID",
      "SUPABASE_S3_SECRET_ACCESS_KEY",
      "SUPABASE_PHOTO_BUCKET",
      "SUPABASE_PRIVATE_BUCKET",
      "R2_ENDPOINT",
      "R2_REGION",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_VIDEO_BUCKET",
    ].map((name) => process.env[name]),
  );

  if (settingsKey !== key) {
    settingsKey = key;
    storageCache.clear();
  }

  const cacheKey = `${driver || "configured"}:${kind}`;
  if (!storageCache.has(cacheKey)) {
    const env = driver
      ? { ...process.env, STORAGE_DRIVER: driver }
      : process.env;
    storageCache.set(cacheKey, createObjectStorage(kind, { env }));
  }
  return storageCache.get(cacheKey);
}

export function mediaStorageSelection(media) {
  const kind =
    media.mediaType === "SHORT_VIDEO" || media.contentType?.startsWith("video/")
      ? "video"
      : "photo";
  switch (media.storageProvider) {
    case undefined:
      return { kind };
    case "LOCAL":
      return { kind, driver: "local" };
    case "S3":
      return { kind: "media", driver: "s3" };
    case "SUPABASE":
      if (kind !== "photo")
        throw new Error("A stored video cannot use the photo provider.");
      return { kind, driver: "split" };
    case "R2":
      if (kind !== "video")
        throw new Error("A stored photo cannot use the video provider.");
      return { kind, driver: "split" };
    default:
      throw new Error("Unknown stored media provider.");
  }
}

export function mediaStorage(media) {
  const { kind, driver } = mediaStorageSelection(media);
  const store = objectStorage(kind, { driver });
  if (
    media.bucketName &&
    store.driver !== "local" &&
    media.bucketName !== store.bucket
  ) {
    throw new Error(
      "The stored media bucket differs from its configured provider. Migrate it explicitly before changing bucket names.",
    );
  }
  return store;
}
