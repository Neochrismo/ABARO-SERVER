#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/133c0d88d640ae16ca145f05501f9f9d505ab9ad17e0f4154338071d6d827c4c/contract';
import startContract from '../../snapshots/133c0d88d640ae16ca145f05501f9f9d505ab9ad17e0f4154338071d6d827c4c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/682401338af3875c4f4194b49e570670880f59dd1728a3ab6c8c0c9329e11010/contract';
import endContract from '../../snapshots/682401338af3875c4f4194b49e570670880f59dd1728a3ab6c8c0c9329e11010/contract.json' with { type: 'json' };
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
        table: 'DisputeEvidence',
        columns: [
          col('checksum', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('contentType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('disputeId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('purgedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('retentionExpiresAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sizeBytes', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('uploadedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'DisputeReply',
        columns: [
          col('authorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('authorRole', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('disputeId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', {
            notNull: true,
            default: lit('REPLY'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('statusSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Dispute',
        column: col('activeKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Dispute',
        column: col('clientReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Dispute',
        column: col('financialActionRequired', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Dispute',
        column: col('finding', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Dispute',
        column: col('problemType', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'SellerOrder',
        column: col('receivedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'Dispute',
        constraint: 'Dispute_activeKey_key',
        columns: ['activeKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Dispute',
        constraint: 'Dispute_clientReference_key',
        columns: ['clientReference'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DisputeReply',
        constraint: 'DisputeReply_disputeId_clientId_key',
        columns: ['disputeId', 'clientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeEvidence',
        index: 'DisputeEvidence_disputeId_createdAt_idx_53d5c1a4',
        columns: ['disputeId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeEvidence',
        index: 'DisputeEvidence_disputeId_idx_372fe71f',
        columns: ['disputeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeEvidence',
        index: 'DisputeEvidence_retentionExpiresAt_idx_406c0003',
        columns: ['retentionExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeEvidence',
        index: 'DisputeEvidence_uploadedById_idx_b92fad21',
        columns: ['uploadedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeReply',
        index: 'DisputeReply_authorId_idx_e47547ed',
        columns: ['authorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeReply',
        index: 'DisputeReply_disputeId_createdAt_idx_53d5c1a4',
        columns: ['disputeId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DisputeReply',
        index: 'DisputeReply_disputeId_idx_372fe71f',
        columns: ['disputeId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DisputeEvidence',
        foreignKey: {
          name: 'DisputeEvidence_disputeId_fkey',
          columns: ['disputeId'],
          references: { schema: 'public', table: 'Dispute', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DisputeEvidence',
        foreignKey: {
          name: 'DisputeEvidence_uploadedById_fkey',
          columns: ['uploadedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DisputeReply',
        foreignKey: {
          name: 'DisputeReply_disputeId_fkey',
          columns: ['disputeId'],
          references: { schema: 'public', table: 'Dispute', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DisputeReply',
        foreignKey: {
          name: 'DisputeReply_authorId_fkey',
          columns: ['authorId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
