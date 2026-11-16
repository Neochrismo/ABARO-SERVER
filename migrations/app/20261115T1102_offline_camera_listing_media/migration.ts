#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/798de546cade9350c5a7752a0541f33aa387cc43bba8ef7579593404ef171293/contract';
import startContract from '../../snapshots/798de546cade9350c5a7752a0541f33aa387cc43bba8ef7579593404ef171293/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8bf0c16848d2d7b63b6fe61ca52d81e1e442f0212d93f3b40a7277eea0c7b1e0/contract';
import endContract from '../../snapshots/8bf0c16848d2d7b63b6fe61ca52d81e1e442f0212d93f3b40a7277eea0c7b1e0/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('clientDraftId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('mediaReady', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductMedia',
        column: col('captureSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductMedia',
        column: col('capturedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_clientDraftId_key',
        columns: ['clientDraftId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ProductMedia',
        constraint: 'ProductMedia_productId_checksumSha256_key',
        columns: ['productId', 'checksumSha256'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
