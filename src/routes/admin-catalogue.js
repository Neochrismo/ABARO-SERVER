import { Router } from "express";
import { z } from "zod";
import {
  requireOrigin,
  requireSession,
  isUniqueError,
} from "../middleware/session.js";
import { requireAdmin, audit, requireChanged } from "../lib/admin.js";
import { ShopError } from "../lib/shop-settings.js";
const image = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) =>
      !v ||
      (/^\/(?!\/)/.test(v) && !v.includes("\\")) ||
      (() => {
        try {
          return new URL(v).protocol === "https:";
        } catch {
          return false;
        }
      })(),
    "Use a local image path or HTTPS URL.",
  );
const shared = {
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .max(180)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
};
const definitions = {
  categories: {
    model: "Category",
    fields: [
      "id",
      "name",
      "slug",
      "representativeImage",
      "sortOrder",
      "updatedAt",
    ],
    schema: z
      .object({
        ...shared,
        representativeImage: image.default(""),
        sortOrder: z.number().int().min(0).max(10000).default(0),
      })
      .strict(),
  },
  subcategories: {
    model: "Subcategory",
    fields: [
      "id",
      "name",
      "slug",
      "categoryId",
      "image",
      "sortOrder",
      "updatedAt",
    ],
    parent: "categoryId",
    schema: z
      .object({
        ...shared,
        categoryId: z.string().uuid(),
        image: image.default(""),
        sortOrder: z.number().int().min(0).max(10000).default(0),
      })
      .strict(),
  },
  products: {
    model: "CatalogueProduct",
    fields: [
      "id",
      "name",
      "slug",
      "commonName",
      "description",
      "representativeImage",
      "subcategoryId",
      "updatedAt",
    ],
    parent: "subcategoryId",
    schema: z
      .object({
        ...shared,
        subcategoryId: z.string().uuid(),
        commonName: z.string().trim().max(150).default(""),
        description: z.string().trim().min(10).max(10000),
        representativeImage: image.default(""),
      })
      .strict(),
  },
};
export function adminCatalogueRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db), requireAdmin);
  router.get("/:kind", async (req, res) => {
    const kind = z
      .enum(["categories", "subcategories", "products"])
      .parse(req.params.kind);
    const spec = definitions[kind];
    const { page, q } = z
      .object({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        q: z.string().trim().max(100).default(""),
      })
      .strict()
      .parse(req.query);
    let query = db.orm.public[spec.model];
    if (q)
      query = query.where((p) =>
        p.name.ilike(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
      );
    const [data, total] = await Promise.all([
      query
        .select(...spec.fields)
        .orderBy((p) => p.name.asc())
        .limit(50)
        .offset((page - 1) * 50)
        .all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    res.json({
      data,
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * 50 < total.total,
      },
    });
  });
  const mutate = async (req, res) => {
    const kind = z
      .enum(["categories", "subcategories", "products"])
      .parse(req.params.kind);
    const spec = definitions[kind];
    const input = spec.schema
      .extend(
        req.params.id
          ? {
              expectedUpdatedAt: z.string().datetime(),
              note: z.string().trim().min(3).max(2000),
            }
          : { note: z.string().trim().min(3).max(2000) },
      )
      .parse(req.body);
    const { expectedUpdatedAt, note, ...fields } = input;
    const data = await db.transaction(async (tx) => {
      let saved;
      if (req.params.id) {
        const id = z.string().uuid().parse(req.params.id);
        // Serialize editors before checking the client version. The ORM may
        // otherwise select both candidate rows before either update commits.
        const existing = await tx.orm.public[spec.model]
          .where({ id })
          .forNoKeyUpdate()
          .first();
        if (!existing)
          throw new ShopError("NOT_FOUND", "Catalogue entry not found.", 404);
        if (spec.parent && existing[spec.parent] !== fields[spec.parent])
          throw new ShopError(
            "PARENT_LOCKED",
            "Create a new entry to use another parent category or subcategory.",
            409,
          );
        saved = requireChanged(
          await tx.orm.public[spec.model]
            .where({ id, updatedAt: new Date(expectedUpdatedAt) })
            .select(...spec.fields)
            .update(fields),
        );
      } else
        saved = await tx.orm.public[spec.model]
          .select(...spec.fields)
          .create(fields);
      await audit(
        tx,
        req.account.id,
        req.params.id ? "CATALOGUE_EDIT" : "CATALOGUE_CREATE",
        spec.model,
        saved.id,
        { name: saved.name, note },
      );
      return saved;
    });
    res.status(req.params.id ? 200 : 201).json({ data });
  };
  router.post("/:kind", mutate);
  router.patch("/:kind/:id", mutate);
  router.delete("/:kind/:id", async (req, res) => {
    const kind = z
        .enum(["categories", "subcategories", "products"])
        .parse(req.params.kind),
      spec = definitions[kind],
      id = z.string().uuid().parse(req.params.id);
    const input = z
      .object({
        expectedUpdatedAt: z.string().datetime(),
        note: z.string().trim().min(3).max(2000),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const row = await tx.orm.public[spec.model]
        .where({ id })
        .forNoKeyUpdate()
        .first();
      if (!row) throw new ShopError("NOT_FOUND", "Entry not found.", 404);
      let used;
      if (kind === "categories")
        used = await tx.orm.public.Subcategory.where({
          categoryId: id,
        }).first();
      if (kind === "subcategories")
        used =
          (await tx.orm.public.CatalogueProduct.where({
            subcategoryId: id,
          }).first()) ||
          (await tx.orm.public.Product.where({ subcategoryId: id }).first());
      if (kind === "products")
        used = await tx.orm.public.Product.where({
          catalogueProductId: id,
        }).first();
      if (used)
        throw new ShopError(
          "ENTRY_IN_USE",
          "This entry is in use. Edit its details instead of deleting it.",
          409,
        );
      requireChanged(
        await tx.orm.public[spec.model]
          .where({ id, updatedAt: new Date(input.expectedUpdatedAt) })
          .delete(),
      );
      await audit(tx, req.account.id, "CATALOGUE_DELETE", spec.model, id, {
        name: row.name,
        note: input.note,
      });
    });
    res.status(204).end();
  });
  router.use((error, _req, _res, next) => {
    if (isUniqueError(error))
      return next(
        new ShopError("DUPLICATE", "This name or slug is already used.", 409),
      );
    let cause = error;
    for (let i = 0; cause && i < 8; i++, cause = cause.cause)
      if (cause.sqlState === "23503" || cause.code === "23503")
        return next(
          new ShopError(
            "ENTRY_IN_USE",
            "A related record prevents this change. Refresh the catalogue.",
            409,
          ),
        );
    next(error);
  });
  return router;
}
