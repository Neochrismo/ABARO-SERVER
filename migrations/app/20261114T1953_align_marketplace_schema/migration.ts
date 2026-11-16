#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/48cdb8962b03993dd65c35825c41f0cfe4d17841db183abb8de82681c1031e63/contract';
import endContract from '../../snapshots/48cdb8962b03993dd65c35825c41f0cfe4d17841db183abb8de82681c1031e63/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a5f8da2cb27bffd7434a23a9df3b9ef40f9aa694d3e3f379bf182db305dffd98/contract';
import startContract from '../../snapshots/a5f8da2cb27bffd7434a23a9df3b9ef40f9aa694d3e3f379bf182db305dffd98/contract.json' with { type: 'json' };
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
      this.dropConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_categoryId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_sellerId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_subcategoryId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'ProductReview',
        constraint: 'ProductReview_productId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'ProductReview',
        constraint: 'ProductReview_userId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Report',
        constraint: 'Report_reporterId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Report',
        constraint: 'Report_targetStoreId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Subcategory',
        constraint: 'Subcategory_categoryId_fkey',
        kind: 'foreignKey',
      }),
      this.dropIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_categoryId_idx_15c304f2',
      }),
      this.dropColumn({ schema: 'public', table: 'Product', column: 'categoryId' }),
      this.dropIndex({
        schema: 'public',
        table: 'ProductReview',
        index: 'ProductReview_productId_idx_5858600a',
      }),
      this.dropColumn({ schema: 'public', table: 'ProductReview', column: 'productId' }),
      this.dropIndex({
        schema: 'public',
        table: 'ProductReview',
        index: 'ProductReview_userId_idx_a489d58a',
      }),
      this.dropColumn({ schema: 'public', table: 'ProductReview', column: 'userId' }),
      this.dropColumn({ schema: 'public', table: 'Report', column: 'resolved' }),
      this.dropIndex({
        schema: 'public',
        table: 'Report',
        index: 'Report_targetStoreId_idx_dde179ef',
      }),
      this.dropColumn({ schema: 'public', table: 'Report', column: 'targetStoreId' }),
      this.dropTable({ schema: 'public', table: 'StoreReview' }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_role_check_95c8e3a1',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_verificationStatus_check_c2f2b79a',
      }),
      this.dropColumn({ schema: 'public', table: 'User', column: 'isVerified' }),
      this.dropColumn({ schema: 'public', table: 'User', column: 'password' }),
      this.dropColumn({ schema: 'public', table: 'User', column: 'role' }),
      this.dropColumn({ schema: 'public', table: 'User', column: 'verificationStatus' }),
      this.createTable({
        schema: 'public',
        table: 'AuditLog',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actorId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('details', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('entityId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('entityType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'Cart',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('guestTokenHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('ACTIVE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Cart_status_check_7b7b29af',
            sql`"status" IN ('ACTIVE', 'CONVERTED', 'ABANDONED', 'EXPIRED')`,
          ),
          checkExpression(
            'cart_is_user_or_guest_01f8fb9b',
            sql`("userId" IS NOT NULL) <> ("guestTokenHash" IS NOT NULL)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'CartItem',
        columns: [
          col('cartId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric(12,3)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('cart_item_quantity_positive_4402679f', sql`quantity > 0`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Conversation',
        columns: [
          col('buyerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'conversation_participants_differ_aa8a8a12',
            sql`"buyerId" <> "sellerId"`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'DeliveryPlan',
        columns: [
          col('chargeMode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('checkoutAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('estimatedDeliveryAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('estimatedPickupAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('externalCarrierName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('logisticsProviderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('method', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerCreditAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('providerNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('quotedAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('selectedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('selectedQuoteId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerArrangementNotes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('serviceNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'DeliveryPlan_chargeMode_check_905c1f00',
            sql`"chargeMode" IN ('INCLUDED_IN_PRODUCT_PRICE', 'PAID_ON_PLATFORM', 'PAID_TO_CARRIER_OUTSIDE_PLATFORM')`,
          ),
          checkExpression(
            'DeliveryPlan_method_check_6b66984b',
            sql`"method" IN ('PLATFORM_LOGISTICS', 'BUYER_SELECTED_LOGISTICS', 'SELLER_ARRANGED', 'SELLER_DELIVERY')`,
          ),
          checkExpression(
            'delivery_plan_amounts_valid_105057d4',
            sql`"quotedAmount" >= 0 AND "checkoutAmount" >= 0 AND "providerCreditAmount" >= 0 AND "checkoutAmount" <= "quotedAmount"`,
          ),
          checkExpression(
            'delivery_plan_collection_matches_mode_f6e9472e',
            sql`("chargeMode" = 'PAID_ON_PLATFORM' AND "checkoutAmount" = "quotedAmount") OR ("chargeMode" <> 'PAID_ON_PLATFORM' AND "checkoutAmount" = 0)`,
          ),
          checkExpression('delivery_plan_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'delivery_plan_provider_credit_matches_quote_ca5650fa',
            sql`("logisticsProviderId" IS NULL AND "providerCreditAmount" = 0) OR ("logisticsProviderId" IS NOT NULL AND "providerCreditAmount" = "quotedAmount")`,
          ),
          checkExpression(
            'delivery_plan_provider_matches_method_06b39622',
            sql`(method IN ('PLATFORM_LOGISTICS', 'BUYER_SELECTED_LOGISTICS') AND "logisticsProviderId" IS NOT NULL) OR (method IN ('SELLER_ARRANGED', 'SELLER_DELIVERY'))`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'DeliveryQuote',
        columns: [
          col('chargeMode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('checkoutAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('estimatedDeliveryAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('estimatedPickupAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('externalCarrierName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('logisticsProviderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('method', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerCreditAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('providerNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('quotedAmount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('serviceNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('AVAILABLE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('validUntil', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'DeliveryQuote_chargeMode_check_905c1f00',
            sql`"chargeMode" IN ('INCLUDED_IN_PRODUCT_PRICE', 'PAID_ON_PLATFORM', 'PAID_TO_CARRIER_OUTSIDE_PLATFORM')`,
          ),
          checkExpression(
            'DeliveryQuote_method_check_6b66984b',
            sql`"method" IN ('PLATFORM_LOGISTICS', 'BUYER_SELECTED_LOGISTICS', 'SELLER_ARRANGED', 'SELLER_DELIVERY')`,
          ),
          checkExpression(
            'DeliveryQuote_status_check_9597de6f',
            sql`"status" IN ('AVAILABLE', 'SELECTED', 'EXPIRED', 'DECLINED')`,
          ),
          checkExpression(
            'delivery_quote_amounts_valid_105057d4',
            sql`"quotedAmount" >= 0 AND "checkoutAmount" >= 0 AND "providerCreditAmount" >= 0 AND "checkoutAmount" <= "quotedAmount"`,
          ),
          checkExpression(
            'delivery_quote_collection_matches_mode_f6e9472e',
            sql`("chargeMode" = 'PAID_ON_PLATFORM' AND "checkoutAmount" = "quotedAmount") OR ("chargeMode" <> 'PAID_ON_PLATFORM' AND "checkoutAmount" = 0)`,
          ),
          checkExpression('delivery_quote_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'delivery_quote_provider_credit_matches_quote_ca5650fa',
            sql`("logisticsProviderId" IS NULL AND "providerCreditAmount" = 0) OR ("logisticsProviderId" IS NOT NULL AND "providerCreditAmount" = "quotedAmount")`,
          ),
          checkExpression(
            'delivery_quote_provider_matches_method_06b39622',
            sql`(method IN ('PLATFORM_LOGISTICS', 'BUYER_SELECTED_LOGISTICS') AND "logisticsProviderId" IS NOT NULL) OR (method IN ('SELLER_ARRANGED', 'SELLER_DELIVERY'))`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Dispute',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('evidenceUrls', 'text[]', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('openedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('resolutionNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resolvedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('resolvedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('OPEN'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Dispute_evidenceUrls_elem_not_null_d7c3d435',
            sql`array_position("evidenceUrls", NULL) IS NULL`,
          ),
          checkExpression(
            'Dispute_status_check_fe9e286e',
            sql`"status" IN ('OPEN', 'REVIEWING', 'SELLER_RESPONDED', 'WAITING_FOR_BUYER', 'WAITING_FOR_SELLER', 'RESOLVED_FOR_BUYER', 'RESOLVED_FOR_SELLER', 'RESOLVED_SPLIT', 'CLOSED')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Escrow',
        columns: [
          col('buyerConfirmedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('grossAmount', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('platformFee', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('releasedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sellerNetAmount', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('HELD'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Escrow_status_check_e2ee63b6',
            sql`"status" IN ('HELD', 'PARTIALLY_RELEASED', 'RELEASED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')`,
          ),
          checkExpression(
            'escrow_amounts_balanced_c5498bcb',
            sql`"grossAmount" > 0 AND "platformFee" >= 0 AND "sellerNetAmount" >= 0 AND "grossAmount" = "platformFee" + "sellerNetAmount"`,
          ),
          checkExpression('escrow_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'IdentityDocument',
        columns: [
          col('bucketName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('documentNumberCiphertext', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('documentNumberLast4', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('objectKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('rejectionReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('retentionExpiresAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerProfileId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('storageProvider', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('verificationProvider', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'IdentityDocument_status_check_56005a61',
            sql`"status" IN ('PENDING', 'APPROVED', 'REJECTED')`,
          ),
          checkExpression(
            'IdentityDocument_type_check_6edc8c2d',
            sql`"type" IN ('GOVERNMENT_ID', 'NATIONAL_ID', 'PASSPORT', 'DRIVERS_LICENSE', 'BUSINESS_REGISTRATION', 'ADDRESS_PROOF', 'TAX_DOCUMENT', 'COOPERATIVE_MEMBERSHIP', 'FARM_PROOF', 'SELFIE', 'OTHER')`,
          ),
          checkExpression(
            'rejected_kyc_document_has_reason_ee533910',
            sql`status <> 'REJECTED' OR "rejectionReason" IS NOT NULL`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'InventoryReservation',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderItemId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric(12,3)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('ACTIVE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'InventoryReservation_status_check_f2701be1',
            sql`"status" IN ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED')`,
          ),
          checkExpression('inventory_reservation_quantity_positive_4402679f', sql`quantity > 0`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LedgerAccount',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('systemKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LedgerAccount_kind_check_1ae3faf2',
            sql`"kind" IN ('USER_WALLET', 'ESCROW', 'PLATFORM_FEE', 'PAYMENT_CLEARING', 'PAYOUT_CLEARING')`,
          ),
          checkExpression('ledger_account_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LedgerPosting',
        columns: [
          col('accountCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('accountId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('side', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('transactionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('LedgerPosting_side_check_4cf8e456', sql`"side" IN ('DEBIT', 'CREDIT')`),
          checkExpression(
            'ledger_posting_account_currency_match_92b86371',
            sql`currency = "accountCurrency"`,
          ),
          checkExpression('ledger_posting_amount_positive_2612d8b9', sql`amount > 0`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LedgerTransaction',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('escrowCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('escrowId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('orderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('refundCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('refundId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('withdrawalCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('withdrawalId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LedgerTransaction_type_check_ce3fe717',
            sql`"type" IN ('WALLET_FUNDING', 'ORDER_PAYMENT', 'ESCROW_RELEASE', 'REFUND', 'WALLET_TRANSFER', 'WITHDRAWAL', 'LOGISTICS_FEE_REVERSAL', 'ADMIN_ADJUSTMENT', 'REVERSAL')`,
          ),
          checkExpression(
            'ledger_escrow_currency_match_f64e8442',
            sql`("escrowId" IS NULL AND "escrowCurrency" IS NULL) OR ("escrowId" IS NOT NULL AND "escrowCurrency" = currency)`,
          ),
          checkExpression(
            'ledger_order_currency_match_cac1fa60',
            sql`("orderId" IS NULL AND "orderCurrency" IS NULL) OR ("orderId" IS NOT NULL AND "orderCurrency" = currency)`,
          ),
          checkExpression(
            'ledger_refund_currency_match_160b03a1',
            sql`("refundId" IS NULL AND "refundCurrency" IS NULL) OR ("refundId" IS NOT NULL AND "refundCurrency" = currency)`,
          ),
          checkExpression(
            'ledger_seller_order_currency_match_62ba225a',
            sql`("sellerOrderId" IS NULL AND "sellerOrderCurrency" IS NULL) OR ("sellerOrderId" IS NOT NULL AND "sellerOrderCurrency" = currency)`,
          ),
          checkExpression(
            'ledger_transaction_currency_format_c6d8a335',
            sql`currency ~ '^[A-Z]{3}$'`,
          ),
          checkExpression(
            'ledger_withdrawal_currency_match_244af93a',
            sql`("withdrawalId" IS NULL AND "withdrawalCurrency" IS NULL) OR ("withdrawalId" IS NOT NULL AND "withdrawalCurrency" = currency)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LiveVideoSession',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('endedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('playbackId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('provider', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scheduledAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('startedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('SCHEDULED'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LiveVideoSession_status_check_9cdb4e56',
            sql`"status" IN ('SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED', 'FAILED')`,
          ),
          checkExpression(
            'live_session_times_valid_2dcfc7a6',
            sql`"endedAt" IS NULL OR "startedAt" IS NULL OR "endedAt" >= "startedAt"`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        columns: [
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('creditCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('creditTransactionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('creditedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('deliveryPlanId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerUserId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reversalCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reversalReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reversalTransactionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reversedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('walletId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LogisticsFeeSettlement_status_check_ce332089',
            sql`"status" IN ('PENDING', 'CREDITED', 'REVERSED')`,
          ),
          checkExpression(
            'logistics_fee_amount_currency_valid_9ec156fe',
            sql`amount > 0 AND currency ~ '^[A-Z]{3}$'`,
          ),
          checkExpression(
            'logistics_fee_credit_currency_match_4020326c',
            sql`("creditTransactionId" IS NULL AND "creditCurrency" IS NULL) OR ("creditTransactionId" IS NOT NULL AND "creditCurrency" = currency)`,
          ),
          checkExpression(
            'logistics_fee_reversal_currency_match_7261d5ca',
            sql`("reversalTransactionId" IS NULL AND "reversalCurrency" IS NULL) OR ("reversalTransactionId" IS NOT NULL AND "reversalCurrency" = currency)`,
          ),
          checkExpression(
            'logistics_fee_status_consistent_451b86c3',
            sql`(status = 'PENDING' AND "creditTransactionId" IS NULL) OR (status = 'CREDITED' AND "creditTransactionId" IS NOT NULL AND "creditedAt" IS NOT NULL) OR (status = 'REVERSED' AND "creditTransactionId" IS NOT NULL AND "reversalTransactionId" IS NOT NULL AND "reversedAt" IS NOT NULL)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LogisticsProvider',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('displayName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('ratingAvg', 'float8', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/float8@1' },
          }),
          col('ratingCount', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('verificationStatus', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'LogisticsProvider_verificationStatus_check_c2f2b79a',
            sql`"verificationStatus" IN ('PENDING', 'VERIFIED', 'REJECTED')`,
          ),
          checkExpression(
            'logistics_provider_rating_valid_4a10ce80',
            sql`"ratingCount" >= 0 AND "ratingAvg" >= 0 AND "ratingAvg" <= 5`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LogisticsReview',
        columns: [
          col('comment', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('rating', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reviewerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'logistics_review_rating_range_a517f074',
            sql`rating >= 1 AND rating <= 5`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'LogisticsServiceArea',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('destinationCode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('estimatedDaysMax', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('estimatedDaysMin', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('providerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'logistics_service_estimate_valid_d23c023d',
            sql`("estimatedDaysMin" IS NULL OR "estimatedDaysMin" > 0) AND ("estimatedDaysMax" IS NULL OR "estimatedDaysMax" > 0) AND ("estimatedDaysMin" IS NULL OR "estimatedDaysMax" IS NULL OR "estimatedDaysMax" >= "estimatedDaysMin")`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Message',
        columns: [
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('conversationId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('readAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('senderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('message_body_not_empty_4429c071', sql`length(trim(body)) > 0`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Order',
        columns: [
          col('buyerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('discountTotal', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingAddress1', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingAddress2', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shippingCity', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingCountry', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingLandmark', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shippingLatitude', 'numeric(9,6)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 9, scale: 6 } },
          }),
          col('shippingLongitude', 'numeric(9,6)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 9, scale: 6 } },
          }),
          col('shippingName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingPhone', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingPostalCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shippingRegion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shippingTotal', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('subtotal', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('taxTotal', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('total', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Order_status_check_ff5024c5',
            sql`"status" IN ('PENDING', 'PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')`,
          ),
          checkExpression(
            'order_amounts_valid_c06ffaec',
            sql`subtotal >= 0 AND "shippingTotal" >= 0 AND "taxTotal" >= 0 AND "discountTotal" >= 0 AND total >= 0 AND total = subtotal + "shippingTotal" + "taxTotal" - "discountTotal"`,
          ),
          checkExpression('order_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'order_shipping_coordinates_valid_0061d868',
            sql`("shippingLatitude" IS NULL AND "shippingLongitude" IS NULL) OR ("shippingLatitude" BETWEEN -90 AND 90 AND "shippingLongitude" BETWEEN -180 AND 180)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'OrderItem',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lineTotal', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('productCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productSellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productSku', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('productTitle', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric(12,3)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
          }),
          col('sellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('unit', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('unitPrice', 'numeric(12,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'OrderItem_unit_check_bb4fc468',
            sql`"unit" IN ('KG', 'GRAM', 'TONNE', 'BAG', 'SACK', 'BASKET', 'BUNCH', 'CRATE', 'PIECE', 'LITRE', 'BUNDLE', 'OTHER')`,
          ),
          checkExpression(
            'order_item_amounts_valid_77831c6b',
            sql`quantity > 0 AND "unitPrice" >= 0 AND "lineTotal" >= 0`,
          ),
          checkExpression('order_item_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'order_item_product_seller_currency_match_4bde3d20',
            sql`"productSellerId" = "sellerId" AND "productCurrency" = currency AND "sellerOrderCurrency" = currency`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'OtpCode',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('channel', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('codeHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('consumedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('destination', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('maxAttempts', 'int4', {
            notNull: true,
            default: lit(5),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('purpose', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'OtpCode_channel_check_0efa4255',
            sql`"channel" IN ('EMAIL', 'SMS', 'WHATSAPP')`,
          ),
          checkExpression(
            'OtpCode_purpose_check_49ccd676',
            sql`"purpose" IN ('VERIFY_EMAIL', 'VERIFY_PHONE', 'PASSWORD_RESET', 'LOGIN')`,
          ),
          checkExpression(
            'otp_attempt_limits_valid_6eda25ee',
            sql`attempts >= 0 AND "maxAttempts" > 0`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ProductDeliveryRate',
        columns: [
          col('chargeMode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('destinationCode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('estimatedDaysMax', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('estimatedDaysMin', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('feePerProductUnit', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('flatFee', 'numeric(12,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('productId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ProductDeliveryRate_chargeMode_check_905c1f00',
            sql`"chargeMode" IN ('INCLUDED_IN_PRODUCT_PRICE', 'PAID_ON_PLATFORM', 'PAID_TO_CARRIER_OUTSIDE_PLATFORM')`,
          ),
          checkExpression(
            'product_delivery_currency_format_c6d8a335',
            sql`currency ~ '^[A-Z]{3}$'`,
          ),
          checkExpression(
            'product_delivery_estimate_valid_d23c023d',
            sql`("estimatedDaysMin" IS NULL OR "estimatedDaysMin" > 0) AND ("estimatedDaysMax" IS NULL OR "estimatedDaysMax" > 0) AND ("estimatedDaysMin" IS NULL OR "estimatedDaysMax" IS NULL OR "estimatedDaysMax" >= "estimatedDaysMin")`,
          ),
          checkExpression(
            'product_delivery_rate_nonnegative_25932cfa',
            sql`"flatFee" >= 0 AND "feePerProductUnit" >= 0`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ProductMedia',
        columns: [
          col('bucketName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('checksumSha256', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('contentType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('durationSeconds', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('liveSessionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('mediaType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('objectKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('productId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sizeBytes', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('sortOrder', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('QUARANTINED'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('storageProvider', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('uploadedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ProductMedia_mediaType_check_6ebb56f4',
            sql`"mediaType" IN ('IMAGE', 'SHORT_VIDEO', 'LIVE_REPLAY')`,
          ),
          checkExpression(
            'ProductMedia_status_check_a39b86e5',
            sql`"status" IN ('UPLOADING', 'QUARANTINED', 'PROCESSING', 'READY', 'REJECTED', 'DELETED')`,
          ),
          checkExpression(
            'non_replay_media_has_product_c2c20c30',
            sql`"mediaType" = 'LIVE_REPLAY' OR "productId" IS NOT NULL`,
          ),
          checkExpression(
            'product_media_has_owner_1f923ab1',
            sql`"productId" IS NOT NULL OR "liveSessionId" IS NOT NULL`,
          ),
          checkExpression(
            'product_media_size_duration_valid_4f553449',
            sql`"sizeBytes" > 0 AND ("durationSeconds" IS NULL OR "durationSeconds" > 0)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'RefreshToken',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revokedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('tokenHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userAgent', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'Refund',
        columns: [
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('escrowId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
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
          checkExpression(
            'Refund_status_check_91efd13f',
            sql`"status" IN ('PENDING', 'SUCCEEDED', 'FAILED')`,
          ),
          checkExpression('refund_amount_positive_2612d8b9', sql`amount > 0`),
          checkExpression('refund_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'SellerOrder',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('discountAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shippingAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('subtotal', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('taxAmount', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('total', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'SellerOrder_status_check_f56227fd',
            sql`"status" IN ('PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'DISPUTED')`,
          ),
          checkExpression('seller_order_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'seller_order_totals_valid_97aaeb44',
            sql`subtotal >= 0 AND "shippingAmount" >= 0 AND "taxAmount" >= 0 AND "discountAmount" >= 0 AND total >= 0 AND total = subtotal + "shippingAmount" + "taxAmount" - "discountAmount"`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'SellerProfile',
        columns: [
          col('country', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('displayName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lga', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('logoUrl', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('ratingAvg', 'float8', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/float8@1' },
          }),
          col('ratingCount', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('reportCount', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('riskLevel', 'text', {
            notNull: true,
            default: lit('MEDIUM'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('sellerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('state', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('verificationStatus', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'SellerProfile_kind_check_e7c9aa19',
            sql`"kind" IN ('INDIVIDUAL', 'BUSINESS')`,
          ),
          checkExpression(
            'SellerProfile_riskLevel_check_da6cb930',
            sql`"riskLevel" IN ('LOW', 'MEDIUM', 'HIGH')`,
          ),
          checkExpression(
            'SellerProfile_verificationStatus_check_c2f2b79a',
            sql`"verificationStatus" IN ('PENDING', 'VERIFIED', 'REJECTED')`,
          ),
          checkExpression(
            'seller_profile_metrics_valid_c39618cf',
            sql`"ratingCount" >= 0 AND "reportCount" >= 0 AND "ratingAvg" >= 0 AND "ratingAvg" <= 5`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'SellerReview',
        columns: [
          col('comment', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('rating', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('seller_review_rating_range_a517f074', sql`rating >= 1 AND rating <= 5`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Shipment',
        columns: [
          col('carrierNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('deliveredAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deliveryCodeExpiresAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deliveryCodeHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deliveryCodeVerifiedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deliveryPlanId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('pickedUpAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('proofObjectKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PREPARING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('trackingNumber', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Shipment_status_check_32d1f1a1',
            sql`"status" IN ('PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERY_ATTEMPTED', 'DELIVERED', 'LOST', 'DAMAGED', 'RETURNED', 'CANCELLED')`,
          ),
          checkExpression(
            'shipment_delivery_confirmation_valid_d9866719',
            sql`(status <> 'DELIVERED' OR "deliveredAt" IS NOT NULL) AND ("deliveryCodeVerifiedAt" IS NULL OR "deliveredAt" IS NOT NULL)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ShipmentEvent',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('eventType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('locationLabel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('occurredAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('recordedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('source', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ShipmentEvent_eventType_check_800bf865',
            sql`"eventType" IN ('LABEL_CREATED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'DELAYED', 'DELIVERY_ATTEMPTED', 'DELIVERED', 'LOST', 'DAMAGED', 'RETURNED', 'NOTE')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ShipmentPackage',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('handlingNotes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('heightCm', 'numeric(10,2)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isPerishable', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('lengthCm', 'numeric(10,2)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
          }),
          col('packageNumber', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('weightKg', 'numeric(10,3)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 3 } },
          }),
          col('widthCm', 'numeric(10,2)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'shipment_package_dimensions_valid_5baa37ef',
            sql`"packageNumber" > 0 AND ("weightKg" IS NULL OR "weightKg" > 0) AND ("lengthCm" IS NULL OR "lengthCm" > 0) AND ("widthCm" IS NULL OR "widthCm" > 0) AND ("heightCm" IS NULL OR "heightCm" > 0)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ShipmentPackageItem',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderItemId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('packageId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric(12,3)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
          }),
          col('sellerOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('shipment_package_item_quantity_positive_4402679f', sql`quantity > 0`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'UserAccessEvent',
        columns: [
          col('city', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('countryCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deviceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deviceSummary', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('eventType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ipAddressHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('occurredAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('region', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('retentionExpiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'UserAccessEvent_eventType_check_c34c172e',
            sql`"eventType" IN ('LOGIN', 'LOGOUT', 'ACCESS', 'SECURITY_ALERT')`,
          ),
          checkExpression(
            'access_event_country_code_length_b27b151e',
            sql`"countryCode" IS NULL OR length("countryCode") = 2`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'UserRole',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('role', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'UserRole_role_check_82ab86ab',
            sql`"role" IN ('BUYER', 'SELLER', 'LOGISTICS_PROVIDER', 'ADMIN')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'Wallet',
        columns: [
          col('accountCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('accountId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('cachedBalance', 'numeric(14,2)', {
            notNull: true,
            default: lit('0.00'),
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'wallet_account_currency_match_e0bcfe1b',
            sql`"accountCurrency" = currency`,
          ),
          checkExpression('wallet_cached_balance_nonnegative_52d9cd9d', sql`"cachedBalance" >= 0`),
          checkExpression('wallet_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'WalletFunding',
        columns: [
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ledgerCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('ledgerTransactionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('provider', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('providerReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('walletId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'WalletFunding_status_check_70878036',
            sql`"status" IN ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')`,
          ),
          checkExpression(
            'successful_funding_has_ledger_f2d212c9',
            sql`status <> 'SUCCEEDED' OR "ledgerTransactionId" IS NOT NULL`,
          ),
          checkExpression('wallet_funding_amount_positive_2612d8b9', sql`amount > 0`),
          checkExpression('wallet_funding_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'wallet_funding_ledger_currency_match_348e92e0',
            sql`("ledgerTransactionId" IS NULL AND "ledgerCurrency" IS NULL) OR ("ledgerTransactionId" IS NOT NULL AND "ledgerCurrency" = currency)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'WalletTransfer',
        columns: [
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('completedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ledgerCurrency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('ledgerTransactionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('recipientCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('recipientWalletId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reference', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('senderCurrency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('senderWalletId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'WalletTransfer_status_check_aa2bf1df',
            sql`"status" IN ('PENDING', 'COMPLETED', 'FAILED', 'CANCELLED')`,
          ),
          checkExpression(
            'completed_transfer_has_ledger_d215974b',
            sql`status <> 'COMPLETED' OR "ledgerTransactionId" IS NOT NULL`,
          ),
          checkExpression('wallet_transfer_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'wallet_transfer_currency_match_2007ef2f',
            sql`currency = "senderCurrency" AND currency = "recipientCurrency"`,
          ),
          checkExpression(
            'wallet_transfer_ledger_currency_match_348e92e0',
            sql`("ledgerTransactionId" IS NULL AND "ledgerCurrency" IS NULL) OR ("ledgerTransactionId" IS NOT NULL AND "ledgerCurrency" = currency)`,
          ),
          checkExpression(
            'wallet_transfer_valid_28bf70a2',
            sql`amount > 0 AND "senderWalletId" <> "recipientWalletId"`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'WalletWithdrawal',
        columns: [
          col('amount', 'numeric(14,2)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 14, scale: 2 } },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('destinationToken', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('provider', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('providerReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('walletId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'WalletWithdrawal_status_check_264bdee5',
            sql`"status" IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED')`,
          ),
          checkExpression('wallet_withdrawal_amount_positive_2612d8b9', sql`amount > 0`),
          checkExpression(
            'wallet_withdrawal_currency_format_c6d8a335',
            sql`currency ~ '^[A-Z]{3}$'`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Category',
        column: col('sortOrder', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('expiryDate', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('harvestDate', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('isFeatured', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('isPerishable', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('minOrderQuantity', 'numeric(12,3)', {
          notNull: true,
          default: lit('1.000'),
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('originCountry', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('originLga', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('originState', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('ratingCount', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('reservedQuantity', 'numeric(12,3)', {
          notNull: true,
          default: lit('0.000'),
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('sku', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('status', 'text', {
          notNull: true,
          default: lit('DRAFT'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Product',
        column: col('stockQuantity', 'numeric(12,3)', {
          notNull: true,
          default: lit('0.000'),
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 12, scale: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Report',
        column: col('resolutionNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Report',
        column: col('resolvedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Report',
        column: col('resolvedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Report',
        column: col('status', 'text', {
          notNull: true,
          default: lit('OPEN'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Subcategory',
        column: col('sortOrder', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('emailVerifiedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('identityVerificationStatus', 'text', {
          notNull: true,
          default: lit('PENDING'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('isActive', 'bool', {
          notNull: true,
          default: lit(true),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('phone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('phoneVerifiedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.alterColumnType({
        schema: 'public',
        table: 'Product',
        column: 'price',
        type: 'numeric(12,2)',
      }),
      this.dropNotNull({ schema: 'public', table: 'User', column: 'email' }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'Product',
        column: 'currency',
        type: 'text',
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'Product',
        column: 'slug',
        type: 'text',
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'Product',
        column: 'unit',
        type: 'text',
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'ProductReview',
        column: 'orderItemId',
        type: 'text',
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'Report',
        column: 'reason',
        type: 'text',
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'Report',
        column: 'targetSellerId',
        type: 'text',
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Report',
        column: 'updatedAt',
        type: 'timestamptz(3)',
        temporaryDefault: sql`'epoch'`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'User',
        column: 'passwordHash',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
      this.addRequiredColumnToEmptyTable({
        schema: 'public',
        table: 'User',
        column: 'publicAccountNumber',
        type: 'text',
      }),
      this.addUnique({
        schema: 'public',
        table: 'Cart',
        constraint: 'Cart_userId_key',
        columns: ['userId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Cart',
        constraint: 'Cart_guestTokenHash_key',
        columns: ['guestTokenHash'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CartItem',
        constraint: 'CartItem_cartId_productId_key',
        columns: ['cartId', 'productId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Conversation',
        constraint: 'Conversation_buyerId_sellerId_productId_key',
        columns: ['buyerId', 'sellerId', 'productId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_sellerOrderId_key',
        columns: ['sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_selectedQuoteId_key',
        columns: ['selectedQuoteId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_sellerOrderId_currency_key',
        columns: ['sellerOrderId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_id_sellerOrderId_key',
        columns: ['id', 'sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_id_sellerOrderId_currency_key',
        columns: ['id', 'sellerOrderId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryPlan',
        constraint: 'DeliveryPlan_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'DeliveryQuote',
        constraint: 'DeliveryQuote_id_sellerOrderId_currency_key',
        columns: ['id', 'sellerOrderId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Escrow',
        constraint: 'Escrow_sellerOrderId_key',
        columns: ['sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Escrow',
        constraint: 'Escrow_sellerOrderId_currency_key',
        columns: ['sellerOrderId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Escrow',
        constraint: 'Escrow_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'IdentityDocument',
        constraint: 'IdentityDocument_storageProvider_bucketName_objectKey_key',
        columns: ['storageProvider', 'bucketName', 'objectKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'InventoryReservation',
        constraint: 'InventoryReservation_orderItemId_key',
        columns: ['orderItemId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LedgerAccount',
        constraint: 'LedgerAccount_systemKey_key',
        columns: ['systemKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LedgerAccount',
        constraint: 'LedgerAccount_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LedgerTransaction',
        constraint: 'LedgerTransaction_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LedgerTransaction',
        constraint: 'LedgerTransaction_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LiveVideoSession',
        constraint: 'LiveVideoSession_provider_providerSessionId_key',
        columns: ['provider', 'providerSessionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        constraint: 'LogisticsFeeSettlement_deliveryPlanId_key',
        columns: ['deliveryPlanId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        constraint: 'LogisticsFeeSettlement_creditTransactionId_key',
        columns: ['creditTransactionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        constraint: 'LogisticsFeeSettlement_reversalTransactionId_key',
        columns: ['reversalTransactionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        constraint: 'LogisticsFeeSettlement_creditTransactionId_creditCurrency_key',
        columns: ['creditTransactionId', 'creditCurrency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        constraint: 'LogisticsFeeSettlement_reversalTransactionId_reversalCurrency_k',
        columns: ['reversalTransactionId', 'reversalCurrency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsProvider',
        constraint: 'LogisticsProvider_userId_key',
        columns: ['userId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsProvider',
        constraint: 'LogisticsProvider_id_userId_key',
        columns: ['id', 'userId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsReview',
        constraint: 'LogisticsReview_shipmentId_key',
        columns: ['shipmentId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'LogisticsServiceArea',
        constraint: 'LogisticsServiceArea_providerId_destinationCode_key',
        columns: ['providerId', 'destinationCode'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'OrderItem',
        constraint: 'OrderItem_id_sellerOrderId_key',
        columns: ['id', 'sellerOrderId'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_status_check_29df5947',
        expression: sql`"status" IN ('DRAFT', 'ACTIVE', 'ARCHIVED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_unit_check_bb4fc468',
        expression: sql`"unit" IN ('KG', 'GRAM', 'TONNE', 'BAG', 'SACK', 'BASKET', 'BUNCH', 'CRATE', 'PIECE', 'LITRE', 'BUNDLE', 'OTHER')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_currency_format_c6d8a335',
        expression: sql`currency ~ '^[A-Z]{3}$'`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_expiry_after_harvest_768db817',
        expression: sql`"expiryDate" IS NULL OR "harvestDate" IS NULL OR "expiryDate" >= "harvestDate"`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_min_order_positive_35289d67',
        expression: sql`"minOrderQuantity" > 0`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_origin_country_code_length_c47f55d4',
        expression: sql`"originCountry" IS NULL OR length("originCountry") = 2`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_price_nonnegative_faabb23d',
        expression: sql`price >= 0`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_rating_bounds_6468b3cd',
        expression: sql`"ratingCount" >= 0 AND "averageRating" >= 0 AND "averageRating" <= 5`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Product',
        constraint: 'product_stock_bounds_7d63c6dd',
        expression: sql`"stockQuantity" >= 0 AND "reservedQuantity" >= 0 AND "reservedQuantity" <= "stockQuantity"`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_id_sellerId_key',
        columns: ['id', 'sellerId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_id_sellerId_currency_key',
        columns: ['id', 'sellerId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_sellerId_sku_key',
        columns: ['sellerId', 'sku'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Product',
        constraint: 'Product_sellerId_slug_key',
        columns: ['sellerId', 'slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ProductDeliveryRate',
        constraint: 'ProductDeliveryRate_productId_destinationCode_key',
        columns: ['productId', 'destinationCode'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ProductMedia',
        constraint: 'ProductMedia_liveSessionId_key',
        columns: ['liveSessionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ProductMedia',
        constraint: 'ProductMedia_storageProvider_bucketName_objectKey_key',
        columns: ['storageProvider', 'bucketName', 'objectKey'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'ProductReview',
        constraint: 'product_review_rating_range_a517f074',
        expression: sql`rating >= 1 AND rating <= 5`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'ProductReview',
        constraint: 'ProductReview_orderItemId_key',
        columns: ['orderItemId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'RefreshToken',
        constraint: 'RefreshToken_tokenHash_key',
        columns: ['tokenHash'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Refund',
        constraint: 'Refund_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Refund',
        constraint: 'Refund_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Report',
        constraint: 'Report_reason_check_d5c8d91b',
        expression: sql`"reason" IN ('FRAUD', 'COUNTERFEIT_OR_MISREPRESENTED', 'NON_DELIVERY', 'POOR_QUALITY', 'HARASSMENT_OR_ABUSE', 'SAFETY_CONCERN', 'OTHER')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Report',
        constraint: 'Report_status_check_d9849ddd',
        expression: sql`"status" IN ('OPEN', 'REVIEWING', 'UPHELD', 'DISMISSED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Report',
        constraint: 'reporter_cannot_report_self_427a0e40',
        expression: sql`"reporterId" <> "targetSellerId"`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'Report',
        constraint: 'Report_reporterId_targetSellerId_key',
        columns: ['reporterId', 'targetSellerId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerOrder',
        constraint: 'SellerOrder_orderId_sellerId_key',
        columns: ['orderId', 'sellerId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerOrder',
        constraint: 'SellerOrder_id_sellerId_key',
        columns: ['id', 'sellerId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerOrder',
        constraint: 'SellerOrder_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerOrder',
        constraint: 'SellerOrder_id_sellerId_currency_key',
        columns: ['id', 'sellerId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerProfile',
        constraint: 'SellerProfile_sellerId_key',
        columns: ['sellerId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerProfile',
        constraint: 'SellerProfile_slug_key',
        columns: ['slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'SellerReview',
        constraint: 'SellerReview_sellerOrderId_key',
        columns: ['sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Shipment',
        constraint: 'Shipment_id_sellerOrderId_key',
        columns: ['id', 'sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Shipment',
        constraint: 'Shipment_id_sellerOrderId_currency_key',
        columns: ['id', 'sellerOrderId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Shipment',
        constraint: 'Shipment_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ShipmentPackage',
        constraint: 'ShipmentPackage_shipmentId_packageNumber_key',
        columns: ['shipmentId', 'packageNumber'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ShipmentPackage',
        constraint: 'ShipmentPackage_id_sellerOrderId_key',
        columns: ['id', 'sellerOrderId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ShipmentPackageItem',
        constraint: 'ShipmentPackageItem_packageId_orderItemId_key',
        columns: ['packageId', 'orderItemId'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_identityVerificationStatus_check_e9e386d9',
        expression: sql`"identityVerificationStatus" IN ('PENDING', 'VERIFIED', 'REJECTED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'user_has_contact_method_00f19457',
        expression: sql`email IS NOT NULL OR phone IS NOT NULL`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'User',
        constraint: 'User_phone_key',
        columns: ['phone'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'User',
        constraint: 'User_publicAccountNumber_key',
        columns: ['publicAccountNumber'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'UserRole',
        constraint: 'UserRole_userId_role_key',
        columns: ['userId', 'role'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Wallet',
        constraint: 'Wallet_accountId_key',
        columns: ['accountId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Wallet',
        constraint: 'Wallet_accountId_accountCurrency_key',
        columns: ['accountId', 'accountCurrency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Wallet',
        constraint: 'Wallet_userId_currency_key',
        columns: ['userId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Wallet',
        constraint: 'Wallet_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Wallet',
        constraint: 'Wallet_id_userId_currency_key',
        columns: ['id', 'userId', 'currency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletFunding',
        constraint: 'WalletFunding_ledgerTransactionId_key',
        columns: ['ledgerTransactionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletFunding',
        constraint: 'WalletFunding_ledgerTransactionId_ledgerCurrency_key',
        columns: ['ledgerTransactionId', 'ledgerCurrency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletFunding',
        constraint: 'WalletFunding_provider_providerReference_key',
        columns: ['provider', 'providerReference'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletTransfer',
        constraint: 'WalletTransfer_reference_key',
        columns: ['reference'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletTransfer',
        constraint: 'WalletTransfer_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletTransfer',
        constraint: 'WalletTransfer_ledgerTransactionId_key',
        columns: ['ledgerTransactionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletTransfer',
        constraint: 'WalletTransfer_ledgerTransactionId_ledgerCurrency_key',
        columns: ['ledgerTransactionId', 'ledgerCurrency'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletWithdrawal',
        constraint: 'WalletWithdrawal_idempotencyKey_key',
        columns: ['idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletWithdrawal',
        constraint: 'WalletWithdrawal_provider_providerReference_key',
        columns: ['provider', 'providerReference'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'WalletWithdrawal',
        constraint: 'WalletWithdrawal_id_currency_key',
        columns: ['id', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_actorId_createdAt_idx_0e9f1adf',
        columns: ['actorId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_actorId_idx_a58f6b4b',
        columns: ['actorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_entityType_entityId_createdAt_idx_e9eb579f',
        columns: ['entityType', 'entityId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Cart',
        index: 'Cart_status_expiresAt_idx_c206f415',
        columns: ['status', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Cart',
        index: 'Cart_userId_status_idx_e4a128ba',
        columns: ['userId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CartItem',
        index: 'CartItem_cartId_idx_79939295',
        columns: ['cartId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CartItem',
        index: 'CartItem_productId_idx_5858600a',
        columns: ['productId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_buyerId_createdAt_idx_7547b79f',
        columns: ['buyerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_buyerId_idx_80be0de9',
        columns: ['buyerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_productId_idx_5858600a',
        columns: ['productId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_sellerId_createdAt_idx_a21eaac1',
        columns: ['sellerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_sellerId_idx_d71255f2',
        columns: ['sellerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Conversation',
        index: 'Conversation_sellerOrderId_idx_337553c9',
        columns: ['sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryPlan',
        index: 'DeliveryPlan_logisticsProviderId_idx_ed94dd6a',
        columns: ['logisticsProviderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryPlan',
        index: 'DeliveryPlan_logisticsProviderId_selectedAt_idx_73e340fe',
        columns: ['logisticsProviderId', 'selectedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryQuote',
        index: 'DeliveryQuote_logisticsProviderId_idx_ed94dd6a',
        columns: ['logisticsProviderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryQuote',
        index: 'DeliveryQuote_logisticsProviderId_status_idx_aab0cca3',
        columns: ['logisticsProviderId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryQuote',
        index: 'DeliveryQuote_sellerOrderId_currency_idx_f0a7a121',
        columns: ['sellerOrderId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DeliveryQuote',
        index: 'DeliveryQuote_sellerOrderId_status_quotedAmount_idx_e75dac97',
        columns: ['sellerOrderId', 'status', 'quotedAmount'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_openedById_idx_40bfe2c9',
        columns: ['openedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_resolvedById_idx_fc75edc7',
        columns: ['resolvedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_sellerOrderId_idx_337553c9',
        columns: ['sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Escrow',
        index: 'Escrow_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_retentionExpiresAt_idx_406c0003',
        columns: ['retentionExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_reviewedById_idx_e2835478',
        columns: ['reviewedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_sellerProfileId_idx_3bbb2f77',
        columns: ['sellerProfileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_sellerProfileId_status_idx_b49b5c51',
        columns: ['sellerProfileId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'IdentityDocument',
        index: 'IdentityDocument_userId_status_idx_e4a128ba',
        columns: ['userId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'InventoryReservation',
        index: 'InventoryReservation_status_expiresAt_idx_c206f415',
        columns: ['status', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerAccount',
        index: 'LedgerAccount_kind_currency_idx_ad19245c',
        columns: ['kind', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerPosting',
        index: 'LedgerPosting_accountId_accountCurrency_idx_fbe8558b',
        columns: ['accountId', 'accountCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerPosting',
        index: 'LedgerPosting_accountId_createdAt_idx_843b5d93',
        columns: ['accountId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerPosting',
        index: 'LedgerPosting_transactionId_currency_idx_41958633',
        columns: ['transactionId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerPosting',
        index: 'LedgerPosting_transactionId_idx_d3180832',
        columns: ['transactionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_escrowId_escrowCurrency_idx_4fc12aad',
        columns: ['escrowId', 'escrowCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_escrowId_idx_aa21689a',
        columns: ['escrowId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_orderId_idx_d284871b',
        columns: ['orderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_orderId_orderCurrency_idx_5290f14f',
        columns: ['orderId', 'orderCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_refundId_idx_903a170a',
        columns: ['refundId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_refundId_refundCurrency_idx_b6fcfc30',
        columns: ['refundId', 'refundCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_sellerOrderId_idx_337553c9',
        columns: ['sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_sellerOrderId_sellerOrderCurrency_id_0938f163',
        columns: ['sellerOrderId', 'sellerOrderCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_type_createdAt_idx_00d94001',
        columns: ['type', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_withdrawalId_idx_f4851a5d',
        columns: ['withdrawalId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LedgerTransaction',
        index: 'LedgerTransaction_withdrawalId_withdrawalCurrency_idx_bcd8c234',
        columns: ['withdrawalId', 'withdrawalCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LiveVideoSession',
        index: 'LiveVideoSession_productId_idx_5858600a',
        columns: ['productId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LiveVideoSession',
        index: 'LiveVideoSession_sellerId_idx_d71255f2',
        columns: ['sellerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LiveVideoSession',
        index: 'LiveVideoSession_sellerId_status_scheduledAt_idx_40300d0b',
        columns: ['sellerId', 'status', 'scheduledAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        index: 'LogisticsFeeSettlement_providerId_providerUserId_idx_0c6fa3ea',
        columns: ['providerId', 'providerUserId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        index: 'LogisticsFeeSettlement_providerId_status_createdAt_idx_724c5a5f',
        columns: ['providerId', 'status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        index: 'LogisticsFeeSettlement_sellerOrderId_currency_idx_f0a7a121',
        columns: ['sellerOrderId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        index: 'LogisticsFeeSettlement_walletId_createdAt_idx_5931d2fb',
        columns: ['walletId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        index: 'LogisticsFeeSettlement_walletId_providerUserId_currenc_21026601',
        columns: ['walletId', 'providerUserId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsReview',
        index: 'LogisticsReview_providerId_createdAt_idx_e4279843',
        columns: ['providerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsReview',
        index: 'LogisticsReview_providerId_idx_d1904c54',
        columns: ['providerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsReview',
        index: 'LogisticsReview_reviewerId_idx_25a27b4e',
        columns: ['reviewerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsServiceArea',
        index: 'LogisticsServiceArea_destinationCode_isActive_idx_9588d98e',
        columns: ['destinationCode', 'isActive'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'LogisticsServiceArea',
        index: 'LogisticsServiceArea_providerId_idx_d1904c54',
        columns: ['providerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Message',
        index: 'Message_conversationId_createdAt_idx_44d4ac61',
        columns: ['conversationId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Message',
        index: 'Message_conversationId_idx_669215a6',
        columns: ['conversationId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Message',
        index: 'Message_senderId_createdAt_idx_ed252b01',
        columns: ['senderId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Message',
        index: 'Message_senderId_idx_4689c490',
        columns: ['senderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_buyerId_createdAt_idx_7547b79f',
        columns: ['buyerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_buyerId_idx_80be0de9',
        columns: ['buyerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderItem',
        index: 'OrderItem_productId_idx_5858600a',
        columns: ['productId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderItem',
        index: 'OrderItem_productId_productSellerId_productCurrency_id_b07e81bf',
        columns: ['productId', 'productSellerId', 'productCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderItem',
        index: 'OrderItem_sellerOrderId_idx_337553c9',
        columns: ['sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderItem',
        index: 'OrderItem_sellerOrderId_sellerId_sellerOrderCurrency_i_b91216a4',
        columns: ['sellerOrderId', 'sellerId', 'sellerOrderCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OtpCode',
        index: 'OtpCode_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OtpCode',
        index: 'OtpCode_userId_purpose_expiresAt_idx_ccc22f51',
        columns: ['userId', 'purpose', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_originState_status_idx_be283763',
        columns: ['originState', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_sellerId_status_idx_a31309c3',
        columns: ['sellerId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_subcategoryId_status_averageRating_idx_e021f8a8',
        columns: ['subcategoryId', 'status', 'averageRating'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Product',
        index: 'Product_subcategoryId_status_isFeatured_idx_60397e3e',
        columns: ['subcategoryId', 'status', 'isFeatured'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ProductDeliveryRate',
        index: 'ProductDeliveryRate_destinationCode_isActive_idx_9588d98e',
        columns: ['destinationCode', 'isActive'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ProductDeliveryRate',
        index: 'ProductDeliveryRate_productId_currency_idx_2b11a32f',
        columns: ['productId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ProductMedia',
        index: 'ProductMedia_productId_idx_5858600a',
        columns: ['productId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ProductMedia',
        index: 'ProductMedia_productId_status_sortOrder_idx_17a0188b',
        columns: ['productId', 'status', 'sortOrder'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ProductMedia',
        index: 'ProductMedia_uploadedById_idx_b92fad21',
        columns: ['uploadedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RefreshToken',
        index: 'RefreshToken_userId_expiresAt_idx_9721b56d',
        columns: ['userId', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RefreshToken',
        index: 'RefreshToken_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Refund',
        index: 'Refund_escrowId_currency_idx_bcf0711b',
        columns: ['escrowId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Refund',
        index: 'Refund_escrowId_status_idx_f4f64752',
        columns: ['escrowId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Report',
        index: 'Report_resolvedById_idx_fc75edc7',
        columns: ['resolvedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Report',
        index: 'Report_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Report',
        index: 'Report_targetSellerId_idx_c9e79dfc',
        columns: ['targetSellerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerOrder',
        index: 'SellerOrder_orderId_currency_idx_4fc2ad26',
        columns: ['orderId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerOrder',
        index: 'SellerOrder_sellerId_idx_d71255f2',
        columns: ['sellerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SellerOrder',
        index: 'SellerOrder_sellerId_status_createdAt_idx_7f95605c',
        columns: ['sellerId', 'status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Shipment',
        index: 'Shipment_deliveryPlanId_sellerOrderId_currency_idx_dcd1f96c',
        columns: ['deliveryPlanId', 'sellerOrderId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Shipment',
        index: 'Shipment_sellerOrderId_status_idx_d4e73db1',
        columns: ['sellerOrderId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Shipment',
        index: 'Shipment_trackingNumber_idx_abd2abb3',
        columns: ['trackingNumber'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentEvent',
        index: 'ShipmentEvent_recordedById_idx_6595df66',
        columns: ['recordedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentEvent',
        index: 'ShipmentEvent_shipmentId_idx_e3606ec1',
        columns: ['shipmentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentEvent',
        index: 'ShipmentEvent_shipmentId_occurredAt_idx_835d387d',
        columns: ['shipmentId', 'occurredAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentPackage',
        index: 'ShipmentPackage_shipmentId_sellerOrderId_idx_4d26cd63',
        columns: ['shipmentId', 'sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentPackageItem',
        index: 'ShipmentPackageItem_orderItemId_sellerOrderId_idx_31b8d41f',
        columns: ['orderItemId', 'sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ShipmentPackageItem',
        index: 'ShipmentPackageItem_packageId_sellerOrderId_idx_511cad07',
        columns: ['packageId', 'sellerOrderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_isActive_emailVerifiedAt_phoneVerifiedAt_idx_f88eb2d8',
        columns: ['isActive', 'emailVerifiedAt', 'phoneVerifiedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserAccessEvent',
        index: 'UserAccessEvent_retentionExpiresAt_idx_406c0003',
        columns: ['retentionExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserAccessEvent',
        index: 'UserAccessEvent_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserAccessEvent',
        index: 'UserAccessEvent_userId_occurredAt_idx_9003f3bb',
        columns: ['userId', 'occurredAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserRole',
        index: 'UserRole_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Wallet',
        index: 'Wallet_currency_idx_e37259ca',
        columns: ['currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Wallet',
        index: 'Wallet_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletFunding',
        index: 'WalletFunding_walletId_currency_idx_1b2dac44',
        columns: ['walletId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletFunding',
        index: 'WalletFunding_walletId_status_createdAt_idx_a62e8d2b',
        columns: ['walletId', 'status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletTransfer',
        index: 'WalletTransfer_recipientWalletId_createdAt_idx_f342f832',
        columns: ['recipientWalletId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletTransfer',
        index: 'WalletTransfer_recipientWalletId_recipientCurrency_idx_4ac57061',
        columns: ['recipientWalletId', 'recipientCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletTransfer',
        index: 'WalletTransfer_senderWalletId_createdAt_idx_a6ddbcb6',
        columns: ['senderWalletId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletTransfer',
        index: 'WalletTransfer_senderWalletId_senderCurrency_idx_8a9e7762',
        columns: ['senderWalletId', 'senderCurrency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletWithdrawal',
        index: 'WalletWithdrawal_walletId_currency_idx_1b2dac44',
        columns: ['walletId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'WalletWithdrawal',
        index: 'WalletWithdrawal_walletId_status_createdAt_idx_a62e8d2b',
        columns: ['walletId', 'status', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AuditLog',
        foreignKey: {
          name: 'AuditLog_actorId_fkey',
          columns: ['actorId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Cart',
        foreignKey: {
          name: 'Cart_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CartItem',
        foreignKey: {
          name: 'CartItem_cartId_fkey',
          columns: ['cartId'],
          references: { schema: 'public', table: 'Cart', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CartItem',
        foreignKey: {
          name: 'CartItem_productId_fkey',
          columns: ['productId'],
          references: { schema: 'public', table: 'Product', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Conversation',
        foreignKey: {
          name: 'Conversation_buyerId_fkey',
          columns: ['buyerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Conversation',
        foreignKey: {
          name: 'Conversation_sellerId_fkey',
          columns: ['sellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Conversation',
        foreignKey: {
          name: 'Conversation_productId_fkey',
          columns: ['productId'],
          references: { schema: 'public', table: 'Product', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Conversation',
        foreignKey: {
          name: 'Conversation_sellerOrderId_fkey',
          columns: ['sellerOrderId'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DeliveryPlan',
        foreignKey: {
          name: 'DeliveryPlan_sellerOrderId_currency_fkey',
          columns: ['sellerOrderId', 'currency'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DeliveryPlan',
        foreignKey: {
          name: 'DeliveryPlan_selectedQuoteId_fkey',
          columns: ['selectedQuoteId'],
          references: { schema: 'public', table: 'DeliveryQuote', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DeliveryPlan',
        foreignKey: {
          name: 'DeliveryPlan_logisticsProviderId_fkey',
          columns: ['logisticsProviderId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DeliveryQuote',
        foreignKey: {
          name: 'DeliveryQuote_sellerOrderId_currency_fkey',
          columns: ['sellerOrderId', 'currency'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DeliveryQuote',
        foreignKey: {
          name: 'DeliveryQuote_logisticsProviderId_fkey',
          columns: ['logisticsProviderId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_sellerOrderId_fkey',
          columns: ['sellerOrderId'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_openedById_fkey',
          columns: ['openedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_resolvedById_fkey',
          columns: ['resolvedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Escrow',
        foreignKey: {
          name: 'Escrow_sellerOrderId_currency_fkey',
          columns: ['sellerOrderId', 'currency'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'IdentityDocument',
        foreignKey: {
          name: 'IdentityDocument_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'IdentityDocument',
        foreignKey: {
          name: 'IdentityDocument_sellerProfileId_fkey',
          columns: ['sellerProfileId'],
          references: { schema: 'public', table: 'SellerProfile', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'IdentityDocument',
        foreignKey: {
          name: 'IdentityDocument_reviewedById_fkey',
          columns: ['reviewedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'InventoryReservation',
        foreignKey: {
          name: 'InventoryReservation_orderItemId_fkey',
          columns: ['orderItemId'],
          references: { schema: 'public', table: 'OrderItem', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerPosting',
        foreignKey: {
          name: 'LedgerPosting_transactionId_currency_fkey',
          columns: ['transactionId', 'currency'],
          references: { schema: 'public', table: 'LedgerTransaction', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerPosting',
        foreignKey: {
          name: 'LedgerPosting_accountId_accountCurrency_fkey',
          columns: ['accountId', 'accountCurrency'],
          references: { schema: 'public', table: 'LedgerAccount', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerTransaction',
        foreignKey: {
          name: 'LedgerTransaction_orderId_orderCurrency_fkey',
          columns: ['orderId', 'orderCurrency'],
          references: { schema: 'public', table: 'Order', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerTransaction',
        foreignKey: {
          name: 'LedgerTransaction_sellerOrderId_sellerOrderCurrency_fkey',
          columns: ['sellerOrderId', 'sellerOrderCurrency'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerTransaction',
        foreignKey: {
          name: 'LedgerTransaction_escrowId_escrowCurrency_fkey',
          columns: ['escrowId', 'escrowCurrency'],
          references: { schema: 'public', table: 'Escrow', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerTransaction',
        foreignKey: {
          name: 'LedgerTransaction_refundId_refundCurrency_fkey',
          columns: ['refundId', 'refundCurrency'],
          references: { schema: 'public', table: 'Refund', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LedgerTransaction',
        foreignKey: {
          name: 'LedgerTransaction_withdrawalId_withdrawalCurrency_fkey',
          columns: ['withdrawalId', 'withdrawalCurrency'],
          references: { schema: 'public', table: 'WalletWithdrawal', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LiveVideoSession',
        foreignKey: {
          name: 'LiveVideoSession_sellerId_fkey',
          columns: ['sellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LiveVideoSession',
        foreignKey: {
          name: 'LiveVideoSession_productId_fkey',
          columns: ['productId'],
          references: { schema: 'public', table: 'Product', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_deliveryPlanId_fkey',
          columns: ['deliveryPlanId'],
          references: { schema: 'public', table: 'DeliveryPlan', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_sellerOrderId_currency_fkey',
          columns: ['sellerOrderId', 'currency'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_providerId_providerUserId_fkey',
          columns: ['providerId', 'providerUserId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id', 'userId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_walletId_providerUserId_currency_fkey',
          columns: ['walletId', 'providerUserId', 'currency'],
          references: { schema: 'public', table: 'Wallet', columns: ['id', 'userId', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_creditTransactionId_creditCurrency_fkey',
          columns: ['creditTransactionId', 'creditCurrency'],
          references: { schema: 'public', table: 'LedgerTransaction', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsFeeSettlement',
        foreignKey: {
          name: 'LogisticsFeeSettlement_reversalTransactionId_reversalCurrency_f',
          columns: ['reversalTransactionId', 'reversalCurrency'],
          references: { schema: 'public', table: 'LedgerTransaction', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsProvider',
        foreignKey: {
          name: 'LogisticsProvider_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsReview',
        foreignKey: {
          name: 'LogisticsReview_shipmentId_fkey',
          columns: ['shipmentId'],
          references: { schema: 'public', table: 'Shipment', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsReview',
        foreignKey: {
          name: 'LogisticsReview_providerId_fkey',
          columns: ['providerId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsReview',
        foreignKey: {
          name: 'LogisticsReview_reviewerId_fkey',
          columns: ['reviewerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'LogisticsServiceArea',
        foreignKey: {
          name: 'LogisticsServiceArea_providerId_fkey',
          columns: ['providerId'],
          references: { schema: 'public', table: 'LogisticsProvider', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Message',
        foreignKey: {
          name: 'Message_conversationId_fkey',
          columns: ['conversationId'],
          references: { schema: 'public', table: 'Conversation', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Message',
        foreignKey: {
          name: 'Message_senderId_fkey',
          columns: ['senderId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Order',
        foreignKey: {
          name: 'Order_buyerId_fkey',
          columns: ['buyerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OrderItem',
        foreignKey: {
          name: 'OrderItem_sellerOrderId_sellerId_sellerOrderCurrency_fkey',
          columns: ['sellerOrderId', 'sellerId', 'sellerOrderCurrency'],
          references: {
            schema: 'public',
            table: 'SellerOrder',
            columns: ['id', 'sellerId', 'currency'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OrderItem',
        foreignKey: {
          name: 'OrderItem_productId_productSellerId_productCurrency_fkey',
          columns: ['productId', 'productSellerId', 'productCurrency'],
          references: {
            schema: 'public',
            table: 'Product',
            columns: ['id', 'sellerId', 'currency'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OtpCode',
        foreignKey: {
          name: 'OtpCode_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Product',
        foreignKey: {
          name: 'Product_sellerId_fkey',
          columns: ['sellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Product',
        foreignKey: {
          name: 'Product_subcategoryId_fkey',
          columns: ['subcategoryId'],
          references: { schema: 'public', table: 'Subcategory', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ProductDeliveryRate',
        foreignKey: {
          name: 'ProductDeliveryRate_productId_currency_fkey',
          columns: ['productId', 'currency'],
          references: { schema: 'public', table: 'Product', columns: ['id', 'currency'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ProductMedia',
        foreignKey: {
          name: 'ProductMedia_productId_fkey',
          columns: ['productId'],
          references: { schema: 'public', table: 'Product', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ProductMedia',
        foreignKey: {
          name: 'ProductMedia_uploadedById_fkey',
          columns: ['uploadedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ProductMedia',
        foreignKey: {
          name: 'ProductMedia_liveSessionId_fkey',
          columns: ['liveSessionId'],
          references: { schema: 'public', table: 'LiveVideoSession', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ProductReview',
        foreignKey: {
          name: 'ProductReview_orderItemId_fkey',
          columns: ['orderItemId'],
          references: { schema: 'public', table: 'OrderItem', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'RefreshToken',
        foreignKey: {
          name: 'RefreshToken_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Refund',
        foreignKey: {
          name: 'Refund_escrowId_currency_fkey',
          columns: ['escrowId', 'currency'],
          references: { schema: 'public', table: 'Escrow', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Report',
        foreignKey: {
          name: 'Report_reporterId_fkey',
          columns: ['reporterId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Report',
        foreignKey: {
          name: 'Report_resolvedById_fkey',
          columns: ['resolvedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Report',
        foreignKey: {
          name: 'Report_targetSellerId_fkey',
          columns: ['targetSellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerOrder',
        foreignKey: {
          name: 'SellerOrder_orderId_currency_fkey',
          columns: ['orderId', 'currency'],
          references: { schema: 'public', table: 'Order', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerOrder',
        foreignKey: {
          name: 'SellerOrder_sellerId_fkey',
          columns: ['sellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerProfile',
        foreignKey: {
          name: 'SellerProfile_sellerId_fkey',
          columns: ['sellerId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SellerReview',
        foreignKey: {
          name: 'SellerReview_sellerOrderId_fkey',
          columns: ['sellerOrderId'],
          references: { schema: 'public', table: 'SellerOrder', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Shipment',
        foreignKey: {
          name: 'Shipment_deliveryPlanId_sellerOrderId_currency_fkey',
          columns: ['deliveryPlanId', 'sellerOrderId', 'currency'],
          references: {
            schema: 'public',
            table: 'DeliveryPlan',
            columns: ['id', 'sellerOrderId', 'currency'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShipmentEvent',
        foreignKey: {
          name: 'ShipmentEvent_shipmentId_fkey',
          columns: ['shipmentId'],
          references: { schema: 'public', table: 'Shipment', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShipmentEvent',
        foreignKey: {
          name: 'ShipmentEvent_recordedById_fkey',
          columns: ['recordedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShipmentPackage',
        foreignKey: {
          name: 'ShipmentPackage_shipmentId_sellerOrderId_fkey',
          columns: ['shipmentId', 'sellerOrderId'],
          references: { schema: 'public', table: 'Shipment', columns: ['id', 'sellerOrderId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShipmentPackageItem',
        foreignKey: {
          name: 'ShipmentPackageItem_packageId_sellerOrderId_fkey',
          columns: ['packageId', 'sellerOrderId'],
          references: {
            schema: 'public',
            table: 'ShipmentPackage',
            columns: ['id', 'sellerOrderId'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ShipmentPackageItem',
        foreignKey: {
          name: 'ShipmentPackageItem_orderItemId_sellerOrderId_fkey',
          columns: ['orderItemId', 'sellerOrderId'],
          references: { schema: 'public', table: 'OrderItem', columns: ['id', 'sellerOrderId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Subcategory',
        foreignKey: {
          name: 'Subcategory_categoryId_fkey',
          columns: ['categoryId'],
          references: { schema: 'public', table: 'Category', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserAccessEvent',
        foreignKey: {
          name: 'UserAccessEvent_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserRole',
        foreignKey: {
          name: 'UserRole_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Wallet',
        foreignKey: {
          name: 'Wallet_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Wallet',
        foreignKey: {
          name: 'Wallet_accountId_accountCurrency_fkey',
          columns: ['accountId', 'accountCurrency'],
          references: { schema: 'public', table: 'LedgerAccount', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletFunding',
        foreignKey: {
          name: 'WalletFunding_walletId_currency_fkey',
          columns: ['walletId', 'currency'],
          references: { schema: 'public', table: 'Wallet', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletFunding',
        foreignKey: {
          name: 'WalletFunding_ledgerTransactionId_ledgerCurrency_fkey',
          columns: ['ledgerTransactionId', 'ledgerCurrency'],
          references: { schema: 'public', table: 'LedgerTransaction', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletTransfer',
        foreignKey: {
          name: 'WalletTransfer_senderWalletId_senderCurrency_fkey',
          columns: ['senderWalletId', 'senderCurrency'],
          references: { schema: 'public', table: 'Wallet', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletTransfer',
        foreignKey: {
          name: 'WalletTransfer_recipientWalletId_recipientCurrency_fkey',
          columns: ['recipientWalletId', 'recipientCurrency'],
          references: { schema: 'public', table: 'Wallet', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletTransfer',
        foreignKey: {
          name: 'WalletTransfer_ledgerTransactionId_ledgerCurrency_fkey',
          columns: ['ledgerTransactionId', 'ledgerCurrency'],
          references: { schema: 'public', table: 'LedgerTransaction', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'WalletWithdrawal',
        foreignKey: {
          name: 'WalletWithdrawal_walletId_currency_fkey',
          columns: ['walletId', 'currency'],
          references: { schema: 'public', table: 'Wallet', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
