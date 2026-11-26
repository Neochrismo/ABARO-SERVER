#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/265b13a9c9a499f4831c8b22eb120737f363e704a9c6a65669c9c88829ae1613/contract';
import endContract from '../../snapshots/265b13a9c9a499f4831c8b22eb120737f363e704a9c6a65669c9c88829ae1613/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/2b0f094f5513b596eebbc4f11f896be7ba91198db8f0cf422b8c6575e64d0caf/contract';
import startContract from '../../snapshots/2b0f094f5513b596eebbc4f11f896be7ba91198db8f0cf422b8c6575e64d0caf/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('estimatedMinutesMax', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('estimatedMinutesMin', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'LogisticsServiceArea',
        column: col('rateCard', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('shippingDetails', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductDeliveryRate',
        column: col('estimatedMinutesMax', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductDeliveryRate',
        column: col('estimatedMinutesMin', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerDeliveryOption',
        column: col('estimatedMinutesMax', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerDeliveryOption',
        column: col('estimatedMinutesMin', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'LogisticsServiceArea',
        constraint: 'logisticsservicearea_minutes_valid_b75d54b1',
        expression: sql`("estimatedMinutesMin" IS NULL AND "estimatedMinutesMax" IS NULL) OR ("estimatedMinutesMin" IS NOT NULL AND "estimatedMinutesMax" IS NOT NULL AND "estimatedMinutesMin" > 0 AND "estimatedMinutesMax" >= "estimatedMinutesMin" AND "estimatedMinutesMax" <= 259200)`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'ProductDeliveryRate',
        constraint: 'productdeliveryrate_minutes_valid_b75d54b1',
        expression: sql`("estimatedMinutesMin" IS NULL AND "estimatedMinutesMax" IS NULL) OR ("estimatedMinutesMin" IS NOT NULL AND "estimatedMinutesMax" IS NOT NULL AND "estimatedMinutesMin" > 0 AND "estimatedMinutesMax" >= "estimatedMinutesMin" AND "estimatedMinutesMax" <= 259200)`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'SellerDeliveryOption',
        constraint: 'sellerdeliveryoption_minutes_valid_b75d54b1',
        expression: sql`("estimatedMinutesMin" IS NULL AND "estimatedMinutesMax" IS NULL) OR ("estimatedMinutesMin" IS NOT NULL AND "estimatedMinutesMax" IS NOT NULL AND "estimatedMinutesMin" > 0 AND "estimatedMinutesMax" >= "estimatedMinutesMin" AND "estimatedMinutesMax" <= 259200)`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryPlan',
        index: 'DeliveryPlan_logisticsProviderId_bookingStatus_idx_13d03f9a',
        columns: ['logisticsProviderId', 'bookingStatus'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
