import { readShipping } from "../lib/shipment.js";
import { requireVerifiedProfile } from "../lib/seller-verification.js";
import { Router } from "express";
import { z } from "zod";
import { requireOrigin, requireSession } from "../middleware/session.js";
import { requireCameraMedia } from "../lib/live-media.js";
import { ShopError } from "../lib/shop-settings.js";
import {
  requireAdmin,
  audit,
  assertIndependent,
  requireChanged,
  scaled,
} from "../lib/admin.js";
const fields = [
  "shippingDetails",
  "id",
  "title",
  "slug",
  "description",
  "grade",
  "price",
  "currency",
  "unit",
  "unitLabel",
  "stockQuantity",
  "reservedQuantity",
  "minOrderQuantity",
  "originCountry",
  "originState",
  "originLga",
  "sellerId",
  "status",
  "reviewStatus",
  "reviewNote",
  "reviewedAt",
  "reviewedById",
  "mediaReady",
  "updatedAt",
  "createdAt",
];
const serialize = (p) => ({
  ...p,
  price: String(p.price),
  stockQuantity: String(p.stockQuantity),
  reservedQuantity: String(p.reservedQuantity),
  minOrderQuantity: String(p.minOrderQuantity),
});
export function listingReviewRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db), requireAdmin);
  router.get("/", async (req, res) => {
    const { status, page } = z
      .object({
        status: z
          .enum([
            "ALL",
            "DRAFT",
            "PENDING",
            "APPROVED",
            "CHANGES_REQUESTED",
            "SUSPENDED",
          ])
          .default("PENDING"),
        page: z.coerce.number().int().min(1).max(10000).default(1),
      })
      .strict()
      .parse(req.query);
    let query = db.orm.public.Product;
    if (status !== "ALL") query = query.where({ reviewStatus: status });
    const [rows, totals] = await Promise.all([
      query
        .select(...fields)
        .include("seller", (s) =>
          s
            .select("name", "email", "isActive")
            .include("sellerProfile", (p) =>
              p.select("displayName", "verificationStatus", "deletedAt"),
            ),
        )
        .include("catalogueProduct", (p) =>
          p
            .select("name")
            .include("subcategory", (s) =>
              s.select("name").include("category", (c) => c.select("name")),
            ),
        )
        .orderBy((p) => p.updatedAt.desc())
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data: rows.map(serialize),
      pagination: {
        page,
        total: totals.total,
        hasNextPage: page * 20 < totals.total,
      },
    });
  });
  router.get("/:id/media", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data = await db.orm.public.ProductMedia.where({
      productId: id,
      status: "READY",
      captureSource: "CAMERA",
    })
      .select("id", "mediaType", "capturedAt", "durationSeconds")
      .all();
    res.json({ data: data.map((m) => ({ ...m, status: "READY" })) });
  });
  router.patch("/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const input = z
      .object({
        decision: z.enum(["APPROVE", "RETURN", "SUSPEND", "RESTORE"]),
        expectedUpdatedAt: z.string().datetime(),
        reviewNote: z.string().trim().min(3).max(2000),
      })
      .strict()
      .parse(req.body);
    const result = await db.transaction(async (tx) => {
      const initial = await tx.orm.public.Product.where({ id }).first();
      if (!initial) throw new ShopError("NOT_FOUND", "Listing not found.", 404);
      if (input.decision === "APPROVE")
        await requireVerifiedProfile(tx, initial.sellerId, { lock: true });
      const row = await tx.orm.public.Product.where({ id })
        .forNoKeyUpdate()
        .first();
      if (!row) throw new ShopError("NOT_FOUND", "Listing not found.", 404);
      assertIndependent(req.account.id, row.sellerId);
      if (
        ["APPROVE", "RETURN"].includes(input.decision) &&
        row.reviewStatus !== "PENDING"
      )
        throw new ShopError(
          "NOT_PENDING",
          "This listing is no longer awaiting review.",
          409,
        );
      if (input.decision === "RESTORE" && row.reviewStatus !== "SUSPENDED")
        throw new ShopError(
          "NOT_SUSPENDED",
          "Only suspended listings can be restored.",
          409,
        );
      if (input.decision === "APPROVE") {
        const seller = await tx.orm.public.User.where({ id: row.sellerId })
          .include("sellerProfile")
          .first();
        if (
          !seller?.isActive ||
          !seller.sellerProfile ||
          seller.sellerProfile.deletedAt
        )
          throw new ShopError(
            "SHOP_UNAVAILABLE",
            "This seller account or shop is unavailable.",
            409,
          );
        if (!readShipping(row.shippingDetails, row.unit))
          throw new ShopError(
            "SHIPPING_DETAILS_REQUIRED",
            "Return this listing to the seller to add shipping weight and handling details.",
            409,
          );
        await requireCameraMedia(tx, id);
        if (
          scaled(row.stockQuantity) - scaled(row.reservedQuantity) <
          scaled(row.minOrderQuantity)
        )
          throw new ShopError(
            "INSUFFICIENT_STOCK",
            "Available stock is below the minimum order.",
            409,
          );
      }
      const approved = input.decision === "APPROVE";
      const reviewStatus = {
        APPROVE: "APPROVED",
        RETURN: "CHANGES_REQUESTED",
        SUSPEND: "SUSPENDED",
        RESTORE: "DRAFT",
      }[input.decision];
      const data = requireChanged(
        await tx.orm.public.Product.where({
          id,
          updatedAt: new Date(input.expectedUpdatedAt),
        })
          .select("id", "status", "reviewStatus")
          .update({
            status: approved ? "ACTIVE" : "DRAFT",
            reviewStatus,
            mediaReady: approved,
            reviewNote: input.reviewNote,
            reviewedById: req.account.id,
            reviewedAt: new Date(),
          }),
      );
      await audit(
        tx,
        req.account.id,
        `LISTING_${input.decision}`,
        "Product",
        id,
        {
          from: row.reviewStatus,
          to: reviewStatus,
          note: input.reviewNote,
          title: row.title,
        },
      );
      return data;
    });
    res.json({ data: result });
  });
  return router;
}
