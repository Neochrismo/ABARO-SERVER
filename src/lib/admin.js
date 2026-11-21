import { ShopError } from './shop-settings.js';
import { queueAuditEmail } from './email.js';

export function requireAdmin(req, _res, next) {
    if (!req.account.roles.some((r) => r.role === 'ADMIN')) {
        throw new ShopError(
            'ADMIN_REQUIRED',
            'Administrator access is required.',
            403
        );
    }

    next();
}

export async function audit(
    tx,
    actorId,
    action,
    entityType,
    entityId,
    details
) {
    const event = await tx.orm.public.AuditLog.create({
        actorId,
        action,
        entityType,
        entityId,
        details: JSON.stringify(details)
    });

    await queueAuditEmail(tx, {
        action,
        entityId,
        details,
        eventId: event.id
    });

    return event;
}

export function requireChanged(value) {
    if (!value) {
        throw new ShopError(
            'RECORD_CHANGED',
            'This record changed. Refresh it before trying again.',
            409
        );
    }

    return value;
}

export function assertIndependent(actorId, subjectId) {
    if (actorId === subjectId) {
        throw new ShopError(
            'SELF_REVIEW',
            'Another administrator must review your own account or shop.',
            403
        );
    }
}

export function scaled(value) {
    const [a, b = ''] = String(value).split('.');

    return BigInt(a) * 1000n + BigInt(b.padEnd(3, '0'));
}