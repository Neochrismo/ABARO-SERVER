import { testShippingDetails } from './shipping-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import sharp from 'sharp';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';
test('live media upload, retry and listing edits', async (t) => {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(join(process.cwd(), 'work', 'media-test-'));
  process.env.MEDIA_STORAGE_DIR = directory;
  const app = createApp();
  const origin = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173').split(',')[0].trim();
  const users = [];
  const account = async () => {
    const u = await db.orm.public.User.create({ name: 'Camera Test', email: `camera-${randomUUID()}@example.invalid`, emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash' }); users.push(u.id);
    await db.orm.public.UserRole.create({ userId: u.id, role: 'BUYER' });
    const token = randomBytes(32).toString('hex');
    await db.orm.public.RefreshToken.create({ userId: u.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now()+1200000) });
    return { id: u.id, cookie: `nostra_session=${token}` };
  };
  const call = (u, method, path) => request(app)[method](path).set('Origin', origin).set('Cookie', u.cookie);
  let seller, other, product, metadata, catalogue;
  const uploads = [];
  const register = async (bytes, type, id = randomUUID()) => {
    const body = { id, contentType: type, sizeBytes: bytes.length, checksumSha256: createHash('sha256').update(bytes).digest('hex'), capturedAt: new Date().toISOString(), captureSource: 'CAMERA', ...(type.startsWith('video') ? { durationSeconds: 2 } : {}) };
    const response = await call(seller,'post',`/api/seller/products/${product.id}/media`).send(body).expect(201);
    uploads.push(id); return { ...response.body.data, body, bytes };
  };
  const complete = async (upload, firstOnly = false) => {
    const total = Math.ceil(upload.bytes.length / upload.chunkSize);
    for (let i = 0; i < (firstOnly ? 1 : total); i++) await call(seller,'put',`/api/seller/products/${product.id}/media/${upload.id}/chunks/${i}`).set('Content-Type','application/octet-stream').send(upload.bytes.subarray(i*upload.chunkSize,(i+1)*upload.chunkSize)).expect(204);
    if (!firstOnly) await call(seller,'post',`/api/seller/products/${product.id}/media/${upload.id}/complete`).expect(200);
  };
  try {
    seller = await account(); other = await account();
    const profile = { name: 'Camera Test', kind: 'INDIVIDUAL', displayName: 'Camera Test Farm', description: 'Farm for camera upload integration tests.', country: 'NG', state: 'Lagos', lga: 'Ikeja' };
    for (const u of [seller,other]) await call(u,'post','/api/seller/profile').send(profile).expect(201);
    await db.orm.public.SellerProfile.where({sellerId:seller.id}).update({verificationStatus:'VERIFIED',dashboardEnabled:true});
    catalogue = await db.orm.public.CatalogueProduct.where({ slug: 'food-crops-cereals-maize' }).include('subcategory').first();
    metadata = { clientDraftId: randomUUID(), categoryId: catalogue.subcategory.categoryId, subcategoryId: catalogue.subcategoryId, catalogueProductId: catalogue.id, title: 'Camera fixture maize', description: 'A temporary listing for camera tests.', price: '1500.25', currency: 'NGN', shippingDetails: testShippingDetails, unit: 'KG', stockQuantity: '50', minOrderQuantity: '1', originCountry: 'NG', status: 'DRAFT' };
    await t.test('draft creation retries are idempotent and gallery links cannot be submitted', async () => {
      await call(seller,'post','/api/seller/products').send({ ...metadata, images: ['https://example.com/gallery.jpg'] }).expect(400);
      await call(seller,'post','/api/seller/products').send({ ...metadata, status: 'ACTIVE' }).expect(400);
      const first = await call(seller,'post','/api/seller/products').send(metadata).expect(201); product = first.body.data;
      const retry = await call(seller,'post','/api/seller/products').send(metadata).expect(200); assert.equal(retry.body.data.id,product.id);
      await call(other,'post','/api/seller/products').send(metadata).expect(404);
      await call(seller,'patch',`/api/seller/products/${product.id}/status`).send({ status: 'ACTIVE' }).expect(400);
    });
    await t.test('edits enforce owner, version and reserved stock', async () => {
      const edit = { expectedUpdatedAt: product.updatedAt, title: product.title, description: product.description, price: '1600.50', currency: 'NGN', shippingDetails: testShippingDetails, unit: 'KG', stockQuantity: '50', minOrderQuantity: '1', originCountry: 'NG' };
      await call(other,'patch',`/api/seller/products/${product.id}`).send(edit).expect(404);
      const saved = await call(seller,'patch',`/api/seller/products/${product.id}`).send(edit).expect(200); product = saved.body.data; assert.equal(Number(product.price),1600.5);
      await call(seller,'patch',`/api/seller/products/${product.id}`).send({ ...edit, title: 'A stale different edit' }).expect(409);
      await db.orm.public.Product.where({ id: product.id }).update({ reservedQuantity:'5' });
      product = (await call(seller,'get',`/api/seller/products/${product.id}`).expect(200)).body.data;
      await call(seller,'patch',`/api/seller/products/${product.id}`).send({ ...edit, expectedUpdatedAt: product.updatedAt, stockQuantity:'4' }).expect(400);
      await db.orm.public.Product.where({ id:product.id }).update({ reservedQuantity:'0' });
    });
    await t.test('interrupted uploads report received chunks and can resume', async () => {
      const photo = await sharp(randomBytes(1024*1024*3),{ raw:{ width:1024,height:1024,channels:3 } }).jpeg({ quality:90 }).toBuffer();
      const upload = await register(photo,'image/jpeg'); assert(upload.bytes.length > upload.chunkSize);
      await complete(upload,true);
      await call(seller,'post',`/api/seller/products/${product.id}/media/${upload.id}/complete`).expect(409);
      const resumed = await call(seller,'post',`/api/seller/products/${product.id}/media`).send(upload.body).expect(200); assert.deepEqual(resumed.body.data.uploadedParts,[0]);
      await complete(upload);
      await call(seller,'post',`/api/seller/products/${product.id}/media/${upload.id}/complete`).expect(200);
      await call(other,'get',`/api/seller/products/${product.id}/media`).expect(404);
      await request(app).get(`/api/media/${upload.id}`).expect(404);
      await call(seller,'get',`/api/media/${upload.id}`).set('Range','bytes=0-20').expect(206);
      await call(seller,'post',`/api/seller/products/${product.id}/media`).send({ ...upload.body, id:randomUUID() }).expect(400);
    });
    await t.test('invalid camera claims and damaged image bytes are rejected', async () => {
      const bad = await register(Buffer.from('not a camera image'),'image/jpeg');
      await call(seller,'put',`/api/seller/products/${product.id}/media/${bad.id}/chunks/0`).set('Content-Type','application/octet-stream').send(bad.bytes).expect(204);
      await call(seller,'post',`/api/seller/products/${product.id}/media/${bad.id}/complete`).expect(400);
      await call(seller,'post',`/api/seller/products/${product.id}/media`).send({ ...bad.body, id:randomUUID(), captureSource:'GALLERY' }).expect(400);
    });
    await t.test('four photos alone cannot publish; one video is also required', async () => {
      for (let i=0;i<3;i++) { const photo = await sharp({ create:{ width:100,height:100,channels:3,background:{ r:40+i*70,g:80,b:100 } } }).jpeg().toBuffer(); await complete(await register(photo,'image/jpeg')); }
      await call(seller,'patch',`/api/seller/products/${product.id}/status`).send({ status:'ACTIVE' }).expect(400);
      // This synthetic container tests upload plumbing; hardware/browser playback is checked separately.
      const video = Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.from('webm'),randomBytes(1000)]);
      await complete(await register(video,'video/webm'));
      const published = await call(seller,'patch',`/api/seller/products/${product.id}/status`).send({ status:'ACTIVE' }).expect(200); assert.equal(published.body.data.mediaReady,true);
      assert.equal(published.body.data.status, 'DRAFT');
      assert.equal(published.body.data.reviewStatus, 'PENDING');
      const hidden = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200);
      assert(!hidden.body.data.listings.some((p) => p.id === product.id));
      await request(app).get(`/api/media/${uploads[0]}`).expect(404);
      await call(seller,'post',`/api/seller/products/${product.id}/media`).send({ id: randomUUID(), contentType: 'image/jpeg', sizeBytes: 20, checksumSha256: 'a'.repeat(64), capturedAt: new Date().toISOString(), captureSource: 'CAMERA' }).expect(409);
      const review = { decision: 'APPROVE', reviewNote: 'Live captures reviewed by administrator.', expectedUpdatedAt: published.body.data.updatedAt };
      await call(seller,'patch',`/api/admin/listings/${product.id}`).send(review).expect(403);
      await db.orm.public.UserRole.create({ userId: seller.id, role: 'ADMIN' });
      await call(seller,'patch',`/api/admin/listings/${product.id}`).send(review).expect(403);
      await db.orm.public.UserRole.create({ userId: other.id, role: 'ADMIN' });
      await call(other,'get',`/api/admin/listings/${product.id}/media`).expect(200);
      await call(other,'patch',`/api/admin/listings/${product.id}`).send({ ...review, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' }).expect(409);
      await call(other,'patch',`/api/admin/listings/${product.id}`).send(review).expect(200);
      const visible = await request(app).get(`/api/catalogue-products/${catalogue.slug}?limit=100`).expect(200); assert(visible.body.data.listings.find((p)=>p.id===product.id).media.length>=5);
      await request(app).get(`/api/media/${uploads[0]}`).expect(200).expect('Content-Type',/image\/jpeg/);
    });
    await t.test('removing a capture returns the listing to draft and hides it', async () => {
      await call(seller,'delete',`/api/seller/products/${product.id}/media/${uploads[0]}`).expect(204);
      const saved = await call(seller,'get',`/api/seller/products/${product.id}`).expect(200); assert.equal(saved.body.data.status,'DRAFT'); assert.equal(saved.body.data.mediaReady,false);
    });
  } finally {
    try { for (const id of users) await db.transaction(async (tx)=>{
      await tx.orm.public.ProductMedia.where({ uploadedById:id }).deleteAll(); await tx.orm.public.Product.where({ sellerId:id }).deleteAll();
      await tx.orm.public.AuditLog.where({ actorId:id }).deleteAll(); const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.ListingQuotaEvent.where({profileId:p.id}).deleteAll(); await tx.orm.public.SellerProfile.where({ sellerId:id }).deleteAll(); await tx.orm.public.RefreshToken.where({ userId:id }).deleteAll(); await tx.orm.public.UserRole.where({ userId:id }).deleteAll(); await tx.orm.public.User.where({ id }).delete();
    }); } finally { await db.close(); for(const file of await readdir(directory)) await unlink(join(directory,file)); await rmdir(directory); }
  }
});
