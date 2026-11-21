import { and, or } from '@prisma/orm-postgres/orm-client';
import { randomUUID } from 'node:crypto';
import { ShopError } from './shop-settings.js';
import { assertIndependent, audit, requireChanged } from './admin.js';
import { notify } from './notifications.js';
import { removePrivate } from './seller-verification.js';

export const caseFields = [
    'id',
    'sellerOrderId',
    'openedById',
    'clientReference',
    'activeKey',
    'problemType',
    'status',
    'reason',
    'finding',
    'financialActionRequired',
    'resolutionNote',
    'resolvedAt',
    'createdAt',
    'updatedAt'
];

export const openCase = caseRow =>
    !caseRow.status.startsWith('RESOLVED') &&
    caseRow.status !== 'CLOSED';

export const openCaseFilter = row =>
    and(
        row.status.neq('CLOSED'),
        row.status.neq('RESOLVED_FOR_BUYER'),
        row.status.neq('RESOLVED_FOR_SELLER'),
        row.status.neq('RESOLVED_SPLIT')
    );

export const fail = (code, message, status = 409) => {
    throw new ShopError(code, message, status);
};

export function subQuery(query) {
    return query
        .select(
            'id',
            'orderId',
            'sellerId',
            'sellerNameSnapshot',
            'status',
            'currency',
            'total',
            'receivedAt',
            'updatedAt'
        )
        .include('order', o =>
            o.select(
                'id',
                'buyerId',
                'paymentStatus',
                'status'
            )
            .include('buyer', u =>
                u.select('name')
            )
        )
        .include('seller', u =>
            u.select('name')
        )
        .include('items', i =>
            i.select(
                'id',
                'productTitle',
                'quantity',
                'unit',
                'unitLabel'
            )
        )
        .include('deliveryPlan', p =>
            p.select(
                'id',
                'logisticsProviderId',
                'providerNameSnapshot',
                'bookingStatus'
            )
            .include('logisticsProvider', l =>
                l.select(
                    'id',
                    'userId',
                    'displayName'
                )
            )
        );
}

export async function subContext(db, id, account, { review = false } = {}) {
    const sub = await subQuery(
        db.orm.public.SellerOrder.where({ id })
    ).first();

    if (!sub) {
        fail('NOT_FOUND', 'Order not found.', 404);
    }

    const providerId = sub.deliveryPlan?.logisticsProvider?.userId,
        parties = [
            sub.order.buyerId,
            sub.sellerId,
            providerId
        ].filter(Boolean);

    const admin = account.roles.some(r => r.role === 'ADMIN');

    let role;

    if (review) {
        if (!admin) {
            fail(
                'ADMIN_REQUIRED',
                'Administrator access is required.',
                403
            );
        }

        for (const party of parties) {
            assertIndependent(account.id, party);
        }

        role = 'ADMIN';
    } else if (account.id === sub.order.buyerId) {
        role = 'BUYER';
    } else if (account.id === sub.sellerId) {
        role = 'SELLER';
    } else if (account.id === providerId) {
        role = 'LOGISTICS';
    } else if (admin) {
        role = 'ADMIN';
    } else {
        fail('NOT_FOUND', 'Order not found.', 404);
    }

    return {
        sub,
        role,
        providerId
    };
}

export async function caseContext(db, id, account, options = {}) {
    const row = await db.orm.public.Dispute
        .where({ id })
        .first();

    if (!row) {
        fail('NOT_FOUND', 'Problem report not found.', 404);
    }

    return {
        ...await subContext(db, row.sellerOrderId, account, options),
        row
    };
}

export async function lockCase(db, id, account, review = false) {
    const initial = await caseContext(db, id, account, { review });

    await db.orm.public.Order
        .where({ id: initial.sub.orderId })
        .forNoKeyUpdate()
        .first();

    await db.orm.public.SellerOrder
        .where({ id: initial.sub.id })
        .forNoKeyUpdate()
        .first();

    const context = await caseContext(db, id, account, { review });

    context.row = await db.orm.public.Dispute
        .where({ id })
        .forNoKeyUpdate()
        .first();

    return context;
}

export async function caseNotification(
    db,
    context,
    { actorId, title, body, eventKey, admins = true }
) {
    const recipients = new Map([
        [
            context.sub.order.buyerId,
            '/order-problems/' + context.row.id
        ],
        [
            context.sub.sellerId,
            '/order-problems/' + context.row.id
        ]
    ]);

    if (context.providerId) {
        recipients.set(
            context.providerId,
            '/order-problems/' + context.row.id
        );
    }

    if (admins) {
        // Keep recipients alive until the surrounding case transaction has queued its notifications.
        // Reading roles alone allowed account deletion between recipient selection and the FK insert.
        const reviewers = await db.orm.public.User
            .where({ isActive: true })
            .where(user =>
                user.roles.some(role =>
                    role.role.eq('ADMIN')
                )
            )
            .select('id')
            .orderBy(user => user.id.asc())
            .forShare()
            .all();

        for (const reviewer of reviewers) {
            if (!recipients.has(reviewer.id)) {
                recipients.set(
                    reviewer.id,
                    '/admin/disputes/' + context.row.id
                );
            }
        }
    }

    for (const [userId, href] of recipients) {
        if (userId !== actorId) {
            await notify(db, {
                userId,
                type: 'ORDER_PROBLEM',
                title,
                body,
                href,
                entityId: context.row.id,
                orderId: context.sub.orderId,
                eventKey: eventKey + ':' + userId
            });
        }
    }
}

export async function caseView(db, context) {
    const row = context.row;

    const evidence = await db.orm.public.DisputeEvidence
        .where({ disputeId: row.id })
        .select(
            'id',
            'uploadedById',
            'contentType',
            'sizeBytes',
            'createdAt',
            'purgedAt',
            'retentionExpiresAt'
        )
        .orderBy(e => e.createdAt.asc())
        .all();

    return {
        id: row.id,
        sellerOrderId: row.sellerOrderId,
        problemType: row.problemType || 'OTHER',
        status: row.status,
        reason: row.reason,
        finding: row.finding,
        financialActionRequired: row.financialActionRequired,
        resolutionNote: row.resolutionNote,
        resolvedAt: row.resolvedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        viewerRole: context.role,
        order: context.sub,
        legacyEvidenceUrls: context.role === 'ADMIN'
            ? row.evidenceUrls
            : [],
        evidence: evidence.map(item => ({
            ...item,
            url: item.purgedAt
                ? null
                : '/api/order-care/cases/' + row.id + '/evidence/' + item.id
        }))
    };
}

export function ownCases(db, account) {
    if (account.roles.some(r => r.role === 'ADMIN')) {
        return db.orm.public.Dispute;
    }

    return db.orm.public.Dispute.where(d =>
        d.sellerOrder.some(s =>
            or(
                s.sellerId.eq(account.id),
                s.order.some(o =>
                    o.buyerId.eq(account.id)
                ),
                s.deliveryPlan.some(p =>
                    p.logisticsProvider.some(l =>
                        l.userId.eq(account.id)
                    )
                )
            )
        )
    );
}

export async function closeRetention(db, id) {
    await db.orm.public.DisputeEvidence
        .where({ disputeId: id })
        .where(e => e.purgedAt.isNull())
        .updateAll({
            retentionExpiresAt: new Date(Date.now() + 90 * 86400000)
        });
}

export async function reviewCase(db, account, id, input) {
    return db.transaction(async tx => {
        const context = await lockCase(tx, id, account, true),
            row = context.row;

        if (!openCase(row)) {
            fail(
                'CASE_CLOSED',
                'This case review is already closed.'
            );
        }

        const closing = Boolean(input.finding),
            status = closing
                ? ({
                    BUYER: 'RESOLVED_FOR_BUYER',
                    SELLER: 'RESOLVED_FOR_SELLER',
                    SPLIT: 'RESOLVED_SPLIT',
                    NO_ACTION: 'CLOSED'
                })[input.finding]
                : input.status;

        const changed = requireChanged(
            await tx.orm.public.Dispute
                .where({
                    id,
                    updatedAt: new Date(input.expectedUpdatedAt)
                })
                .select(...caseFields)
                .update({
                    status,
                    resolutionNote: input.note,
                    ...(closing
                        ? {
                            finding: input.finding,
                            financialActionRequired: [
                                'BUYER',
                                'SPLIT'
                            ].includes(input.finding),
                            activeKey: null,
                            resolvedAt: new Date(),
                            resolvedById: account.id
                        }
                        : {})
                })
        );

        const entry = await tx.orm.public.DisputeReply.create({
            disputeId: id,
            authorId: account.id,
            authorRole: 'ADMIN',
            body: input.note,
            kind: closing ? 'FINDING' : 'STATUS',
            statusSnapshot: status,
            clientId: randomUUID()
        });

        if (closing) {
            await closeRetention(tx, id);
        }

        await audit(
            tx,
            account.id,
            closing ? 'DISPUTE_FINDING' : 'DISPUTE_CASEWORK',
            'Dispute',
            id,
            {
                from: row.status,
                to: status,
                note: input.note,
                finding: input.finding,
                financialActionRequired: changed.financialActionRequired
            }
        );

        await caseNotification(tx, context, {
            actorId: account.id,
            title: closing
                ? 'Problem report reviewed'
                : 'Problem report update',
            body: closing
                ? (
                    changed.financialActionRequired
                        ? 'A review finding was recorded. Any refund or financial action still needs separate processing.'
                        : 'An administrator recorded a review finding. Open your case to read the decision.'
                )
                : 'An administrator updated your case. Open it to see the requested response.',
            eventKey: 'case-review:' + entry.id
        });

        return changed;
    });
}

export async function purgeCaseEvidence(
    db,
    { caseId, now = new Date() } = {}
) {
    let query = db.orm.public.DisputeEvidence
        .where(e => e.retentionExpiresAt.lte(now))
        .where(e => e.purgedAt.isNull());

    if (caseId) {
        query = query.where({ disputeId: caseId });
    }

    const rows = await query
        .select('id', 'disputeId')
        .limit(100)
        .all();

    for (const row of rows) {
        await db.transaction(async tx => {
            const dispute = await tx.orm.public.Dispute
                .where({ id: row.disputeId })
                .forNoKeyUpdate()
                .first();

            if (!dispute || openCase(dispute)) {
                return;
            }

            const evidence = await tx.orm.public.DisputeEvidence
                .where({ id: row.id })
                .first();

            if (
                evidence.purgedAt ||
                !evidence.retentionExpiresAt ||
                evidence.retentionExpiresAt > now
            ) {
                return;
            }

            if (evidence.storageKey) {
                await removePrivate(evidence.storageKey);
            }

            await tx.orm.public.DisputeEvidence
                .where({ id: row.id })
                .update({
                    storageKey: null,
                    purgedAt: now
                });

            await audit(
                tx,
                null,
                'DISPUTE_EVIDENCE_PURGE',
                'DisputeEvidence',
                row.id,
                {
                    disputeId: row.disputeId
                }
            );
        });
    }

    return rows.length;
}