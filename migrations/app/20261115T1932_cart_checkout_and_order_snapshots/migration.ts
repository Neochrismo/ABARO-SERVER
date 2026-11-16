#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/d15a176b09712c003949ea03647e986d86ac2741f47b48ab973e48789da14c0d/contract';
import startContract from '../../snapshots/d15a176b09712c003949ea03647e986d86ac2741f47b48ab973e48789da14c0d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/eac881a91fa2f7408e33e49e2e87d74803b51ab39e1d10f4a37844bf513acbb7/contract';
import endContract from '../../snapshots/eac881a91fa2f7408e33e49e2e87d74803b51ab39e1d10f4a37844bf513acbb7/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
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
        table: 'CheckoutQuote',
        columns: [
          col('buyerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('fingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('payload', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('subtotal', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('cancellationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('checkoutFingerprint', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('checkoutQuoteId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('paymentStatus', 'text', {
          notNull: true,
          default: lit('UNPAID'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Order',
        column: col('reservationExpiresAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'OrderItem',
        column: col('gradeSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'OrderItem',
        column: col('unitLabel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerOrder',
        column: col('fulfilmentNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerOrder',
        column: col('sellerNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerOrder',
        column: col('trackingReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_paymentStatus_check_f9cb99b0',
        expression: sql`"paymentStatus" IN ('UNPAID', 'PAID')`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_checkoutQuoteId_key',
        columns: ['checkoutQuoteId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CheckoutQuote',
        index: 'CheckoutQuote_buyerId_expiresAt_idx_1cd6ed11',
        columns: ['buyerId', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CheckoutQuote',
        index: 'CheckoutQuote_buyerId_idx_80be0de9',
        columns: ['buyerId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CheckoutQuote',
        foreignKey: {
          name: 'CheckoutQuote_buyerId_fkey',
          columns: ['buyerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
