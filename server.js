import {validateDeployment} from './src/lib/deployment-config.js';
import {processEmails} from './src/lib/email.js';
import {purgeDiscoverySessions} from './src/routes/discovery.js';
import {simulationEnabled} from './src/lib/order-payments.js';
import {purgeCaseEvidence} from './src/lib/order-care.js';
import { purgeLogisticsEvidence } from './src/lib/logistics.js';
import { expireUnpaidOrders } from './src/lib/commerce.js';
import { purgeExpiredVerification } from './scripts/purge-verification.js';
import 'dotenv/config';
import { createApp } from './src/app.js';
import { db } from './src/prisma/db.js';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before starting the server.');
validateDeployment();
if(simulationEnabled())console.log('Payment simulator enabled: no real money is collected.');
const port = Number(process.env.PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
let purging = false;
async function purgePrivateEvidence() {
  if (purging) return; purging = true;
  try { await purgeExpiredVerification(db, { apply: true }); await purgeLogisticsEvidence(db); await purgeCaseEvidence(db); await purgeDiscoverySessions(db); await db.orm.public.CheckoutQuote.where(q=>q.expiresAt.lt(new Date(Date.now()-86400000))).deleteAll(); } catch { console.error('Private evidence cleanup could not finish; it will retry.'); } finally { purging = false; }
}
const retentionTimer = setInterval(purgePrivateEvidence, 6 * 3600000).unref();
void purgePrivateEvidence();
let expiringOrders=false;
async function releaseExpiredStock(){if(expiringOrders)return;expiringOrders=true;try{await expireUnpaidOrders(db);}catch{console.error('Stock reservation cleanup will retry.');}finally{expiringOrders=false;}}
const reservationTimer=setInterval(releaseExpiredStock,60000).unref();
let mailing=false;
async function deliverEmails(){if(mailing)return;mailing=true;try{await processEmails(db);}catch{console.error('Email delivery is unavailable; queued messages remain for retry.');}finally{mailing=false;}}
const emailTimer=setInterval(deliverEmails,10000).unref();
void deliverEmails();
void releaseExpiredStock();
const server = createApp().listen(port, () => console.log(`Nostra API listening on http://localhost:${port}`));
server.on('error', async (error) => { console.error(error.message); await db.close(); process.exitCode = 1; });
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(retentionTimer);
  clearInterval(reservationTimer);
  clearInterval(emailTimer);
  const timeout = setTimeout(() => process.exit(1), 10000).unref();
  server.close(async () => { await db.close(); clearTimeout(timeout); });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
