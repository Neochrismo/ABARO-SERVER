import { createReadCache } from "./read-cache.js";
const probes = new WeakMap();
export async function databaseReady(db, { timeoutMs = 3000 } = {}) {
  if (!probes.has(db)) probes.set(db, createReadCache({ maxEntries: 1 }));
  try {
    return await probes.get(db).get(
      "database",
      async () => {
        let timer;

        try {
          await Promise.race([
            db.orm.public.User.select("id").limit(1).all(),

            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(new Error("Readiness timeout")),
                timeoutMs,
              );
            }),
          ]);

          return true;
        } catch {
          throw new Error("Database unavailable");
        } finally {
          clearTimeout(timer);
        }
      },
      30000,
    );
  } catch {
    return false;
  }
}
