export async function cleanupPaymentFixtures(db,ids){
 await db.transaction(async tx=>{
  for(const id of ids){
   const user=await tx.orm.public.User.where({id}).first();
   if(!user||user.name!=='Synthetic payment tester'||!/^payment-[a-f0-9-]{36}@example\.invalid$/.test(user.email))throw Error('Unexpected payment fixture account');
  }
  for(const id of ids){
   // Product chats are not order children, so remove fixture conversations explicitly.
   await tx.orm.public.Conversation.where({buyerId:id}).deleteAll();
   await tx.orm.public.Conversation.where({sellerId:id}).deleteAll();
   const orders=await tx.orm.public.Order.where({buyerId:id}).select('id').all();
   for(const order of orders){
    const subs=await tx.orm.public.SellerOrder.where({orderId:order.id}).select('id').all();
    for(const sub of subs){const lines=await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).select('id').all();for(const line of lines)await tx.orm.public.InventoryReservation.where({orderItemId:line.id}).deleteAll();await tx.orm.public.OrderItem.where({sellerOrderId:sub.id}).deleteAll();await tx.orm.public.DeliveryPlan.where({sellerOrderId:sub.id}).deleteAll();}
    await tx.orm.public.SellerOrder.where({orderId:order.id}).deleteAll();await tx.orm.public.AuditLog.where({entityId:order.id}).deleteAll();await tx.orm.public.Order.where({id:order.id}).delete();
   }
   const cart=await tx.orm.public.Cart.where({userId:id}).first();if(cart){await tx.orm.public.CartItem.where({cartId:cart.id}).deleteAll();await tx.orm.public.Cart.where({id:cart.id}).delete();}
   await tx.orm.public.CheckoutQuote.where({buyerId:id}).deleteAll();
  }
  for(const id of ids){
   await tx.orm.public.Product.where({sellerId:id}).deleteAll();
   const profiles=await tx.orm.public.SellerProfile.where({sellerId:id}).select('id').all();for(const profile of profiles)await tx.orm.public.SellerDeliveryOption.where({profileId:profile.id}).deleteAll();
   await tx.orm.public.SellerProfile.where({sellerId:id}).deleteAll();await tx.orm.public.AuditLog.where({actorId:id}).deleteAll();await tx.orm.public.User.where({id}).delete();
  }
 });
}
