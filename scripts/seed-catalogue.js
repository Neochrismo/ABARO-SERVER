import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import contractJson from '../src/prisma/contract.json' with { type: 'json' };

const read = async (name) => JSON.parse(await readFile(new URL(`../src/prisma/seed-data/${name}.json`, import.meta.url), 'utf8'));
const categories = await read('categories');
const source = await read('products');
const slugify = (text) => text.trim().toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const aliases = { 'forest-products': 'forestry-products' };
const rows = new Map();
const duplicates = [];
const unresolved = [];
for (const row of source) {
  const categorySlug = aliases[slugify(row.category)] ?? slugify(row.category);
  const category = categories.find((c) => c.slug === categorySlug);
  const subcategory = category?.subcategories.find((s) => s.slug === slugify(row.subCategory));
  if (!category || !subcategory) { unresolved.push(`${row.name}: ${row.category} / ${row.subCategory}`); continue; }
  if (!row.name.trim() || !row.description.trim()) throw new Error('Every catalogue item needs a name and description.');
  const slug = `${categorySlug}-${subcategory.slug}-${slugify(row.name)}`;
  if (rows.has(slug)) { duplicates.push(row.name); continue; }
  rows.set(slug, {
    categorySlug, subcategorySlug: subcategory.slug, slug,
    name: row.name.trim(), commonName: row.commonName.trim() || null,
    description: row.description.trim(), representativeImage: row.image.trim() || null,
  });
}
console.log(JSON.stringify({ categories: categories.length, subcategories: categories.reduce((n, c) => n + c.subcategories.length, 0), sourceEntries: source.length, catalogueProducts: rows.size, duplicateEntriesKeptOnce: duplicates, unresolved }, null, 2));
if (!process.argv.includes('--apply')) {
  console.log('Validation only. No database connection or changes. Use --apply to import.');
} else {
  if (unresolved.length) throw new Error('Resolve the category placements in seed-data before importing.');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const db = postgres({ contract: contractFromJson(contractJson), url: process.env.DATABASE_URL });
  const counts = { categoriesCreated: 0, subcategoriesCreated: 0, catalogueProductsCreated: 0, existingRecordsKept: 0 };
  try {
    await db.transaction(async (tx) => {
      const groups = new Map();
      for (const [sortOrder, category] of categories.entries()) {
        let saved = await tx.orm.public.Category.where({ slug: category.slug }).first();
        if (!saved) {
          saved = await tx.orm.public.Category.create({ name: category.name, slug: category.slug, sortOrder });
          counts.categoriesCreated++;
        } else counts.existingRecordsKept++;
        for (const [subOrder, sub] of category.subcategories.entries()) {
          let child = await tx.orm.public.Subcategory.where({ categoryId: saved.id, slug: sub.slug }).first();
          if (!child) {
            child = await tx.orm.public.Subcategory.create({ categoryId: saved.id, name: sub.name, slug: sub.slug, sortOrder: subOrder });
            counts.subcategoriesCreated++;
          } else counts.existingRecordsKept++;
          groups.set(`${category.slug}/${sub.slug}`, child.id);
        }
      }
      for (const row of rows.values()) {
        const { categorySlug, subcategorySlug, ...fields } = row;
        const subcategoryId = groups.get(`${categorySlug}/${subcategorySlug}`);
        const existing = await tx.orm.public.CatalogueProduct.where({ slug: fields.slug }).first();
        if (existing) {
          if (existing.subcategoryId !== subcategoryId) throw new Error(`Existing catalogue slug belongs to another subcategory: ${fields.slug}`);
          counts.existingRecordsKept++;
        } else {
          await tx.orm.public.CatalogueProduct.create({ ...fields, subcategoryId });
          counts.catalogueProductsCreated++;
        }
      }
    });
    console.log('Import committed:', counts);
  } finally { await db.close(); }
}
