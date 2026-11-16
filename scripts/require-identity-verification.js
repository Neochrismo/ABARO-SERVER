import { db } from '../src/prisma/db.js';
import { audit } from '../src/lib/admin.js';
try {
 const rows=await db.orm.public.SellerProfile.where({verificationStatus:'VERIFIED'}).select('id').all();let changed=0,required=0;
 for(const row of rows){
  const approved=await db.orm.public.SellerVerificationSubmission.where({profileId:row.id,state:'APPROVED'}).first();if(approved)continue;required++;
  if(process.argv.includes('--apply'))await db.transaction(async(tx)=>{
   const current=await tx.orm.public.SellerProfile.where({id:row.id}).forNoKeyUpdate().first();
   const proof=await tx.orm.public.SellerVerificationSubmission.where({profileId:row.id,state:'APPROVED'}).first();
   if(current.verificationStatus!=='VERIFIED'||proof)return;
   await tx.orm.public.SellerProfile.where({id:row.id}).update({verificationStatus:'PENDING',verifiedAt:null,verifiedById:null,verificationNote:'Identity verification is now required. Submit private evidence in Profile Settings.'});
   await audit(tx,null,'VERIFICATION_POLICY_UPGRADE','SellerProfile',row.id,{policy:'private-evidence-required'});changed++;
  });
 }
 console.log({shopsRequiringIdentityEvidence:required,changed,applied:process.argv.includes('--apply')});
} finally { await db.close(); }
