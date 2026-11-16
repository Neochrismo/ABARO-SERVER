#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/352b731c32fe2c64c87266ddab798b67da552906114b7c67dfaa4720e3655225/contract';
import endContract from '../../snapshots/352b731c32fe2c64c87266ddab798b67da552906114b7c67dfaa4720e3655225/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/eac881a91fa2f7408e33e49e2e87d74803b51ab39e1d10f4a37844bf513acbb7/contract';
import startContract from '../../snapshots/eac881a91fa2f7408e33e49e2e87d74803b51ab39e1d10f4a37844bf513acbb7/contract.json' with { type: 'json' };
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
        table: 'SellerDeliveryOption',
        columns: [
          col('city', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('country', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('estimatedDaysMax', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('estimatedDaysMin', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('fee', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('profileId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('region', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'seller_delivery_codes_valid_cff07894',
            sql`currency ~ '^[A-Z]{3}$' AND country ~ '^[A-Z]{2}$'`,
          ),
          checkExpression(
            'seller_delivery_price_days_valid_9625b394',
            sql`fee >= 0 AND "estimatedDaysMin" > 0 AND "estimatedDaysMax" >= "estimatedDaysMin"`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'CheckoutQuote',
        column: col('deliveryPayload', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerOrder',
        column: col('deliverySnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerDeliveryOption',
        index: 'SellerDeliveryOption_profileId_idx_d9cdfcaf',
        columns: ['profileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerDeliveryOption',
        index: 'SellerDeliveryOption_profileId_isActive_idx_8934e246',
        columns: ['profileId', 'isActive'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerDeliveryOption',
        foreignKey: {
          name: 'SellerDeliveryOption_profileId_fkey',
          columns: ['profileId'],
          references: { schema: 'public', table: 'SellerProfile', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
