import { randomUUID } from 'node:crypto';
import { ShopError } from './shop-settings.js';
import { cents, scaled } from './commerce.js';
import { audit } from './admin.js';
import { notifyOrderStatus } from './notifications.js';

export const paymentFields = [
    'id',
    'orderId',
    'reference',
    'environment',
    'status',
    'amount',
    'orderCurrency',
    'expiresAt',
    'completedAt',
    'createdAt',
    'updatedAt'
];

export const simulationEnabled = () =>
    process.env.PAYMENT_MODE === 'simulation' &&
    process.env.NODE_ENV !== 'production';

export const paymentEnvironment = () =>
    simulationEnabled() ? 'SIMULATION' : 'UNCONFIGURED';

export function paymentFail(code, message, status = 409) {
    throw new ShopError(code, message, status);
}

export function requireSimulation() {
    if (!simulationEnabled()) {
        paymentFail(
            'PAYMENTS_UNAVAILABLE',
            'Test payments are unavailable. Live payments are not connected.',
            503
        );
    }
}

export async function lockBuyerOrder(tx, id, buyerId) {
    const row = await tx.orm.public.Order
        .where({ id, buyerId })
        .forNoKeyUpdate()
        .first();

    if (!row) {
        paymentFail('NOT_FOUND', 'Order not found.', 404);
    }

    return row;
}

export async function paymentReadiness(tx, order, now = new Date()) {
    if (order.paymentEnvironment !== 'SIMULATION') {
        return 'This order was not created for simulated payments. Create a new test order.';
    }

    if (order.paymentStatus !== 'UNPAID' || order.status !== 'PENDING') {
        return 'This order is already paid or no longer awaiting payment.';
    }

    if (!order.reservationExpiresAt || order.reservationExpiresAt <= now) {
        return 'This order’s stock reservation expired. Create a new order from the current listings.';
    }

    if (cents(order.total) <= 0n) {
        return 'This order has no payable amount.';
    }

    const lines = await tx.orm.public.OrderItem
        .where(i =>
            i.sellerOrder.some(s =>
                s.orderId.eq(order.id)
            )
        )
        .include('reservation')
        .all();

    if (!lines.length) {
        return 'This order has no items to pay for.';
    }

    for (const line of lines) {
        if (
            line.reservation?.status !== 'ACTIVE' ||
            line.reservation.expiresAt <= now ||
            scaled(line.reservation.quantity) !== scaled(line.quantity)
        ) {
            return 'This order’s stock reservation is unavailable. Create a new order.';
        }
    }

    return null;
}

export async function beginPayment(db, buyerId, orderId, idempotencyKey) {
    requireSimulation();

    return db.transaction(async tx => {
        const order = await lockBuyerOrder(tx, orderId, buyerId);

        const previous = await tx.orm.public.OrderPaymentAttempt
            .where({ idempotencyKey })
            .select(...paymentFields)
            .first();

        if (previous) {
            if (previous.orderId !== order.id) {
                paymentFail(
                    'REFERENCE_USED',
                    'This payment reference belongs to a different order.'
                );
            }

            return previous;
        }

        const reason = await paymentReadiness(tx, order);

        if (reason) {
            paymentFail('ORDER_NOT_PAYABLE', reason);
        }

        const pending = await tx.orm.public.OrderPaymentAttempt
            .where({
                orderId,
                status: 'PENDING'
            })
            .select(...paymentFields)
            .first();

        if (pending) {
            return pending;
        }

        const attempt = await tx.orm.public.OrderPaymentAttempt.create({
            orderId,
            orderCurrency: order.currency,
            environment: 'SIMULATION',
            idempotencyKey,
            reference: 'TEST-' + randomUUID(),
            amount: order.total,
            expiresAt: order.reservationExpiresAt
        });

        await audit(
            tx,
            buyerId,
            'TEST_PAYMENT_STARTED',
            'Order',
            order.id,
            {
                attemptId: attempt.id,
                reference: attempt.reference
            }
        );

        return Object.fromEntries(
            paymentFields.map(field => [
                field,
                attempt[field]
            ])
        );
    });
}

export async function simulatePayment(db, buyerId, id, outcome) {
    requireSimulation();

    return db.transaction(async tx => {
        const initial = await tx.orm.public.OrderPaymentAttempt
            .where({ id })
            .first();

        if (!initial) {
            paymentFail(
                'NOT_FOUND',
                'Payment attempt not found.',
                404
            );
        }

        const order = await lockBuyerOrder(
            tx,
            initial.orderId,
            buyerId
        );

        const attempt = await tx.orm.public.OrderPaymentAttempt
            .where({ id })
            .forNoKeyUpdate()
            .first();

        if (
            attempt.environment !== 'SIMULATION' ||
            order.paymentEnvironment !== 'SIMULATION'
        ) {
            paymentFail(
                'NOT_TEST_PAYMENT',
                'This is not a simulated payment.'
            );
        }

        if (attempt.status !== 'PENDING') {
            if (
                attempt.status === outcome ||
                attempt.status === 'EXPIRED'
            ) {
                return {
                    attempt,
                    orderStatus: order.paymentStatus
                };
            }

            paymentFail(
                'PAYMENT_FINISHED',
                'This attempt has already finished. Refresh its status before retrying.'
            );
        }

        const reason = await paymentReadiness(tx, order),
            expired = attempt.expiresAt <= new Date();

        if (reason || expired) {
            const changed = await tx.orm.public.OrderPaymentAttempt
                .where({ id })
                .update({
                    status: 'EXPIRED',
                    completedAt: new Date()
                });

            await audit(
                tx,
                buyerId,
                'TEST_PAYMENT_EXPIRED',
                'Order',
                order.id,
                {
                    attemptId: id
                }
            );

            return {
                attempt: changed,
                orderStatus: order.paymentStatus,
                message: reason || 'The payment attempt expired.'
            };
        }

        if (
            cents(attempt.amount) !== cents(order.total) ||
            attempt.orderCurrency !== order.currency
        ) {
            paymentFail(
                'PAYMENT_MISMATCH',
                'The payment amount does not match this order. Contact support.'
            );
        }

        if (outcome === 'PENDING') {
            return {
                attempt,
                orderStatus: order.paymentStatus
            };
        }

        const changed = await tx.orm.public.OrderPaymentAttempt
            .where({ id })
            .update({
                status: outcome,
                completedAt: new Date()
            });

        if (outcome === 'SUCCEEDED') {
            await tx.orm.public.Order
                .where({ id: order.id })
                .update({
                    paymentStatus: 'PAID'
                });

            await notifyOrderStatus(tx, order, {
                status: 'PAID',
                actorId: buyerId,
                eventKey: 'test-payment-paid:' + order.id
            });
        }

        await audit(
            tx,
            buyerId,
            'TEST_PAYMENT_' + outcome,
            'Order',
            order.id,
            {
                attemptId: id,
                reference: attempt.reference,
                environment: 'SIMULATION'
            }
        );

        return {
            attempt: changed,
            orderStatus: outcome === 'SUCCEEDED'
                ? 'PAID'
                : order.paymentStatus
        };
    });
}