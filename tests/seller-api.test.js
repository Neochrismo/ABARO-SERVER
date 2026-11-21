import { readyCameraFixtures } from './camera-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';

test('seller onboarding and listing ownership', async (t) => {
  const app = createApp();
  const origin = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173').split(',')[0].trim();
  const users = [];
  const customName = `Custom Test Crop ${randomUUID()}`;
  const makeAccount = async () => {
    const user = await db.orm.public.User.create({ name: 'Temporary Seller Test', email: `seller-test-${randomUUID()}@example.invalid`, emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash' });
    users.push(user.id);
    await db.orm.public.UserRole.create({ userId: user.id, role: 'BUYER' });
    const token = randomBytes(32).toString('hex');
    await db.orm.public.RefreshToken.create({ userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 600000) });
    return { id: user.id, cookie: `nostra_session=${token}` };
  };
  const send = (account, method, path) => request(app)[method](`/api/seller${path}`).set('Origin', origin).set('Cookie', account.cookie);
  let seller, other, catalogue, product;
  const profile = { name: 'Test Seller Full Name', kind: 'INDIVIDUAL', displayName: 'Test Farm', description: 'A farm used for integration testing.', country: 'NG', state: 'Lagos', lga: 'Ikeja' };
  try {
    seller = await makeAccount(); other = await makeAccount();
    catalogue = await db.orm.public.CatalogueProduct.where({ slug: 'food-crops-cereals-maize' }).include('subcategory').first();
    assert(catalogue, 'Seed the catalogue first.');
    await t.test('protects seller routes and requires onboarding', async () => {
      await request(app).get('/api/seller/profile').expect(401);
      const res = await send(seller, 'get', '/profile').expect(200);
      assert.equal(res.body.data.profile, null);
      await send(seller, 'get', '/products').expect(403);
      await request(app).post('/api/seller/profile').set('Origin', 'https://untrusted.invalid').set('Cookie', seller.cookie).send(profile).expect(403);
      await send(seller, 'post', '/profile').send({ ...profile, verificationStatus: 'VERIFIED',dashboardEnabled:true }).expect(400);
      for (const field of ['name','kind','displayName','description','country','state','lga']) {
        const missing = { ...profile }; delete missing[field];
        await send(seller, 'post', '/profile').send(missing).expect(400);
        await send(seller, 'post', '/profile').send({ ...profile, [field]: '   ' }).expect(400);
      }
      assert.equal((await send(seller, 'get', '/profile')).body.data.profile, null);
    });
    await t.test('creates a profile and adds seller without losing buyer role', async () => {
      const res = await send(seller, 'post', '/profile').send(profile).expect(201);
      assert.equal(res.body.data.profile.verificationStatus, 'PENDING');
      await send(seller, 'post', '/profile').send(profile).expect(409);
      const me = await request(app).get('/api/auth/me').set('Cookie', seller.cookie).expect(200);
      assert.deepEqual([...me.body.data.user.roles].sort(), ['BUYER','SELLER']);
    });
    await t.test('older incomplete profiles must be completed before listing', async () => {
      await db.orm.public.SellerProfile.where({ sellerId: seller.id }).update({ lga: null });
      await send(seller, 'get', '/products').expect(403);
      await send(seller, 'patch', '/profile').send({ ...profile, state: '   ' }).expect(400);
      const completed = await send(seller, 'patch', '/profile').send(profile).expect(200);
      assert.equal(completed.body.data.profile.lga, profile.lga);
      await send(seller, 'get', '/products').expect(200);
    });
    const offer = () => ({ categoryId: catalogue.subcategory.categoryId, subcategoryId: catalogue.subcategoryId, catalogueProductId: catalogue.id, title: 'Test maize listing', description: 'Maize offered by a temporary test seller.', grade: 'Grade A', price: '1500.25', currency: 'NGN', unit: 'KG', stockQuantity: '50.125', minOrderQuantity: '1', originCountry: 'NG', status: 'DRAFT' });
    await t.test('validates decimals, inventory and caller-controlled ownership', async () => {
      for (const extra of [{ price: '0' }, { price: '1.234' }, { stockQuantity: '-1' }, { stockQuantity: 'invalid', status: 'ACTIVE' }, { stockQuantity: '1.0001', status: 'ACTIVE' }, { stockQuantity: '0', status: 'ACTIVE' }, { sellerId: other.id }, { subcategoryId: randomUUID() }, { reservedQuantity: '0' }, { isFeatured: true }]) {
        await send(seller, 'post', '/products').send({ ...offer(), ...extra }).expect(400);
      }
      await send(seller, 'post', '/products').send({ ...offer(), catalogueProductId: randomUUID() }).expect(404);
    });
    await t.test('drafts remain private and inherit the correct subcategory', async () => {
      const res = await send(seller, 'post', '/products').send(offer()).expect(201);
      product = res.body.data;
      assert.equal(product.price, '1500.25');
      assert.equal(product.stockQuantity, '50.125');
      const stored = await db.orm.public.Product.where({ id: product.id }).first();
      assert.equal(stored.sellerId, seller.id);
      assert.equal(stored.subcategoryId, catalogue.subcategoryId);
      const details = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      assert(!details.body.data.listings.some((p) => p.id === product.id));
    });
    await t.test('publishes an approved offer on its catalogue page', async () => {
      await db.orm.public.SellerProfile.where({sellerId:seller.id}).update({verificationStatus:'VERIFIED',dashboardEnabled:true});
      await readyCameraFixtures(db, product.id, seller.id);
      // Fractional stock must compare exactly rather than reject 1.001 - 1 >= 0.001.
      await db.orm.public.Product.where({ id: product.id }).update({ stockQuantity: '1.001', reservedQuantity: '1', minOrderQuantity: '0.001' });
      await send(seller, 'patch', `/products/${product.id}/status`).send({ status: 'ACTIVE' }).expect(200);
      await db.orm.public.Product.where({ id: product.id }).update({ stockQuantity: '50.125', reservedQuantity: '0', minOrderQuantity: '1', status: 'DRAFT' });
      await send(seller, 'patch', `/products/${product.id}/status`).send({ status: 'ACTIVE' }).expect(200);
      await db.orm.public.UserRole.create({ userId: other.id, role: 'ADMIN' });
      const submitted = await send(seller, 'get', `/products/${product.id}`);
      assert.equal(submitted.body.data.reviewStatus, 'PENDING');
      await request(app).patch(`/api/admin/listings/${product.id}`).set('Origin', origin).set('Cookie', other.cookie).send({ decision: 'APPROVE', reviewNote: 'Test reviewer approved media and details.', expectedUpdatedAt: submitted.body.data.updatedAt }).expect(200);
      const details = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      const offer = details.body.data.listings.find((p) => p.id === product.id);
      assert(offer);
      assert.equal(offer.seller.sellerProfile.displayName, 'Test Farm');
      assert.equal(offer.availableQuantity, '50.125');
      assert.equal(offer.grade, 'Grade A');
      assert(!JSON.stringify(offer).includes('passwordHash'));
      assert(!JSON.stringify(offer).includes('example.invalid'));
    });
    await t.test('a second seller cannot access or modify another seller’s listing', async () => {
      await send(other, 'post', '/profile').send({ ...profile, displayName: 'Other Test Farm' }).expect(201);
      const list = await send(other, 'get', '/products').expect(200);
      assert(!list.body.data.some((p) => p.id === product.id));
      await send(other, 'patch', `/products/${product.id}/status`).send({ status: 'ARCHIVED' }).expect(404);
      await send(seller, 'patch', `/products/${product.id}/status`).send({ status: 'ARCHIVED' }).expect(200);
      const details = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      assert(!details.body.data.listings.some((p) => p.id === product.id));
    });
    await t.test('category and subcategory membership is enforced', async () => {
      const wrong = await db.orm.public.Subcategory.where((s) => s.id.neq(catalogue.subcategoryId)).first();
      await send(seller, 'post', '/products').send({ ...offer(), categoryId: randomUUID() }).expect(400);
      await send(seller, 'post', '/products').send({ ...offer(), categoryId: wrong.categoryId, subcategoryId: wrong.id }).expect(400);
      await send(seller, 'post', '/products').send({ ...offer(), customProductName: customName }).expect(400);
      const missing = offer(); delete missing.catalogueProductId;
      await send(seller, 'post', '/products').send(missing).expect(400);
    });
    await t.test('custom product names are scoped and shared between sellers', async () => {
      const { catalogueProductId: _existing, ...base } = offer();
      const first = await send(seller, 'post', '/products').send({ ...base, customProductName: customName }).expect(201);
      const second = await send(other, 'post', '/products').send({ ...base, customProductName: customName.toUpperCase() }).expect(201);
      assert.equal(first.body.data.catalogueProductId, second.body.data.catalogueProductId);
      const identity = await db.orm.public.CatalogueProduct.where({ id: first.body.data.catalogueProductId }).first();
      assert.equal(identity.subcategoryId, catalogue.subcategoryId);
      assert.equal(identity.name, customName);
      assert.equal(identity.description, '');
      const otherSubcategory = await db.orm.public.Subcategory.where((s) => s.id.neq(catalogue.subcategoryId)).first();
      const differentGroup = await send(seller, 'post', '/products').send({ ...base, categoryId: otherSubcategory.categoryId, subcategoryId: otherSubcategory.id, customProductName: customName }).expect(201);
      assert.notEqual(differentGroup.body.data.catalogueProductId, first.body.data.catalogueProductId);
      const reused = await send(seller, 'post', '/products').send({ ...base, customProductName: 'MAIZE' }).expect(201);
      assert.equal(reused.body.data.catalogueProductId, catalogue.id);
    });
  } finally {
    try {
      // Remove only the fixture listings, then their explicitly named custom catalogue identity.
      for (const id of users) {
        await db.orm.public.ProductMedia.where({ uploadedById: id }).deleteAll();
        await db.orm.public.Product.where({ sellerId: id }).deleteAll();
      }
      await db.orm.public.CatalogueProduct.where({ name: customName }).deleteAll();
      for (const id of users) await db.transaction(async (tx) => {
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.ListingQuotaEvent.where({profileId:p.id}).deleteAll();
        await tx.orm.public.SellerProfile.where({ sellerId: id }).deleteAll();
        await tx.orm.public.RefreshToken.where({ userId: id }).deleteAll();
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).delete();
      });
    } finally { await db.close(); }
  }
});
