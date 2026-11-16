#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0d227c78a18fefd76e2f8db1273122e2451060d2711d594b86436fe570d7c611/contract';
import startContract from '../../snapshots/0d227c78a18fefd76e2f8db1273122e2451060d2711d594b86436fe570d7c611/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/4bc20b943cecf2d5c892e22ee78af52021921bdee43006177315bac404517c74/contract';
import endContract from '../../snapshots/4bc20b943cecf2d5c892e22ee78af52021921bdee43006177315bac404517c74/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CatalogueProductVisit',
        columns: [
          col('catalogueProductId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'CatalogueViewSession',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CatalogueProductVisit',
        constraint: 'CatalogueProductVisit_sessionId_catalogueProductId_key',
        columns: ['sessionId', 'catalogueProductId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueProductVisit',
        index: 'CatalogueProductVisit_catalogueProductId_idx_7321a4f2',
        columns: ['catalogueProductId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueProductVisit',
        index: 'CatalogueProductVisit_catalogueProductId_sessionId_idx_81d6528f',
        columns: ['catalogueProductId', 'sessionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueProductVisit',
        index: 'CatalogueProductVisit_sessionId_idx_29f415d4',
        columns: ['sessionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CatalogueViewSession',
        index: 'CatalogueViewSession_expiresAt_idx_6b6b8c10',
        columns: ['expiresAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CatalogueProductVisit',
        foreignKey: {
          name: 'CatalogueProductVisit_sessionId_fkey',
          columns: ['sessionId'],
          references: { schema: 'public', table: 'CatalogueViewSession', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CatalogueProductVisit',
        foreignKey: {
          name: 'CatalogueProductVisit_catalogueProductId_fkey',
          columns: ['catalogueProductId'],
          references: { schema: 'public', table: 'CatalogueProduct', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
