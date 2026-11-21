export function mediaRange(header, size) {
    if (!header) {
        return {
            start: 0,
            end: size - 1,
            partial: false
        };
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(header);

    if (
        !match ||
        (!match[1] && !match[2]) ||
        size <= 0
    ) {
        return null;
    }

    const first = match[1] ? Number(match[1]) : null;
    const last = match[2] ? Number(match[2]) : null;

    if (
        (first !== null && !Number.isSafeInteger(first)) ||
        (last !== null && !Number.isSafeInteger(last))
    ) {
        return null;
    }

    if (first === null) {
        return last > 0
            ? {
                start: Math.max(0, size - last),
                end: size - 1,
                partial: true
            }
            : null;
    }

    if (
        first >= size ||
        (last !== null && last < first)
    ) {
        return null;
    }

    return {
        start: first,
        end: Math.min(last ?? size - 1, size - 1),
        partial: true
    };
}