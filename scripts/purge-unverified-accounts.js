import 'dotenv/config';
import { db } from '../src/prisma/db.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Removes accounts whose email was never verified after `days` days. Such an
// account cannot sign in, so it holds no orders, listings or shops; a row that
// another table still points at is skipped rather than forced. Dry run unless
// `apply` is set.
export async function purgeUnverifiedAccounts(database, { apply = false, days = 7, now = new Date(), limit = 500, userIds } = {}) {
  if (!Number.isInteger(days) || days < 1) throw new Error('days must be a whole number of at least 1.');
  const cutoff = new Date(now.getTime() - days * DAY_MS);
  let query = database.orm.public.User.where((u) => u.emailVerifiedAt.isNull());
  // Tests pass their own fixture IDs so a shared database is never swept.
  if (userIds) query = query.where((u) => u.id.in(userIds));
  const rows = await query
    .where((u) => u.phoneVerifiedAt.isNull())
    .where((u) => u.createdAt.lt(cutoff))
    .select('id')
    .orderBy((u) => u.createdAt.asc())
    .limit(limit)
    .all();
  if (!apply) return { stale: rows.length, cutoff: cutoff.toISOString(), applied: false };
  let deleted = 0;
  let skipped = 0;
  for (const { id } of rows) {
    try {
      await database.transaction(async (tx) => {
        const user = await tx.orm.public.User.where({ id }).forNoKeyUpdate().first();
        // Recheck under the lock: the owner may have verified meanwhile.
        if (!user || user.emailVerifiedAt || user.phoneVerifiedAt || new Date(user.createdAt) >= cutoff) return;
        const roles = await tx.orm.public.UserRole.where({ userId: id }).select('role').all();
        if (roles.some((r) => r.role !== 'BUYER')) return;
        await tx.orm.public.User.where({ id }).delete();
        deleted++;
      });
    } catch {
      // Still referenced elsewhere (a restricting foreign key): keep it.
      skipped++;
    }
  }
  return { stale: rows.length, deleted, skipped, cutoff: cutoff.toISOString(), applied: true };
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/purge-unverified-accounts.js')) {
  const daysArg = process.argv.find((a) => a.startsWith('--days='));
  try {
    console.log(await purgeUnverifiedAccounts(db, { apply: process.argv.includes('--apply'), days: daysArg ? Number(daysArg.slice(7)) : 7 }));
  } finally {
    await db.close();
  }
}
