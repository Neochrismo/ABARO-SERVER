import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {simulationEnabled} from '../src/lib/order-payments.js';

test('private routes reject unsigned visitors before accessing application records',async()=>{
 const app=createApp({db:{},logger:{error(error){throw error;}}});
 for(const path of ['/cart','/orders','/seller/profile','/messages/conversations','/notifications/summary','/admin/listings','/admin/catalogue','/logistics/applications','/payments/orders/00000000-0000-4000-8000-000000000000']){
  const response=await request(app).get('/api'+path);
  assert.equal(response.status,401,path);assert.equal(response.headers['cache-control'],'no-store',path);
 }
});
test('untrusted mutations are rejected across account and order workflows',async()=>{
 const app=createApp({db:{}});
 for(const path of ['/auth/enable-buying','/checkout/orders','/seller/products','/messages/conversations','/admin/listings','/logistics/applications','/payments/orders/00000000-0000-4000-8000-000000000000']){
  const response=await request(app).post('/api'+path).set('Origin','https://untrusted.invalid').send({});
  assert.equal(response.status,403,path);assert.equal(response.body.error.code,'ORIGIN_NOT_ALLOWED',path);
 }
});
test('production cannot enable simulated payments even when the test mode flag is set',()=>{
 const oldNode=process.env.NODE_ENV,oldMode=process.env.PAYMENT_MODE;
 try{process.env.NODE_ENV='production';process.env.PAYMENT_MODE='simulation';assert.equal(simulationEnabled(),false);process.env.NODE_ENV='development';assert.equal(simulationEnabled(),true);}
 finally{for(const[key,value]of Object.entries({NODE_ENV:oldNode,PAYMENT_MODE:oldMode}))value===undefined?delete process.env[key]:process.env[key]=value;}
});
