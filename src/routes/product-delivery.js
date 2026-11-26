import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { requireOrigin } from "../middleware/session.js";
import { deliveryChoices, destinationInput } from "../lib/delivery.js";
import { productFields, sellerInclude, unavailable } from "../lib/commerce.js";
export function productDeliveryRouter({ db, origins }) {
  const router = Router();
  router.use(
    requireOrigin(origins),
    rateLimit({
      windowMs: 60000,
      limit: 30,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.get("/:id/delivery-options", async (req, res) => {
    const {
      quantity: requestedQuantity,
      latitude,
      longitude,
      ...destinationQuery
    } = req.query;
    const coords =
      latitude == null && longitude == null
        ? undefined
        : {
            latitude: z.coerce
              .number()
              .finite()
              .min(-90)
              .max(90)
              .parse(latitude),
            longitude: z.coerce
              .number()
              .finite()
              .min(-180)
              .max(180)
              .parse(longitude),
          };
    const destination = destinationInput.parse({
      ...destinationQuery,
      ...(coords ? { coordinates: coords } : {}),
    });
    const quantity = z.coerce
      .number()
      .finite()
      .positive()
      .max(1e9)
      .optional()
      .parse(requestedQuantity);
    const product = await db.orm.public.Product.where({
      id: z.string().uuid().parse(req.params.id),
    })
      .select(...productFields)
      .include("seller", sellerInclude)
      .first();
    if (!product || unavailable(product, null, product.minOrderQuantity))
      return res
        .status(404)
        .json({
          error: { code: "NOT_FOUND", message: "Listing is not available." },
        });
    const choices = await deliveryChoices(
      db,
      [
        {
          sellerId: product.sellerId,
          sellerName: product.seller.sellerProfile.displayName,
          currency: product.currency,
          deliveryMode: product.deliveryMode,
          unit: product.unit,
          shippingDetails: product.shippingDetails,
          quantity: String(quantity ?? product.minOrderQuantity),
        },
      ],
      destination,
    );
    res.json({ data: choices.groups[0] });
  });
  return router;
}
