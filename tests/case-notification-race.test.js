import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../src/prisma/db.js";
import { caseNotification } from "../src/lib/order-care.js";

test("deleting an admin recipient cannot roll back a case notification transaction", async () => {
  const ids = [],
    entityId = randomUUID();
  let deletion;
  try {
    for (let index = 0; index < 3; index++) {
      const user = await db.orm.public.User.create({
        name: "Synthetic notification race",
        email: "notification-race-" + randomUUID() + "@example.invalid",
        emailVerifiedAt: new Date(),
        passwordHash: "not-a-login-hash",
      });
      ids.push(user.id);
    }
    const [buyerId, sellerId, reviewerId] = ids;
    await db.orm.public.UserRole.create({ userId: reviewerId, role: "ADMIN" });
    await db.transaction(async (tx) => {
      // Restrict the review-recipient lookup to this fixture; never notify real administrators.
      const scoped = {
        orm: {
          public: {
            EmailOutbox: tx.orm.public.EmailOutbox,
            User: {
              where: (condition) =>
                tx.orm.public.User.where(condition).where({ id: reviewerId }),
            },
            Notification: {
              create: async (input) => {
                if (input.userId === reviewerId) {
                  deletion = db.orm.public.User.where({
                    id: reviewerId,
                  }).delete();
                  const result = await Promise.race([
                    deletion.then(() => "deleted"),
                    new Promise((resolve) =>
                      setTimeout(() => resolve("held"), 1000),
                    ),
                  ]);
                  assert.equal(
                    result,
                    "held",
                    "The recipient must stay present until its notification commits.",
                  );
                }
                return tx.orm.public.Notification.create(input);
              },
            },
          },
        },
      };
      await caseNotification(
        scoped,
        {
          sub: { order: { buyerId }, sellerId, orderId: null },
          row: { id: entityId },
        },
        {
          actorId: null,
          title: "Synthetic case race",
          body: "Temporary automated notification test.",
          eventKey: "notification-race:" + entityId,
        },
      );
      assert.equal(
        (
          await tx.orm.public.Notification.where({
            userId: reviewerId,
            entityId,
          }).all()
        ).length,
        1,
      );
    });
    await deletion;
    assert.equal(
      await db.orm.public.User.where({ id: reviewerId }).first(),
      null,
    );
    assert.equal(
      (
        await db.orm.public.Notification.where({
          userId: buyerId,
          entityId,
        }).all()
      ).length,
      1,
    );
  } finally {
    if (deletion) await deletion.catch(() => {});
    await db.transaction(async (tx) => {
      await tx.orm.public.Notification.where({ entityId }).deleteAll();
      for (const id of ids) {
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).deleteAll();
      }
    });
    await db.close();
  }
});
