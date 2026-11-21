import { and, or } from '@prisma/orm-postgres/orm-client';
import { queueEmail } from './email.js';

export async function notify(
    db,
    {
        userId,
        type,
        title,
        body,
        href,
        entityId,
        eventKey,
        orderId = null,
        requiresPayment = false
    }
) {
    const row = await db.orm.public.Notification.create({
        userId,
        type,
        title,
        body,
        href,
        entityId,
        eventKey,
        orderId,
        requiresPayment
    });

    await queueEmail(db, {
        userId,
        eventKey: 'notification:' + eventKey,
        kind: 'UPDATE',
        payload: {
            title,
            href,
            emailCategory: orderId || type.startsWith('ORDER_') || type === 'DELIVERY_ASSIGNED' ? 'ORDER' : 'ACCOUNT',
            detail: 'Sign in to ABAROVIA to view this update. For your privacy, message content, addresses and identity documents are not included in this email.',
            ...(requiresPayment && orderId
                ? { orderId }
                : {})
        }
    });

    return row;
}

export function visibleNotifications(db, userId) {
    return db.orm.public.Notification
        .where({ userId })
        .where(n =>
            or(
                n.requiresPayment.eq(false),
                n.order.some(o =>
                    and(
                        o.paymentStatus.eq('PAID'),
                        o.status.neq('CANCELLED')
                    )
                )
            )
        );
}

export async function notifyOrderStatus(
    db,
    order,
    {
        status,
        actorId,
        eventKey,
        delivery = false,
        sellerId
    }
) {
    const subs = await db.orm.public.SellerOrder
        .where({ orderId: order.id })
        .select('id', 'sellerId')
        .all();

    const recipients = new Map([
        [
            order.buyerId,
            `/orders/${order.id}`
        ],
        ...subs
            .filter(s => !sellerId || s.sellerId === sellerId)
            .map(s => [
                s.sellerId,
                '/sell/orders'
            ])
    ]);

    for (const [userId, href] of recipients) {
        if (userId !== actorId) {
            await notify(db, {
                userId,
                type: 'ORDER_STATUS',
                title:
                    (order.paymentEnvironment === 'SIMULATION'
                        ? 'Test · '
                        : '') +
                    (delivery
                        ? 'Delivery update'
                        : 'Order update'),
                body: `${order.paymentEnvironment === 'SIMULATION'
                    ? 'Simulation only. No money collected; do not dispatch real goods. '
                    : ''}${delivery
                    ? 'Delivery for order'
                    : 'Order'} ${order.id.slice(0, 8).toUpperCase()} is ${status.toLowerCase().replaceAll('_', ' ')}.`,
                href,
                entityId: order.id,
                orderId: order.id,
                eventKey: `${eventKey}:${userId}`
            });
        }
    }
}
