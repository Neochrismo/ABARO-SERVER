#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2421a53fe4f039d9101c9357087cfb9c33430a0157509d6b86a4e77f9a90a46b/contract';
import startContract from '../../snapshots/2421a53fe4f039d9101c9357087cfb9c33430a0157509d6b86a4e77f9a90a46b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/2ae0d9af6e8dc6644e016b398d5f107341a4cb7ff3770be15d9deacc7dc96208/contract';
import endContract from '../../snapshots/2ae0d9af6e8dc6644e016b398d5f107341a4cb7ff3770be15d9deacc7dc96208/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Conversation',
        column: col('orderKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DeliveryPlan',
        column: col('bookingHistory', 'text', {
          notNull: true,
          default: lit('[]'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DeliveryPlan',
        column: col('bookingNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DeliveryPlan',
        column: col('bookingStatus', 'text', {
          notNull: true,
          default: lit('REQUESTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DeliveryPlan',
        column: col('routeSnapshot', 'text', {
          notNull: true,
          default: lit('{}'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('originCity', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('originCountry', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('originRegion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Message',
        column: col('clientId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerProfile',
        column: col('pickupLocation', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'Conversation',
        constraint: 'Conversation_orderKey_key',
        columns: ['orderKey'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_bookingStatus_check_5a73e98a',
        expression: sql`"bookingStatus" IN ('REQUESTED', 'ACCEPTED', 'DECLINED', 'COLLECTED', 'IN_TRANSIT', 'DELIVERED', 'ISSUE', 'CANCELLED')`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'Message',
        constraint: 'Message_conversationId_clientId_key',
        columns: ['conversationId', 'clientId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
