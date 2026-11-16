#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/79db47f296cc555b79bf9377bbb58311b2b232cba08e15a9c5a1af3f4ee899ab/contract';
import startContract from '../../snapshots/79db47f296cc555b79bf9377bbb58311b2b232cba08e15a9c5a1af3f4ee899ab/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d15a176b09712c003949ea03647e986d86ac2741f47b48ab973e48789da14c0d/contract';
import endContract from '../../snapshots/d15a176b09712c003949ea03647e986d86ac2741f47b48ab973e48789da14c0d/contract.json' with { type: 'json' };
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
        table: 'ListingQuotaEvent',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('period', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('profileId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('subcategoryId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        columns: [
          col('activeDraftKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('challenge', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('challengeExpiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('consentVersion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('country', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('evidence', 'text', {
            notNull: true,
            default: lit('{}'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('numberCiphertext', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('numberLast4', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('profileId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('profileSnapshot', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('purgedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('retentionExpiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reviewedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerKind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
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
            'SellerVerificationSubmission_sellerKind_check_0b3efb51',
            sql`"sellerKind" IN ('INDIVIDUAL', 'BUSINESS')`,
          ),
          checkExpression(
            'SellerVerificationSubmission_state_check_34a6c35d',
            sql`"state" IN ('DRAFT', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'EXPIRED')`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ListingQuotaEvent',
        constraint: 'ListingQuotaEvent_productId_key',
        columns: ['productId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        constraint: 'SellerVerificationSubmission_activeDraftKey_key',
        columns: ['activeDraftKey'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ListingQuotaEvent',
        index: 'ListingQuotaEvent_profileId_idx_d9cdfcaf',
        columns: ['profileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ListingQuotaEvent',
        index: 'ListingQuotaEvent_profileId_subcategoryId_period_idx_61844a54',
        columns: ['profileId', 'subcategoryId', 'period'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        index: 'SellerVerificationSubmission_profileId_createdAt_idx_38b1bc1b',
        columns: ['profileId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        index: 'SellerVerificationSubmission_profileId_idx_d9cdfcaf',
        columns: ['profileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        index: 'SellerVerificationSubmission_state_submittedAt_idx_4ef7dbbe',
        columns: ['state', 'submittedAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ListingQuotaEvent',
        foreignKey: {
          name: 'ListingQuotaEvent_profileId_fkey',
          columns: ['profileId'],
          references: { schema: 'public', table: 'SellerProfile', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerVerificationSubmission',
        foreignKey: {
          name: 'SellerVerificationSubmission_profileId_fkey',
          columns: ['profileId'],
          references: { schema: 'public', table: 'SellerProfile', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
