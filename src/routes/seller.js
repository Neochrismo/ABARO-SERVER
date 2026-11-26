import {
  shippingDetailsInput,
  saveShipping,
  readShipping,
} from "../lib/shipment.js";
import { requireSellerDashboard } from "../lib/workspaces.js";
import { audit } from "../lib/admin.js";
import { sellerVerificationRouter } from "./seller-verification.js";
import {
  requireVerifiedProfile,
  consumeListingSlot,
} from "../lib/seller-verification.js";
import { liveMediaRouter } from "./live-media.js";
import { requireCameraMedia } from "../lib/live-media.js";
import { profileInput, ShopError, shopUpdate } from "../lib/shop-settings.js";
import { shopRequestRouter } from "./shop-requests.js";
import { Router } from "express";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import {
  requireSession,
  requireOrigin,
  isUniqueError,
} from "../middleware/session.js";

const optionalText = (max) => z.string().trim().max(max).optional();
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a two-letter country code, for example NG.");
const units = [
  "KG",
  "GRAM",
  "TONNE",
  "BAG",
  "SACK",
  "BASKET",
  "BUNCH",
  "CRATE",
  "PIECE",
  "LITRE",
  "BUNDLE",
  "OTHER",
];
const decimal = (whole, fraction) =>
  z
    .string()
    .regex(
      new RegExp(
        `^(?:0|[1-9][0-9]{0,${whole - 1}})(?:\\.[0-9]{1,${fraction}})?$`,
      ),
      `Use a positive decimal with up to ${fraction} decimal places.`,
    );
const money = decimal(10, 2).refine(
  (v) => Number(v) > 0,
  "Price must be greater than zero.",
);
const quantity = decimal(9, 3);
const scaledQuantity = (value) => {
  if (!/^[0-9]{1,9}(?:\.[0-9]{1,3})?$/.test(String(value)))
    throw new Error("Invalid quantity");
  const [whole, fraction = ""] = String(value).split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
};
const positiveQuantity = quantity.refine(
  (v) => Number(v) > 0,
  "Minimum quantity must be greater than zero.",
);
const hasPublishableStock = (value) => {
  try {
    return (
      scaledQuantity(value.stockQuantity) >=
      scaledQuantity(value.minOrderQuantity)
    );
  } catch {
    return false;
  }
};
const image = z
  .string()
  .max(2048)
  .refine((v) => {
    if (/^\/(?!\/)/.test(v)) return !v.includes("\\");
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  }, "Use an HTTPS image URL or a local path starting with /.");
const deliveryMode = z.enum([
  "FLEXIBLE",
  "SELLER_DELIVERY",
  "PLATFORM_OPTIONS",
]);
const listingInput = z
  .object({
    shippingDetails: shippingDetailsInput.nullable().optional(),
    deliveryMode: deliveryMode.default("FLEXIBLE"),
    clientDraftId: z.string().uuid().optional(),
    categoryId: z.string().uuid(),
    subcategoryId: z.string().uuid(),
    catalogueProductId: z.string().uuid().optional(),
    customProductName: z.string().trim().min(2).max(100).optional(),
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(10000),
    grade: optionalText(80),
    price: money,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/),
    unit: z.enum(units),
    unitLabel: optionalText(30),
    stockQuantity: quantity,
    minOrderQuantity: positiveQuantity.default("1"),
    images: z
      .array(image)
      .max(0, "Use the live camera instead of image links.")
      .default([]),
    originCountry: country,
    originState: optionalText(100),
    originLga: optionalText(100),
    status: z.enum(["DRAFT", "ACTIVE"]).default("DRAFT"),
  })
  .strict()
  .refine((v) => v.unit !== "OTHER" || Boolean(v.unitLabel?.trim()), {
    message: "Enter a specific unit, for example carton.",
    path: ["unitLabel"],
  })
  .refine(
    (v) => Boolean(v.catalogueProductId) !== Boolean(v.customProductName),
    {
      message: "Choose a product or enter a new product name, but not both.",
      path: ["catalogueProductId"],
    },
  )
  .refine((v) => v.status !== "ACTIVE" || hasPublishableStock(v), {
    message:
      "Publishing requires stock at least equal to the minimum order quantity.",
    path: ["stockQuantity"],
  });
const editInput = z
  .object({
    shippingDetails: shippingDetailsInput.nullable().optional(),
    deliveryMode: deliveryMode.optional(),
    expectedUpdatedAt: z.string().datetime(),
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(10000),
    grade: optionalText(80),
    price: money,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/),
    unit: z.enum(units),
    unitLabel: optionalText(30),
    stockQuantity: quantity,
    minOrderQuantity: positiveQuantity,
    originCountry: country,
    originState: optionalText(100),
    originLga: optionalText(100),
  })
  .strict()
  .refine((v) => v.unit !== "OTHER" || Boolean(v.unitLabel?.trim()), {
    message: "Enter a specific unit name.",
    path: ["unitLabel"],
  });
const statusInput = z
  .object({ status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]) })
  .strict();
const pageValue = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .transform(Number)
  .pipe(z.number().int().max(10000))
  .default(1);
const pageInput = z.object({ page: pageValue }).strict();
const slugify = (v) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70) || "seller";
const fail = (res, code, message, status = 400) =>
  res.status(status).json({ error: { code, message } });
const profileFields = [
  "dashboardEnabled",
  "id",
  "kind",
  "displayName",
  "slug",
  "description",
  "country",
  "state",
  "lga",
  "verificationStatus",
  "deletedAt",
  "updatedAt",
  "verificationNote",
  "verifiedAt",
];
const listingFields = [
  "shippingDetails",
  "deliveryMode",
  "id",
  "reviewStatus",
  "reviewNote",
  "reviewedAt",
  "clientDraftId",
  "mediaReady",
  "updatedAt",
  "subcategoryId",
  "catalogueProductId",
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
  "images",
  "originCountry",
  "originState",
  "originLga",
  "status",
  "createdAt",
];
function serializeListing(p) {
  return {
    ...p,
    shippingDetails: readShipping(p.shippingDetails, p.unit),
    price: String(p.price),
    stockQuantity: String(p.stockQuantity),
    reservedQuantity: String(p.reservedQuantity),
    minOrderQuantity: String(p.minOrderQuantity),
  };
}
export function sellerRouter({ db, origins }) {
  const router = Router();
  router.use(
    requireOrigin(origins),
    requireSession(db, { sellerProfile: true }),
  );
  router.use("/profile/requests", shopRequestRouter({ db }));
  router.use("/verification", sellerVerificationRouter({ db }));
  router.get("/profile", async (req, res) => {
    const profile = await db.orm.public.SellerProfile.where({
      sellerId: req.account.id,
    })
      .select(...profileFields)
      .include("verificationSubmissions", (s) =>
        s.where({ state: "PENDING" }).select("id").limit(1),
      )
      .first();
    res.json({
      data: {
        profile: profile
          ? {
              ...profile,
              verificationSubmissions: undefined,
              verificationUnderReview:
                profile.verificationSubmissions.length > 0,
              name: req.account.name,
            }
          : null,
      },
    });
  });
  router.post("/profile", async (req, res) => {
    const input = profileInput.parse(req.body);
    try {
      const profile = await db.transaction(async (tx) => {
        const existing = await tx.orm.public.SellerProfile.where({
          sellerId: req.account.id,
        }).first();
        if (existing) return null;
        await tx.orm.public.User.where({ id: req.account.id }).update({
          name: input.name,
        });
        const created = await tx.orm.public.SellerProfile.select(
          ...profileFields,
        ).create({
          sellerId: req.account.id,
          kind: input.kind,
          displayName: input.displayName,
          slug: `${slugify(input.displayName)}-${randomUUID().slice(0, 8)}`,
          description: input.description || null,
          country: input.country,
          state: input.state || null,
          lga: input.lga || null,
        });
        const role = await tx.orm.public.UserRole.where({
          userId: req.account.id,
          role: "SELLER",
        }).first();
        if (!role)
          await tx.orm.public.UserRole.create({
            userId: req.account.id,
            role: "SELLER",
          });
        return created;
      });
      if (!profile)
        return fail(
          res,
          "PROFILE_EXISTS",
          "You already have a seller profile.",
          409,
        );
      res
        .status(201)
        .json({ data: { profile: { ...profile, name: input.name } } });
    } catch (error) {
      if (isUniqueError(error))
        return fail(
          res,
          "PROFILE_EXISTS",
          "A seller profile already exists. Reload to continue.",
          409,
        );
      throw error;
    }
  });
  router.patch("/profile", async (req, res) => {
    const input = profileInput.parse(req.body);
    const profile = await db.transaction(async (tx) => {
      const existing = await tx.orm.public.SellerProfile.where({
        sellerId: req.account.id,
      })
        .forNoKeyUpdate()
        .first();
      if (!existing) return null;
      const pendingVerification =
        await tx.orm.public.SellerVerificationSubmission.where({
          profileId: existing.id,
          state: "PENDING",
        }).first();
      if (pendingVerification)
        throw new ShopError(
          "VERIFICATION_UNDER_REVIEW",
          "Your verification is under review. Shop details can be edited after the review is complete.",
          409,
        );
      if (existing.deletedAt)
        throw new ShopError("SHOP_CLOSED", "This shop has been closed.", 403);
      if (existing.verificationStatus === "VERIFIED")
        throw new ShopError(
          "SHOP_REQUEST_REQUIRED",
          "Verified shop details require an edit request from Profile Settings.",
          403,
        );
      const updated = await tx.orm.public.SellerProfile.where({
        id: existing.id,
        sellerId: req.account.id,
      })
        .where((p) => p.verificationStatus.neq("VERIFIED"))
        .where((p) => p.deletedAt.isNull())
        .select(...profileFields)
        .update({
          ...shopUpdate(input),
          verificationStatus: "PENDING",
          dashboardEnabled: false,
        });
      if (!updated)
        throw new ShopError(
          "SHOP_CHANGED",
          "Shop status changed. Reload and try again.",
        );
      await tx.orm.public.User.where({ id: req.account.id }).update({
        name: input.name,
      });
      const role = await tx.orm.public.UserRole.where({
        userId: req.account.id,
        role: "SELLER",
      }).first();
      if (!role)
        await tx.orm.public.UserRole.create({
          userId: req.account.id,
          role: "SELLER",
        });
      return updated;
    });
    if (!profile)
      return fail(res, "NOT_FOUND", "Create your seller profile first.", 404);
    res.json({ data: { profile: { ...profile, name: input.name } } });
  });
  router.use(async (req, res, next) => {
    if (!req.account.roles.some((r) => r.role === "SELLER"))
      return fail(
        res,
        "SELLER_REQUIRED",
        "Create a seller profile first.",
        403,
      );
    const profile = req.account.sellerProfile;
    if (!profile)
      return fail(
        res,
        "SELLER_REQUIRED",
        "Create a seller profile first.",
        403,
      );
    if (profile.deletedAt)
      return fail(res, "SHOP_CLOSED", "This shop has been closed.", 403);
    const completeness = profileInput.safeParse({
      name: req.account.name,
      kind: profile.kind,
      displayName: profile.displayName,
      description: profile.description,
      country: profile.country,
      state: profile.state,
      lga: profile.lga,
    });
    if (!completeness.success)
      return fail(
        res,
        "PROFILE_INCOMPLETE",
        "Complete all required seller details before listing products.",
        403,
      );
    next();
  });
  router.use(liveMediaRouter({ db }));
  router.get("/dashboard", async (req, res) => {
    const profile = await requireSellerDashboard(db, req.account.id);
    const [orders, listings, pending] = await Promise.all([
      db.orm.public.SellerOrder.where({ sellerId: req.account.id }).aggregate(
        (a) => ({ total: a.count() }),
      ),
      db.orm.public.Product.where({
        sellerId: req.account.id,
        status: "ACTIVE",
        reviewStatus: "APPROVED",
      }).aggregate((a) => ({ total: a.count() })),
      db.orm.public.SellerOrder.where({
        sellerId: req.account.id,
        status: "PENDING",
      }).aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data: {
        profile: {
          displayName: profile.displayName,
          verificationStatus: profile.verificationStatus,
          dashboardEnabled: profile.dashboardEnabled,
        },
        counts: {
          orders: orders.total,
          activeListings: listings.total,
          pendingOrders: pending.total,
        },
      },
    });
  });
  router.get("/products/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const product = await db.orm.public.Product.where({
      id,
      sellerId: req.account.id,
    })
      .select(...listingFields)
      .include("catalogueProduct", (c) =>
        c
          .select("id", "name", "slug", "commonName")
          .include("subcategory", (s) =>
            s
              .select("id", "name", "slug")
              .include("category", (c) => c.select("id", "name", "slug")),
          ),
      )
      .include("media", (m) =>
        m
          .where({ captureSource: "CAMERA" })
          .where((m) => m.status.neq("DELETED"))
          .select(
            "id",
            "mediaType",
            "status",
            "capturedAt",
            "durationSeconds",
            "contentType",
          )
          .orderBy((m) => m.createdAt.asc()),
      )
      .first();
    if (!product) return fail(res, "NOT_FOUND", "Listing not found.", 404);
    const available =
      scaledQuantity(product.stockQuantity) -
      scaledQuantity(product.reservedQuantity);
    const fraction = String(available % 1000n)
      .padStart(3, "0")
      .replace(/0+$/, "");
    res.json({
      data: {
        ...serializeListing(product),
        availableQuantity: `${available / 1000n}${fraction ? `.${fraction}` : ""}`,
        publiclyVisible:
          product.status === "ACTIVE" &&
          product.reviewStatus === "APPROVED" &&
          product.mediaReady &&
          available > 0n &&
          req.account.sellerProfile.verificationStatus === "VERIFIED" &&
          req.account.sellerProfile.dashboardEnabled,
        shop: {
          displayName: req.account.sellerProfile.displayName,
          ratingAvg: req.account.sellerProfile.ratingAvg,
          ratingCount: req.account.sellerProfile.ratingCount,
          verificationStatus: req.account.sellerProfile.verificationStatus,
        },
        media: product.media.map((m) => ({
          ...m,
          url: m.status === "READY" ? `/api/media/${m.id}` : null,
        })),
      },
    });
  });
  router.get("/products", async (req, res) => {
    const { page } = pageInput.parse(req.query);
    const query = db.orm.public.Product.where({ sellerId: req.account.id });
    const [rows, counts] = await Promise.all([
      query
        .select(...listingFields)
        .include("catalogueProduct", (c) =>
          c
            .select("name", "slug")
            .include("subcategory", (sub) =>
              sub
                .select("id", "name")
                .include("category", (cat) => cat.select("id", "name")),
            ),
        )
        .orderBy([(p) => p.createdAt.desc(), (p) => p.id.asc()])
        .limit(20)
        .offset((page - 1) * 20)
        .all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data: rows.map(serializeListing),
      pagination: {
        page,
        limit: 20,
        total: counts.total,
        hasNextPage: page * 20 < counts.total,
      },
    });
  });
  router.post("/products", async (req, res) => {
    const input = listingInput.parse(req.body);
    if (input.status === "ACTIVE")
      return fail(
        res,
        "LIVE_MEDIA_REQUIRED",
        "Save a draft, record and upload the required camera captures, then publish.",
      );
    if (input.clientDraftId) {
      const existing = await db.orm.public.Product.where({
        clientDraftId: input.clientDraftId,
      })
        .select(...listingFields, "sellerId")
        .first();
      if (existing) {
        if (existing.sellerId !== req.account.id)
          return fail(res, "NOT_FOUND", "Draft not found.", 404);
        return res.json({ data: serializeListing(existing) });
      }
    }
    const subcategory = await db.orm.public.Subcategory.where({
      id: input.subcategoryId,
      categoryId: input.categoryId,
    })
      .include("category", (c) => c.select("slug"))
      .first();
    if (!subcategory)
      return fail(
        res,
        "INVALID_SUBCATEGORY",
        "Choose a subcategory belonging to the selected category.",
      );
    let selected = null;
    if (input.catalogueProductId) {
      selected = await db.orm.public.CatalogueProduct.where({
        id: input.catalogueProductId,
      }).first();
      if (!selected)
        return fail(
          res,
          "CATALOGUE_NOT_FOUND",
          "Choose an existing catalogue product.",
          404,
        );
      if (selected.subcategoryId !== subcategory.id)
        return fail(
          res,
          "PRODUCT_CATEGORY_MISMATCH",
          "The product must belong to the selected subcategory.",
        );
    }
    const customName = input.customProductName
      ?.normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim();
    if (customName && customName.length < 2)
      return fail(
        res,
        "INVALID_PRODUCT_NAME",
        "Enter a product name with at least two characters.",
      );
    const create = async () =>
      db.transaction(async (tx) => {
        let catalogue = selected;
        if (!catalogue) {
          const escapedName = customName.replace(/[\\%_]/g, (c) => `\\${c}`);
          catalogue = await tx.orm.public.CatalogueProduct.where({
            subcategoryId: subcategory.id,
          })
            .where((p) => p.name.ilike(escapedName))
            .first();
          if (!catalogue) {
            // A deterministic suffix makes concurrent submissions converge without merging distinct names.
            const suffix = createHash("sha256")
              .update(customName.toLowerCase())
              .digest("hex")
              .slice(0, 16);
            catalogue = await tx.orm.public.CatalogueProduct.create({
              name: customName,
              slug: `${subcategory.category.slug}-${subcategory.slug}-${slugify(customName)}-${suffix}`,
              description: "",
              subcategoryId: subcategory.id,
            });
          }
        }
        const product = await tx.orm.public.Product.select(
          ...listingFields,
        ).create({
          clientDraftId: input.clientDraftId ?? null,
          sellerId: req.account.id,
          catalogueProductId: catalogue.id,
          subcategoryId: catalogue.subcategoryId,
          deliveryMode: input.deliveryMode,
          title: input.title,
          slug: `${slugify(input.title)}-${randomUUID().slice(0, 8)}`,
          description: input.description,
          shippingDetails: saveShipping(input.shippingDetails, input.unit),
          grade: input.grade || null,
          price: input.price,
          currency: input.currency,
          unit: input.unit,
          unitLabel: input.unit === "OTHER" ? input.unitLabel : null,
          stockQuantity: input.stockQuantity,
          reservedQuantity: "0",
          minOrderQuantity: input.minOrderQuantity,
          images: input.images,
          originCountry: input.originCountry,
          originState: input.originState || null,
          originLga: input.originLga || null,
          status: input.status,
        });
        return {
          ...serializeListing(product),
          catalogueProduct: {
            id: catalogue.id,
            name: catalogue.name,
            slug: catalogue.slug,
          },
        };
      });
    let product;
    try {
      product = await create();
    } catch (error) {
      if (input.clientDraftId && isUniqueError(error)) {
        const existing = await db.orm.public.Product.where({
          clientDraftId: input.clientDraftId,
          sellerId: req.account.id,
        })
          .select(...listingFields)
          .first();
        if (existing) return res.json({ data: serializeListing(existing) });
      }
      if (!customName || !isUniqueError(error)) throw error;
      // The first transaction rolls back; retry can read a catalogue identity created concurrently.
      product = await create();
    }
    res.status(201).json({ data: product });
  });
  router.patch("/products/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const input = editInput.parse(req.body);
    const current = await db.orm.public.Product.where({
      id,
      sellerId: req.account.id,
    }).first();
    if (!current) return fail(res, "NOT_FOUND", "Listing not found.", 404);
    if (
      scaledQuantity(input.stockQuantity) <
      scaledQuantity(current.reservedQuantity)
    )
      return fail(
        res,
        "STOCK_RESERVED",
        "Stock cannot be lower than the quantity already reserved by buyers.",
      );
    if (
      input.currency !== current.currency ||
      input.unit !== current.unit ||
      (input.unitLabel || null) !== current.unitLabel
    ) {
      const orders = await db.orm.public.OrderItem.where({
        productId: id,
      }).aggregate((a) => ({ total: a.count() }));
      if (orders.total || scaledQuantity(current.reservedQuantity) > 0n)
        return fail(
          res,
          "UNIT_LOCKED",
          "Currency and selling unit cannot change once buyers have reserved or ordered this listing.",
        );
    }
    const { expectedUpdatedAt, ...fields } = input;
    // A retry after a lost response is successful if the requested draft is already stored.
    const canonical = (value) =>
      String(value)
        .replace(/(\.[0-9]*?)0+$/, "$1")
        .replace(/\.$/, "");
    if (current.reviewStatus === "SUSPENDED")
      return fail(
        res,
        "LISTING_SUSPENDED",
        "This listing is suspended. Contact support before editing it.",
        403,
      );
    const sameShipping =
      JSON.stringify(readShipping(current.shippingDetails, current.unit)) ===
      JSON.stringify(readShipping(input.shippingDetails, input.unit));
    const same =
      sameShipping &&
      current.status === "DRAFT" &&
      !current.mediaReady &&
      (!input.deliveryMode || current.deliveryMode === input.deliveryMode) &&
      ["title", "description", "currency", "unit", "originCountry"].every(
        (k) => current[k] === input[k],
      ) &&
      ["grade", "originState", "originLga"].every(
        (k) => (current[k] || "") === (input[k] || ""),
      ) &&
      (current.unitLabel || "") ===
        (input.unit === "OTHER" ? input.unitLabel : "") &&
      ["price", "stockQuantity", "minOrderQuantity"].every(
        (k) => canonical(current[k]) === canonical(input[k]),
      );
    if (same) return res.json({ data: serializeListing(current) });
    const saved = await db.orm.public.Product.where({
      id,
      sellerId: req.account.id,
      updatedAt: new Date(expectedUpdatedAt),
    })
      .where((p) => p.reservedQuantity.lte(input.stockQuantity))
      .select(...listingFields)
      .update({
        ...fields,
        shippingDetails: saveShipping(input.shippingDetails, input.unit),
        grade: input.grade || null,
        unitLabel: input.unit === "OTHER" ? input.unitLabel : null,
        originState: input.originState || null,
        originLga: input.originLga || null,
        images: [],
        mediaReady: false,
        status: "DRAFT",
        reviewStatus: "DRAFT",
      });
    if (!saved)
      return fail(
        res,
        "LISTING_CHANGED",
        "This listing changed while you were editing it. Reload its latest details before saving.",
        409,
      );
    res.json({ data: serializeListing(saved) });
  });
  router.patch("/products/:id/status", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { status } = statusInput.parse(req.body);
    const product = await db.transaction(async (tx) => {
      const verifiedProfile =
        status === "ACTIVE"
          ? await requireVerifiedProfile(tx, req.account.id, { lock: true })
          : null;
      const query = tx.orm.public.Product.where({
        id,
        sellerId: req.account.id,
      });
      const existing = await query.forNoKeyUpdate().first();
      if (!existing)
        throw new ShopError("NOT_FOUND", "Listing not found.", 404);
      if (existing.reviewStatus === "SUSPENDED" && status !== "ARCHIVED")
        throw new ShopError(
          "LISTING_SUSPENDED",
          "An administrator must restore this listing.",
          403,
        );
      if (
        status === "ACTIVE" &&
        !readShipping(existing.shippingDetails, existing.unit)
      )
        throw new ShopError(
          "SHIPPING_DETAILS_REQUIRED",
          "Add shipping weight and handling details before submitting.",
          400,
        );
      if (
        status === "ACTIVE" &&
        existing.mediaReady &&
        ["PENDING", "APPROVED"].includes(existing.reviewStatus)
      )
        return existing;
      if (
        status === "ACTIVE" &&
        scaledQuantity(existing.stockQuantity) -
          scaledQuantity(existing.reservedQuantity) <
          scaledQuantity(existing.minOrderQuantity)
      )
        throw new ShopError(
          "INSUFFICIENT_STOCK",
          "Available stock must meet the minimum order quantity.",
          400,
        );
      if (status === "ACTIVE") {
        await requireCameraMedia(tx, id);
        await consumeListingSlot(tx, verifiedProfile, existing);
      }
      const saved = await query
        .select(...listingFields)
        .update({
          status: status === "ACTIVE" ? "DRAFT" : status,
          mediaReady: status === "ACTIVE",
          reviewStatus:
            existing.reviewStatus === "SUSPENDED"
              ? "SUSPENDED"
              : status === "ACTIVE"
                ? "PENDING"
                : "DRAFT",
        });
      if (status === "ACTIVE")
        await audit(tx, req.account.id, "LISTING_SUBMIT", "Product", id, {
          title: existing.title,
        });
      return saved;
    });
    res.json({ data: serializeListing(product) });
  });
  return router;
}
