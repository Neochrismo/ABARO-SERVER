#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/5c075beb89ef1d1687f029e7a0c7a6e5996fc4ecc3377a3d3ab69710a612629d/contract';
import endContract from '../../snapshots/5c075beb89ef1d1687f029e7a0c7a6e5996fc4ecc3377a3d3ab69710a612629d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/682401338af3875c4f4194b49e570670880f59dd1728a3ab6c8c0c9329e11010/contract';
import startContract from '../../snapshots/682401338af3875c4f4194b49e570670880f59dd1728a3ab6c8c0c9329e11010/contract.json' with { type: 'json' };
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
        table: 'OrderPaymentAttempt',
        columns: [
          col('amount', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('completedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('environment', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reference', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('order_payment_amount_positive_2612d8b9', sql`amount > 0`),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('paymentEnvironment', 'text', {
          notNull: true,
          default: lit('UNCONFIGURED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'OrderPaymentAttempt',
        constraint: 'OrderPaymentAttempt_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'OrderPaymentAttempt',
        constraint: 'OrderPaymentAttempt_reference_key',
        columns: ['reference'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderPaymentAttempt',
        index: 'OrderPaymentAttempt_orderId_createdAt_idx_cf5e070a',
        columns: ['orderId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderPaymentAttempt',
        index: 'OrderPaymentAttempt_orderId_orderCurrency_idx_5290f14f',
        columns: ['orderId', 'orderCurrency'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OrderPaymentAttempt',
        foreignKey: {
          name: 'OrderPaymentAttempt_orderId_orderCurrency_fkey',
          columns: ['orderId', 'orderCurrency'],
          references: { schema: 'public', table: 'Order', columns: ['id', 'currency'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
