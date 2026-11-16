import { findSession, requireOrigin, requireSession, isUniqueError } from '../middleware/session.js';
import { Router } from 'express';
import { z } from 'zod';
import argon2 from 'argon2';
import { randomBytes, createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(12, 'Use at least 12 characters.').max(128);
const registerInput = z.object({
  name: z.string().trim().min(2).max(100), email, password,
  phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/, 'Use international format, for example +2348012345678.').optional(),
  termsAgreed: z.literal(true),
  accountType:z.enum(['BUYER','SELLER','LOGISTICS']).default('BUYER'),
}).strict();
const loginInput = z.object({ email, password: z.string().min(1).max(128), rememberMe: z.boolean().default(false) }).strict();
const hash = (value) => createHash('sha256').update(value).digest('hex');
const cookieName = 'nostra_session';
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api' });
const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });
const publicUser = (user) => ({
  primaryWorkspace:user.primaryWorkspace, id: user.id, name: user.name, email: user.email, phone: user.phone,
  emailVerifiedAt: user.emailVerifiedAt, phoneVerifiedAt: user.phoneVerifiedAt,
  roles: user.roles.map((entry) => entry.role),
});
export function authRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins));
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please try again later.') });
  // A real Argon2 hash for timing-consistent rejection of unknown accounts.
  let dummyHash;
  const dummy = () => (dummyHash ??= argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id }));
  const revokeCurrent = async (req) => {
    const current = await findSession(db, req);
    if (current) await db.orm.public.RefreshToken.where({ id: current.id }).update({ revokedAt: new Date() });
  };
  const startSession = async (req, res, user, rememberMe) => {
    const token = randomBytes(32).toString('hex');
    const duration = (rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000;
    await db.transaction(async (tx) => {
      const old = req.cookies?.[cookieName];
      if (typeof old === 'string' && /^[a-f0-9]{64}$/.test(old)) {
        const session = await tx.orm.public.RefreshToken.where({ tokenHash: hash(old) }).first();
        if (session) await tx.orm.public.RefreshToken.where({ id: session.id }).update({ revokedAt: new Date() });
      }
      await tx.orm.public.RefreshToken.create({ userId: user.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + duration), userAgent: (req.get('user-agent') || '').slice(0, 512) || null });
    });
    res.cookie(cookieName, token, { ...cookieOptions(), ...(rememberMe ? { maxAge: duration } : {}) });
  };
  router.post('/register', limiter, async (req, res) => {
    const input = registerInput.parse(req.body);
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    let user;
    try {
      user = await db.transaction(async (tx) => {
        const created = await tx.orm.public.User.create({ name: input.name, email: input.email, phone: input.phone ?? null, primaryWorkspace:input.accountType, passwordHash });
        if(input.accountType==='BUYER')await tx.orm.public.UserRole.create({ userId: created.id, role: 'BUYER' });
        return tx.orm.public.User.where({ id: created.id }).include('roles').first();
      });
    } catch (error) {
      if (isUniqueError(error)) return fail(res, 409, 'ACCOUNT_EXISTS', 'An account with those contact details already exists.');
      throw error;
    }
    // Registration and login are separate: no session is silently created.
    res.status(201).json({ data: { user: publicUser(user) } });
  });
  router.post('/login', limiter, async (req, res) => {
    const input = loginInput.parse(req.body);
    const user = await db.orm.public.User.where({ email: input.email }).include('roles').first();
    let valid = false;
    try { valid = await argon2.verify(user?.passwordHash ?? await dummy(), input.password); } catch { /* Invalid stored hash is rejected. */ }
    if (!valid || !user?.isActive) return fail(res, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    await startSession(req, res, user, input.rememberMe);
    res.json({ data: { user: publicUser(user) } });
  });
  router.get('/me', async (req, res) => {
    const session = await findSession(db, req);
    if (!session?.user.isActive) {
      res.clearCookie(cookieName, cookieOptions());
      return fail(res, 401, 'UNAUTHENTICATED', 'Please sign in.');
    }
    res.json({ data: { user: publicUser(session.user) } });
  });
  router.post('/enable-buying',requireSession(db),async(req,res)=>{
    z.object({}).strict().parse(req.body);
    await db.transaction(async tx=>{await tx.orm.public.User.where({id:req.account.id}).forNoKeyUpdate().first();if(!await tx.orm.public.UserRole.where({userId:req.account.id,role:'BUYER'}).first())await tx.orm.public.UserRole.create({userId:req.account.id,role:'BUYER'});});
    const user=await db.orm.public.User.where({id:req.account.id}).include('roles').first();res.json({data:{user:publicUser(user)}});
  });
  router.post('/logout', async (req, res) => {
    await revokeCurrent(req);
    res.clearCookie(cookieName, cookieOptions());
    res.status(204).end();
  });
  return router;
}
