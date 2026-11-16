import { randomUUID, randomBytes } from 'node:crypto';
export async function readyCameraFixtures(db, productId, uploadedById) {
  for (let i = 0; i < 4; i++) await db.orm.public.ProductMedia.create({
    id: randomUUID(), productId, uploadedById, mediaType: i === 3 ? 'SHORT_VIDEO' : 'IMAGE', status: 'READY',
    storageProvider: 'TEST', bucketName: 'test', objectKey: randomUUID(), contentType: i === 3 ? 'video/webm' : 'image/jpeg', sizeBytes: 100n,
    captureSource: 'CAMERA', capturedAt: new Date(), checksumSha256: randomBytes(32).toString('hex'), durationSeconds: i === 3 ? 1 : null,
  });
}
