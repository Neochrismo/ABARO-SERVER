import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { ShopError } from './shop-settings.js';

export const CONSENT_VERSION = 'seller-verification-2026-11-v1';
export const PRIVATE_MAX_BYTES = 12 * 1024 * 1024;
export const privateDirectory = () => resolve(process.env.VERIFICATION_STORAGE_DIR || 'work/private-verification');
function key() {
  const value = process.env.VERIFICATION_ENCRYPTION_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new ShopError('VERIFICATION_UNAVAILABLE', 'Seller verification is temporarily unavailable. Please try again later.', 503);
  return Buffer.from(value, 'hex');
}
export function verificationEnabled() { return /^[a-f0-9]{64}$/i.test(process.env.VERIFICATION_ENCRYPTION_KEY || ''); }
export function encryptPrivate(bytes, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
export function decryptPrivate(bytes, context) {
  const decipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(context)); decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}
export async function storePrivate(id, bytes, context) {
  await mkdir(privateDirectory(), { recursive: true });
  await writeFile(join(privateDirectory(), `${id}.enc`), encryptPrivate(bytes, context), { flag: 'wx', mode: 0o600 });
}
export async function readPrivate(id, context) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid private evidence key');
  return decryptPrivate(await readFile(join(privateDirectory(), `${id}.enc`)), context);
}
export async function removePrivate(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid private evidence key');
  await unlink(join(privateDirectory(), `${id}.enc`)).catch((error) => { if (error.code !== 'ENOENT') throw error; });
}
export function profileSnapshot(profile, name) {
  return JSON.stringify({ name, kind: profile.kind, displayName: profile.displayName, description: profile.description, country: profile.country, state: profile.state, lga: profile.lga });
}
export function submissionView(row, prefix = '/api/seller/verification') {
  if (!row) return null;
  const evidence = JSON.parse(row.evidence);
  return {
    id: row.id, state: row.state, country: row.country, sellerKind: row.sellerKind,
    challenge: row.challenge, challengeExpiresAt: row.challengeExpiresAt,
    numberLast4: row.numberLast4, submittedAt: row.submittedAt, reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote, updatedAt: row.updatedAt, retentionExpiresAt: row.retentionExpiresAt,
    purgedAt: row.purgedAt, profileSnapshot: JSON.parse(row.profileSnapshot),
    evidence: Object.fromEntries(Object.entries(evidence).map(([slot, item]) => [slot, { contentType: item.contentType, size: item.size, uploadedAt: item.uploadedAt, durationSeconds: item.durationSeconds, url: `${prefix}/${row.id}/evidence/${slot}` }])),
  };
}
export async function requireVerifiedProfile(db, sellerId, { lock = false } = {}) {
  let query = db.orm.public.SellerProfile.where({ sellerId });
  if (lock) query = query.forNoKeyUpdate();
  const profile = await query.first();
  if (!profile || profile.deletedAt || profile.verificationStatus !== 'VERIFIED') throw new ShopError('SELLER_VERIFICATION_REQUIRED', 'Complete seller verification in Profile Settings before submitting a listing for approval.', 403);
  if(!profile.dashboardEnabled)throw new ShopError('SELLER_DASHBOARD_INACTIVE','An administrator must activate your seller dashboard before you submit listings.',403);
  return profile;
}
export function listingMonth(date = new Date()) {
  // Africa/Lagos uses UTC+01:00 year round.
  return new Date(date.getTime() + 3600000).toISOString().slice(0, 7);
}
export async function consumeListingSlot(tx, profile, product) {
  if (profile.kind !== 'INDIVIDUAL') return;
  if (await tx.orm.public.ListingQuotaEvent.where({ productId: product.id }).first()) return;
  const period = listingMonth();
  const { total } = await tx.orm.public.ListingQuotaEvent.where({ profileId: profile.id, subcategoryId: product.subcategoryId, period }).aggregate((a) => ({ total: a.count() }));
  if (total >= 5) throw new ShopError('MONTHLY_LISTING_LIMIT', 'Individual sellers can submit five new listings per subcategory each calendar month (Lagos time). Edit an existing listing or wait until next month.', 409);
  await tx.orm.public.ListingQuotaEvent.create({ profileId: profile.id, productId: product.id, subcategoryId: product.subcategoryId, period });
}
