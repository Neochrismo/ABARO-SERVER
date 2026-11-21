export function orderProgress(statuses) {
    if (statuses.includes('DISPUTED')) {
        return 'DISPUTED';
    }

    const active = statuses.filter(
        status => status !== 'CANCELLED'
    );

    if (!active.length) {
        return 'CANCELLED';
    }

    if (active.every(status => status === 'COMPLETED')) {
        return 'COMPLETED';
    }

    const delivered = status =>
        ['DELIVERED', 'COMPLETED'].includes(status);

    if (active.every(delivered)) {
        return 'DELIVERED';
    }

    if (active.some(delivered)) {
        return 'PARTIALLY_DELIVERED';
    }

    if (active.every(status => status === 'SHIPPED')) {
        return 'SHIPPED';
    }

    if (active.some(status => status === 'SHIPPED')) {
        return 'PARTIALLY_SHIPPED';
    }

    return 'PROCESSING';
}