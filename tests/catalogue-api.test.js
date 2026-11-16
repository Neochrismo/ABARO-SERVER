import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';

// Read-only integration test against the seeded development database.
test('catalogue browsing API', async (t) => {
  const app = createApp();
  try {
    await t.test('categories include nested subcategories', async () => {
      const res = await request(app).get('/api/categories').expect(200);
      assert.equal(res.body.data.length, 5);
      assert.equal(res.body.data.flatMap((c) => c.subcategories).length, 22);
    });
    await t.test('default pagination and distinct second page', async () => {
      const first = await request(app).get('/api/catalogue-products').expect(200);
      const next = await request(app).get('/api/catalogue-products?page=2').expect(200);
      assert(first.body.pagination.total >= 112, 'The seeded catalogue must remain available as sellers add products.');
      assert.equal(next.body.pagination.total, first.body.pagination.total);
      assert.equal(first.body.pagination.limit, 20);
      assert.equal(first.body.data.length, 20);
      assert(!next.body.data.some((p) => first.body.data.some((other) => other.id === p.id)));
    });
    await t.test('category and subcategory filters compose', async () => {
      const res = await request(app).get('/api/catalogue-products?category=food-crops&subcategory=cereals&limit=100').expect(200);
      assert(res.body.data.length > 0);
      assert(res.body.data.every((p) => p.subcategory.slug === 'cereals' && p.subcategory.category.slug === 'food-crops'));
      const empty = await request(app).get('/api/catalogue-products?category=aquatic-products&subcategory=cereals').expect(200);
      assert.equal(empty.body.pagination.total, 0);
    });
    await t.test('case-insensitive search and literal wildcards', async () => {
      const res = await request(app).get('/api/catalogue-products?q=MAIZE').expect(200);
      assert(res.body.data.some((p) => p.slug === 'food-crops-cereals-maize'));
      const literal = await request(app).get('/api/catalogue-products?q=%25').expect(200);
      assert(literal.body.data.every((p) => `${p.name} ${p.commonName || ''}`.includes('%')));
      const injection = await request(app).get('/api/catalogue-products').query({ q: "' OR 1=1 --" }).expect(200);
      assert(injection.body.data.every((p) => `${p.name} ${p.commonName || ''}`.toLowerCase().includes("' or 1=1 --")));
    });
    await t.test('detail works before any sellers join', async () => {
      const res = await request(app).get('/api/catalogue-products/food-crops-cereals-maize').expect(200);
      assert.equal(res.body.data.name, 'maize');
      assert(Array.isArray(res.body.data.listings));
      assert.equal(typeof res.body.pagination.total, 'number');
    });
    await t.test('missing resources and invalid input', async () => {
      await request(app).get('/api/catalogue-products/no-such-product').expect(404);
      await request(app).get('/api/no-such-route').expect(404);
      for (const query of ['page=0', 'page=1.5', 'limit=101', 'limit=abc', 'page=1&page=2', 'unknown=value']) {
        await request(app).get(`/api/catalogue-products?${query}`).expect(400);
      }
    });
    await t.test('allowed frontend receives CORS headers', async () => {
      const origin = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173').split(',')[0].trim();
      const res = await request(app).get('/api/health').set('Origin', origin).expect(200);
      assert.equal(res.headers['access-control-allow-origin'], origin);
    });
  } finally { await db.close(); }
});
