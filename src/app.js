import {databaseReady} from './lib/readiness.js';
import {operationalAlerts} from './lib/admin-alerts.js';
import {readCaches,afterSuccessfulMutation} from './lib/read-cache.js';
import {discoveryRouter} from './routes/discovery.js';
import {publicReviewsRouter,reviewsRouter,adminReviewsRouter} from './routes/reviews.js';
import {orderPaymentsRouter,adminOrderPaymentsRouter} from './routes/order-payments.js';
import {orderCareRouter,adminOrderCareRouter} from './routes/order-care.js';
import {productDeliveryRouter} from './routes/product-delivery.js';
import {notificationsRouter} from './routes/notifications.js';
import {messagesRouter} from './routes/messages.js';
import {deliveryBookingRouter,adminDeliveryRouter} from './routes/delivery-bookings.js';
import { logisticsRouter,adminLogisticsRouter } from './routes/logistics.js';
import { sellerDeliveryRouter } from './routes/seller-delivery.js';
import { commerceRouter } from './routes/commerce.js';
import { adminVerificationRouter } from './routes/seller-verification.js';
import { adminRouter } from './routes/admin.js';
import { adminCatalogueRouter } from './routes/admin-catalogue.js';
import { listingReviewRouter } from './routes/listing-review.js';
import { frontendOrigins } from './lib/frontend-origins.js';
import { publicMediaRouter } from './routes/live-media.js';
import { adminShopRequestRouter } from './routes/shop-requests.js';
import { ShopError } from './lib/shop-settings.js';
import { sellerRouter } from './routes/seller.js';
import cookieParser from 'cookie-parser';
import { authRouter } from './routes/auth.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { z } from 'zod';
import { and, or } from '@prisma/orm-postgres/orm-client';
import { db as defaultDb } from './prisma/db.js';

const slug = z.string().min(1).max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const pageNumber = (fallback, max) => z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(max)).default(fallback);
const pagination = z.object({ page: pageNumber(1, 10000), limit: pageNumber(20, 100) });
const catalogueQuery = pagination.extend({ category: slug.optional(), subcategory: slug.optional(), q: z.string().trim().min(1).max(100).optional() }).strict();
const metadata = (page, limit, total) => ({ page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total });
const catalogueFields = ['id', 'name', 'slug', 'commonName', 'description', 'representativeImage'];
const categoryFields = ['id', 'name', 'slug', 'representativeImage', 'sortOrder'];
const subcategoryFields = ['id', 'name', 'slug', 'image', 'sortOrder'];

// Quantities use three decimal places; integer arithmetic avoids rounding drift.
function subtractQuantity(stock, reserved) {
  const scaled = (value) => {
    const [whole, fraction = ''] = String(value).split('.');
    return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  };
  const amount = scaled(stock) - scaled(reserved);
  const fraction = String(amount % 1000n).padStart(3, '0').replace(/0+$/, '');
  return `${amount / 1000n}${fraction ? `.${fraction}` : ''}`;
}

export function createApp({ db = defaultDb, logger = console, onMutation } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if(process.env.TRUST_PROXY_HOPS!==undefined){
    if(!/^[0-3]$/.test(process.env.TRUST_PROXY_HOPS))throw new Error('Invalid TRUST_PROXY_HOPS.');
    app.set('trust proxy',Number(process.env.TRUST_PROXY_HOPS));
  }
  app.use(helmet());
  const origins = frontendOrigins();
  app.use(cors({ origin: origins, credentials: true }));
  app.use(cookieParser());
  app.use('/api',afterSuccessfulMutation({db,onMutation}));
  app.use('/api', operationalAlerts({db,logger,onQueued:onMutation}));
  app.use('/api',(_req,res,next)=>{res.set('X-Robots-Tag','noindex, nofollow');next();});
  app.use(express.json({ limit: '32kb' }));

  app.use('/api/media', publicMediaRouter({ db }));
  app.use('/api/auth', authRouter({ db, origins }));
  app.use('/api', commerceRouter({ db, origins }));
  app.use('/api/products',productDeliveryRouter({db,origins}));
  app.use('/api/discovery',discoveryRouter({db,origins}));
  app.use('/api/public-reviews',publicReviewsRouter({db}));
  app.use('/api/reviews',reviewsRouter({db,origins}));
  app.use('/api/admin/reviews',adminReviewsRouter({db,origins}));
  app.use('/api/payments',orderPaymentsRouter({db,origins}));
  app.use('/api/admin/order-payments',adminOrderPaymentsRouter({db,origins}));
  app.use('/api/order-care',orderCareRouter({db,origins}));
  app.use('/api/admin/order-care',adminOrderCareRouter({db,origins}));
  app.use('/api/notifications',notificationsRouter({db,origins}));
  app.use('/api/messages',messagesRouter({db,origins}));
  app.use('/api/logistics/bookings',deliveryBookingRouter({db,origins}));
  app.use('/api/admin/deliveries',adminDeliveryRouter({db,origins}));
  app.use('/api/logistics', logisticsRouter({db,origins}));
  app.use('/api/admin/logistics', adminLogisticsRouter({db,origins}));
  app.use('/api/seller/delivery-options', sellerDeliveryRouter({ db, origins }));
  app.use('/api/seller', sellerRouter({ db, origins }));
  app.use('/api/admin/catalogue', adminCatalogueRouter({ db, origins }));
  app.use('/api/admin/verification', adminVerificationRouter({ db, origins }));
  app.use('/api/admin', adminRouter({ db, origins }));
  app.use('/api/admin/listings', listingReviewRouter({ db, origins }));
  app.use('/api/admin/shop-requests', adminShopRequestRouter({ db, origins }));

  app.get('/api/health', (_req, res) => res.json({ data: { status: 'ok' } }));
  app.get('/api/ready',async(_req,res)=>{
    res.set('Cache-Control','no-store');
    const ready=await databaseReady(db);
    res.status(ready?200:503).json({data:{status:ready?'ready':'unavailable'}});
  });

  app.get('/api/categories', async (_req, res) => {
    let fromDatabase=false;
    const result=await readCaches(db).catalogue.get('categories',async()=>{
    fromDatabase=true;
    const data = await db.orm.public.Category.select(...categoryFields)
      .orderBy([(c) => c.sortOrder.asc(), (c) => c.slug.asc()])
      .include('subcategories', (s) => s.select(...subcategoryFields).orderBy([(s) => s.sortOrder.asc(), (s) => s.slug.asc()]))
      .all();
    return {data};
    },300000);
    res.set({'Cache-Control':'no-store','X-Data-Cache':fromDatabase?'MISS':'HIT'}).json(result);
  });

  app.get('/api/catalogue-products', async (req, res) => {
    const input = catalogueQuery.parse(req.query);
    const { page, limit, category, subcategory, q } = input;
    let fromDatabase=false;
    const result=await readCaches(db).catalogue.get('products:'+JSON.stringify(input),async()=>{
    fromDatabase=true;
    let query = db.orm.public.CatalogueProduct;
    if (category) query = query.where((p) => p.subcategory.some((s) => s.category.some((c) => c.slug.eq(category))));
    if (subcategory) query = query.where((p) => p.subcategory.some((s) => s.slug.eq(subcategory)));
    // Escape LIKE wildcards so search text is treated literally.
    if (q) {
      const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      query = query.where((p) => or(p.name.ilike(pattern), p.commonName.ilike(pattern)));
    }
    const [data, totals] = await Promise.all([
      query.select(...catalogueFields).include('subcategory', (s) => s.select(...subcategoryFields).include('category', (c) => c.select(...categoryFields)))
        .include('listings', (offers) => offers
          .where({ status: 'ACTIVE', reviewStatus: 'APPROVED', mediaReady: true })
          .where((p) => p.stockQuantity.gt(p.reservedQuantity))
          .where((p) => p.seller.some((seller) => seller.isActive.eq(true)))
          .where((p) => p.seller.some((seller) => seller.sellerProfile.some((profile) => and(profile.deletedAt.isNull(), profile.verificationStatus.eq('VERIFIED'),profile.dashboardEnabled.eq(true)))))
          .where((p) => p.media.some((m) => and(m.mediaType.eq('IMAGE'), m.status.eq('READY'), m.captureSource.eq('CAMERA'))))
          .select('id').orderBy([(p) => p.createdAt.desc(), (p) => p.id.asc()]).limit(1)
          .include('media', (m) => m.where({ status: 'READY', captureSource: 'CAMERA', mediaType: 'IMAGE' }).select('id').orderBy((m) => m.createdAt.asc()).limit(1)))
        .orderBy([(p) => p.name.asc(), (p) => p.id.asc()]).limit(limit).offset((page - 1) * limit).all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    return { data: data.map(({ listings, ...product }) => ({ ...product, listingImage: listings?.[0]?.media?.[0] ? `/api/media/${listings[0].media[0].id}` : null })), pagination: metadata(page, limit, totals.total) };
    },30000);
    res.set({'Cache-Control':'no-store','X-Data-Cache':fromDatabase?'MISS':'HIT'}).json(result);
  });

  app.get('/api/catalogue-products/:slug', async (req, res) => {
    const productSlug = slug.parse(req.params.slug);
    const { page, limit } = pagination.strict().parse(req.query);
    const product = await db.orm.public.CatalogueProduct.where({ slug: productSlug }).select(...catalogueFields)
      .include('subcategory', (s) => s.select(...subcategoryFields).include('category', (c) => c.select(...categoryFields))).first();
    if (!product) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Catalogue product not found.' } });
    // Public offers exclude drafts, archived listings, inactive sellers and sold-out stock.
    const query = db.orm.public.Product.where({ catalogueProductId: product.id, status: 'ACTIVE', mediaReady: true, reviewStatus: 'APPROVED' })
      .where((p) => p.seller.some((s) => s.isActive.eq(true)))
      .where((p) => p.seller.some((s) => s.sellerProfile.some((profile) => and(profile.deletedAt.isNull(), profile.verificationStatus.eq('VERIFIED'),profile.dashboardEnabled.eq(true))))).where((p) => p.stockQuantity.gt(p.reservedQuantity));
    const [offers, totals] = await Promise.all([
      query.select('deliveryMode','id', 'title', 'slug', 'description', 'grade', 'price', 'currency', 'unit', 'unitLabel', 'minOrderQuantity', 'stockQuantity', 'reservedQuantity', 'images', 'originCountry', 'originState', 'originLga', 'averageRating', 'ratingCount')
        .include('seller', (s) => s.select('id').include('sellerProfile', (p) => p.select('displayName', 'slug', 'logoUrl', 'country', 'state', 'ratingAvg', 'ratingCount', 'verificationStatus')))
        .include('media', (m) => m.where({ status: 'READY', captureSource: 'CAMERA' }).select('id','mediaType','contentType','capturedAt','durationSeconds').orderBy((m) => m.createdAt.asc()))
        .orderBy([(p) => p.createdAt.desc(), (p) => p.id.asc()]).limit(limit).offset((page - 1) * limit).all(),
      query.aggregate((a) => ({ total: a.count() })),
    ]);
    const listings = offers.map(({ stockQuantity, reservedQuantity, ...offer }) => ({
      ...offer, images: offer.media.filter((m) => m.mediaType === 'IMAGE').map((m) => `/api/media/${m.id}`), media: offer.media.map((m) => ({ ...m, url: `/api/media/${m.id}` })), price: String(offer.price), minOrderQuantity: String(offer.minOrderQuantity),
      availableQuantity: subtractQuantity(stockQuantity, reservedQuantity),
    }));
    res.json({ data: { ...product, listings }, pagination: metadata(page, limit, totals.total) });
  });

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
  app.use((error, _req, res, _next) => {
    if (error instanceof ShopError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    if (error instanceof z.ZodError) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Check the request parameters.', details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })) } });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: { code: 'UPLOAD_TOO_LARGE', message: 'Upload chunk is too large.' } });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
    // Log a category without request bodies, SQL parameters or uploaded evidence.
    logger.error({name:error.name||'Error',code:typeof error.code==='string'?error.code:'INTERNAL_ERROR',requestId:res.locals.requestId},'Request failed');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unable to complete the request.' } });
  });
  return app;
}
