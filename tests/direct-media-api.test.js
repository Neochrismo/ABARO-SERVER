import { testShippingDetails } from './shipping-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import sharp from 'sharp';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdir,mkdtemp,readdir,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createApp} from '../src/app.js';
import {db} from '../src/prisma/db.js';
import {isolatedEmailDatabase} from './email-test-isolation.js';
test('direct uploads, concurrent media limits and idempotent submission',async(t)=>{
 await mkdir('work',{recursive:true});const directory=await mkdtemp(join(process.cwd(),'work','direct-media-test-'));process.env.MEDIA_STORAGE_DIR=directory;
 const app=createApp({db:isolatedEmailDatabase(db)}),origin='http://localhost:5173',users=[];const products=[];
 const account=async()=>{const u=await db.orm.public.User.create({name:'Direct upload fixture',email:`direct-media-${randomUUID()}@example.invalid`,emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash'});users.push(u.id);await db.orm.public.UserRole.create({userId:u.id,role:'BUYER'});const token=randomBytes(32).toString('hex');await db.orm.public.RefreshToken.create({userId:u.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+600000)});return {...u,cookie:`nostra_session=${token}`};};
 const call=(u,method,path)=>request(app)[method](`/api/seller${path}`).set('Origin',origin).set('Cookie',u.cookie);
 const photo=(i)=>sharp({create:{width:128,height:128,channels:3,background:{r:i,g:90,b:110}}}).jpeg().toBuffer();
 const metadata=(bytes,type,id=randomUUID())=>({id,contentType:type,sizeBytes:bytes.length,checksumSha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:new Date().toISOString(),captureSource:'CAMERA',...(type.startsWith('video')?{durationSeconds:2}:{})});
 const direct=(u,product,bytes,meta)=>call(u,'post',`/products/${product.id}/media/direct`).set('Content-Type','application/octet-stream').set('X-Nostra-Capture',JSON.stringify(meta)).send(bytes);
 let seller,other,product,base;
 try{
  seller=await account();other=await account();for(const u of [seller,other])await call(u,'post','/profile').send({name:u.name,kind:'INDIVIDUAL',displayName:'Direct upload test farm',description:'Temporary direct upload test.',country:'NG',state:'Lagos',lga:'Ikeja'}).expect(201);
  await db.orm.public.SellerProfile.where({sellerId:seller.id}).update({verificationStatus:'VERIFIED',dashboardEnabled:true});
  const catalogue=await db.orm.public.CatalogueProduct.where({slug:'food-crops-cereals-maize'}).include('subcategory').first();base={categoryId:catalogue.subcategory.categoryId,subcategoryId:catalogue.subcategoryId,catalogueProductId:catalogue.id,title:'Direct fixture maize',description:'A temporary direct upload listing.',price:'100',currency:'NGN',shippingDetails:testShippingDetails,unit:'KG',stockQuantity:'10',minOrderQuantity:'1',originCountry:'NG',status:'DRAFT'};
  product=(await call(seller,'post','/products').send({...base,clientDraftId:randomUUID()}).expect(201)).body.data;products.push(product.id);
  await t.test('one request validates, stores and acknowledges a live photo; retries are idempotent',async()=>{
   const bytes=await photo(250),meta=metadata(bytes,'image/jpeg; charset=binary');
   const first=await direct(seller,product,bytes,meta).expect(200);assert.equal(first.body.data.status,'READY');
   const resumed=await call(seller,'post',`/products/${product.id}/media`).send({...meta,contentType:'IMAGE/JPEG; charset=binary'}).expect(200);
   assert.equal(resumed.body.data.status,'READY');
   assert.equal((await db.orm.public.ProductMedia.where({id:meta.id}).first()).contentType,'image/jpeg');
   const mediaResponse=await call(seller,'get',`/products/${product.id}/media`).expect(200);assert.equal(mediaResponse.body.listing.id,product.id);assert.equal(mediaResponse.body.listing.reviewStatus,'DRAFT');
   await request(app).get(`/api/media/${meta.id}`).set('Cookie',seller.cookie).set('Range','bytes=0-99999999').expect(206);
   await request(app).get(`/api/media/${meta.id}`).set('Cookie',seller.cookie).set('Range','bytes=-20').expect(206);
   await request(app).head(`/api/media/${meta.id}`).set('Cookie',seller.cookie).expect(200);
   const results=await Promise.all([direct(seller,product,bytes,meta),direct(seller,product,bytes,meta)]);assert(results.every((r)=>r.status===200));
   assert.equal((await db.orm.public.ProductMedia.where({productId:product.id}).aggregate((a)=>({total:a.count()}))).total,1);
   await direct(other,product,bytes,{...meta,id:randomUUID()}).expect(404);
   await direct(seller,product,bytes,{...meta,id:randomUUID(),checksumSha256:'a'.repeat(64)}).expect(400);
   const bad=Buffer.from('broken jpeg');await direct(seller,product,bad,metadata(bad,'image/jpeg')).expect(400);
   await request(app).get(`/api/media/${meta.id}`).expect(404);
   await request(app).get(`/api/media/${meta.id}`).set('Cookie',seller.cookie).expect(200);
  });
  await t.test('parallel requests cannot exceed twelve media rows',async()=>{
   const payloads=await Promise.all(Array.from({length:12},(_,i)=>photo(i*10)));
   const results=await Promise.all(payloads.map((bytes)=>direct(seller,product,bytes,metadata(bytes,'image/jpeg'))));
   assert.equal(results.filter((r)=>r.status===200).length,11);assert.equal(results.filter((r)=>r.status===400&&r.body.error.code==='MEDIA_LIMIT').length,1);
   assert.equal((await db.orm.public.ProductMedia.where({productId:product.id}).aggregate((a)=>({total:a.count()}))).total,12);
  });
  await t.test('a lost submission response can be retried without changing the review version',async()=>{
   const p=(await call(seller,'post','/products').send({...base,clientDraftId:randomUUID()}).expect(201)).body.data;products.push(p.id);
   const images=await Promise.all([photo(30),photo(70),photo(90)]);const video=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.from('webm'),randomBytes(1000)]);
   const ids=[];for(const [i,bytes] of [...images,video].entries()){const meta=metadata(bytes,i===3?'video/webm;codecs=vp8':'image/jpeg');ids.push(meta.id);await direct(seller,p,bytes,meta).expect(200);}
   const submitted=(await call(seller,'patch',`/products/${p.id}/status`).send({status:'ACTIVE'}).expect(200)).body.data;
   const retry=(await call(seller,'patch',`/products/${p.id}/status`).send({status:'ACTIVE'}).expect(200)).body.data;assert.equal(retry.updatedAt,submitted.updatedAt);assert.equal(retry.reviewStatus,'PENDING');
   await direct(seller,p,images[0],metadata(images[0],'image/jpeg')).expect(409);
   await call(seller,'delete',`/products/${p.id}/media/${ids[0]}`).expect(204);
   let current=(await call(seller,'get',`/products/${p.id}`).expect(200)).body.data;assert.equal(current.reviewStatus,'DRAFT');
   await call(seller,'patch',`/products/${p.id}/status`).send({status:'ACTIVE'}).expect(400);
   const before=current.updatedAt;await call(seller,'delete',`/products/${p.id}/media/${ids[0]}`).expect(204);current=(await call(seller,'get',`/products/${p.id}`).expect(200)).body.data;assert.equal(current.updatedAt,before);
  });
 }finally{
  await db.transaction(async(tx)=>{for(const id of users){await tx.orm.public.ProductMedia.where({uploadedById:id}).deleteAll();await tx.orm.public.Product.where({sellerId:id}).deleteAll();const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.ListingQuotaEvent.where({profileId:p.id}).deleteAll();await tx.orm.public.SellerProfile.where({sellerId:id}).deleteAll();await tx.orm.public.RefreshToken.where({userId:id}).deleteAll();await tx.orm.public.UserRole.where({userId:id}).deleteAll();await tx.orm.public.User.where({id}).delete();}});
  await db.close();for(const file of await readdir(directory))await unlink(join(directory,file));await rmdir(directory);
 }
});
