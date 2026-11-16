import { randomUUID,randomBytes,createHash } from 'node:crypto';
import {mkdtemp,mkdir,readdir,unlink,rmdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {db} from '../src/prisma/db.js';
await mkdir('work',{recursive:true});
const directory=await mkdtemp(join(process.cwd(),'work','upload-benchmark-'));
process.env.MEDIA_STORAGE_DIR=directory;
const app=createApp();const origin='http://localhost:5173';const token=randomBytes(32).toString('hex');let user,product;
const call=(method,path)=>request(app)[method](path).set('Origin',origin).set('Cookie',`nostra_session=${token}`);
try{
 user=await db.orm.public.User.create({name:'Temporary upload benchmark',email:`upload-benchmark-${randomUUID()}@example.invalid`,passwordHash:'not-a-login-hash'});
 await db.orm.public.UserRole.create({userId:user.id,role:'BUYER'});
 await db.orm.public.RefreshToken.create({userId:user.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+600000)});
 await call('post','/api/seller/profile').send({name:user.name,kind:'INDIVIDUAL',displayName:'Temporary benchmark farm',description:'Temporary upload benchmark.',country:'NG',state:'Lagos',lga:'Ikeja'}).expect(201);
 const catalogue=await db.orm.public.CatalogueProduct.where({slug:'food-crops-cereals-maize'}).include('subcategory').first();
 product=(await call('post','/api/seller/products').send({clientDraftId:randomUUID(),categoryId:catalogue.subcategory.categoryId,subcategoryId:catalogue.subcategoryId,catalogueProductId:catalogue.id,title:'Temporary benchmark listing',description:'Temporary listing for upload timing.',price:'100',currency:'NGN',unit:'KG',stockQuantity:'10',minOrderQuantity:'1',originCountry:'NG',status:'DRAFT'}).expect(201)).body.data;
 // A synthetic container measures transport and checksumming, not camera encoding/playback.
 const bytes=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.from('webm'),randomBytes(1024*1024-8)]);
 const id=randomUUID(),start=performance.now();
 if(process.argv.includes('--direct')) {
  await call('post',`/api/seller/products/${product.id}/media/direct`).set('Content-Type','application/octet-stream').set('X-Nostra-Capture',JSON.stringify({id,contentType:'video/webm',sizeBytes:bytes.length,checksumSha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:new Date().toISOString(),durationSeconds:8,captureSource:'CAMERA'})).send(bytes).expect(200);
  const result={scope:'Temporary 1 MiB synthetic direct upload; local API with real development database; excludes physical phone/Wi-Fi/camera encoding',requests:1,totalMs:Math.round(performance.now()-start)};
  console.log(JSON.stringify(result));await writeFile('work/upload-benchmark-direct.json',JSON.stringify(result,null,2));
 } else {
 const registered=(await call('post',`/api/seller/products/${product.id}/media`).send({id,contentType:'video/webm',sizeBytes:bytes.length,checksumSha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:new Date().toISOString(),durationSeconds:8,captureSource:'CAMERA'}).expect(201)).body.data;
 const registeredAt=performance.now();let cursor=0;const count=Math.ceil(bytes.length/registered.chunkSize);
 const worker=async()=>{while(cursor<count){const index=cursor++;await call('put',`/api/seller/products/${product.id}/media/${id}/chunks/${index}`).set('Content-Type','application/octet-stream').send(bytes.subarray(index*registered.chunkSize,(index+1)*registered.chunkSize)).expect(204);}};
 const parallel=process.argv.includes('--parallel')?3:1;await Promise.all(Array.from({length:parallel},worker));const uploadedAt=performance.now();
 await call('post',`/api/seller/products/${product.id}/media/${id}/complete`).expect(200);
 const result={scope:'Temporary 1 MiB synthetic upload; local API with real development database; excludes physical phone/Wi-Fi/camera encoding',parallel,parts:count,registerMs:Math.round(registeredAt-start),uploadPartsMs:Math.round(uploadedAt-registeredAt),completeMs:Math.round(performance.now()-uploadedAt),totalMs:Math.round(performance.now()-start)};
 console.log(JSON.stringify(result));await writeFile(`work/upload-benchmark-${parallel===1?'before':'after'}.json`,JSON.stringify(result,null,2));
 }
}finally{
 if(user)await db.transaction(async(tx)=>{await tx.orm.public.ProductMedia.where({uploadedById:user.id}).deleteAll();if(product)await tx.orm.public.Product.where({id:product.id}).delete();await tx.orm.public.SellerProfile.where({sellerId:user.id}).deleteAll();await tx.orm.public.RefreshToken.where({userId:user.id}).deleteAll();await tx.orm.public.UserRole.where({userId:user.id}).deleteAll();await tx.orm.public.User.where({id:user.id}).delete();});
 await db.close();for(const name of await readdir(directory))await unlink(join(directory,name));await rmdir(directory);
}
