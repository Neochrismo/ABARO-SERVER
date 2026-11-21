// Keep synthetic outbox rows outside the hosted worker's delivery window.
// This runs inside the creating transaction, before another worker can see them.
export function isolatedEmailDatabase(db) {
  return {
    orm: db.orm,
    transaction: (callback) =>
      db.transaction(async (tx) => {
        const result = await callback(tx);
        const rows = await tx.orm.public.EmailOutbox.where((row) =>
          row.createdAt.gte(new Date(Date.now() - 60000)),
        )
          .include("user")
          .all();
        for (const row of rows) {
          if (row.user?.email.endsWith(".invalid")) {
            await tx.orm.public.EmailOutbox.where({ id: row.id }).update({
              createdAt: new Date("2000-01-01T00:00:00Z"),
            });
          }
        }
        return result;
      }),
  };
}
