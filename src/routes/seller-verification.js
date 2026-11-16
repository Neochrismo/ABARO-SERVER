import rateLimit from 'express-rate-limit';
import { Router, raw } from 'express';
import { randomUUID, randomInt } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { requireOrigin, requireSession } from '../middleware/session.js';
import { requireAdmin, assertIndependent, audit, requireChanged } from '../lib/admin.js';
import { profileInput, ShopError } from '../lib/shop-settings.js';
import { mediaRange } from '../lib/media-range.js';
import { CONSENT_VERSION, PRIVATE_MAX_BYTES, verificationEnabled, encryptPrivate, decryptPrivate, storePrivate, readPrivate, removePrivate, profileSnapshot, submissionView, listingMonth } from '../lib/seller-verification.js';
const uuid = z.string().uuid();
const slotInput = z.enum(['identityPhoto', 'selfieVideo', 'businessDocument']);
const challengeExpiry = () => new Date(Date.now() + 10 * 60000);
function nextChallenge(previous) { let value; do { value=String(randomInt(100000,1000000)); } while(value===previous); return value; }
const daysFromNow = (days) => new Date(Date.now() + days * 86400000);
async function ownProfile(tx, req, lock = false) {
  let query = tx.orm.public.SellerProfile.where({ sellerId: req.account.id });
  if (lock) query = query.forNoKeyUpdate();
  const profile = await query.first();
  if (!profile || profile.deletedAt) throw new ShopError('SHOP_NOT_FOUND', 'Create an open seller profile first.', 404);
  return profile;
}
async function ownSubmission(tx, req, profile) {
  const row = await tx.orm.public.SellerVerificationSubmission.where({ id: uuid.parse(req.params.id), profileId: profile.id }).first();
  if (!row) throw new ShopError('NOT_FOUND', 'Verification submission not found.', 404);
  return row;
}
function editable(row, requireChallenge = false) {
  if (row.state !== 'DRAFT') throw new ShopError('VERIFICATION_LOCKED', 'This submission cannot be edited. Refresh your verification status.', 409);
  if (requireChallenge && row.challengeExpiresAt <= new Date()) throw new ShopError('CHALLENGE_EXPIRED', 'Your recording challenge expired. Start a new verification submission.', 409);
}
async function validateEvidence(bytes, type, slot) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > PRIVATE_MAX_BYTES) throw new ShopError('INVALID_EVIDENCE', 'Choose a file smaller than 12 MB.', 400);
  if (['image/jpeg','image/png'].includes(type) && slot !== 'selfieVideo') {
    const metadata = await sharp(bytes, { limitInputPixels: 24000000 }).metadata().catch(() => null);
    if (!metadata || metadata.format !== (type==='image/jpeg'?'jpeg':'png') || metadata.width < 128 || metadata.height < 128) throw new ShopError('INVALID_EVIDENCE', 'Use a clear JPG or PNG document image.', 400);
    await sharp(bytes, { limitInputPixels: 24000000 }).resize(1,1).toBuffer().catch(() => { throw new ShopError('INVALID_EVIDENCE','The image is damaged.',400); });
    return;
  }
  if (slot === 'businessDocument' && type === 'application/pdf' && bytes.subarray(0,5).toString() === '%PDF-') return;
  if (slot === 'selfieVideo' && ((type === 'video/webm' && bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) && bytes.subarray(0,4096).includes(Buffer.from('webm'))) || (type === 'video/mp4' && bytes.toString('ascii',4,8) === 'ftyp'))) return;
  throw new ShopError('INVALID_EVIDENCE', 'Use a supported document image, business PDF, or live MP4/WebM recording.', 400);
}
async function serveEvidence(db, req, res, admin) {
  const row = await db.orm.public.SellerVerificationSubmission.where({ id: uuid.parse(req.params.id) }).include('profile').first();
  if (!row || row.purgedAt || row.retentionExpiresAt <= new Date() || (!admin && row.profile.sellerId !== req.account.id)) throw new ShopError('NOT_FOUND','Evidence not found.',404);
  if (admin) assertIndependent(req.account.id, row.profile.sellerId);
  const slot = slotInput.parse(req.params.slot);
  const evidence = JSON.parse(row.evidence)[slot];
  if (!evidence) throw new ShopError('NOT_FOUND','Evidence not found.',404);
  const bytes = await readPrivate(evidence.key, `${row.id}:${slot}`).catch(() => { throw new ShopError('EVIDENCE_UNAVAILABLE','Private evidence is temporarily unavailable.',503); });
  await audit(db, req.account.id, 'VERIFICATION_EVIDENCE_VIEW', 'SellerVerificationSubmission', row.id, { slot, reviewer: admin });
  res.set({ 'Cache-Control':'private, no-store', 'Content-Type':evidence.contentType, 'Content-Disposition': 'inline', 'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin', 'Accept-Ranges':'bytes' });
  const range = mediaRange(req.headers.range, bytes.length);
  if (!range) return res.status(416).set('Content-Range',`bytes */${bytes.length}`).end();
  if (range.partial) res.status(206).set('Content-Range',`bytes ${range.start}-${range.end}/${bytes.length}`);
  res.set('Content-Length', String(range.end-range.start+1));
  return req.method === 'HEAD' ? res.end() : res.end(bytes.subarray(range.start,range.end+1));
}
export function sellerVerificationRouter({ db }) {
  const router = Router();
  router.use(rateLimit({ windowMs:3600000, limit:100, keyGenerator:(req)=>req.account.id, skip:(req)=>['GET','HEAD'].includes(req.method), standardHeaders:'draft-8', legacyHeaders:false, message:{error:{code:'VERIFICATION_RATE_LIMIT',message:'Too many verification attempts. Please try again later.'}} }));
  router.get('/', async (req,res) => {
    const profile = await ownProfile(db,req);
    const row = await db.orm.public.SellerVerificationSubmission.where({ profileId:profile.id }).orderBy((s)=>s.createdAt.desc()).first();
    const usage = await db.orm.public.ListingQuotaEvent.where({ profileId:profile.id, period:listingMonth() }).select('subcategoryId').all();
    res.json({ data:{ enabled:verificationEnabled(), profileStatus:profile.verificationStatus, profileChanged:Boolean(row && row.profileSnapshot !== profileSnapshot(profile,req.account.name)), submission:submissionView(row), consentVersion:CONSENT_VERSION, quota:{ limit:5, period:listingMonth(), timeZone:'Africa/Lagos', kind:profile.kind, usedBySubcategory:usage.reduce((counts,row)=>({...counts,[row.subcategoryId]:(counts[row.subcategoryId]||0)+1}),{}) } } });
  });
  router.get('/eligibility', async(req,res)=>{
    const input=z.object({subcategoryId:uuid,productId:uuid.optional()}).strict().parse(req.query);
    const profile=await ownProfile(db,req);
    if(profile.verificationStatus!=='VERIFIED'||!profile.dashboardEnabled)return res.json({data:{allowed:false,message:'Complete seller verification in Profile Settings before submitting for approval.'}});
    if(input.productId){
      const product=await db.orm.public.Product.where({id:input.productId,sellerId:req.account.id,subcategoryId:input.subcategoryId}).select('id').first();
      if(!product)throw new ShopError('NOT_FOUND','Listing not found.',404);
      const counted=await db.orm.public.ListingQuotaEvent.where({productId:product.id}).first();
      if(counted)return res.json({data:{allowed:true}});
    }
    if(profile.kind==='BUSINESS')return res.json({data:{allowed:true}});
    const {total}=await db.orm.public.ListingQuotaEvent.where({profileId:profile.id,subcategoryId:input.subcategoryId,period:listingMonth()}).aggregate(a=>({total:a.count()}));
    res.json({data:{allowed:total<5,remaining:Math.max(0,5-total),message:total>=5?'You have used all five new listing submissions for this subcategory this month (Lagos time). Edit an existing listing or wait until next month.':null}});
  });
  router.post('/', async (req,res) => {
    if (!verificationEnabled()) throw new ShopError('VERIFICATION_UNAVAILABLE','Seller verification is temporarily unavailable.',503);
    z.object({}).strict().parse(req.body);
    const result = await db.transaction(async(tx)=>{
      const profile = await ownProfile(tx,req,true);
      profileInput.parse({name:req.account.name,kind:profile.kind,displayName:profile.displayName,description:profile.description,country:profile.country,state:profile.state,lga:profile.lga});
      if (profile.verificationStatus === 'VERIFIED') throw new ShopError('ALREADY_VERIFIED','Your shop is already verified.',409);
      if (profile.country !== 'NG') throw new ShopError('COUNTRY_NOT_SUPPORTED','Online identity verification currently supports Nigerian sellers. Contact support for other countries.',400);
      const active = await tx.orm.public.SellerVerificationSubmission.where({ activeDraftKey:profile.id }).first();
      if (active?.state === 'PENDING') return active;
      if (active?.state === 'DRAFT' && active.challengeExpiresAt > new Date() && active.profileSnapshot === profileSnapshot(profile,req.account.name)) return active;
      if (active) await tx.orm.public.SellerVerificationSubmission.where({id:active.id}).update({activeDraftKey:null,state:active.state==='DRAFT'?'EXPIRED':active.state});
      return tx.orm.public.SellerVerificationSubmission.create({profileId:profile.id,activeDraftKey:profile.id,profileSnapshot:profileSnapshot(profile,req.account.name),country:profile.country,sellerKind:profile.kind,challenge:nextChallenge(),challengeExpiresAt:challengeExpiry(),retentionExpiresAt:daysFromNow(180)});
    });
    res.status(201).json({data:submissionView(result)});
  });
  router.post('/:id/challenge', async(req,res)=>{
    const input=z.object({expectedChallenge:z.string().regex(/^[0-9]{6}$/)}).strict().parse(req.body);
    let removedKey;
    const result=await db.transaction(async(tx)=>{
      const profile=await ownProfile(tx,req,true);
      const row=await ownSubmission(tx,req,profile);editable(row);
      if(row.profileSnapshot!==profileSnapshot(profile,req.account.name))throw new ShopError('PROFILE_CHANGED','Shop details changed. Start a fresh submission.',409);
      if(row.challenge!==input.expectedChallenge)return row;
      const evidence=JSON.parse(row.evidence);removedKey=evidence.selfieVideo?.key;delete evidence.selfieVideo;
      return tx.orm.public.SellerVerificationSubmission.where({id:row.id}).update({challenge:nextChallenge(row.challenge),challengeExpiresAt:challengeExpiry(),evidence:JSON.stringify(evidence)});
    });
    if(removedKey)await removePrivate(removedKey).catch(()=>{});
    res.json({data:submissionView(result)});
  });
  router.put('/:id/evidence/:slot', raw({ type:'application/octet-stream', limit:PRIVATE_MAX_BYTES }), async(req,res)=>{
    const slot = slotInput.parse(req.params.slot);
    const type = z.enum(['image/jpeg','image/png','application/pdf','video/webm','video/mp4']).parse(req.get('X-Evidence-Type'));
    const duration = slot === 'selfieVideo' ? z.coerce.number().min(5).max(20).parse(req.get('X-Capture-Duration')) : null;
    await validateEvidence(req.body,type,slot);
    let savedKey, oldKey;
    try {
      const row = await db.transaction(async(tx)=>{
        const profile = await ownProfile(tx,req,true);
        const current = await ownSubmission(tx,req,profile); editable(current, slot==='selfieVideo');
        if(slot==='selfieVideo' && req.get('X-Verification-Challenge')!==current.challenge)throw new ShopError('CHALLENGE_CHANGED','The recording code changed. Record a new selfie video using the current code.',409);
        if (current.profileSnapshot !== profileSnapshot(profile,req.account.name)) throw new ShopError('PROFILE_CHANGED','Shop details changed. Start a new verification submission.',409);
        if (slot === 'businessDocument' && profile.kind !== 'BUSINESS') throw new ShopError('UNEXPECTED_DOCUMENT','Business documents are required only for business sellers.',400);
        const evidence = JSON.parse(current.evidence);oldKey = evidence[slot]?.key;
        savedKey = randomUUID(); await storePrivate(savedKey,req.body,`${current.id}:${slot}`);
        evidence[slot] = {key:savedKey,contentType:type,size:req.body.length,uploadedAt:new Date().toISOString(),durationSeconds:duration};
        return tx.orm.public.SellerVerificationSubmission.where({id:current.id}).update({evidence:JSON.stringify(evidence)});
      });
      if (oldKey) await removePrivate(oldKey).catch(()=>{});
      res.json({data:submissionView(row)});
    } catch(error) { if(savedKey) await removePrivate(savedKey).catch(()=>{});throw error; }
  });
  router.post('/:id/submit', async(req,res)=>{
    const input = z.object({ nationalIdentityNumber:z.string().regex(/^[0-9]{11}$/, 'Enter your 11-digit Nigerian NIN.'), consentVersion:z.literal(CONSENT_VERSION) }).strict().parse(req.body);
    const result = await db.transaction(async(tx)=>{
      const profile = await ownProfile(tx,req,true);const row = await ownSubmission(tx,req,profile);
      if (row.state === 'PENDING') return row;
      editable(row,true);
      if (row.profileSnapshot !== profileSnapshot(profile,req.account.name)) throw new ShopError('PROFILE_CHANGED','Shop details changed. Start a new verification submission.',409);
      const evidence = JSON.parse(row.evidence);
      for (const slot of ['identityPhoto','selfieVideo',...(profile.kind==='BUSINESS'?['businessDocument']:[])]) {
        if(!evidence[slot]) throw new ShopError('EVIDENCE_REQUIRED',`Provide ${slot==='identityPhoto'?'your identity document photo':slot==='selfieVideo'?'your live selfie video':'your business registration document'} before submitting.`,400);
        await readPrivate(evidence[slot].key,`${row.id}:${slot}`).catch(()=>{throw new ShopError('EVIDENCE_UNAVAILABLE','An uploaded document is unavailable. Upload it again.',409);});
      }
      const updated = await tx.orm.public.SellerVerificationSubmission.where({id:row.id}).update({state:'PENDING',numberCiphertext:encryptPrivate(Buffer.from(input.nationalIdentityNumber),`${row.id}:number`).toString('base64'),numberLast4:input.nationalIdentityNumber.slice(-4),consentVersion:input.consentVersion,submittedAt:new Date(),retentionExpiresAt:daysFromNow(180)});
      await tx.orm.public.SellerProfile.where({id:profile.id}).update({verificationStatus:'PENDING',verificationNote:null,verifiedAt:null,verifiedById:null});
      await audit(tx,req.account.id,'VERIFICATION_SUBMIT','SellerVerificationSubmission',row.id,{profileId:profile.id,kind:profile.kind,consentVersion:CONSENT_VERSION});
      return updated;
    });res.json({data:submissionView(result)});
  });
  router.get('/:id/evidence/:slot', (req,res)=>serveEvidence(db,req,res,false));
  return router;
}
export function adminVerificationRouter({ db, origins }) {
  const router = Router();router.use(requireOrigin(origins),requireSession(db),requireAdmin);
  router.get('/profiles/:profileId',async(req,res)=>{
    const profile = await db.orm.public.SellerProfile.where({id:uuid.parse(req.params.profileId)}).first();
    if (!profile) throw new ShopError('NOT_FOUND','Shop not found.',404);
    assertIndependent(req.account.id,profile.sellerId);
    const rows = await db.orm.public.SellerVerificationSubmission.where({profileId:profile.id}).orderBy((s)=>s.createdAt.desc()).limit(10).all();
    await audit(db,req.account.id,'VERIFICATION_REVIEW_OPEN','SellerProfile',profile.id,{});
    res.json({data:rows.map((row)=>submissionView(row,'/api/admin/verification'))});
  });
  router.get('/:id/evidence/:slot',(req,res)=>serveEvidence(db,req,res,true));
  router.post('/:id/identity-number',async(req,res)=>{
    z.object({ reason:z.string().trim().min(10).max(500) }).strict().parse(req.body);
    const row = await db.orm.public.SellerVerificationSubmission.where({id:uuid.parse(req.params.id)}).include('profile').first();
    if (!row || !row.numberCiphertext || row.purgedAt || row.retentionExpiresAt<=new Date()) throw new ShopError('NOT_FOUND','Identity number not available.',404);
    assertIndependent(req.account.id,row.profile.sellerId);
    await audit(db,req.account.id,'VERIFICATION_NUMBER_VIEW','SellerVerificationSubmission',row.id,{purpose:'identity-review'});
    res.json({data:{number:decryptPrivate(Buffer.from(row.numberCiphertext,'base64'),`${row.id}:number`).toString()}});
  });
  router.patch('/:id',async(req,res)=>{
    const id = uuid.parse(req.params.id);
    const input = z.object({decision:z.enum(['APPROVE','RETURN']),expectedUpdatedAt:z.string().datetime(),note:z.string().trim().min(10).max(2000)}).strict().parse(req.body);
    const result = await db.transaction(async(tx)=>{
      const first = await tx.orm.public.SellerVerificationSubmission.where({id}).first();
      if(!first) throw new ShopError('NOT_FOUND','Verification submission not found.',404);
      const profile = await tx.orm.public.SellerProfile.where({id:first.profileId}).forNoKeyUpdate().first();
      const row = await tx.orm.public.SellerVerificationSubmission.where({id}).first();
      assertIndependent(req.account.id,profile.sellerId);
      if(profile.deletedAt || row.state!=='PENDING' || row.retentionExpiresAt<=new Date()) throw new ShopError('NOT_PENDING','This submission is no longer available for review.',409);
      const user = await tx.orm.public.User.where({id:profile.sellerId}).first();
      if (!user.isActive && input.decision==='APPROVE') throw new ShopError('ACCOUNT_INACTIVE','An inactive seller cannot be verified.',409);
      if (input.decision==='APPROVE' && row.profileSnapshot !== profileSnapshot(profile,user.name)) throw new ShopError('PROFILE_CHANGED','Shop details changed. Request a fresh submission.',409);
      if (input.decision==='APPROVE') {
        const evidence=JSON.parse(row.evidence);
        if (!row.numberCiphertext || !row.consentVersion) throw new ShopError('EVIDENCE_REQUIRED','Identity information is incomplete.',409);
        for (const slot of ['identityPhoto','selfieVideo',...(profile.kind==='BUSINESS'?['businessDocument']:[])]) {
          if(!evidence[slot]) throw new ShopError('EVIDENCE_REQUIRED','Required evidence is missing.',409);
          await readPrivate(evidence[slot].key,`${row.id}:${slot}`).catch(()=>{throw new ShopError('EVIDENCE_UNAVAILABLE','Required evidence could not be opened.',409);});
        }
      }
      const approved=input.decision==='APPROVE';
      const changed=requireChanged(await tx.orm.public.SellerVerificationSubmission.where({id,updatedAt:new Date(input.expectedUpdatedAt)}).update({state:approved?'APPROVED':'CHANGES_REQUESTED',activeDraftKey:null,reviewNote:input.note,reviewedById:req.account.id,reviewedAt:new Date(),retentionExpiresAt:daysFromNow(90)}));
      await tx.orm.public.SellerProfile.where({id:profile.id}).update({verificationStatus:approved?'VERIFIED':'REJECTED',dashboardEnabled:approved,verificationNote:input.note,verifiedAt:approved?new Date():null,verifiedById:req.account.id});
      await audit(tx,req.account.id,approved?'VERIFICATION_APPROVE':'VERIFICATION_RETURN','SellerVerificationSubmission',id,{profileId:profile.id,note:input.note});
      return changed;
    });res.json({data:submissionView(result,'/api/admin/verification')});
  });return router;
}
