import {isAbsolute,resolve,sep} from 'node:path';

export function publicHttpsOrigin(value) {
 try {
  const url=new URL(value),host=url.hostname.toLowerCase();
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'&&!host.includes('*')&&host!=='localhost'&&!host.endsWith('.localhost')&&!host.endsWith('.local')&&!host.endsWith('.invalid')&&!host.startsWith('[')&&!/^\d+(?:\.\d+){3}$/.test(host);
 } catch {return false;}
}
export function validateDeployment(env=process.env) {
 if(env.NODE_ENV!=='production')return;
 const errors=[];
 try{if(!['postgres:','postgresql:'].includes(new URL(env.DATABASE_URL).protocol))throw Error();}catch{errors.push('DATABASE_URL must be the staging PostgreSQL connection string.');}
 const origins=(env.FRONTEND_ORIGINS||'').split(',').map(value=>value.trim()).filter(Boolean);
 if(!origins.length||origins.some(value=>!publicHttpsOrigin(value)||value!==new URL(value).origin))errors.push('FRONTEND_ORIGINS must contain exact public HTTPS website origins without a trailing slash.');
 const media=env.MEDIA_STORAGE_DIR,privateFiles=env.VERIFICATION_STORAGE_DIR;
 if(!media||!isAbsolute(media)||!privateFiles||!isAbsolute(privateFiles))errors.push('MEDIA_STORAGE_DIR and VERIFICATION_STORAGE_DIR must be absolute persistent-storage paths.');
 else{const a=resolve(media),b=resolve(privateFiles);if(a===b||a.startsWith(b+sep)||b.startsWith(a+sep))errors.push('Public media and private verification storage must use separate directories.');}
 if(!/^[a-f0-9]{64}$/i.test(env.VERIFICATION_ENCRYPTION_KEY||''))errors.push('VERIFICATION_ENCRYPTION_KEY must be a stable 64-character hexadecimal key.');
 if(env.PAYMENT_MODE&&!['disabled','unconfigured','none'].includes(env.PAYMENT_MODE))errors.push('Hosted payments must remain disabled until a live provider is implemented; simulation is not enabled in production.');
 if(env.TRUST_PROXY_HOPS!==undefined&&!/^[0-3]$/.test(env.TRUST_PROXY_HOPS))errors.push('TRUST_PROXY_HOPS must be an integer from 0 to 3.');
 if(errors.length)throw new Error('Hosting configuration is incomplete:\n'+errors.join('\n'));
}
