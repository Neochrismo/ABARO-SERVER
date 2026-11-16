import { db } from '../src/prisma/db.js';
try {
  await db.transaction(async (tx) => {
    await tx.orm.public.Product.where({ reviewStatus:'DRAFT',status:'ACTIVE' }).updateAll({ reviewStatus:'APPROVED' });
    await tx.orm.public.Product.where({ reviewStatus:'DRAFT',status:'DRAFT',mediaReady:true }).updateAll({ reviewStatus:'PENDING' });
  });
  console.log('Existing published listings and pending submissions retain their review state.');
} finally { await db.close(); }
