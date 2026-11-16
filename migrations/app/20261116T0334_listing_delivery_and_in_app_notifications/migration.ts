#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/133c0d88d640ae16ca145f05501f9f9d505ab9ad17e0f4154338071d6d827c4c/contract';
import endContract from '../../snapshots/133c0d88d640ae16ca145f05501f9f9d505ab9ad17e0f4154338071d6d827c4c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e9f1b81742e4c3026258876ca2ce3eb018851c65da4cead60d4f5323193597e3/contract';
import startContract from '../../snapshots/e9f1b81742e4c3026258876ca2ce3eb018851c65da4cead60d4f5323193597e3/contract.json' with { type: 'json' };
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
        table: 'Notification',
        columns: [
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('entityId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('eventKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('href', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('readAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('requiresPayment', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('title', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('deliveryMode', 'text', {
          notNull: true,
          default: lit('FLEXIBLE'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'Notification',
        constraint: 'Notification_eventKey_key',
        columns: ['eventKey'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_deliveryMode_check_0bc8fdef',
        expression: sql`"deliveryMode" IN ('FLEXIBLE', 'SELLER_DELIVERY', 'PLATFORM_OPTIONS')`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'Notification',
        index: 'Notification_orderId_idx_d284871b',
        columns: ['orderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Notification',
        index: 'Notification_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Notification',
        index: 'Notification_userId_readAt_createdAt_idx_9b6c3810',
        columns: ['userId', 'readAt', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Notification',
        foreignKey: {
          name: 'Notification_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Notification',
        foreignKey: {
          name: 'Notification_orderId_fkey',
          columns: ['orderId'],
          references: { schema: 'public', table: 'Order', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
