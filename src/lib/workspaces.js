import {ShopError} from './shop-settings.js';
export async function requireSellerDashboard(db,userId,{lock=false}={}){
 let query=db.orm.public.SellerProfile.where({sellerId:userId});if(lock)query=query.forNoKeyUpdate();const profile=await query.first();
 if(!profile||profile.deletedAt||profile.verificationStatus!=='VERIFIED'||!profile.dashboardEnabled)throw new ShopError('SELLER_DASHBOARD_INACTIVE','Your seller dashboard needs administrator approval and activation. Complete seller verification in Profile Settings.',403);
 return profile;
}
export async function requireLogisticsDashboard(db,userId,{lock=false}={}){
 let query=db.orm.public.LogisticsProvider.where({userId});if(lock)query=query.forNoKeyUpdate();const provider=await query.first();
 if(!provider||provider.verificationStatus!=='VERIFIED'||!provider.dashboardEnabled)throw new ShopError('LOGISTICS_DASHBOARD_INACTIVE','Your logistics dashboard needs administrator approval and activation. Check your application status.',403);
 return provider;
}
