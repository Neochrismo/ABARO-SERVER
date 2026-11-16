import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';

// Creates one uniquely named test account and deletes only that account afterward.
test('registration and cookie sessions', async (t) => {
  const app = createApp();
  const origin = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173').split(',')[0].trim();
  const email = `auth-test-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString('hex');
  const signup = { name: 'API Test Account', email, password, termsAgreed: true };
  let userId;
  let cookie;
  const post = (path) => request(app).post(`/api/auth${path}`).set('Origin', origin);
  try {
    await t.test('rejects untrusted origins and role injection', async () => {
      await request(app).post('/api/auth/register').set('Origin', 'https://untrusted.invalid').send(signup).expect(403);
      await post('/register').send({ ...signup, roles: ['ADMIN'] }).expect(400);
      await post('/register').send({ ...signup, password: 'short' }).expect(400);
    });
    await t.test('rate limits repeated authentication attempts', async () => {
      const limitedApp = createApp();
      for (let i = 0; i < 20; i++) {
        await request(limitedApp).post('/api/auth/login').set('Origin', origin).send({}).expect(400);
      }
      await request(limitedApp).post('/api/auth/login').set('Origin', origin).send({}).expect(429);
    });
    await t.test('registers a buyer and stores only a password hash', async () => {
      const res = await post('/register').send(signup).expect(201);
      userId = res.body.data.user.id;
      assert.deepEqual(res.body.data.user.roles, ['BUYER']);
      assert(!JSON.stringify(res.body).includes(password));
      assert(!('passwordHash' in res.body.data.user));
      const user = await db.orm.public.User.where({ id: userId }).first();
      assert(user.passwordHash.startsWith('$argon2id$'));
      assert.notEqual(user.passwordHash, password);
    });
    await t.test('duplicate contacts and incorrect credentials are rejected', async () => {
      await post('/register').send(signup).expect(409);
      await post('/login').send({ email, password: 'incorrect-password' }).expect(401);
      await request(app).get('/api/auth/me').expect(401);
    });
    await t.test('login sets an HttpOnly cookie and restores the user', async () => {
      const res = await post('/login').send({ email: email.toUpperCase(), password, rememberMe: true }).expect(200);
      const header = res.headers['set-cookie'].find((c) => c.startsWith('nostra_session='));
      assert(header.includes('HttpOnly'));
      assert(header.includes('SameSite=Lax'));
      assert(header.includes('Path=/api'));
      assert(header.includes('Max-Age='));
      cookie = header.split(';')[0];
      const token = cookie.split('=')[1];
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const stored = await db.orm.public.RefreshToken.where({ tokenHash }).first();
      assert(stored);
      assert.notEqual(stored.tokenHash, token);
      const me = await request(app).get('/api/auth/me').set('Cookie', cookie).expect(200);
      assert.equal(me.body.data.user.id, userId);
      assert.equal(me.headers['cache-control'], 'no-store');
    });
    await t.test('disabled accounts cannot use a session', async () => {
      await db.orm.public.User.where({ id: userId }).update({ isActive: false });
      await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401);
      await post('/login').send({ email, password }).expect(401);
      await db.orm.public.User.where({ id: userId }).update({ isActive: true });
    });
    await t.test('logout revokes the server session', async () => {
      await post('/logout').set('Cookie', cookie).expect(204);
      await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401);
    });
    await t.test('expired and forged sessions are rejected', async () => {
      const res = await post('/login').send({ email, password }).expect(200);
      const sessionCookie = res.headers['set-cookie'][0].split(';')[0];
      const tokenHash = createHash('sha256').update(sessionCookie.split('=')[1]).digest('hex');
      const stored = await db.orm.public.RefreshToken.where({ tokenHash }).first();
      await db.orm.public.RefreshToken.where({ id: stored.id }).update({ expiresAt: new Date(Date.now() - 60000) });
      await request(app).get('/api/auth/me').set('Cookie', sessionCookie).expect(401);
      await request(app).get('/api/auth/me').set('Cookie', `nostra_session=${'a'.repeat(64)}`).expect(401);
    });
  } finally {
    try {
      if (!userId) userId = (await db.orm.public.User.where({ email }).first())?.id;
      if (userId) await db.transaction(async (tx) => {
        await tx.orm.public.RefreshToken.where({ userId }).deleteAll();
        await tx.orm.public.UserRole.where({ userId }).deleteAll();
        await tx.orm.public.User.where({ id: userId }).delete();
      });
    } finally { await db.close(); }
  }
});
