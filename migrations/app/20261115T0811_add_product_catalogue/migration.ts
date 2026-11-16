#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/48cdb8962b03993dd65c35825c41f0cfe4d17841db183abb8de82681c1031e63/contract';
import startContract from '../../snapshots/48cdb8962b03993dd65c35825c41f0cfe4d17841db183abb8de82681c1031e63/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/7647578fabfb6ab1fb0b48cb3cea18e9e5b2965a5d1e6a4f2af1e2d14879baaa/contract';
import endContract from '../../snapshots/7647578fabfb6ab1fb0b48cb3cea18e9e5b2965a5d1e6a4f2af1e2d14879baaa/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CatalogueProduct',
        columns: [
          col('commonName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('representativeImage', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('subcategoryId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('catalogueProductId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('grade', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'CatalogueProduct',
        constraint: 'CatalogueProduct_slug_key',
        columns: ['slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CatalogueProduct',
        constraint: 'CatalogueProduct_id_subcategoryId_key',
        columns: ['id', 'subcategoryId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueProduct',
        index: 'CatalogueProduct_subcategoryId_idx_d4b355f2',
        columns: ['subcategoryId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueProduct',
        index: 'CatalogueProduct_subcategoryId_name_idx_c82fdde7',
        columns: ['subcategoryId', 'name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_catalogueProductId_status_grade_idx_1c4c930a',
        columns: ['catalogueProductId', 'status', 'grade'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_catalogueProductId_subcategoryId_idx_41629c30',
        columns: ['catalogueProductId', 'subcategoryId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CatalogueProduct',
        foreignKey: {
          name: 'CatalogueProduct_subcategoryId_fkey',
          columns: ['subcategoryId'],
          references: { schema: 'public', table: 'Subcategory', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Product',
        foreignKey: {
          name: 'Product_catalogueProductId_subcategoryId_fkey',
          columns: ['catalogueProductId', 'subcategoryId'],
          references: {
            schema: 'public',
            table: 'CatalogueProduct',
            columns: ['id', 'subcategoryId'],
          },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
