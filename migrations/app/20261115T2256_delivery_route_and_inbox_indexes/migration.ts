#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2ae0d9af6e8dc6644e016b398d5f107341a4cb7ff3770be15d9deacc7dc96208/contract';
import startContract from '../../snapshots/2ae0d9af6e8dc6644e016b398d5f107341a4cb7ff3770be15d9deacc7dc96208/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e9f1b81742e4c3026258876ca2ce3eb018851c65da4cead60d4f5323193597e3/contract';
import endContract from '../../snapshots/e9f1b81742e4c3026258876ca2ce3eb018851c65da4cead60d4f5323193597e3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_buyerId_updatedAt_idx_b7353cfe',
        columns: ['buyerId', 'updatedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_sellerId_updatedAt_idx_5579d3d5',
        columns: ['sellerId', 'updatedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsServiceArea',
        index: 'LogisticsServiceArea_country_currency_isActive_idx_da806843',
        columns: ['country', 'currency', 'isActive'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
