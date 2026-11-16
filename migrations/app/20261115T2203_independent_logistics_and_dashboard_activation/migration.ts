#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2421a53fe4f039d9101c9357087cfb9c33430a0157509d6b86a4e77f9a90a46b/contract';
import endContract from '../../snapshots/2421a53fe4f039d9101c9357087cfb9c33430a0157509d6b86a4e77f9a90a46b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/352b731c32fe2c64c87266ddab798b67da552906114b7c67dfaa4720e3655225/contract';
import startContract from '../../snapshots/352b731c32fe2c64c87266ddab798b67da552906114b7c67dfaa4720e3655225/contract.json' with { type: 'json' };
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
        table: 'LogisticsApplication',
        columns: [
          col('activeKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('areas', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('consentVersion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('details', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('evidence', 'text', {
            notNull: true,
            default: lit('{}'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('purgedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('requestType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('requestedScope', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('retentionExpiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reviewedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('state', 'text', {
            notNull: true,
            default: lit('DRAFT'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('submittedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LogisticsApplication_requestedScope_check_1626db0e',
            sql`"requestedScope" IN ('LOCAL', 'NATIONAL', 'INTERNATIONAL')`,
          ),
          checkExpression(
            'LogisticsApplication_state_check_34a6c35d',
            sql`"state" IN ('DRAFT', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'EXPIRED')`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('address', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('approvedScope', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('city', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('contactEmail', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('contactName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('contactPhone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('country', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('dashboardEnabled', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('region', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('reviewNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('city', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('country', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('currency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('fee', 'numeric(12,2)', {
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('region', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('dashboardEnabled', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('primaryWorkspace', 'text', {
          notNull: true,
          default: lit('BUYER'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.setDefault({
        schema: 'public',
        table: 'LogisticsProvider',
        column: col('isActive', 'bool', {
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsApplication',
        constraint: 'LogisticsApplication_activeKey_key',
        columns: ['activeKey'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'LogisticsProvider',
        constraint: 'LogisticsProvider_approvedScope_check_cebc1115',
        expression: sql`"approvedScope" IN ('LOCAL', 'NATIONAL', 'INTERNATIONAL')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_primaryWorkspace_check_474de0fd',
        expression: sql`"primaryWorkspace" IN ('BUYER', 'SELLER', 'LOGISTICS')`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsApplication',
        index: 'LogisticsApplication_providerId_createdAt_idx_e4279843',
        columns: ['providerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsApplication',
        index: 'LogisticsApplication_providerId_idx_d1904c54',
        columns: ['providerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsApplication',
        index: 'LogisticsApplication_state_submittedAt_idx_4ef7dbbe',
        columns: ['state', 'submittedAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsApplication',
        foreignKey: {
          name: 'LogisticsApplication_providerId_fkey',
          columns: ['providerId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
