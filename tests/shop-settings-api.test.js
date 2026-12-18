import { testShippingDetails } from './shipping-fixtures.js';
import { readyCameraFixtures } from './camera-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';

test('shop settings and reviewed changes', async (t) => {
  const app = createApp();
  const origin = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173').split(',')[0].trim();
  const users = [];
  const makeUser = async (admin = false) => {
    const user = await db.orm.public.User.create({ name: 'Shop Settings Test', email: `shop-settings-${randomUUID()}@example.invalid`, emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash' });
    users.push(user.id);
    await db.orm.public.UserRole.create({ userId: user.id, role: 'BUYER' });
    if (admin) await db.orm.public.UserRole.create({ userId: user.id, role: 'ADMIN' });
    const token = randomBytes(32).toString('hex');
    await db.orm.public.RefreshToken.create({ userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 1200000) });
    return { id: user.id, cookie: `nostra_session=${token}` };
  };
  const call = (user, method, path) => request(app)[method](path).set('Origin', origin).set('Cookie', user.cookie);
  const details = { name: 'Shop Settings Test', kind: 'BUSINESS', displayName: 'Test Shop', description: 'Temporary farm for shop settings tests.', country: 'NG', state: 'Lagos', lga: 'Ikeja' };
  let seller, stranger, admin, profileId, proposed, pending, listingId, catalogue;
  try {
    seller = await makeUser(); stranger = await makeUser(); admin = await makeUser(true);
    const created = await call(seller, 'post', '/api/seller/profile').send(details).expect(201);
    profileId = created.body.data.profile.id;
    await t.test('unverified shops can edit directly, verified shops cannot bypass review', async () => {
      await call(seller, 'patch', '/api/seller/profile').send({ ...details, state: 'Ogun' }).expect(200);
      await db.orm.public.SellerProfile.where({ id: profileId }).update({ verificationStatus: 'VERIFIED',dashboardEnabled:true });
      await call(seller, 'patch', '/api/seller/profile').send({ ...details, displayName: 'Bypass Attempt' }).expect(403);
      const profile = await db.orm.public.SellerProfile.where({ id: profileId }).first();
      assert.equal(profile.displayName, details.displayName);
      assert.equal(profile.verificationStatus, 'VERIFIED');
    });
    proposed = { ...details, displayName: 'Approved New Shop Name', name: 'Reviewed Seller Name' };
    await t.test('only one pending request is accepted and ownership is enforced', async () => {
      await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'EDIT', reason: 'short', proposedDetails: proposed }).expect(400);
      const response = await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'EDIT', reason: 'Please review my corrected shop details.', proposedDetails: proposed }).expect(201);
      pending = response.body.data.id;
      await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'DELETE', reason: 'Duplicate pending request test.' }).expect(409);
      const outsider = await call(stranger, 'get', '/api/seller/profile/requests').expect(200);
      assert.equal(outsider.body.data.length, 0);
      await call(stranger, 'patch', `/api/seller/profile/requests/${pending}/cancel`).expect(404);
      await call(stranger, 'get', '/api/admin/shop-requests').expect(403);
      await call(stranger, 'patch', `/api/admin/shop-requests/${pending}`).send({ decision: 'APPROVED', reviewNote: 'Not authorized.' }).expect(403);
      await db.orm.public.UserRole.create({ userId: seller.id, role: 'ADMIN' });
      await call(seller, 'patch', `/api/admin/shop-requests/${pending}`).send({ decision: 'APPROVED', reviewNote: 'Self review must be refused.' }).expect(403);
      await db.orm.public.UserRole.where({ userId: seller.id, role: 'ADMIN' }).deleteAll();
      assert.equal((await db.orm.public.SellerProfile.where({ id: profileId }).first()).displayName, details.displayName);
    });
    await t.test('a seller can cancel then submit a replacement request', async () => {
      await call(seller, 'patch', `/api/seller/profile/requests/${pending}/cancel`).expect(200);
      const response = await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'EDIT', reason: 'Please review this replacement edit.', proposedDetails: proposed }).expect(201);
      pending = response.body.data.id;
    });
    await t.test('admin approval applies new details and requires fresh identity verification', async () => {
      await call(admin, 'patch', `/api/admin/shop-requests/${pending}`).send({ decision: 'APPROVED', reviewNote: 'The proposed details have been reviewed.' }).expect(200);
      const profile = await db.orm.public.SellerProfile.where({ id: profileId }).first();
      assert.equal(profile.displayName, proposed.displayName);
      assert.equal(profile.verificationStatus, 'PENDING');
      // Subsequent cases start with an independently verified fixture shop.
      await db.orm.public.SellerProfile.where({id:profileId}).update({verificationStatus:'VERIFIED',dashboardEnabled:true});
      assert.equal((await db.orm.public.User.where({ id: seller.id }).first()).name, proposed.name);
      await call(admin, 'patch', `/api/admin/shop-requests/${pending}`).send({ decision: 'APPROVED', reviewNote: 'Repeated decision.' }).expect(404);
    });
    await t.test('stale requests cannot overwrite newer shop details', async () => {
      const response = await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'EDIT', reason: 'Review the next shop update please.', proposedDetails: { ...proposed, displayName: 'Stale Proposed Name' } }).expect(201);
      const id = response.body.data.id;
      await db.orm.public.SellerProfile.where({ id: profileId }).update({ country: 'GH' });
      await call(admin, 'patch', `/api/admin/shop-requests/${id}`).send({ decision: 'APPROVED', reviewNote: 'Attempt stale approval.' }).expect(409);
      assert.equal((await db.orm.public.ShopChangeRequest.where({ id }).first()).status, 'PENDING');
      await call(admin, 'patch', `/api/admin/shop-requests/${id}`).send({ decision: 'REJECTED', reviewNote: 'Please submit against the current details.' }).expect(200);
      assert.equal((await db.orm.public.SellerProfile.where({ id: profileId }).first()).displayName, proposed.displayName);
    });
    await t.test('custom units appear with the actual label and selected subcategory', async () => {
      catalogue = await db.orm.public.CatalogueProduct.where({ slug: 'food-crops-cereals-maize' }).include('subcategory').first();
      const listing = { categoryId: catalogue.subcategory.categoryId, subcategoryId: catalogue.subcategoryId, catalogueProductId: catalogue.id, title: 'Cartons of maize', description: 'Maize supplied in cartons for a temporary test.', price: '1250.50', currency: 'NGN', unit: 'OTHER', shippingDetails: testShippingDetails, stockQuantity: '10', minOrderQuantity: '1', originCountry: 'NG', status: 'DRAFT' };
      await call(seller, 'post', '/api/seller/products').send(listing).expect(400);
      const response = await call(seller, 'post', '/api/seller/products').send({ ...listing, unitLabel: 'carton' }).expect(201);
      listingId = response.body.data.id;
      await readyCameraFixtures(db, listingId, seller.id);
      await call(seller, 'patch', `/api/seller/products/${listingId}/status`).send({ status: 'ACTIVE' }).expect(200);
      const own = await call(seller, 'get', '/api/seller/products').expect(200);
      const item = own.body.data.find((p) => p.id === listingId);
      assert.equal(item.unitLabel, 'carton');
      assert.equal(item.catalogueProduct.subcategory.name, catalogue.subcategory.name);
      await call(admin, 'patch', `/api/admin/listings/${listingId}`).send({ decision: 'APPROVE', reviewNote: 'Live captures and carton units reviewed.', expectedUpdatedAt: item.updatedAt }).expect(200);
      const publicResponse = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      assert.equal(publicResponse.body.data.listings.find((p) => p.id === listingId).unitLabel, 'carton');
    });
    await t.test('approved deletion closes only the shop and hides its listings', async () => {
      const response = await call(seller, 'post', '/api/seller/profile/requests').send({ type: 'DELETE', reason: 'Please close this temporary test shop.' }).expect(201);
      const id = response.body.data.id;
      const queue=await call(admin,'get','/api/admin/shop-requests?type=DELETE&status=PENDING').expect(200);
      assert(queue.body.data.some(row=>row.id===id));assert(queue.body.data.every(row=>row.type==='DELETE'));
      const edits=await call(admin,'get','/api/admin/shop-requests?type=EDIT&status=PENDING').expect(200);assert(!edits.body.data.some(row=>row.id===id));
      const overview=await call(admin,'get','/api/admin/overview').expect(200);assert(overview.body.data.sellerDeletionRequests>=1);
      assert.equal((await db.orm.public.SellerProfile.where({ id: profileId }).first()).deletedAt, null);
      await call(admin, 'patch', `/api/admin/shop-requests/${id}`).send({ decision: 'APPROVED', reviewNote: 'Shop closure has been reviewed.' }).expect(200);
      assert((await db.orm.public.SellerProfile.where({ id: profileId }).first()).deletedAt);
      assert.equal((await db.orm.public.Product.where({ id: listingId }).first()).status, 'ARCHIVED');
      const me = await call(seller, 'get', '/api/auth/me').expect(200);
      assert(me.body.data.user.roles.includes('BUYER'));
      assert(!me.body.data.user.roles.includes('SELLER'));
      await call(seller, 'patch', '/api/seller/profile').send(details).expect(403);
      await call(seller, 'get', '/api/seller/products').expect(403);
      const requests = await call(seller, 'get', '/api/seller/profile/requests').expect(200);
      assert(requests.body.data.some((r) => r.id === id && r.status === 'APPROVED'));
      const publicResponse = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      assert(!publicResponse.body.data.listings.some((p) => p.id === listingId));
    });
  } finally {
    try {
      for (const id of users) await db.orm.public.ShopChangeRequest.where({ requestedById: id }).deleteAll();
      for (const id of users) await db.transaction(async (tx) => {
        await tx.orm.public.ProductMedia.where({ uploadedById: id }).deleteAll();
        await tx.orm.public.Product.where({ sellerId: id }).deleteAll();
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.ListingQuotaEvent.where({profileId:p.id}).deleteAll();await tx.orm.public.SellerProfile.where({ sellerId: id }).deleteAll();
        await tx.orm.public.RefreshToken.where({ userId: id }).deleteAll();
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).delete();
      });
    } finally { await db.close(); }
  }
});
