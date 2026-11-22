import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../src/prisma/db.js";
import { adminRecipients } from "../src/lib/admin-recipients.js";
import { queueEmail, processEmails } from "../src/lib/email.js";

test("test alerts exclude normal admin accounts and can only use injected senders", async () => {
  const users = [];
  try {
    async function account(suffix) {
      const user = await db.orm.public.User.create({
        name: "Synthetic alert isolation fixture",
        email: `alert-isolation-${randomUUID()}@example.${suffix}`,
        emailVerifiedAt: new Date(),
        passwordHash: "not-a-login-hash",
      });
      users.push(user.id);
      await db.orm.public.UserRole.create({ userId: user.id, role: "ADMIN" });
      return user;
    }
    const fixture = await account("invalid"),
      normal = await account("test");
    const recipients = await db.transaction((tx) => adminRecipients(tx));
    assert(recipients.some((user) => user.id === fixture.id));
    assert(!recipients.some((user) => user.id === normal.id));
    const payload = {
      title: "Synthetic complaint update",
      href: "/notifications",
      alert: {
        category: "Order complaint",
        summary: "Synthetic report closed.",
        action: "Review the fixture.",
      },
    };
    assert.equal(
      await queueEmail(db, {
        userId: normal.id,
        eventKey: "test-real-block:" + randomUUID(),
        kind: "UPDATE",
        payload,
      }),
      null,
    );
    assert.equal(
      (await db.orm.public.EmailOutbox.where({ userId: normal.id }).all())
        .length,
      0,
    );
    const queued = await queueEmail(db, {
      userId: fixture.id,
      eventKey: "test-fixture:" + randomUUID(),
      kind: "UPDATE",
      payload,
    });
    assert(new Date(queued.nextAttemptAt) > new Date("2099-01-01"));
    assert.equal(JSON.parse(queued.payload).testDelivery, true);
    const messages = [];
    const result = await processEmails(db, {
      userId: fixture.id,
      env: {
        ...process.env,
        EMAIL_DELIVERY_START_AT: undefined,
        EMAIL_SITE_URL: "https://abarovia.com",
        EMAIL_FROM: "ABAROVIA <noreply@abarovia.com>",
      },
      send: async (message) => {
        messages.push(message);
        return { data: { id: "synthetic-provider-id" } };
      },
    });
    assert.equal(result.sent, 1);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].to, [fixture.email]);
    assert.match(messages[0].subject, /Order complaint/);
  } finally {
    for (const id of users) {
      await db.orm.public.EmailOutbox.where({ userId: id }).deleteAll();
      await db.orm.public.UserRole.where({ userId: id }).deleteAll();
      await db.orm.public.User.where({ id }).delete();
    }
    await db.close();
  }
});
