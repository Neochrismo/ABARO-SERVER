#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7647578fabfb6ab1fb0b48cb3cea18e9e5b2965a5d1e6a4f2af1e2d14879baaa/contract';
import startContract from '../../snapshots/7647578fabfb6ab1fb0b48cb3cea18e9e5b2965a5d1e6a4f2af1e2d14879baaa/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/798de546cade9350c5a7752a0541f33aa387cc43bba8ef7579593404ef171293/contract';
import endContract from '../../snapshots/798de546cade9350c5a7752a0541f33aa387cc43bba8ef7579593404ef171293/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'ShopChangeRequest',
        columns: [
          col('activeRequestKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currentDetails', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('profileId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('proposedDetails', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('requestedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reviewNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reviewedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ShopChangeRequest_status_check_57fe5f48',
            sql`"status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')`,
          ),
          checkExpression(
            'ShopChangeRequest_type_check_f403d961',
            sql`"type" IN ('EDIT', 'DELETE')`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('unitLabel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('deletedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'ShopChangeRequest',
        constraint: 'ShopChangeRequest_activeRequestKey_key',
        columns: ['activeRequestKey'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShopChangeRequest',
        index: 'ShopChangeRequest_profileId_idx_d9cdfcaf',
        columns: ['profileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShopChangeRequest',
        index: 'ShopChangeRequest_requestedById_createdAt_idx_760c8d91',
        columns: ['requestedById', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShopChangeRequest',
        index: 'ShopChangeRequest_requestedById_idx_f9a56c66',
        columns: ['requestedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShopChangeRequest',
        index: 'ShopChangeRequest_reviewedById_idx_e2835478',
        columns: ['reviewedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShopChangeRequest',
        index: 'ShopChangeRequest_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShopChangeRequest',
        foreignKey: {
          name: 'ShopChangeRequest_profileId_fkey',
          columns: ['profileId'],
          references: { schema: 'public', table: 'SellerProfile', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShopChangeRequest',
        foreignKey: {
          name: 'ShopChangeRequest_requestedById_fkey',
          columns: ['requestedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShopChangeRequest',
        foreignKey: {
          name: 'ShopChangeRequest_reviewedById_fkey',
          columns: ['reviewedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
