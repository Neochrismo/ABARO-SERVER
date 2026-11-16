#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/79db47f296cc555b79bf9377bbb58311b2b232cba08e15a9c5a1af3f4ee899ab/contract';
import endContract from '../../snapshots/79db47f296cc555b79bf9377bbb58311b2b232cba08e15a9c5a1af3f4ee899ab/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8bf0c16848d2d7b63b6fe61ca52d81e1e442f0212d93f3b40a7277eea0c7b1e0/contract';
import startContract from '../../snapshots/8bf0c16848d2d7b63b6fe61ca52d81e1e442f0212d93f3b40a7277eea0c7b1e0/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('reviewNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('reviewStatus', 'text', {
          notNull: true,
          default: lit('DRAFT'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('reviewedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('reviewedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('verificationNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('verifiedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('verifiedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_reviewStatus_check_7d3d3200',
        expression: sql`"reviewStatus" IN ('DRAFT', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'SUSPENDED')`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_reviewStatus_updatedAt_idx_c49e52ef',
        columns: ['reviewStatus', 'updatedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_reviewedById_idx_e2835478',
        columns: ['reviewedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerProfile',
        index: 'SellerProfile_verifiedById_idx_dfd74b37',
        columns: ['verifiedById'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Product',
        foreignKey: {
          name: 'Product_reviewedById_fkey',
          columns: ['reviewedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerProfile',
        foreignKey: {
          name: 'SellerProfile_verifiedById_fkey',
          columns: ['verifiedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
