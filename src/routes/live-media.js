import { captureContentType } from "../lib/capture-content-type.js";
import { mediaRange } from "../lib/media-range.js";
import { Router, raw } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { mediaStorage } from "../lib/object-storage.js";
import sharp from "sharp";
import { findSession } from "../middleware/session.js";
import { ShopError } from "../lib/shop-settings.js";
import { CHUNK_SIZE, MAX_MEDIA } from "../lib/live-media.js";
const mediaStore = (media) => mediaStorage(media);
async function mapParts(items, operation) {
  const result = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        result[index] = await operation(items[index]);
      }
    }),
  );
  return result;
}
const idInput = z.string().uuid();
const inputSchema = z
  .object({
    id: idInput,
    contentType: captureContentType,
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(25 * 1024 * 1024),
    checksumSha256: z.string().regex(/^[a-f0-9]{64}$/),
    capturedAt: z.string().datetime(),
    durationSeconds: z.number().int().min(1).max(30).optional(),
    captureSource: z.literal("CAMERA"),
  })
  .strict()
  .refine((v) => v.contentType === "image/jpeg" || Boolean(v.durationSeconds), {
    message: "Video duration is required.",
    path: ["durationSeconds"],
  })
  .refine((v) => Date.parse(v.capturedAt) <= Date.now() + 300000, {
    message: "Capture time cannot be in the future.",
    path: ["capturedAt"],
  });
const mediaView = (m) => ({
  id: m.id,
  mediaType: m.mediaType,
  status: m.status,
  contentType: m.contentType,
  capturedAt: m.capturedAt,
  durationSeconds: m.durationSeconds,
  sizeBytes: Number(m.sizeBytes),
  checksumSha256: m.checksumSha256,
  url: `/api/media/${m.id}`,
});
const partPath = (id, index) => `${id}.${index}.part`;
const dataPath = (id) => `${id}.bin`;
const partsCount = (media) => Math.ceil(Number(media.sizeBytes) / CHUNK_SIZE);
async function uploadedParts(media) {
  const found = [];
  const stored = new Map(
    (await mediaStore(media).list(media.id + ".")).map((entry) => [
      entry.key,
      entry.size,
    ]),
  );
  for (let i = 0; i < partsCount(media); i++) {
    const expected = Math.min(
      CHUNK_SIZE,
      Number(media.sizeBytes) - i * CHUNK_SIZE,
    );
    if (stored.get(partPath(media.id, i)) === expected) found.push(i);
  }
  return found;
}
async function validateBytes(bytes, contentType) {
  if (contentType === "image/jpeg") {
    const metadata = await sharp(bytes, { limitInputPixels: 16000000 })
      .metadata()
      .catch(() => null);
    if (
      !metadata ||
      metadata.format !== "jpeg" ||
      metadata.width < 64 ||
      metadata.height < 64
    )
      throw new ShopError(
        "MEDIA_INVALID_IMAGE",
        "The capture is not a valid camera photo.",
        400,
      );
    const decoded = await sharp(bytes, { limitInputPixels: 16000000 })
      .resize(1, 1)
      .toBuffer()
      .catch(() => null);
    if (!decoded)
      throw new ShopError(
        "MEDIA_INVALID_IMAGE",
        "The captured photo is incomplete or damaged.",
        400,
      );
  } else {
    const webm =
      bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
      bytes.subarray(0, 4096).includes(Buffer.from("webm"));
    const mp4 = bytes.length > 16 && bytes.toString("ascii", 4, 8) === "ftyp";
    if (
      (contentType === "video/webm" && !webm) ||
      (contentType === "video/mp4" && !mp4)
    )
      throw new ShopError(
        "MEDIA_INVALID_VIDEO",
        "The recording container is not supported.",
        400,
      );
  }
}
export function liveMediaRouter({ db }) {
  const router = Router();
  const ownProduct = async (req) => {
    const id = idInput.parse(req.params.id);
    const product = await db.orm.public.Product.where({
      id,
      sellerId: req.account.id,
    }).first();
    if (product?.reviewStatus === "SUSPENDED" && req.method !== "GET")
      throw new ShopError(
        "LISTING_SUSPENDED",
        "This listing is suspended. An administrator must restore it.",
        403,
      );
    if (!product)
      throw new ShopError("LISTING_NOT_FOUND", "Listing not found.", 404);
    return product;
  };
  const ownMedia = async (req) => {
    const productId = idInput.parse(req.params.id);
    const id = idInput.parse(req.params.mediaId);
    const media = await db.orm.public.ProductMedia.where({
      id,
      productId,
      uploadedById: req.account.id,
    })
      .where((m) => m.product.some((p) => p.sellerId.eq(req.account.id)))
      .include("product", (p) =>
        p.select("id", "sellerId", "reviewStatus", "mediaReady"),
      )
      .first();
    if (!media || media.status === "DELETED")
      throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
    const product = media.product;
    if (product.reviewStatus === "SUSPENDED")
      throw new ShopError(
        "LISTING_SUSPENDED",
        "This listing is suspended. An administrator must restore it.",
        403,
      );
    return { product, media };
  };
  router.get("/products/:id/media", async (req, res) => {
    const product = await ownProduct(req);
    const rows = await db.orm.public.ProductMedia.where({
      productId: product.id,
      uploadedById: req.account.id,
      captureSource: "CAMERA",
    })
      .where((m) => m.status.neq("DELETED"))
      .orderBy((m) => m.createdAt.asc())
      .all();
    const listing = Object.fromEntries(
      [
        "id",
        "updatedAt",
        "status",
        "reviewStatus",
        "mediaReady",
        "subcategoryId",
        "catalogueProductId",
        "title",
        "description",
        "grade",
        "currency",
        "unit",
        "unitLabel",
        "originCountry",
        "originState",
        "originLga",
      ].map((key) => [key, product[key]]),
    );
    for (const key of ["price", "stockQuantity", "minOrderQuantity"])
      listing[key] = String(product[key]);
    res.json({ data: rows.map(mediaView), listing });
  });
  // A bounded direct path saves registration/chunk/completion round trips for
  // photos and short clips. Large/interrupted uploads retain the chunk protocol.
  router.post(
    "/products/:id/media/direct",
    raw({ type: "application/octet-stream", limit: "4mb" }),
    async (req, res) => {
      let metadata;
      try {
        metadata = JSON.parse(req.get("x-nostra-capture") || "null");
      } catch {
        throw new ShopError("MEDIA_METADATA", "Invalid capture metadata.", 400);
      }
      const input = inputSchema.parse(metadata);
      const productId = idInput.parse(req.params.id);
      if (
        !Buffer.isBuffer(req.body) ||
        req.body.length !== input.sizeBytes ||
        req.body.length > 4 * 1024 * 1024
      )
        throw new ShopError("MEDIA_SIZE", "Capture size does not match.", 400);
      if (
        createHash("sha256").update(req.body).digest("hex") !==
        input.checksumSha256
      )
        throw new ShopError(
          "MEDIA_CHECKSUM",
          "Capture verification failed.",
          400,
        );
      await validateBytes(req.body, input.contentType);
      const result = await db.transaction(async (tx) => {
        const product = await tx.orm.public.Product.where({
          id: productId,
          sellerId: req.account.id,
        })
          .forNoKeyUpdate()
          .first();
        if (!product)
          throw new ShopError("LISTING_NOT_FOUND", "Listing not found.", 404);
        if (product.reviewStatus === "SUSPENDED")
          throw new ShopError(
            "LISTING_SUSPENDED",
            "This listing is suspended.",
            403,
          );
        const existing = await tx.orm.public.ProductMedia.where({
          id: input.id,
        }).first();
        if (existing) {
          if (
            existing.productId !== product.id ||
            existing.uploadedById !== req.account.id
          )
            throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
          if (
            existing.checksumSha256 !== input.checksumSha256 ||
            Number(existing.sizeBytes) !== input.sizeBytes ||
            existing.contentType !== input.contentType ||
            ["DELETED", "REJECTED"].includes(existing.status)
          )
            throw new ShopError(
              "MEDIA_CHANGED",
              "This capture cannot be reused. Retake it.",
            );
          if (existing.status === "READY") return existing;
        }
        if (product.mediaReady)
          throw new ShopError(
            "LISTING_IN_REVIEW",
            "Return this listing to draft before adding captures.",
            409,
          );
        if (!existing) {
          const rows = await tx.orm.public.ProductMedia.where({ productId })
            .select("id", "status", "checksumSha256")
            .all();
          if (rows.filter((r) => r.status !== "DELETED").length >= MAX_MEDIA)
            throw new ShopError(
              "MEDIA_LIMIT",
              "A listing can have at most twelve captures.",
              400,
            );
          if (rows.some((r) => r.checksumSha256 === input.checksumSha256))
            throw new ShopError(
              "MEDIA_DUPLICATE",
              "This capture is already attached. Take a different capture.",
              400,
            );
        }
        const store = mediaStore(existing || input);
        const data = {
          id: input.id,
          productId,
          uploadedById: req.account.id,
          mediaType:
            input.contentType === "image/jpeg" ? "IMAGE" : "SHORT_VIDEO",
          status: "READY",
          storageProvider: store.provider,
          bucketName: store.bucket,
          objectKey: `${input.id}.bin`,
          contentType: input.contentType,
          sizeBytes: BigInt(input.sizeBytes),
          checksumSha256: input.checksumSha256,
          capturedAt: new Date(input.capturedAt),
          captureSource: "CAMERA",
          durationSeconds: input.durationSeconds ?? null,
        };
        // Claim a unique ID before touching its final file; a competing request
        // cannot overwrite a capture belonging to a different product/account.
        const ready = existing
          ? await tx.orm.public.ProductMedia.where({
              id: input.id,
              status: "UPLOADING",
            }).update({ status: "READY" })
          : await tx.orm.public.ProductMedia.create(data);
        if (!ready)
          throw new ShopError(
            "MEDIA_CHANGED",
            "Capture status changed. Retry.",
            409,
          );
        await store.put(dataPath(input.id), req.body);
        return ready;
      });
      await mapParts(
        Array.from({ length: partsCount(result) }, (_, index) => index),
        (index) =>
          mediaStore(result)
            .remove(partPath(result.id, index))
            .catch(() => {}),
      );
      res.json({ data: mediaView(result) });
    },
  );
  router.post("/products/:id/media", async (req, res) => {
    const result = await db.transaction(async (tx) => {
      const product = await tx.orm.public.Product.where({
        id: idInput.parse(req.params.id),
        sellerId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!product)
        throw new ShopError("LISTING_NOT_FOUND", "Listing not found.", 404);
      if (product.reviewStatus === "SUSPENDED")
        throw new ShopError(
          "LISTING_SUSPENDED",
          "This listing is suspended.",
          403,
        );
      const input = inputSchema.parse(req.body);
      const existing = await tx.orm.public.ProductMedia.where({
        id: input.id,
      }).first();
      if (existing) {
        if (
          existing.productId !== product.id ||
          existing.uploadedById !== req.account.id
        )
          throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
        if (
          existing.checksumSha256 !== input.checksumSha256 ||
          Number(existing.sizeBytes) !== input.sizeBytes ||
          existing.contentType !== input.contentType ||
          ["DELETED", "REJECTED"].includes(existing.status)
        )
          throw new ShopError(
            "MEDIA_CHANGED",
            "This capture cannot be reused. Retake it.",
          );
        return {
          code: 200,
          media: existing,
          parts:
            existing.status === "READY" ? [] : await uploadedParts(existing),
        };
      }
      if (product.mediaReady)
        throw new ShopError(
          "LISTING_IN_REVIEW",
          "Return this listing to draft before adding captures.",
          409,
        );
      const rows = await tx.orm.public.ProductMedia.where({
        productId: product.id,
      })
        .select("id", "status", "checksumSha256")
        .all();
      if (rows.filter((r) => r.status !== "DELETED").length >= MAX_MEDIA)
        throw new ShopError(
          "MEDIA_LIMIT",
          "A listing can have at most twelve captures.",
          400,
        );
      const duplicate = rows.find(
        (r) => r.checksumSha256 === input.checksumSha256,
      );
      if (duplicate)
        throw new ShopError(
          "MEDIA_DUPLICATE",
          "This capture is already attached. Take a different capture.",
          400,
        );
      const store = mediaStore(input);
      const media = await tx.orm.public.ProductMedia.create({
        id: input.id,
        productId: product.id,
        uploadedById: req.account.id,
        mediaType: input.contentType === "image/jpeg" ? "IMAGE" : "SHORT_VIDEO",
        status: "UPLOADING",
        storageProvider: store.provider,
        bucketName: store.bucket,
        objectKey: `${input.id}.bin`,
        contentType: input.contentType,
        sizeBytes: BigInt(input.sizeBytes),
        checksumSha256: input.checksumSha256,
        capturedAt: new Date(input.capturedAt),
        captureSource: "CAMERA",
        durationSeconds: input.durationSeconds ?? null,
      });
      return { code: 201, media, parts: [] };
    });
    res.status(result.code).json({
      data: {
        ...mediaView(result.media),
        chunkSize: CHUNK_SIZE,
        uploadedParts: result.parts,
      },
    });
  });
  router.put(
    "/products/:id/media/:mediaId/chunks/:index",
    raw({ type: "application/octet-stream", limit: "256kb" }),
    async (req, res) => {
      const { media } = await ownMedia(req);
      if (media.status === "READY") return res.status(204).end();
      if (media.status !== "UPLOADING")
        throw new ShopError(
          "MEDIA_NOT_UPLOADABLE",
          "This capture is not accepting chunks.",
        );
      const index = z.coerce
        .number()
        .int()
        .min(0)
        .max(partsCount(media) - 1)
        .parse(req.params.index);
      const expected = Math.min(
        CHUNK_SIZE,
        Number(media.sizeBytes) - index * CHUNK_SIZE,
      );
      if (!Buffer.isBuffer(req.body) || req.body.length !== expected)
        throw new ShopError(
          "MEDIA_CHUNK_SIZE",
          "Capture chunk size is incorrect.",
          400,
        );
      await mediaStore(media).put(partPath(media.id, index), req.body);
      res.status(204).end();
    },
  );
  router.post("/products/:id/media/:mediaId/complete", async (req, res) => {
    const result = await db.transaction(async (tx) => {
      const product = await tx.orm.public.Product.where({
        id: idInput.parse(req.params.id),
        sellerId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!product)
        throw new ShopError("LISTING_NOT_FOUND", "Listing not found.", 404);
      if (product.reviewStatus === "SUSPENDED")
        throw new ShopError(
          "LISTING_SUSPENDED",
          "This listing is suspended.",
          403,
        );
      const media = await tx.orm.public.ProductMedia.where({
        id: idInput.parse(req.params.mediaId),
        productId: product.id,
        uploadedById: req.account.id,
      }).first();
      if (!media || media.status === "DELETED")
        throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
      if (product.mediaReady && media.status !== "READY")
        throw new ShopError(
          "LISTING_IN_REVIEW",
          "Return this listing to draft before changing captures.",
          409,
        );
      if (media.status === "READY") return media;
      if (media.status !== "UPLOADING")
        throw new ShopError(
          "MEDIA_NOT_UPLOADABLE",
          "This capture cannot be completed.",
        );
      const parts = await uploadedParts(media);
      if (parts.length !== partsCount(media))
        throw new ShopError(
          "MEDIA_INCOMPLETE",
          "Some capture chunks are still missing.",
        );
      const bytes = Buffer.concat(
        await mapParts(parts, (i) =>
          mediaStore(media).read(partPath(media.id, i)),
        ),
      );
      if (
        bytes.length !== Number(media.sizeBytes) ||
        createHash("sha256").update(bytes).digest("hex") !==
          media.checksumSha256
      )
        throw new ShopError(
          "MEDIA_CHECKSUM",
          "Capture verification failed. Retry the upload.",
          400,
        );
      await validateBytes(bytes, media.contentType);
      await mediaStore(media).put(dataPath(media.id), bytes);
      const ready = await tx.orm.public.ProductMedia.where({
        id: media.id,
        status: "UPLOADING",
      }).update({ status: "READY" });
      if (!ready)
        throw new ShopError(
          "MEDIA_CHANGED",
          "Capture status changed. Reload before continuing.",
        );
      await mapParts(parts, (index) =>
        mediaStore(media)
          .remove(partPath(media.id, index))
          .catch(() => {}),
      );
      return ready;
    });
    res.json({ data: mediaView(result) });
  });
  router.delete("/products/:id/media/:mediaId", async (req, res) => {
    await db.transaction(async (tx) => {
      const product = await tx.orm.public.Product.where({
        id: idInput.parse(req.params.id),
        sellerId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!product)
        throw new ShopError("LISTING_NOT_FOUND", "Listing not found.", 404);
      if (product.reviewStatus === "SUSPENDED")
        throw new ShopError(
          "LISTING_SUSPENDED",
          "This listing is suspended.",
          403,
        );
      const media = await tx.orm.public.ProductMedia.where({
        id: idInput.parse(req.params.mediaId),
        productId: product.id,
        uploadedById: req.account.id,
      }).first();
      if (!media)
        throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
      if (media.status === "DELETED") return;
      await tx.orm.public.ProductMedia.where({ id: media.id }).update({
        status: "DELETED",
      });
      await tx.orm.public.Product.where({ id: product.id }).update({
        mediaReady: false,
        status: "DRAFT",
        reviewStatus: "DRAFT",
      });
    });
    res.status(204).end();
  });
  return router;
}
export function publicMediaRouter({ db }) {
  const router = Router();
  router.get("/:mediaId", async (req, res) => {
    const id = idInput.parse(req.params.mediaId);
    const media = await db.orm.public.ProductMedia.where({
      id,
      status: "READY",
      captureSource: "CAMERA",
    }).first();
    if (!media)
      throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
    const product = await db.orm.public.Product.where({ id: media.productId })
      .include("seller", (s) => s.include("sellerProfile"))
      .first();
    const visible =
      product?.status === "ACTIVE" &&
      product.reviewStatus === "APPROVED" &&
      product.mediaReady &&
      product.seller.isActive &&
      product.seller.sellerProfile &&
      !product.seller.sellerProfile.deletedAt &&
      product.seller.sellerProfile.verificationStatus === "VERIFIED" &&
      product.seller.sellerProfile.dashboardEnabled;
    if (!visible) {
      const session = await findSession(db, req);
      if (
        !session?.user.isActive ||
        (session.user.id !== product?.sellerId &&
          !session.user.roles.some((r) => r.role === "ADMIN"))
      )
        throw new ShopError("MEDIA_NOT_FOUND", "Capture not found.", 404);
    }
    const file = media.objectKey;
    const store = mediaStore(media);
    const size = await store.size(file);
    if (size === null)
      throw new ShopError(
        "MEDIA_FILE_MISSING",
        "Capture is temporarily unavailable.",
        404,
      );
    res.set({
      "Content-Type": media.contentType,
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": visible ? "public, max-age=60" : "private, no-store",
      "Accept-Ranges": "bytes",
    });
    const range = mediaRange(req.headers.range, size);
    if (!range)
      return res.status(416).set("Content-Range", `bytes */${size}`).end();
    const { start, end } = range;
    if (range.partial)
      res.status(206).set("Content-Range", `bytes ${start}-${end}/${size}`);
    res.set("Content-Length", String(end - start + 1));
    if (req.method === "HEAD") return res.end();
    const stream = await store.stream(file, start, end);
    stream.on("error", () => {
      if (!res.headersSent) res.sendStatus(404);
      else res.destroy();
    });
    stream.pipe(res);
  });
  return router;
}
