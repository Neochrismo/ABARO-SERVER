import {notifyOrderStatus} from './notifications.js';
import { audit } from './admin.js';
import { createHash } from 'node:crypto';
import { ShopError } from './shop-settings.js';
export function scaled(value, places = 3) {
  const text=String(value); if(!new RegExp(`^[0-9]{1,10}(?:\\.[0-9]{1,${places}})?$`).test(text)) throw new ShopError('INVALID_AMOUNT','Invalid decimal amount.',400);
  const [whole,fraction='']=text.split('.');return BigInt(whole)*10n**BigInt(places)+BigInt(fraction.padEnd(places,'0'));
}
export function decimal(value, places = 3) { const factor=10n**BigInt(places);return `${value/factor}.${String(value%factor).padStart(places,'0')}`; }
export const cents=(value)=>scaled(value,2);
export function lineAmount(price,quantity) { const amount=(cents(price)*scaled(quantity)+500n)/1000n;if(amount<=0n)throw new ShopError('LINE_TOO_SMALL','Increase the quantity: the line value must be at least 0.01.',400);return amount; }
export const digest=(value)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const productFields=['deliveryMode','id','sellerId','title','slug','description','grade','sku','price','currency','unit','unitLabel','stockQuantity','reservedQuantity','minOrderQuantity','status','reviewStatus','mediaReady','expiryDate','originCountry','originState','originLga'];
export const sellerInclude=(s)=>s.select('id','isActive').include('sellerProfile',(p)=>p.select('id','displayName','verificationStatus','dashboardEnabled','deletedAt'));
export function unavailable(product,buyerId,quantity) {
  if(!product||product.status!=='ACTIVE'||product.reviewStatus!=='APPROVED'||!product.mediaReady||!product.seller?.isActive||!product.seller.sellerProfile||product.seller.sellerProfile.deletedAt||product.seller.sellerProfile.verificationStatus!=='VERIFIED'||!product.seller.sellerProfile.dashboardEnabled)return 'This listing is no longer available.';
  if(product.sellerId===buyerId)return 'You cannot buy your own listing.';
  if(product.expiryDate && new Date(product.expiryDate)<=new Date())return 'This product has expired.';
  if(scaled(quantity)<scaled(product.minOrderQuantity))return `Minimum order is ${product.minOrderQuantity} ${product.unitLabel||product.unit.toLowerCase()}.`;
  if(scaled(quantity)>scaled(product.stockQuantity)-scaled(product.reservedQuantity))return 'The requested quantity exceeds available stock.';
  return null;
}
export async function cartView(db,buyerId) {
  const cart=await db.orm.public.Cart.where({userId:buyerId}).include('items',(i)=>i.orderBy((i)=>i.productId.asc()).include('product',(p)=>p.select(...productFields).include('seller',sellerInclude).include('catalogueProduct',(c)=>c.select('slug')).include('media',(m)=>m.where({status:'READY',captureSource:'CAMERA',mediaType:'IMAGE'}).select('id').orderBy((m)=>m.createdAt.asc()).limit(1)))).first();
  const items=(cart?.items||[]).map(item=>{
    const p=item.product,reason=unavailable(p,buyerId,item.quantity);
    let amount=null;try{amount=decimal(lineAmount(p.price,item.quantity),2);}catch{/* The cart explains invalid lines before checkout. */}
    return {deliveryMode:p.deliveryMode,id:item.id,productId:p.id,title:p.title,catalogueSlug:p.catalogueProduct?.slug,sellerId:p.sellerId,sellerName:p.seller.sellerProfile?.displayName||'Seller',quantity:String(item.quantity),price:String(p.price),currency:p.currency,unit:p.unit,unitLabel:p.unitLabel,grade:p.grade,availableQuantity:decimal(scaled(p.stockQuantity)-scaled(p.reservedQuantity)),minOrderQuantity:String(p.minOrderQuantity),image:p.media[0]?`/api/media/${p.media[0].id}`:null,lineTotal:amount,unavailableReason:reason||(!amount?'Increase the quantity: the line value must be at least 0.01.':null)};
  });
  const currencies=[...new Set(items.map(i=>i.currency))];
  return {id:cart?.id||null,items,currency:currencies.length===1?currencies[0]:null,subtotal:currencies.length===1?decimal(items.reduce((sum,item)=>sum+(item.lineTotal?cents(item.lineTotal):0n),0n),2):null,canCheckout:items.length>0&&currencies.length===1&&items.every(i=>!i.unavailableReason)};
}
export function quoteItems(cart) { return cart.items.map(i=>({deliveryMode:i.deliveryMode||'FLEXIBLE',productId:i.productId,quantity:decimal(scaled(i.quantity)),unitPrice:decimal(cents(i.price),2),currency:i.currency,unit:i.unit,unitLabel:i.unitLabel,grade:i.grade,title:i.title,sellerId:i.sellerId,sellerName:i.sellerName,lineTotal:i.lineTotal})); }
export async function releaseOrder(db,id,{buyerId,sellerId,reason='Cancelled',expired=false,now=new Date()}={}) {
  return db.transaction(async tx=>{
    const order=await tx.orm.public.Order.where({id}).forNoKeyUpdate().first();
    if(!order|| (buyerId&&order.buyerId!==buyerId))throw new ShopError('NOT_FOUND','Order not found.',404);
    const sellerOrders=await tx.orm.public.SellerOrder.where({orderId:id}).orderBy((s)=>s.id.asc()).all();
    if(sellerId&&!sellerOrders.some(s=>s.sellerId===sellerId))throw new ShopError('NOT_FOUND','Order not found.',404);
    if(order.status==='CANCELLED')return order;
    if(expired&&(!order.reservationExpiresAt||order.reservationExpiresAt>now))return order;
    if(order.paymentStatus!=='UNPAID'||order.status!=='PENDING') {if(expired)return order;throw new ShopError('ORDER_LOCKED','Only unpaid pending orders can be cancelled here.',409);}
    const lines=await tx.orm.public.OrderItem.where((i)=>i.sellerOrder.some((s)=>s.orderId.eq(id))).orderBy((i)=>i.productId.asc()).include('reservation').all();
    for(const line of lines){
      if(line.reservation?.status!=='ACTIVE')continue;
      const product=await tx.orm.public.Product.where({id:line.productId}).forNoKeyUpdate().first();
      if(scaled(product.reservedQuantity)<scaled(line.reservation.quantity))throw new ShopError('RESERVATION_MISMATCH','Stock reservation needs administrator review.',409);
      await tx.orm.public.Product.where({id:product.id}).update({reservedQuantity:decimal(scaled(product.reservedQuantity)-scaled(line.reservation.quantity))});
      await tx.orm.public.InventoryReservation.where({id:line.reservation.id}).update({status:expired?'EXPIRED':'RELEASED'});
    }
    await tx.orm.public.SellerOrder.where({orderId:id}).updateAll({status:'CANCELLED',fulfilmentNote:reason});
    await tx.orm.public.OrderPaymentAttempt.where({orderId:id,status:'PENDING'}).updateAll({status:'EXPIRED',completedAt:now});
    await audit(tx,buyerId||sellerId||null,expired?'ORDER_EXPIRE':'ORDER_CANCEL','Order',id,{reason});
    const cancelled=await tx.orm.public.Order.where({id}).update({status:'CANCELLED',cancellationReason:reason});await notifyOrderStatus(tx,order,{status:'CANCELLED',actorId:buyerId||sellerId,eventKey:`cancelled:${id}`});return cancelled;
  });
}
export async function expireUnpaidOrders(db,{now=new Date(),buyerId,sellerId}={}) {
  let query=db.orm.public.Order.where({status:'PENDING',paymentStatus:'UNPAID'}).where((o)=>o.reservationExpiresAt.lte(now));
  if(buyerId)query=query.where({buyerId});
  if(sellerId)query=query.where(o=>o.sellerOrders.some(s=>s.sellerId.eq(sellerId)));
  const rows=await query.select('id').limit(50).all();
  for(const row of rows)await releaseOrder(db,row.id,{expired:true,now,reason:'Unpaid reservation expired.'});
  return rows.length;
}
export const orderFields=['paymentEnvironment','id','status','paymentStatus','currency','subtotal','shippingTotal','total','shippingName','shippingPhone','shippingAddress1','shippingAddress2','shippingLandmark','shippingCity','shippingRegion','shippingCountry','shippingPostalCode','reservationExpiresAt','cancellationReason','createdAt','updatedAt'];
export const lineFields=['id','productId','productTitle','gradeSnapshot','unit','unitLabel','unitPrice','quantity','lineTotal','currency'];
export const sellerOrderFields=['receivedAt','id','orderId','sellerId','sellerNameSnapshot','deliverySnapshot','status','currency','subtotal','shippingAmount','total','trackingReference','fulfilmentNote','updatedAt','createdAt'];
export function buyerOrderQuery(query) {return query.select(...orderFields).include('sellerOrders',(s)=>s.select(...sellerOrderFields).orderBy((s)=>s.id.asc()).include('disputes',d=>d.select('id','status','problemType','financialActionRequired','createdAt','resolvedAt').orderBy(d=>d.createdAt.desc()).limit(3)).include('deliveryPlan',p=>p.select('id','bookingStatus','bookingNote','bookingHistory','providerNameSnapshot','updatedAt')).include('items',(i)=>i.select(...lineFields).orderBy((i)=>i.createdAt.asc())));}
