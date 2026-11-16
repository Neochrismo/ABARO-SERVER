import 'dotenv/config';
import { db } from '../src/prisma/db.js';
import { removePrivate } from '../src/lib/seller-verification.js';
import { audit } from '../src/lib/admin.js';
export async function purgeExpiredVerification(database, { apply = false, now = new Date(), profileId } = {}) {
  let query = database.orm.public.SellerVerificationSubmission.where((s)=>s.retentionExpiresAt.lte(now)).where((s)=>s.purgedAt.isNull());
  if(profileId)query=query.where({profileId});
  const rows = await query.select('id','profileId').limit(500).all();
  if (!apply) return { expired:rows.length, applied:false };
  let purged=0;
  for (const item of rows) await database.transaction(async(tx)=>{
    await tx.orm.public.SellerProfile.where({id:item.profileId}).forNoKeyUpdate().first();
    const row = await tx.orm.public.SellerVerificationSubmission.where({id:item.id}).first();
    if(row.purgedAt || row.retentionExpiresAt>now)return;
    for(const file of Object.values(JSON.parse(row.evidence))) await removePrivate(file.key);
    const expired=['DRAFT','PENDING'].includes(row.state);
    await tx.orm.public.SellerVerificationSubmission.where({id:row.id}).update({numberCiphertext:null,numberLast4:null,evidence:'{}',purgedAt:now,activeDraftKey:null,state:expired?'EXPIRED':row.state});
    if(expired)await tx.orm.public.SellerProfile.where({id:row.profileId}).where((p)=>p.verificationStatus.neq('VERIFIED')).update({verificationNote:'Identity submission expired. Please submit again.'});
    await audit(tx,null,'VERIFICATION_EVIDENCE_PURGE','SellerVerificationSubmission',row.id,{});purged++;
  });
  return { expired:rows.length, purged, applied:true };
}
if (process.argv[1]?.replaceAll('\\','/').endsWith('/purge-verification.js')) {
  try { console.log(await purgeExpiredVerification(db,{apply:process.argv.includes('--apply')})); } finally { await db.close(); }
}
