import { ShopError } from './shop-settings.js';

export const CHUNK_SIZE = 256 * 1024;
export const MAX_MEDIA = 12;

export async function cameraCounts(db, productId) {
    const rows = await db.orm.public.ProductMedia
        .where({
            productId,
            status: 'READY',
            captureSource: 'CAMERA'
        })
        .select('mediaType')
        .all();

    return {
        total: rows.length,
        photos: rows.filter(
            (r) => r.mediaType === 'IMAGE'
        ).length,
        videos: rows.filter(
            (r) => r.mediaType === 'SHORT_VIDEO'
        ).length
    };
}

export async function requireCameraMedia(db, productId) {
    const counts = await cameraCounts(db, productId);

    if (
        counts.total < 4 ||
        counts.photos < 1 ||
        counts.videos < 1
    ) {
        throw new ShopError(
            'LIVE_MEDIA_REQUIRED',
            'Before publishing, upload at least four camera captures including one photo and one video.',
            400
        );
    }

    return counts;
}