import {Router} from 'express';
import {z} from 'zod';
import rateLimit from 'express-rate-limit';
import {requireOrigin,requireSession} from '../middleware/session.js';
import {requireAdmin} from '../lib/admin.js';
import {beginPayment,simulatePayment,simulationEnabled,paymentFields,paymentFail} from '../lib/order-payments.js';
const uuid=z.string().uuid();
export function orderPaymentsRouter({db,origins}){
 const router=Router();router.use(requireOrigin(origins),requireSession(db));
 router.use(rateLimit({windowMs:60000,limit:30,keyGenerator:req=>req.account.id,skip:req=>['GET','HEAD'].includes(req.method),standardHeaders:'draft-8',legacyHeaders:false}));
 router.get('/config',(_req,res)=>res.json({data:{mode:simulationEnabled()?'SIMULATION':'UNAVAILABLE',livePaymentsEnabled:false}}));
 router.get('/orders/:id',async(req,res)=>{
  const id=uuid.parse(req.params.id),order=await db.orm.public.Order.where({id,buyerId:req.account.id}).select('id','currency','total','paymentEnvironment','paymentStatus','status','reservationExpiresAt').first();
  if(!order)paymentFail('NOT_FOUND','Order not found.',404);
  const attempts=await db.orm.public.OrderPaymentAttempt.where({orderId:id}).select(...paymentFields).orderBy([p=>p.createdAt.desc(),p=>p.id.desc()]).limit(20).all();
  res.json({data:{order,attempts,simulationEnabled:simulationEnabled(),livePaymentsEnabled:false}});
 });
 router.post('/orders/:id',async(req,res)=>{
  const input=z.object({idempotencyKey:uuid}).strict().parse(req.body);
  res.status(201).json({data:await beginPayment(db,req.account.id,uuid.parse(req.params.id),input.idempotencyKey)});
 });
 router.post('/attempts/:id/simulate',async(req,res)=>{
  const input=z.object({outcome:z.enum(['SUCCEEDED','FAILED','CANCELLED','PENDING'])}).strict().parse(req.body);
  const result=await simulatePayment(db,req.account.id,uuid.parse(req.params.id),input.outcome);
  res.json({data:{...result,attempt:Object.fromEntries(paymentFields.map(field=>[field,result.attempt[field]]))}});
 });
 return router;
}
export function adminOrderPaymentsRouter({db,origins}){
 const router=Router();router.use(requireOrigin(origins),requireSession(db),requireAdmin);
 router.get('/',async(req,res)=>{
  const{page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(req.query);
  const query=db.orm.public.OrderPaymentAttempt;
  const[data,total]=await Promise.all([query.select(...paymentFields).include('order',o=>o.select('paymentEnvironment','paymentStatus','status').include('buyer',u=>u.select('name'))).orderBy([p=>p.createdAt.desc(),p=>p.id.desc()]).limit(20).offset((page-1)*20).all(),query.aggregate(p=>({total:p.count()}))]);
  res.json({data,pagination:{page,total:total.total,hasNextPage:page*20<total.total}});
 });return router;
}
