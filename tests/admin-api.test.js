import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID,randomBytes,createHash } from 'node:crypto';
import { createApp } from '../src/app.js';
import { db } from '../src/prisma/db.js';
import { readyCameraFixtures } from './camera-fixtures.js';
const origin=(process.env.FRONTEND_ORIGINS??'http://localhost:5173').split(',')[0].trim();
test('admin dashboard permissions, review workflows and audit history',async(t)=>{
  const app=createApp();const users=[];const products=[];let category,sub,entry,report,provider,order,sellerOrder,dispute,emptyCategory;
  const account=async(admin=false)=>{const row=await db.orm.public.User.create({name:'Admin integration fixture',email:`admin-test-${randomUUID()}@example.invalid`,emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash'});users.push(row.id);await db.orm.public.UserRole.create({userId:row.id,role:admin?'ADMIN':'BUYER'});const token=randomBytes(32).toString('hex');await db.orm.public.RefreshToken.create({userId:row.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+1200000)});return {...row,cookie:`nostra_session=${token}`};};
  const call=(u,method,path)=>request(app)[method](`/api/admin${path}`).set('Origin',origin).set('Cookie',u.cookie);
  const sell=(u,method,path)=>request(app)[method](`/api/seller${path}`).set('Origin',origin).set('Cookie',u.cookie);
  let admin,seller,buyer,profile,product;
  try{
    admin=await account(true);seller=await account();buyer=await account();
    await t.test('all dashboard resources require a real admin session',async()=>{
      for(const path of ['/overview','/users','/sellers','/listings','/shop-requests','/reports','/orders','/disputes','/logistics','/finance','/activity','/catalogue/products']){await request(app).get(`/api/admin${path}`).expect(401);await call(buyer,'get',path).expect(403);await call(admin,'get',path).expect(200);}
      for(const view of ['FUNDINGS','WITHDRAWALS','TRANSFERS','ESCROWS']) await call(admin,'get',`/finance?status=${view}`).expect(200);
      const overview=await call(admin,'get','/overview').expect(200);assert(overview.body.data.users>=3);
      const searched=await call(admin,'get',`/users?q=${encodeURIComponent(buyer.email)}`).expect(200);assert.equal(searched.body.data.length,1);assert(!JSON.stringify(searched.body).includes('passwordHash'));assert(!JSON.stringify(searched.body).includes('tokenHash'));
      await call(admin,'get','/users?page=0').expect(400);
    });
    await t.test('catalogue create, edit and protected deletion',async()=>{
      const slug=`qa-${randomUUID()}`;
      category=(await call(admin,'post','/catalogue/categories').send({name:slug,slug,note:'Temporary integration category'}).expect(201)).body.data;
      sub=(await call(admin,'post','/catalogue/subcategories').send({name:'Test subcategory',slug:'test-sub',categoryId:category.id,note:'Temporary integration subcategory'}).expect(201)).body.data;
      entry=(await call(admin,'post','/catalogue/products').send({name:'Integration crop',slug:`${slug}-crop`,subcategoryId:sub.id,description:'Temporary catalogue description for tests.',commonName:'Test crop',note:'Temporary integration product'}).expect(201)).body.data;
      await call(admin,'post','/catalogue/categories').send({name:slug,slug,note:'Duplicate category'}).expect(409);
      await call(admin,'delete',`/catalogue/categories/${category.id}`).send({expectedUpdatedAt:category.updatedAt,note:'Deletion should be blocked'}).expect(409);
      emptyCategory=(await call(admin,'post','/catalogue/categories').send({name:`${slug}-unused`,slug:`${slug}-unused`,note:'Temporary unused category'}).expect(201)).body.data;
      await call(admin,'delete',`/catalogue/categories/${emptyCategory.id}`).send({expectedUpdatedAt:emptyCategory.updatedAt,note:'Remove unused fixture entry'}).expect(204);
      emptyCategory=null;
      const edited=await call(admin,'patch',`/catalogue/products/${entry.id}`).send({name:entry.name,slug:entry.slug,subcategoryId:sub.id,commonName:'Updated common name',description:entry.description,expectedUpdatedAt:entry.updatedAt,note:'Correct common name'}).expect(200);entry=edited.body.data;assert.equal(entry.commonName,'Updated common name');
      await call(admin,'patch',`/catalogue/products/${entry.id}`).send({name:entry.name,slug:entry.slug,subcategoryId:sub.id,description:entry.description,expectedUpdatedAt:'2000-01-01T00:00:00.000Z',note:'Stale change rejected'}).expect(409);
    });
    await t.test('shop verification persists a message and rejects stale or self review',async()=>{
      profile=(await sell(seller,'post','/profile').send({name:seller.name,kind:'INDIVIDUAL',displayName:'Admin test farm',description:'Temporary farm for admin review.',country:'NG',state:'Lagos',lga:'Ikeja'}).expect(201)).body.data.profile;
      await call(admin,'patch',`/sellers/${profile.id}`).send({verificationStatus:'VERIFIED',note:'Registration details checked.',expectedUpdatedAt:'2000-01-01T00:00:00.000Z'}).expect(409);
      await call(admin,'patch',`/sellers/${profile.id}`).send({verificationStatus:'VERIFIED',note:'Registration details checked.',expectedUpdatedAt:profile.updatedAt}).expect(409);
      await db.orm.public.SellerProfile.where({id:profile.id}).update({verificationStatus:'VERIFIED',dashboardEnabled:true,verificationNote:'Registration details checked.'});
      const response=await sell(seller,'get','/profile').expect(200);assert.equal(response.body.data.profile.verificationNote,'Registration details checked.');assert.equal(response.body.data.profile.verificationStatus,'VERIFIED');
    });
    await t.test('product review notes, resubmission, approval and suspension',async()=>{
      product=(await sell(seller,'post','/products').send({clientDraftId:randomUUID(),categoryId:category.id,subcategoryId:sub.id,catalogueProductId:entry.id,title:'Admin fixture crop',description:'A temporary seller listing for approval tests.',price:'100',currency:'NGN',unit:'KG',stockQuantity:'20',minOrderQuantity:'1',originCountry:'NG',status:'DRAFT'}).expect(201)).body.data;products.push(product.id);
      await readyCameraFixtures(db,product.id,seller.id);
      product=(await sell(seller,'patch',`/products/${product.id}/status`).send({status:'ACTIVE'}).expect(200)).body.data;assert.equal(product.reviewStatus,'PENDING');
      const preview=(await sell(seller,'get',`/products/${product.id}`).expect(200)).body.data;
      assert.equal(preview.publiclyVisible,false);assert.equal(preview.availableQuantity,'20');assert.equal(preview.price,'100.00');assert.equal(preview.shop.displayName,'Admin test farm');assert.equal(preview.catalogueProduct.subcategory.category.name,category.name);assert.equal(preview.media.filter((m)=>m.status==='READY').length,4);assert(preview.media.every((m)=>m.url.startsWith('/api/media/')));
      assert(!JSON.stringify(preview).includes('passwordHash'));assert(!JSON.stringify(preview).includes('tokenHash'));
      await request(app).get(`/api/seller/products/${product.id}`).expect(401);
      await sell(buyer,'get',`/products/${product.id}`).expect(403);
      const unpublished=await request(app).get(`/api/catalogue-products/${entry.slug}`).expect(200);assert(!unpublished.body.data.listings.some((p)=>p.id===product.id));
      await call(admin,'patch',`/listings/${product.id}`).send({decision:'RETURN',expectedUpdatedAt:product.updatedAt}).expect(400);
      await call(admin,'patch',`/listings/${product.id}`).send({decision:'RETURN',reviewNote:'Please clarify the grade.',expectedUpdatedAt:product.updatedAt}).expect(200);
      product=(await sell(seller,'get',`/products/${product.id}`).expect(200)).body.data;assert.equal(product.reviewStatus,'CHANGES_REQUESTED');assert.equal(product.reviewNote,'Please clarify the grade.');
      product=(await sell(seller,'patch',`/products/${product.id}/status`).send({status:'ACTIVE'}).expect(200)).body.data;
      await call(admin,'patch',`/listings/${product.id}`).send({decision:'APPROVE',reviewNote:'Reviewed live media and details.',expectedUpdatedAt:product.updatedAt}).expect(200);
      let visible=await request(app).get(`/api/catalogue-products/${entry.slug}`).expect(200);assert(visible.body.data.listings.some((p)=>p.id===product.id));
      product=(await sell(seller,'get',`/products/${product.id}`).expect(200)).body.data;assert.equal(product.publiclyVisible,true);assert.equal(product.media.length,4);
      await call(admin,'patch',`/listings/${product.id}`).send({decision:'SUSPEND',reviewNote:'Investigating a product concern.',expectedUpdatedAt:product.updatedAt}).expect(200);
      await sell(seller,'patch',`/products/${product.id}/status`).send({status:'ACTIVE'}).expect(403);
      visible=await request(app).get(`/api/catalogue-products/${entry.slug}`).expect(200);assert.equal(visible.body.data.listings.length,0);
      product=(await sell(seller,'get',`/products/${product.id}`).expect(200)).body.data;
      await call(admin,'patch',`/listings/${product.id}`).send({decision:'RESTORE',reviewNote:'Concern resolved. Please resubmit.',expectedUpdatedAt:product.updatedAt}).expect(200);
      await call(admin,'delete',`/catalogue/products/${entry.id}`).send({expectedUpdatedAt:entry.updatedAt,note:'Cannot delete used product'}).expect(409);
    });
    await t.test('account suspension revokes sessions without allowing administrator lockout',async()=>{
      const user=(await call(admin,'get',`/users?q=${encodeURIComponent(buyer.email)}`).expect(200)).body.data[0];
      await call(admin,'patch',`/users/${buyer.id}`).send({isActive:false,note:'Investigating abusive behaviour.',expectedUpdatedAt:user.updatedAt}).expect(200);
      await request(app).get('/api/auth/me').set('Cookie',buyer.cookie).expect(401);
      let row=await db.orm.public.User.where({id:buyer.id}).first();
      await call(admin,'patch',`/users/${buyer.id}`).send({isActive:true,note:'Investigation completed.',expectedUpdatedAt:new Date(row.updatedAt).toISOString()}).expect(200);
      await request(app).get('/api/auth/me').set('Cookie',buyer.cookie).expect(401);
      await call(admin,'patch',`/users/${admin.id}`).send({isActive:false,note:'Self lockout must be blocked.',expectedUpdatedAt:new Date(admin.updatedAt).toISOString()}).expect(403);
    });
    await t.test('reports, logistics and dispute casework record real decisions',async()=>{
      report=await db.orm.public.Report.create({reporterId:buyer.id,targetSellerId:seller.id,reason:'POOR_QUALITY',comment:'Temporary report integration fixture.'});
      await call(admin,'patch',`/reports/${report.id}`).send({status:'UPHELD',note:'Evidence supports the report.',expectedUpdatedAt:new Date(report.updatedAt).toISOString()}).expect(200);
      provider=await db.orm.public.LogisticsProvider.create({userId:buyer.id,displayName:'Temporary test delivery'});
      await call(admin,'patch',`/logistics/${provider.id}`).send({verificationStatus:'VERIFIED',isActive:true,note:'Provider details reviewed.',expectedUpdatedAt:new Date(provider.updatedAt).toISOString()}).expect(409);
      order=await db.orm.public.Order.create({idempotencyKey:randomUUID(),buyerId:buyer.id,currency:'NGN',subtotal:'100',total:'100',shippingName:'Test recipient',shippingPhone:'+2348000000000',shippingAddress1:'Test address',shippingCity:'Lagos',shippingCountry:'NG'});
      sellerOrder=await db.orm.public.SellerOrder.create({orderId:order.id,sellerId:seller.id,currency:'NGN',subtotal:'100',total:'100'});
      dispute=await db.orm.public.Dispute.create({sellerOrderId:sellerOrder.id,openedById:buyer.id,reason:'Temporary dispute fixture.',evidenceUrls:[]});
      await call(admin,'get',`/orders/${order.id}`).expect(200);
      await call(admin,'patch',`/disputes/${dispute.id}`).send({status:'WAITING_FOR_SELLER',note:'Please provide the delivery record.',expectedUpdatedAt:new Date(dispute.updatedAt).toISOString()}).expect(200);
      await call(admin,'patch',`/disputes/${dispute.id}`).send({status:'RESOLVED_FOR_BUYER',note:'Must not fake a financial settlement.',expectedUpdatedAt:new Date(dispute.updatedAt).toISOString()}).expect(400);
      for(const path of ['/orders','/disputes','/reports','/logistics']){const r=await call(admin,'get',path).expect(200);assert(r.body.data.length>0);}
    });
    await t.test('audit history records actor, target and reason',async()=>{
      const history=await call(admin,'get',`/activity?q=${product.id}`).expect(200);assert(history.body.data.some((a)=>a.action==='LISTING_APPROVE'));assert(history.body.data.every((a)=>a.actor?.name));assert(history.body.data.some((a)=>JSON.parse(a.details).note==='Please clarify the grade.'));
      const noOrigin=await request(app).patch(`/api/admin/users/${buyer.id}`).set('Cookie',admin.cookie).send({}).expect(403);assert.equal(noOrigin.body.error.code,'ORIGIN_NOT_ALLOWED');
    });
  } finally {
    await db.transaction(async(tx)=>{
      if(dispute)await tx.orm.public.Dispute.where({id:dispute.id}).delete();
      if(sellerOrder)await tx.orm.public.SellerOrder.where({id:sellerOrder.id}).delete();
      if(order)await tx.orm.public.Order.where({id:order.id}).delete();
      if(report)await tx.orm.public.Report.where({id:report.id}).delete();
      if(provider)await tx.orm.public.LogisticsProvider.where({id:provider.id}).delete();
      for(const id of products){await tx.orm.public.ProductMedia.where({productId:id}).deleteAll();await tx.orm.public.Product.where({id}).delete();}
      if(entry)await tx.orm.public.CatalogueProduct.where({id:entry.id}).delete();
      if(sub)await tx.orm.public.Subcategory.where({id:sub.id}).delete();
      if(category)await tx.orm.public.Category.where({id:category.id}).delete();
      if(emptyCategory)await tx.orm.public.Category.where({id:emptyCategory.id}).delete();
      for(const id of users){const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.ListingQuotaEvent.where({profileId:p.id}).deleteAll();await tx.orm.public.AuditLog.where({actorId:id}).deleteAll();await tx.orm.public.SellerProfile.where({sellerId:id}).deleteAll();await tx.orm.public.RefreshToken.where({userId:id}).deleteAll();await tx.orm.public.UserRole.where({userId:id}).deleteAll();await tx.orm.public.User.where({id}).delete();}
    });await db.close();
  }
});
