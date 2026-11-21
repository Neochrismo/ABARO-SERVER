import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {db} from '../src/prisma/db.js';
import {cents,scaled,decimal,lineAmount,expireUnpaidOrders} from '../src/lib/commerce.js';

test('checkout arithmetic preserves decimal quantities and rounds currency once per line',()=>{
 assert.equal(scaled('1.001'),1001n);assert.equal(decimal(1001n),'1.001');assert.equal(cents('1500.25'),150025n);
 assert.equal(lineAmount('1.50','0.333'),50n);assert.equal(lineAmount('100.25','1.001'),10035n);
 assert.throws(()=>lineAmount('0.01','0.001'));assert.throws(()=>scaled('1e3'));
});
test('seller-specific cart, safe checkout and order lifecycle',async(t)=>{
 const users=[],products=[],orderIds=[];const app=createApp({logger:{error:error=>console.error(error.message)}});
 const origin=(process.env.FRONTEND_ORIGINS||'http://localhost:5173').split(',')[0];
 async function account(seller=false){const row=await db.orm.public.User.create({name:'Temporary commerce fixture',email:`commerce-${randomUUID()}@example.invalid`,emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash'});users.push(row.id);await db.orm.public.UserRole.create({userId:row.id,role:'BUYER'});if(seller){await db.orm.public.UserRole.create({userId:row.id,role:'SELLER'});await db.orm.public.SellerProfile.create({sellerId:row.id,kind:'INDIVIDUAL',displayName:`Commerce farm ${row.id.slice(0,6)}`,slug:`commerce-${row.id}`,description:'Synthetic commerce test seller.',country:'NG',state:'Lagos',lga:'Ikeja',verificationStatus:'VERIFIED',dashboardEnabled:true});}const token=randomBytes(32).toString('hex');await db.orm.public.RefreshToken.create({userId:row.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)});return {...row,cookie:`nostra_session=${token}`};}
 const call=(user,method,path)=>request(app)[method](`/api${path}`).set('Origin',origin).set('Cookie',user.cookie);
 const shipping={shippingName:'Synthetic recipient',shippingPhone:'+2348000000000',shippingAddress1:'Temporary test address',shippingCity:'Lagos',shippingRegion:'Lagos',shippingCountry:'NG'};
 let buyer,other,seller,seller2,catalogue,p1,p2;
 async function quote(user){return (await call(user,'post','/checkout/quote').send({destination:{country:shipping.shippingCountry,region:shipping.shippingRegion,city:shipping.shippingCity}}).expect(201)).body.data;}
 async function place(user,q,key=randomUUID(),extra={}){const res=await call(user,'post','/checkout/orders').send({idempotencyKey:key,quoteId:q.id,shipping,deliverySelections:q.delivery.groups.map(g=>({sellerId:g.sellerId,optionId:g.options[0].optionId})),...extra});if(res.status===201&&!orderIds.includes(res.body.data.id))orderIds.push(res.body.data.id);return res;}
 async function item(owner,{stock='10',currency='NGN',price='100.25'}={}){const product=await db.orm.public.Product.create({sellerId:owner.id,catalogueProductId:catalogue.id,subcategoryId:catalogue.subcategoryId,title:'Synthetic maize offer',slug:`commerce-${randomUUID()}`,description:'Synthetic listing for checkout tests.',grade:'Grade A',price,currency,unit:'OTHER',unitLabel:'carton',stockQuantity:stock,reservedQuantity:'0',minOrderQuantity:'0.001',images:[],originCountry:'NG',status:'ACTIVE',reviewStatus:'APPROVED',mediaReady:true});products.push(product.id);return product;}
 try{
  buyer=await account();other=await account();seller=await account(true);seller2=await account(true);catalogue=await db.orm.public.CatalogueProduct.where({slug:'food-crops-cereals-maize'}).first();p1=await item(seller);p2=await item(seller2);for(const user of [seller,seller2]){const profile=await db.orm.public.SellerProfile.where({sellerId:user.id}).first();await db.orm.public.SellerDeliveryOption.create({profileId:profile.id,name:'Synthetic free delivery',country:'NG',currency:'NGN',fee:'0',estimatedDaysMin:1,estimatedDaysMax:3});}
  await t.test('authentication and origin protect mutations while catalogue stays public',async()=>{await request(app).get('/api/cart').expect(401);await request(app).get('/api/orders').expect(401);await request(app).get('/api/catalogue-products').expect(200);await request(app).post('/api/cart/items').set('Cookie',buyer.cookie).send({productId:p1.id,quantity:'1'}).expect(403);});
  await t.test('cart contains listing identities, validates quantity, and cannot buy own or unverified offers',async()=>{
   for(const quantity of ['0','-1','1.0001','NaN'])await call(buyer,'post','/cart/items').send({productId:p1.id,quantity}).expect(400);
   await call(seller,'post','/cart/items').send({productId:p1.id,quantity:'1'}).expect(409);
   await db.orm.public.SellerProfile.where({sellerId:seller.id}).update({verificationStatus:'PENDING'});await call(buyer,'post','/cart/items').send({productId:p1.id,quantity:'1'}).expect(409);await db.orm.public.SellerProfile.where({sellerId:seller.id}).update({verificationStatus:'VERIFIED',dashboardEnabled:true});
   const cart=(await call(buyer,'post','/cart/items').send({productId:p1.id,quantity:'1.001'}).expect(200)).body.data;assert.equal(cart.items[0].productId,p1.id);assert.equal(cart.items[0].lineTotal,'100.35');assert.equal(cart.items[0].unitLabel,'carton');
   assert.equal((await call(other,'get','/cart').expect(200)).body.data.items.length,0);
   await call(other,'delete',`/cart/items/${p1.id}`).expect(200);assert.equal((await call(buyer,'get','/cart').expect(200)).body.data.items.length,1);
   const usd=await item(seller2,{currency:'USD'});await call(buyer,'post','/cart/items').send({productId:usd.id,quantity:'1'}).expect(409);
   await call(buyer,'put','/cart/items').send({productId:p1.id,quantity:'20'}).expect(409);
  });
  await t.test('changed prices, expired quotes and foreign quotes never silently place orders',async()=>{
   const q=await quote(buyer);await db.orm.public.Product.where({id:p1.id}).update({price:'101.25'});assert.equal((await place(buyer,q)).status,409);
   const foreign=await quote(buyer);assert.equal((await place(other,foreign)).status,404);
   await db.orm.public.CheckoutQuote.where({id:foreign.id}).update({expiresAt:new Date(Date.now()-1000)});assert.equal((await place(buyer,foreign)).status,409);
   await db.orm.public.Product.where({id:p1.id}).update({price:'100.25'});
  });
  let order;
  await t.test('checkout groups sellers, stores snapshots, reserves stock and retries only once',async()=>{
   await call(buyer,'post','/cart/items').send({productId:p2.id,quantity:'2'}).expect(200);const q=await quote(buyer),key=randomUUID();
   const duplicates=await Promise.all([place(buyer,q,key),place(buyer,q,key)]);assert(duplicates.every(r=>r.status===201),JSON.stringify(duplicates.map(r=>r.body)));assert.equal(duplicates[0].body.data.id,duplicates[1].body.data.id);
   const placed=duplicates[0];assert.equal(placed.status,201,JSON.stringify(placed.body));order=placed.body.data;assert.equal(order.paymentStatus,'UNPAID');assert.equal(order.status,'PENDING');assert.equal(order.sellerOrders.length,2);assert.equal(String(order.subtotal),'300.85');
   const repeat=await place(buyer,q,key);assert.equal(repeat.status,201);assert.equal(repeat.body.data.id,order.id);
   assert.equal((await place(buyer,q,key,{shipping:{...shipping,shippingCity:'Another city'}})).status,409);
   assert.equal((await call(buyer,'get','/cart').expect(200)).body.data.items.length,0);
   assert.equal(String((await db.orm.public.Product.where({id:p1.id}).first()).reservedQuantity),'1.001');
   await db.orm.public.Product.where({id:p1.id}).update({title:'Changed later',price:'200',grade:'Different grade'});
   const saved=(await call(buyer,'get',`/orders/${order.id}`).expect(200)).body.data;const line=saved.sellerOrders.flatMap(s=>s.items).find(i=>i.productId===p1.id);assert.equal(line.productTitle,'Synthetic maize offer');assert.equal(line.gradeSnapshot,'Grade A');assert.equal(line.unitLabel,'carton');assert.equal(String(line.unitPrice),'100.25');
  });
  await t.test('buyers and sellers can only see their own records; unpaid orders cannot dispatch',async()=>{
   await call(other,'get',`/orders/${order.id}`).expect(404);await call(seller,'get',`/orders/${order.id}`).expect(404);
   const owned=(await call(seller,'get','/seller-orders').expect(200)).body.data;assert.equal(owned.length,1);assert(owned[0].items.every(i=>i.productId===p1.id));assert(!JSON.stringify(owned).includes(p2.id));
   await call(seller2,'patch',`/seller-orders/${owned[0].id}`).send({status:'PROCESSING',expectedUpdatedAt:owned[0].updatedAt,note:'Must reject other seller.'}).expect(404);
   await call(seller,'patch',`/seller-orders/${owned[0].id}`).send({status:'PROCESSING',expectedUpdatedAt:owned[0].updatedAt,note:'Cannot process unpaid.'}).expect(409);
   await call(other,'post',`/orders/${order.id}/cancel`).send({reason:'Not my order.'}).expect(404);
  });
  await t.test('cancellation releases every reservation exactly once',async()=>{
   await call(buyer,'post',`/orders/${order.id}/cancel`).send({reason:'Cancel synthetic checkout.'}).expect(200);await call(buyer,'post',`/orders/${order.id}/cancel`).send({reason:'Retry cancellation.'}).expect(200);
   for(const p of [p1,p2])assert.equal(scaled((await db.orm.public.Product.where({id:p.id}).first()).reservedQuantity),0n);
  });
  await t.test('parallel buyers competing for the last stock cannot oversell',async()=>{
   const scarce=await item(seller,{stock:'1'});
   for(const user of [buyer,other])await call(user,'post','/cart/items').send({productId:scarce.id,quantity:'1'}).expect(200);
   const a=await quote(buyer),b=await quote(other);const responses=await Promise.all([place(buyer,a),place(other,b)]);assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
   assert.equal(scaled((await db.orm.public.Product.where({id:scarce.id}).first()).reservedQuantity),1000n);
   const winner=responses.find(r=>r.status===201).body.data;await db.orm.public.Order.where({id:winner.id}).update({reservationExpiresAt:new Date(Date.now()-1000)});await expireUnpaidOrders(db,{buyerId:(await db.orm.public.Order.where({id:winner.id}).first()).buyerId});
   assert.equal((await db.orm.public.Order.where({id:winner.id}).first()).status,'CANCELLED');assert.equal(scaled((await db.orm.public.Product.where({id:scarce.id}).first()).reservedQuantity),0n);
   await call(buyer,'delete','/cart').expect(200);await call(other,'delete','/cart').expect(200);
  });
  await t.test('confirmed paid fixture follows fulfilment steps and commits inventory once',async()=>{
   await call(buyer,'post','/cart/items').send({productId:p2.id,quantity:'1'}).expect(200);const q=await quote(buyer),result=await place(buyer,q);assert.equal(result.status,201);const paid=result.body.data;
   // Only the test fixture marks payment. No application endpoint can mark an order paid.
   await db.orm.public.Order.where({id:paid.id}).update({paymentStatus:'PAID',status:'PAID'});
   let sub=(await call(seller2,'get','/seller-orders').expect(200)).body.data.find(s=>s.orderId===paid.id);
   await call(seller2,'patch',`/seller-orders/${sub.id}`).send({status:'SHIPPED',expectedUpdatedAt:sub.updatedAt,note:'Cannot skip processing.',trackingReference:'QA-TRACK'}).expect(409);
   for(const status of ['PROCESSING','SHIPPED','DELIVERED']){await call(seller2,'patch',`/seller-orders/${sub.id}`).send({status,expectedUpdatedAt:sub.updatedAt,note:'Synthetic fulfilment check.',...(status==='SHIPPED'?{trackingReference:'QA-TRACK'}:{})}).expect(200);sub=(await call(seller2,'get','/seller-orders').expect(200)).body.data.find(s=>s.id===sub.id);}
   assert.equal((await db.orm.public.Order.where({id:paid.id}).first()).status,'DELIVERED');assert.equal(scaled((await db.orm.public.Product.where({id:p2.id}).first()).stockQuantity),9000n);assert.equal(scaled((await db.orm.public.Product.where({id:p2.id}).first()).reservedQuantity),0n);
   await call(buyer,'post',`/orders/${paid.id}/cancel`).send({reason:'Paid cancellation must not fake a refund.'}).expect(409);
  });
 }finally{
  await db.transaction(async tx=>{
   for(const id of users){const orders=await tx.orm.public.Order.where({buyerId:id}).select('id').all();for(const order of orders){const subs=await tx.orm.public.SellerOrder.where({orderId:order.id}).select('id').all();for(const sub of subs){const lines=await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).select('id').all();for(const line of lines)await tx.orm.public.InventoryReservation.where({orderItemId:line.id}).deleteAll();await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).deleteAll();await tx.orm.public.AuditLog.where({entityId:sub.id}).deleteAll();}await tx.orm.public.SellerOrder.where({orderId:order.id}).deleteAll();await tx.orm.public.AuditLog.where({entityId:order.id}).deleteAll();await tx.orm.public.Order.where({id:order.id}).delete();}}
   for(const id of users){const cart=await tx.orm.public.Cart.where({userId:id}).first();if(cart){await tx.orm.public.CartItem.where({cartId:cart.id}).deleteAll();await tx.orm.public.Cart.where({id:cart.id}).delete();}await tx.orm.public.CheckoutQuote.where({buyerId:id}).deleteAll();}
   for(const id of products)await tx.orm.public.Product.where({id}).delete();
   for(const id of users){await tx.orm.public.AuditLog.where({actorId:id}).deleteAll();const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const profile of profiles)await tx.orm.public.SellerDeliveryOption.where({profileId:profile.id}).deleteAll();await tx.orm.public.SellerProfile.where({sellerId:id}).deleteAll();await tx.orm.public.RefreshToken.where({userId:id}).deleteAll();await tx.orm.public.UserRole.where({userId:id}).deleteAll();await tx.orm.public.User.where({id}).delete();}
  });await db.close();
 }
});
