import { audit } from '../lib/admin.js';
import { Router } from 'express';
import { z } from 'zod';
import { requireOrigin, requireSession, isUniqueError } from '../middleware/session.js';
import { profileInput, ShopError, shopSnapshot, shopUpdate } from '../lib/shop-settings.js';
const inputSchema = z.object({ type: z.enum(['EDIT','DELETE']), reason: z.string().trim().min(10).max(2000), proposedDetails: profileInput.optional() }).strict()
  .refine((v) => v.type === 'EDIT' ? Boolean(v.proposedDetails) : !v.proposedDetails, { message: 'Edit requests require proposed details; deletion requests must not include them.', path: ['proposedDetails'] });
const fields = ['id','profileId','type','status','reason','proposedDetails','currentDetails','reviewNote','createdAt','reviewedAt'];
const serialize = (row) => ({ ...row, proposedDetails: row.proposedDetails ? JSON.parse(row.proposedDetails) : null, currentDetails: JSON.parse(row.currentDetails) });
export function shopRequestRouter({ db }) {
  const router = Router();
  // Mounted after the seller router's origin and session checks, before its seller-role guard.
  router.get('/', async (req, res) => {
    const requests = await db.orm.public.ShopChangeRequest.where({ requestedById: req.account.id })
      .select(...fields).orderBy((r) => r.createdAt.desc()).limit(50).all();
    res.json({ data: requests.map(serialize) });
  });
  router.post('/', async (req, res) => {
    const input = inputSchema.parse(req.body);
    try {
      const saved = await db.transaction(async (tx) => {
        const profile = await tx.orm.public.SellerProfile.where({ sellerId: req.account.id }).first();
        if (!profile || profile.deletedAt) throw new ShopError('SHOP_NOT_FOUND', 'An active shop was not found.', 404);
        if (input.type === 'EDIT' && profile.verificationStatus !== 'VERIFIED') throw new ShopError('SHOP_DIRECT_EDIT', 'This shop is not verified. Save your edits directly in Profile Settings.');
        const account = await tx.orm.public.User.where({ id: req.account.id }).first();
        return tx.orm.public.ShopChangeRequest.select(...fields).create({
          profileId: profile.id, requestedById: req.account.id, type: input.type, reason: input.reason,
          proposedDetails: input.proposedDetails ? JSON.stringify(input.proposedDetails) : null,
          currentDetails: JSON.stringify(shopSnapshot(profile, account.name)), activeRequestKey: profile.id,
        });
      });
      res.status(201).json({ data: serialize(saved) });
    } catch (error) {
      if (isUniqueError(error)) throw new ShopError('SHOP_REQUEST_PENDING', 'A request is already pending. Cancel it before submitting another.');
      throw error;
    }
  });
  router.patch('/:id/cancel', async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const saved = await db.orm.public.ShopChangeRequest.where({ id, requestedById: req.account.id, status: 'PENDING' })
      .select(...fields).update({ status: 'CANCELLED', activeRequestKey: null });
    if (!saved) throw new ShopError('SHOP_REQUEST_NOT_FOUND', 'Pending request not found.', 404);
    res.json({ data: serialize(saved) });
  });
  return router;
}
export function adminShopRequestRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db));
  router.use((req, _res, next) => {
    if (!req.account.roles.some((r) => r.role === 'ADMIN')) throw new ShopError('SHOP_ADMIN_REQUIRED', 'Administrator access is required.', 403);
    next();
  });
  router.get('/', async (req, res) => {
    const { status, page, type } = z.object({ type:z.enum(['ALL','EDIT','DELETE']).default('ALL'), status: z.enum(['PENDING','APPROVED','REJECTED','CANCELLED']).default('PENDING'), page: z.coerce.number().int().min(1).max(10000).default(1) }).strict().parse(req.query);
    let query=db.orm.public.ShopChangeRequest.where({status});
    if(type!=='ALL')query=query.where({type});
    const requests = await query.select(...fields)
      .include('profile', (p) => p.select('displayName','verificationStatus','deletedAt'))
      .include('requestedBy', (u) => u.select('name','email'))
      .orderBy((r) => r.createdAt.asc()).limit(20).offset((page-1)*20).all();
    const totals = await query.aggregate((a) => ({ total: a.count() }));
    res.json({ data: requests.map(serialize), pagination: { page, total: totals.total, hasNextPage: page*20 < totals.total } });
  });
  router.patch('/:id', async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const input = z.object({ decision: z.enum(['APPROVED','REJECTED']), reviewNote: z.string().trim().min(3).max(2000) }).strict().parse(req.body);
    const result = await db.transaction(async (tx) => {
      const request = await tx.orm.public.ShopChangeRequest.where({ id, status: 'PENDING' }).first();
      if (!request) throw new ShopError('SHOP_REQUEST_NOT_FOUND', 'Pending request not found.', 404);
      if (request.requestedById === req.account.id) throw new ShopError('SHOP_SELF_REVIEW', 'You cannot review your own shop request.', 403);
      const profile = await tx.orm.public.SellerProfile.where({ id: request.profileId }).forNoKeyUpdate().first();
      const account = await tx.orm.public.User.where({ id: request.requestedById }).first();
      if (input.decision === 'APPROVED' && (!profile || profile.deletedAt || JSON.stringify(shopSnapshot(profile, account.name)) !== request.currentDetails)) {
        throw new ShopError('SHOP_REQUEST_STALE', 'The shop changed after this request. Reject it and ask the seller to submit a fresh request.');
      }
      const claimed = await tx.orm.public.ShopChangeRequest.where({ id, status: 'PENDING' }).select(...fields).update({
        status: input.decision, activeRequestKey: null, reviewedById: req.account.id, reviewedAt: new Date(), reviewNote: input.reviewNote,
      });
      if (!claimed) throw new ShopError('SHOP_REQUEST_CHANGED', 'This request was already reviewed.');
      if (input.decision === 'APPROVED') {
        const proposed = request.type === 'EDIT' ? profileInput.parse(JSON.parse(request.proposedDetails)) : null;
        const changed = await tx.orm.public.SellerProfile.where({ id: profile.id, updatedAt: profile.updatedAt })
          .where((p) => p.deletedAt.isNull()).update(proposed ? { ...shopUpdate(proposed), verificationStatus: 'PENDING', dashboardEnabled:false, verifiedAt: null, verifiedById: null, verificationNote: 'Shop details changed. Submit identity verification again.' } : { deletedAt: new Date() });
        if (!changed) throw new ShopError('SHOP_REQUEST_STALE', 'Shop details changed. Reload before reviewing.');
        if (proposed) {
          const updatedAccount = await tx.orm.public.User.where({ id: account.id, name: account.name }).update({ name: proposed.name });
          if (!updatedAccount) throw new ShopError('SHOP_REQUEST_STALE', 'Account details changed. Reload before reviewing.');
        } else {
          await tx.orm.public.Product.where({ sellerId: account.id }).updateAll({ status: 'ARCHIVED' });
          await tx.orm.public.UserRole.where({ userId: account.id, role: 'SELLER' }).deleteAll();
        }
      }
      await audit(tx, req.account.id, `SHOP_REQUEST_${input.decision}`, 'ShopChangeRequest', id, { type: request.type, profileId: request.profileId, note: input.reviewNote });
      return claimed;
    });
    res.json({ data: serialize(result) });
  });
  return router;
}
