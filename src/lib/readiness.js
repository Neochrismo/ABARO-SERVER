export async function databaseReady(db, { timeoutMs = 3000 } = {}) {
    let timer;

    try {
        await Promise.race([
            db.orm.public.User
                .select('id')
                .limit(1)
                .all(),

            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('Readiness timeout')),
                    timeoutMs
                );
            })
        ]);

        return true;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}