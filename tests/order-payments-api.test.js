import {cleanupPaymentFixtures} from './payment-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {createApp} from '../src/app.js';
import {db} from '../src/prisma/db.js';
import {simulationEnabled,paymentEnvironment} from '../src/lib/order-payments.js';
import {releaseOrder,expireUnpaidOrders} from '../src/lib/commerce.js';
const origin=(process.env.FRONTEND_ORIGINS||'http://localhost:5173').split(',')[0].trim();
test('payment simulator cannot be enabled in production or through an unknown mode',()=>{
 const oldMode=process.env.PAYMENT_MODE,oldEnv=process.env.NODE_ENV;
 try{process.env.PAYMENT_MODE='simulation';process.env.NODE_ENV='production';assert.equal(simulationEnabled(),false);assert.equal(paymentEnvironment(),'UNCONFIGURED');process.env.NODE_ENV='test';assert.equal(simulationEnabled(),true);process.env.PAYMENT_MODE='live';assert.equal(simulationEnabled(),false);}finally{if(oldMode===undefined)delete process.env.PAYMENT_MODE;else process.env.PAYMENT_MODE=oldMode;if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;}
});
test('simulated order payments are private, idempotent and respect stock reservation expiry',async t=>{
 const users=[],orders=[],oldMode=process.env.PAYMENT_MODE,oldEnv=process.env.NODE_ENV;
 process.env.PAYMENT_MODE='simulation';process.env.NODE_ENV='test';
 const app=createApp(),call=(user,method,path)=>request(app)[method]('/api'+path).set('Origin',origin).set('Cookie',user.cookie);
 let product,profile;
 async function account(role='BUYER'){const user=await db.orm.public.User.create({name:'Synthetic payment tester',email:`payment-${randomUUID()}@example.invalid`,emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash'});users.push(user.id);await db.orm.public.UserRole.create({userId:user.id,role});const token=randomBytes(32).toString('hex');await db.orm.public.RefreshToken.create({userId:user.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)});return {...user,cookie:'nostra_session='+token};}
 let buyer,seller,other,admin;
 async function order({environment='SIMULATION',expired=false}={}){
  const expiresAt=new Date(Date.now()+(expired?-60000:900000));
  const row=await db.orm.public.Order.create({buyerId:buyer.id,idempotencyKey:randomUUID(),paymentEnvironment:environment,currency:'NGN',subtotal:'100',total:'100',reservationExpiresAt:expiresAt,shippingName:'Synthetic buyer',shippingPhone:'+2348000000000',shippingAddress1:'Synthetic test address',shippingCity:'Lagos',shippingRegion:'Lagos',shippingCountry:'NG'});orders.push(row.id);
  const sub=await db.orm.public.SellerOrder.create({orderId:row.id,sellerId:seller.id,sellerNameSnapshot:'Synthetic payment farm',currency:'NGN',subtotal:'100',total:'100'});
  const line=await db.orm.public.OrderItem.create({sellerOrderId:sub.id,sellerOrderCurrency:'NGN',productId:product.id,productSellerId:seller.id,productCurrency:'NGN',sellerId:seller.id,quantity:'1',unit:'KG',unitPrice:'100',lineTotal:'100',currency:'NGN',productTitle:'Synthetic payment crop'});
  await db.orm.public.InventoryReservation.create({orderItemId:line.id,quantity:'1',expiresAt});
  const p=await db.orm.public.Product.where({id:product.id}).first();await db.orm.public.Product.where({id:product.id}).update({reservedQuantity:String(Number(p.reservedQuantity)+1)});
  return row;
 }
 const start=(who,row,key=randomUUID())=>call(who,'post',`/payments/orders/${row.id}`).send({idempotencyKey:key});
 const outcome=(who,attempt,status)=>call(who,'post',`/payments/attempts/${attempt.id}/simulate`).send({outcome:status});
 try{
  buyer=await account();seller=await account('SELLER');other=await account();admin=await account('ADMIN');
  profile=await db.orm.public.SellerProfile.create({sellerId:seller.id,slug:'payment-'+randomUUID(),kind:'INDIVIDUAL',displayName:'Synthetic payment farm',description:'Temporary payment test.',country:'NG',state:'Lagos',lga:'Ikeja',verificationStatus:'VERIFIED',dashboardEnabled:true});
  const entry=await db.orm.public.CatalogueProduct.where({slug:'food-crops-cereals-maize'}).first();
  product=await db.orm.public.Product.create({sellerId:seller.id,catalogueProductId:entry.id,subcategoryId:entry.subcategoryId,title:'Synthetic payment crop',slug:'payment-'+randomUUID(),description:'Temporary payment test listing.',price:'100',currency:'NGN',unit:'KG',stockQuantity:'50',reservedQuantity:'0',minOrderQuantity:'1',images:[],originCountry:'NG',status:'ACTIVE',reviewStatus:'APPROVED',mediaReady:true});
  await t.test('checkout stamps new orders as simulations and returns payment metadata',async()=>{
   await db.orm.public.SellerDeliveryOption.create({profileId:profile.id,name:'Test delivery',country:'NG',currency:'NGN',fee:'0',estimatedDaysMin:1,estimatedDaysMax:2});
   await call(buyer,'post','/cart/items').send({productId:product.id,quantity:'1'}).expect(200);
   const quote=(await call(buyer,'post','/checkout/quote').send({destination:{country:'NG',region:'Lagos',city:'Lagos'}}).expect(201)).body.data;
   const created=(await call(buyer,'post','/checkout/orders').send({idempotencyKey:randomUUID(),quoteId:quote.id,shipping:{shippingName:'Synthetic buyer',shippingPhone:'+2348000000000',shippingAddress1:'Synthetic address',shippingCity:'Lagos',shippingRegion:'Lagos',shippingCountry:'NG'},deliverySelections:quote.delivery.groups.map(g=>({sellerId:g.sellerId,optionId:g.options[0].optionId}))}).expect(201)).body.data;orders.push(created.id);assert.equal(created.paymentEnvironment,'SIMULATION');assert.equal(created.paymentStatus,'UNPAID');
  });
  await t.test('sessions, ownership, origin and trusted amounts protect payments',async()=>{
   const row=await order();await request(app).get('/api/payments/orders/'+row.id).expect(401);
   await start(other,row).expect(404);await start(seller,row).expect(404);
   await request(app).post('/api/payments/orders/'+row.id).set('Cookie',buyer.cookie).send({idempotencyKey:randomUUID()}).expect(403);
   await call(buyer,'post','/payments/orders/'+row.id).send({idempotencyKey:randomUUID(),amount:'0.01'}).expect(400);
   const a=(await start(buyer,row).expect(201)).body.data;assert.equal(a.amount,'100.00');assert(a.reference.startsWith('TEST-'));
   await outcome(other,a,'SUCCEEDED').expect(404);await call(other,'get','/payments/orders/'+row.id).expect(404);
   await call(buyer,'get','/admin/order-payments').expect(403);await call(admin,'get','/admin/order-payments').expect(200);
   await outcome(buyer,a,'CANCELLED').expect(200);
  });
  await t.test('failed and pending payments leave stock reserved and can be retried',async()=>{
   const row=await order(),key=randomUUID();const a=(await start(buyer,row,key).expect(201)).body.data;
   assert.equal((await start(buyer,row,key).expect(201)).body.data.id,a.id);
   assert.equal((await start(buyer,row).expect(201)).body.data.id,a.id);
   await outcome(buyer,a,'PENDING').expect(200);await outcome(buyer,a,'FAILED').expect(200);await outcome(buyer,a,'FAILED').expect(200);
   assert.equal((await db.orm.public.Order.where({id:row.id}).first()).paymentStatus,'UNPAID');
   const next=(await start(buyer,row).expect(201)).body.data;assert.notEqual(next.id,a.id);
   await outcome(buyer,a,'SUCCEEDED').expect(409);await outcome(buyer,next,'CANCELLED').expect(200);
  });
  await t.test('concurrent success confirms once, preserves stock for processing and creates no money',async()=>{
   const row=await order();const both=await Promise.all([start(buyer,row),start(buyer,row)]);both.forEach(r=>assert.equal(r.status,201));assert.equal(both[0].body.data.id,both[1].body.data.id);
   const a=both[0].body.data,results=await Promise.all([outcome(buyer,a,'SUCCEEDED'),outcome(buyer,a,'SUCCEEDED')]);results.forEach(r=>assert.equal(r.status,200));
   const paid=await db.orm.public.Order.where({id:row.id}).first();assert.equal(paid.paymentStatus,'PAID');assert.equal(paid.status,'PENDING');
   const audits=await db.orm.public.AuditLog.where({actorId:buyer.id,entityId:row.id,action:'TEST_PAYMENT_SUCCEEDED'}).all();assert.equal(audits.length,1);
   const lines=await db.orm.public.OrderItem.where(i=>i.sellerOrder.some(s=>s.orderId.eq(row.id))).include('reservation').all();assert.equal(lines[0].reservation.status,'ACTIVE');
   assert.equal((await db.orm.public.LedgerTransaction.where({orderId:row.id}).all()).length,0);
   const subs=await db.orm.public.SellerOrder.where({orderId:row.id}).all();assert.equal((await db.orm.public.Escrow.where({sellerOrderId:subs[0].id}).all()).length,0);
   await assert.rejects(()=>releaseOrder(db,row.id,{buyerId:buyer.id,reason:'Cannot cancel a paid test.'}));
   await expireUnpaidOrders(db,{buyerId:buyer.id,now:new Date(Date.now()+3600000)});assert.equal((await db.orm.public.Order.where({id:row.id}).first()).status,'PENDING');
   const notifications=await db.orm.public.Notification.where({orderId:row.id,type:'ORDER_STATUS'}).all();assert.equal(notifications.length,1);assert(notifications[0].title.startsWith('Test'));
  });
  await t.test('expired, cancelled, legacy and invalid-reservation orders cannot become paid',async()=>{
   await start(buyer,await order({environment:'UNCONFIGURED'})).expect(409);
   await start(buyer,await order({expired:true})).expect(409);
   const row=await order(),a=(await start(buyer,row).expect(201)).body.data;
   await releaseOrder(db,row.id,{buyerId:buyer.id,reason:'Synthetic cancellation.'});const late=await outcome(buyer,a,'SUCCEEDED').expect(200);assert.equal(late.body.data.attempt.status,'EXPIRED');assert.equal(late.body.data.orderStatus,'UNPAID');
   const exp=await order(),b=(await start(buyer,exp).expect(201)).body.data;await db.orm.public.Order.where({id:exp.id}).update({reservationExpiresAt:new Date(Date.now()-1000)});
   assert.equal((await outcome(buyer,b,'SUCCEEDED').expect(200)).body.data.attempt.status,'EXPIRED');
  });
  await t.test('production disables simulation even for existing test attempts',async()=>{
   process.env.NODE_ENV='production';assert.equal((await call(buyer,'get','/payments/config').expect(200)).body.data.mode,'UNAVAILABLE');await start(buyer,{id:orders[0]}).expect(503);process.env.NODE_ENV='test';
  });
 }finally{
  await cleanupPaymentFixtures(db,users);
  await db.close();if(oldMode===undefined)delete process.env.PAYMENT_MODE;else process.env.PAYMENT_MODE=oldMode;if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;
 }
});
