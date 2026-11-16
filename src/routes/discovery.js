import {Router} from 'express';import {z} from 'zod';import {randomBytes,createHash} from 'node:crypto';import {and,or} from '@prisma/orm-postgres/orm-client';import rateLimit from 'express-rate-limit';import {requireOrigin} from '../middleware/session.js';
const slugInput=z.string().min(1).max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),cookieName='abaro_discovery',WINDOW=30*60000,RETENTION=30*86400000;
const hash=token=>createHash('sha256').update(token).digest('hex');
function cards(query){return query.select('id','slug','name','commonName','description','representativeImage','subcategoryId').include('subcategory',s=>s.select('name','slug','categoryId').include('category',c=>c.select('name','slug'))).include('listings',offers=>offers.where({status:'ACTIVE',reviewStatus:'APPROVED',mediaReady:true}).where(p=>p.stockQuantity.gt(p.reservedQuantity)).where(p=>p.seller.some(s=>and(s.isActive.eq(true),s.sellerProfile.some(profile=>and(profile.deletedAt.isNull(),profile.verificationStatus.eq('VERIFIED'),profile.dashboardEnabled.eq(true)))))).where(p=>p.media.some(m=>and(m.mediaType.eq('IMAGE'),m.status.eq('READY'),m.captureSource.eq('CAMERA')))).select('id').orderBy([p=>p.createdAt.desc(),p=>p.id.asc()]).limit(1).include('media',m=>m.where({status:'READY',captureSource:'CAMERA',mediaType:'IMAGE'}).select('id').orderBy(m=>m.createdAt.asc()).limit(1)));}
const serialize=({listings,...product})=>({...product,listingImage:listings?.[0]?.media?.[0]?'/api/media/'+listings[0].media[0].id:null});
export async function purgeDiscoverySessions(db,now=new Date(),{sessionIds}={}){let query=db.orm.public.CatalogueViewSession.where(s=>s.expiresAt.lte(now));if(sessionIds)query=query.where(s=>s.id.in(sessionIds));await query.deleteAll();}
export function discoveryRouter({db,origins}){
 const router=Router(),cache=new Map();router.use(requireOrigin(origins));router.use(rateLimit({windowMs:60000,limit:60,standardHeaders:'draft-8',legacyHeaders:false}));
 router.post('/views',async(req,res)=>{
  const{slug}=z.object({slug:slugInput}).strict().parse(req.body);const product=await db.orm.public.CatalogueProduct.where({slug}).select('id').first();if(!product)return res.status(404).json({error:{code:'NOT_FOUND',message:'Catalogue product not found.'}});
  let token=/^[a-f0-9]{64}$/.test(req.cookies?.[cookieName]||'')?req.cookies[cookieName]:null;
  let session=token?await db.orm.public.CatalogueViewSession.where({id:hash(token)}).first():null;
  if(!session||Date.now()-new Date(session.createdAt).getTime()>WINDOW){token=randomBytes(32).toString('hex');session=await db.orm.public.CatalogueViewSession.create({id:hash(token),expiresAt:new Date(Date.now()+RETENTION)});res.cookie(cookieName,token,{httpOnly:true,sameSite:'lax',secure:req.secure||process.env.NODE_ENV==='production',path:'/api/discovery',maxAge:WINDOW});}
  await db.transaction(async tx=>{await tx.orm.public.CatalogueViewSession.where({id:session.id}).forNoKeyUpdate().first();if(await tx.orm.public.CatalogueProductVisit.where({sessionId:session.id,catalogueProductId:product.id}).first())return;const count=await tx.orm.public.CatalogueProductVisit.where({sessionId:session.id}).aggregate(v=>({total:v.count()}));if(count.total>=40)return;await tx.orm.public.CatalogueProductVisit.create({sessionId:session.id,catalogueProductId:product.id});});
  res.set('Cache-Control','no-store').status(204).end();
 });
 router.get('/recommendations/:slug',async(req,res)=>{
  const slug=slugInput.parse(req.params.slug),saved=cache.get(slug);if(saved&&saved.until>Date.now())return res.set('Cache-Control','public, max-age=60').json({data:saved.data});
  const current=await db.orm.public.CatalogueProduct.where({slug}).select('id','subcategoryId').include('subcategory',s=>s.select('categoryId')).first();if(!current)return res.status(404).json({error:{code:'NOT_FOUND',message:'Catalogue product not found.'}});
  const totals=await db.orm.public.CatalogueProductVisit.where(v=>and(v.catalogueProductId.neq(current.id),v.session.some(s=>and(s.expiresAt.gt(new Date()),s.visits.some(other=>other.catalogueProductId.eq(current.id)))))).groupBy('catalogueProductId').aggregate(a=>({sessions:a.count()}));
  const ranked=totals.filter(row=>row.sessions>=3).sort((a,b)=>b.sessions-a.sessions||a.catalogueProductId.localeCompare(b.catalogueProductId)).slice(0,8),ids=ranked.map(row=>row.catalogueProductId);
  let products,basis;
  if(ids.length){products=(await cards(db.orm.public.CatalogueProduct.where(p=>p.id.in(ids))).all()).sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));basis='CO_VIEWED';}
  else{products=(await cards(db.orm.public.CatalogueProduct.where(p=>and(p.id.neq(current.id),or(p.subcategoryId.eq(current.subcategoryId),p.subcategory.some(s=>s.categoryId.eq(current.subcategory.categoryId)))))).orderBy(p=>p.name.asc()).limit(100).all()).sort((a,b)=>Number(b.subcategoryId===current.subcategoryId)-Number(a.subcategoryId===current.subcategoryId)||a.name.localeCompare(b.name)).slice(0,8);basis='RELATED';}
  const data={basis,products:products.map(serialize)};cache.delete(slug);cache.set(slug,{until:Date.now()+60000,data});while(cache.size>200)cache.delete(cache.keys().next().value);res.set('Cache-Control','public, max-age=60').json({data});
 });return router;
}
