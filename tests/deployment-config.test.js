import test from 'node:test';import assert from 'node:assert/strict';
import {validateDeployment,publicHttpsOrigin} from '../src/lib/deployment-config.js';
import {databaseReady} from '../src/lib/readiness.js';
const valid={NODE_ENV:'production',DATABASE_URL:'postgresql://fixture:fixture@staging-db.example.com/staging',FRONTEND_ORIGINS:'https://abarovia-preview.pages.dev',MEDIA_STORAGE_DIR:'/var/data/media',VERIFICATION_STORAGE_DIR:'/var/data/private-verification',VERIFICATION_ENCRYPTION_KEY:'abc12345'.repeat(8),PAYMENT_MODE:'disabled',TRUST_PROXY_HOPS:'1'};
test('hosted API rejects local origins, missing persistent paths, private/public overlap and invalid encryption settings',()=>{
 assert.doesNotThrow(()=>validateDeployment(valid));assert.doesNotThrow(()=>validateDeployment({NODE_ENV:'development'}));
 for(const origin of ['http://abarovia-preview.pages.dev','https://localhost','https://192.168.1.143','https://*.pages.dev','https://abarovia-preview.pages.dev/account'])assert.equal(publicHttpsOrigin(origin),false);
 for(const change of [{DATABASE_URL:''},{FRONTEND_ORIGINS:''},{MEDIA_STORAGE_DIR:'work/media'},{VERIFICATION_STORAGE_DIR:'/var/data/media/private'},{VERIFICATION_ENCRYPTION_KEY:'short'},{PAYMENT_MODE:'simulation'},{TRUST_PROXY_HOPS:'true'}])assert.throws(()=>validateDeployment({...valid,...change}),/Hosting configuration/);
 assert.throws(()=>validateDeployment({...valid,DATABASE_URL:'secret-not-a-url'}),error=>!error.message.includes('secret-not-a-url'));
});
test('readiness requires database access and bounds an unresponsive query',async()=>{
 const fixture=all=>({orm:{public:{User:{select:()=>({limit:()=>({all})})}}}});
 assert.equal(await databaseReady(fixture(async()=>[])),true);
 assert.equal(await databaseReady(fixture(async()=>{throw Error('private database failure');})),false);
 assert.equal(await databaseReady(fixture(()=>new Promise(()=>{})),{timeoutMs:10}),false);
});
