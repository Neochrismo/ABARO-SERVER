import { estimateFields, validEstimate } from "../lib/shipment.js";
import { Router } from "express";
import { z } from "zod";
import { requireOrigin, requireSession } from "../middleware/session.js";
import { ShopError } from "../lib/shop-settings.js";
import { audit, requireChanged } from "../lib/admin.js";
import {
  deliveryFields,
  deliveryView,
  pickupInput,
  pickupOf,
} from "../lib/delivery.js";
const uuid = z.string().uuid();
const fields = {
  ...estimateFields,
  name: z.string().trim().min(2).max(80),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  region: z.string().trim().max(100).default(""),
  city: z.string().trim().max(100).default(""),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  fee: z.string().regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/),
  estimatedDaysMin: z.number().int().min(1).max(180),
  estimatedDaysMax: z.number().int().min(1).max(180),
  isActive: z.boolean().default(true),
};
const valid = (object) =>
  object
    .refine(validEstimate, {
      message: "Enter both minimum and maximum delivery times in order.",
      path: ["estimatedMinutesMax"],
    })
    .refine((v) => v.estimatedDaysMax >= v.estimatedDaysMin, {
      message: "The maximum delivery days must be at least the minimum.",
      path: ["estimatedDaysMax"],
    })
    .refine((v) => !v.city || Boolean(v.region), {
      message: "Enter a state/region when setting city coverage.",
      path: ["region"],
    });
const createInput = valid(z.object(fields).strict()),
  updateInput = valid(
    z.object({ ...fields, expectedUpdatedAt: z.string().datetime() }).strict(),
  );
async function profileFor(db, req, lock = false) {
  let query = db.orm.public.SellerProfile.where({ sellerId: req.account.id });
  if (lock) query = query.forNoKeyUpdate();
  const profile = await query.first();
  if (!profile || profile.deletedAt)
    throw new ShopError(
      "SHOP_REQUIRED",
      "An open seller shop is required.",
      403,
    );
  return profile;
}
export function sellerDeliveryRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db));
  router.get("/pickup", async (req, res) => {
    const profile = await profileFor(db, req);
    res.json({ data: pickupOf(profile), updatedAt: profile.updatedAt });
  });
  router.put("/pickup", async (req, res) => {
    const { location, expectedUpdatedAt } = z
      .object({
        location: pickupInput,
        expectedUpdatedAt: z.string().datetime(),
      })
      .strict()
      .parse(req.body);
    const profile = await db.transaction(async (tx) => {
      const current = await profileFor(tx, req, true);
      const changed = requireChanged(
        await tx.orm.public.SellerProfile.where({
          id: current.id,
          updatedAt: new Date(expectedUpdatedAt),
        }).update({ pickupLocation: JSON.stringify(location) }),
      );
      await audit(
        tx,
        req.account.id,
        "SELLER_PICKUP_UPDATE",
        "SellerProfile",
        current.id,
        {},
      );
      return changed;
    });
    res.json({ data: pickupOf(profile), updatedAt: profile.updatedAt });
  });
  router.get("/", async (req, res) => {
    const profile = await profileFor(db, req);
    const rows = await db.orm.public.SellerDeliveryOption.where({
      profileId: profile.id,
    })
      .select(...deliveryFields)
      .orderBy([(o) => o.name.asc(), (o) => o.id.asc()])
      .all();
    res.json({
      data: rows
        .sort((a, b) => Number(b.isActive) - Number(a.isActive))
        .map(deliveryView),
      shop: { country: profile.country, region: profile.state || "" },
    });
  });
  router.post("/", async (req, res) => {
    const input = createInput.parse(req.body);
    const data = await db.transaction(async (tx) => {
      const profile = await profileFor(tx, req, true);
      const count = await tx.orm.public.SellerDeliveryOption.where({
        profileId: profile.id,
      }).aggregate((a) => ({ total: a.count() }));
      if (count.total >= 50)
        throw new ShopError(
          "DELIVERY_LIMIT",
          "Your shop can keep 50 delivery options. Edit an existing option instead.",
          409,
        );
      const row = await tx.orm.public.SellerDeliveryOption.create({
        ...input,
        region: input.region || null,
        city: input.city || null,
        profileId: profile.id,
      });
      await audit(
        tx,
        req.account.id,
        "SELLER_DELIVERY_CREATE",
        "SellerDeliveryOption",
        row.id,
        { name: row.name, currency: row.currency },
      );
      return row;
    });
    res.status(201).json({ data: deliveryView(data) });
  });
  router.patch("/:id", async (req, res) => {
    const id = uuid.parse(req.params.id),
      input = updateInput.parse(req.body);
    const data = await db.transaction(async (tx) => {
      const profile = await profileFor(tx, req, true);
      const { expectedUpdatedAt, ...changes } = input;
      const row = requireChanged(
        await tx.orm.public.SellerDeliveryOption.where({
          id,
          profileId: profile.id,
          updatedAt: new Date(expectedUpdatedAt),
        }).update({
          ...changes,
          region: changes.region || null,
          city: changes.city || null,
        }),
      );
      await audit(
        tx,
        req.account.id,
        "SELLER_DELIVERY_UPDATE",
        "SellerDeliveryOption",
        row.id,
        { name: row.name, isActive: row.isActive },
      );
      return row;
    });
    res.json({ data: deliveryView(data) });
  });
  return router;
}
