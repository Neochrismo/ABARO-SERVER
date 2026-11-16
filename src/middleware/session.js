import { createHash } from 'node:crypto';
export async function findSession(db, req, { sellerProfile = false } = {}) {
  const token = req.cookies?.nostra_session;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  return db.orm.public.RefreshToken.where({ tokenHash })
    .where((s) => s.revokedAt.isNull()).where((s) => s.expiresAt.gt(new Date()))
    .include('user', (u) => sellerProfile ? u.include('roles').include('sellerProfile') : u.include('roles')).first();
}
export function requireSession(db, options) {
  return async (req, res, next) => {
    const session = await findSession(db, req, options);
    if (!session?.user.isActive) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
    req.account = session.user;
    next();
  };
}
export function requireOrigin(origins) {
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !origins.includes(req.get('origin'))) {
      return res.status(403).json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Request origin is not allowed.' } });
    }
    next();
  };
}
export function isUniqueError(error) {
  for (let current = error, depth = 0; current && depth < 8; current = current.cause, depth++) {
    if (current.sqlState === '23505' || current.code === '23505') return true;
  }
  return false;
}
