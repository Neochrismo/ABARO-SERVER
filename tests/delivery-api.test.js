import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID,randomBytes,createHash}from'node:crypto';import request from'supertest';import{db}from'../src/prisma/db.js';import{createApp}from'../src/app.js';import{matchesDestination,normalizedDestination}from'../src/lib/delivery.js';
test('delivery coverage respects country, region and exact normalized city',()=>{const area={country:'NG',region:' Lagos ',city:' IKEJA '};assert(matchesDestination({country:'NG',region:'lagos',city:'ikeja'},area));assert(matchesDestination({country:'NG'},area));assert(!matchesDestination({country:'NG',region:'Ogun'},area));assert(!matchesDestination({country:'GH'},area));assert(!matchesDestination({country:'NG',region:'Lagos',city:'Ikorodu'},area));assert.deepEqual(normalizedDestination(area),{country:'NG',region:'lagos',city:'ikeja'});});
test('seller delivery options and agreed checkout delivery prices',async t=>{
 const app=createApp({logger:{error:error=>console.error(error.message)}}),users=[],products=[];const origin=(process.env.FRONTEND_ORIGINS||'http://localhost:5173').split(',')[0];
 const call=(u,method,path)=>request(app)[method](`/api${path}`).set('Origin',origin).set('Cookie',u.cookie);
 async function account(seller=false){const row=await db.orm.public.User.create({name:'Delivery fixture',email:`delivery-test-${randomUUID()}@example.invalid`,emailVerifiedAt:new Date(),passwordHash:'not-a-login-hash'});users.push(row.id);await db.orm.public.UserRole.create({userId:row.id,role:'BUYER'});if(seller){await db.orm.public.UserRole.create({userId:row.id,role:'SELLER'});await db.orm.public.SellerProfile.create({sellerId:row.id,kind:'INDIVIDUAL',displayName:'Delivery test farm',slug:`delivery-test-${row.id}`,description:'Synthetic delivery pricing test.',country:'NG',state:'Lagos',lga:'Ikeja',verificationStatus:'VERIFIED',dashboardEnabled:true});}const token=randomBytes(32).toString('hex');await db.orm.public.RefreshToken.create({userId:row.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)});return {...row,cookie:`nostra_session=${token}`};}
 const destination={country:'NG',region:'Lagos',city:'Ikeja'},shipping={shippingName:'Synthetic delivery recipient',shippingPhone:'+2348000000000',shippingAddress1:'12 Synthetic Test Road',shippingCity:'Ikeja',shippingRegion:'Lagos',shippingCountry:'NG'};
 const body={name:'Standard delivery',country:'NG',region:'Lagos',city:'',currency:'NGN',fee:'500',estimatedDaysMin:2,estimatedDaysMax:4,isActive:true};
 const rate=(u,input)=>call(u,'post','/seller/delivery-options').send({...body,...input});
 const quote=(u,area=destination)=>call(u,'post','/checkout/quote').send({destination:area});
 let seller,seller2,buyer,other,standard,express,secondRate,q,order,input;
 try{
  seller=await account(true);seller2=await account(true);buyer=await account();other=await account();
  const catalogue=await db.orm.public.CatalogueProduct.where({slug:'food-crops-cereals-maize'}).first();
  for(const owner of [seller,seller,seller2]){const p=await db.orm.public.Product.create({sellerId:owner.id,catalogueProductId:catalogue.id,subcategoryId:catalogue.subcategoryId,title:'Delivery fixture crop',slug:`delivery-test-${randomUUID()}`,description:'Temporary delivery option test listing.',price:'100',currency:'NGN',unit:'KG',stockQuantity:'10',reservedQuantity:'0',minOrderQuantity:'1',images:[],originCountry:'NG',status:'ACTIVE',reviewStatus:'APPROVED',mediaReady:true});products.push(p.id);await call(buyer,'post','/cart/items').send({productId:p.id,quantity:'1'}).expect(200);}
  await t.test('seller endpoints enforce ownership, origin and valid price/coverage/day fields',async()=>{
   await request(app).get('/api/seller/delivery-options').expect(401);await call(buyer,'get','/seller/delivery-options').expect(403);await rate(buyer,{}).expect(403);
   await request(app).post('/api/seller/delivery-options').set('Cookie',seller.cookie).send(body).expect(403);
   for(const invalid of [{fee:'-1'},{fee:'1.123'},{estimatedDaysMin:0},{estimatedDaysMax:1},{city:'Ikeja',region:''},{currency:'BAD1'},{profileId:randomUUID()}])await rate(seller,invalid).expect(400);
   standard=(await rate(seller,{}).expect(201)).body.data;
   const ownList=await call(seller,'get','/seller/delivery-options').expect(200);assert(ownList.body.data.some(option=>option.id===standard.id));
   const otherList=await call(seller2,'get','/seller/delivery-options').expect(200);assert(!otherList.body.data.some(option=>option.id===standard.id));
   await call(seller2,'patch',`/seller/delivery-options/${standard.id}`).send({...body,expectedUpdatedAt:standard.updatedAt}).expect(409);
   await call(seller,'patch',`/seller/delivery-options/${standard.id}`).send({...body,expectedUpdatedAt:'2000-01-01T00:00:00.000Z'}).expect(409);
  });
  await t.test('checkout offers only active services matching destination and currency',async()=>{
   express=(await rate(seller,{name:'Express',fee:'1500',estimatedDaysMin:1,estimatedDaysMax:2}).expect(201)).body.data;
   await rate(seller,{name:'Ikeja local',city:'Ikeja',fee:'400'}).expect(201);await rate(seller,{name:'Nationwide',region:'',fee:'800'}).expect(201);
   await rate(seller,{name:'Wrong city',city:'Ikorodu',fee:'1'}).expect(201);await rate(seller,{name:'Wrong currency',currency:'USD',fee:'1'}).expect(201);await rate(seller,{name:'Inactive free option',fee:'0',isActive:false}).expect(201);
   const missing=(await quote(buyer).expect(201)).body.data;assert.equal(missing.available,true);assert(missing.id);assert(missing.delivery.groups.some(g=>g.options.length===1&&g.options[0].optionId==='direct'));
   secondRate=(await rate(seller2,{fee:'1000'}).expect(201)).body.data;
   q=(await quote(buyer).expect(201)).body.data;assert.equal(q.available,true);const names=q.delivery.groups.find(g=>g.sellerId===seller.id).options.map(o=>o.name);assert.deepEqual(new Set(names),new Set(['Ikeja local','Standard delivery','Nationwide','Express','Arrange delivery directly with the seller']));
   const unsupported=(await quote(buyer,{country:'GH',region:'Accra',city:'Accra'}).expect(201)).body.data;assert.equal(unsupported.available,true);assert(unsupported.delivery.groups.every(g=>g.options.some(o=>o.optionId==='direct')));
  });
  const selections=()=>[{sellerId:seller.id,optionId:standard.id},{sellerId:seller2.id,optionId:secondRate.id}];
  const place=(overrides={})=>call(buyer,'post','/checkout/orders').send({idempotencyKey:randomUUID(),quoteId:q.id,shipping,deliverySelections:selections(),...overrides});
  await t.test('orders reject fee injection, wrong seller services, incomplete selections and changed destination',async()=>{
   await place({deliverySelections:[]}).expect(400);
   await place({deliverySelections:[{sellerId:seller.id,optionId:secondRate.id},{sellerId:seller2.id,optionId:standard.id}]}).expect(400);
   await place({deliverySelections:[{sellerId:seller.id,optionId:standard.id},{sellerId:seller.id,optionId:express.id}]}).expect(400);
   await place({deliverySelections:[{sellerId:seller.id,optionId:standard.id,fee:'0'},{sellerId:seller2.id,optionId:secondRate.id}]}).expect(400);
   await place({shipping:{...shipping,shippingCity:'Another city'}}).expect(409);
   await call(other,'post','/checkout/orders').send({idempotencyKey:randomUUID(),quoteId:q.id,shipping,deliverySelections:selections()}).expect(404);
  });
  await t.test('a price change or deactivated service invalidates the reviewed quote before reserving stock',async()=>{
   standard=(await call(seller,'patch',`/seller/delivery-options/${standard.id}`).send({...body,fee:'700',expectedUpdatedAt:standard.updatedAt}).expect(200)).body.data;
   await place().expect(409);
   q=(await quote(buyer).expect(201)).body.data;
   standard=(await call(seller,'patch',`/seller/delivery-options/${standard.id}`).send({...body,fee:'700',isActive:false,expectedUpdatedAt:standard.updatedAt}).expect(200)).body.data;await place().expect(409);
   standard=(await call(seller,'patch',`/seller/delivery-options/${standard.id}`).send({...body,fee:'700',isActive:true,expectedUpdatedAt:standard.updatedAt}).expect(200)).body.data;
   for(const id of products)assert.equal(Number((await db.orm.public.Product.where({id}).first()).reservedQuantity),0);
   q=(await quote(buyer).expect(201)).body.data;
  });
  await t.test('one fee per seller is saved with its service and estimate; later edits do not alter the order',async()=>{
   input={idempotencyKey:randomUUID(),quoteId:q.id,shipping,deliverySelections:selections()};order=(await call(buyer,'post','/checkout/orders').send(input).expect(201)).body.data;
   assert.equal(Number(order.subtotal),300);assert.equal(Number(order.shippingTotal),1700);assert.equal(Number(order.total),2000);
   const first=order.sellerOrders.find(s=>s.sellerId===seller.id);assert.equal(first.items.length,2);assert.equal(Number(first.shippingAmount),700);assert.equal(Number(first.total),900);
   const snapshot=JSON.parse(first.deliverySnapshot);assert.equal(snapshot.name,'Standard delivery');assert.equal(snapshot.estimatedDaysMin,2);assert.equal(snapshot.estimatedDaysMax,4);
   await call(seller,'patch',`/seller/delivery-options/${standard.id}`).send({...body,fee:'900',expectedUpdatedAt:standard.updatedAt}).expect(200);
   const retry=(await call(buyer,'post','/checkout/orders').send(input).expect(201)).body.data;assert.equal(retry.id,order.id);assert.equal(Number(retry.shippingTotal),1700);
   const viewed=(await call(buyer,'get',`/orders/${order.id}`).expect(200)).body.data;assert.equal(JSON.parse(viewed.sellerOrders.find(s=>s.sellerId===seller.id).deliverySnapshot).fee,'700.00');
   const owned=(await call(seller,'get','/seller-orders').expect(200)).body.data.find(s=>s.orderId===order.id);assert.equal(Number(owned.shippingAmount),700);assert.equal(JSON.parse(owned.deliverySnapshot).estimatedDaysMax,4);
  });
 }finally{
  await db.transaction(async tx=>{
   for(const id of users){const orders=await tx.orm.public.Order.where({buyerId:id}).select('id').all();for(const order of orders){const subs=await tx.orm.public.SellerOrder.where({orderId:order.id}).select('id').all();for(const sub of subs){const lines=await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).select('id').all();for(const line of lines)await tx.orm.public.InventoryReservation.where({orderItemId:line.id}).deleteAll();await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).deleteAll();}await tx.orm.public.SellerOrder.where({orderId:order.id}).deleteAll();await tx.orm.public.AuditLog.where({entityId:order.id}).deleteAll();await tx.orm.public.Order.where({id:order.id}).delete();}}
   for(const id of users){const cart=await tx.orm.public.Cart.where({userId:id}).first();if(cart){await tx.orm.public.CartItem.where({cartId:cart.id}).deleteAll();await tx.orm.public.Cart.where({id:cart.id}).delete();}await tx.orm.public.CheckoutQuote.where({buyerId:id}).deleteAll();}
   for(const id of products)await tx.orm.public.Product.where({id}).delete();
   for(const id of users){const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const p of profiles)await tx.orm.public.SellerDeliveryOption.where({profileId:p.id}).deleteAll();await tx.orm.public.AuditLog.where({actorId:id}).deleteAll();await tx.orm.public.SellerProfile.where({sellerId:id}).deleteAll();await tx.orm.public.RefreshToken.where({userId:id}).deleteAll();await tx.orm.public.UserRole.where({userId:id}).deleteAll();await tx.orm.public.User.where({id}).delete();}
  });await db.close();
 }
});
