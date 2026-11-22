import test from "node:test";
import assert from "node:assert/strict";
import {
  notificationSummary,
  complaintSummary,
} from "../src/lib/alert-content.js";
import { emailContent, queueEmail } from "../src/lib/email.js";
import {
  createOperationalReporter,
  operationalAlerts,
} from "../src/lib/admin-alerts.js";
import express from "express";
import request from "supertest";

test("withdrawal email explains the event, order reference, status and action", () => {
  const context = {
    sub: {
      orderId: "order-reference",
      sellerId: "seller",
      order: { buyerId: "buyer", paymentEnvironment: "SIMULATION" },
    },
    row: { id: "case-reference", status: "OPEN", problemType: "NOT_RECEIVED" },
  };
  const details = complaintSummary(context, {
    actorId: "buyer",
    eventKey: "case-withdraw:entry",
    title: "Problem report withdrawn",
  });
  const alert = notificationSummary({
    type: "ORDER_PROBLEM",
    title: "Problem report withdrawn",
    details,
    now: new Date("2026-11-22T12:00:00Z"),
  });
  const content = emailContent(
    {
      kind: "UPDATE",
      payload: JSON.stringify({
        title: "Problem report withdrawn",
        href: "/admin/disputes/case-reference",
        alert,
      }),
    },
    { origin: "https://abarovia.com" },
  );
  assert.match(content.subject, /\[Order complaint\]/);
  assert.match(content.text, /buyer withdrew/);
  assert.match(content.text, /not a website failure or security incident/);
  assert.match(content.text, /Closed/);
  assert.match(content.text, /Reported issue: Order not received/);
  assert.match(content.text, /order-reference/);
  assert.match(content.text, /No new complaint review/);
  assert.match(content.text, /Africa\/Lagos/);
  assert.match(content.text, /TEST ORDER/);
  assert.match(content.html, /Open ABAROVIA/);
});
test("message alerts never include private message text and HTML is escaped", () => {
  const alert = notificationSummary({
    type: "MESSAGE",
    title: "New message",
    body: "secret conversation text",
    entityId: "conversation-reference",
  });
  const content = emailContent(
    {
      kind: "UPDATE",
      payload: JSON.stringify({
        title: "<script>bad</script>",
        href: "//evil.example",
        alert,
      }),
    },
    { origin: "https://abarovia.com" },
  );
  assert(!content.text.includes("secret conversation text"));
  assert(!content.html.includes("<script>"));
  assert(content.html.includes("&lt;script&gt;"));
  assert(content.html.includes("https://abarovia.com/dashboard"));
  assert(!content.html.includes("//evil.example"));
});
test("test emails are marked and postponed before the transaction commits", async () => {
  const previous = process.env.ABAROVIA_TEST_MODE;
  process.env.ABAROVIA_TEST_MODE = "true";
  let stored;
  try {
    await queueEmail(
      {
        orm: {
          public: {
            User: {
              where: () => ({
                select: () => ({
                  first: async () => ({ email: "test@example.invalid" }),
                }),
              }),
            },
            EmailOutbox: {
              create: async (value) => {
                stored = value;
                return value;
              },
            },
          },
        },
      },
      {
        userId: "test-user",
        eventKey: "test-event",
        kind: "UPDATE",
        payload: { title: "test" },
      },
    );
    assert.equal(JSON.parse(stored.payload).testDelivery, true);
    assert(stored.nextAttemptAt > new Date("2099-01-01"));
  } finally {
    previous === undefined
      ? delete process.env.ABAROVIA_TEST_MODE
      : (process.env.ABAROVIA_TEST_MODE = previous);
  }
});
function fakeDatabase(onEmail = () => {}) {
  const notes = [],
    emails = [];
  const query = {
    where() {
      return this;
    },
    select() {
      return this;
    },
    orderBy() {
      return this;
    },
    forShare() {
      return this;
    },
    async first() {
      return { email: "admin@example.invalid" };
    },
    async all() {
      return [{ id: "admin-user" }];
    },
  };
  const tx = {
    orm: {
      public: {
        User: query,
        Notification: {
          async create(value) {
            notes.push(value);
            return value;
          },
        },
        EmailOutbox: {
          async create(value) {
            emails.push(value);
            onEmail(value);
            return value;
          },
        },
      },
    },
  };
  return { notes, emails, transaction: async (callback) => callback(tx) };
}
test("website failures are classified and deduplicated while normal signed-out checks are ignored", async () => {
  const db = fakeDatabase();
  let time = 0;
  const report = createOperationalReporter({ db, now: () => time });
  await report({ path: "/api/auth/me", status: 401, method: "GET" });
  assert.equal(db.notes.length, 0);
  await report({ path: "/api/catalogue-products", status: 503, method: "GET" });
  await report({ path: "/api/catalogue-products", status: 503, method: "GET" });
  assert.equal(db.notes.length, 1);
  assert.equal(db.notes[0].type, "WEBSITE_FAILURE");
  assert.match(db.notes[0].body, /Product catalogue/);
  assert.match(JSON.parse(db.emails[0].payload).alert.summary, /HTTP 503/);
  time = 15 * 60 * 1000;
  await report({ path: "/api/catalogue-products", status: 500, method: "GET" });
  assert.equal(db.notes.length, 2);
});
test("repeated blocked admin access warns without claiming a confirmed hack", async () => {
  const db = fakeDatabase(),
    report = createOperationalReporter({ db, now: () => 0 });
  for (let i = 0; i < 4; i++)
    await report({ path: "/api/admin/users", status: 403, method: "GET" });
  assert.equal(db.notes.length, 0);
  await report({ path: "/api/admin/users", status: 403, method: "GET" });
  assert.equal(db.notes.length, 1);
  assert.equal(db.notes[0].type, "SECURITY_ALERT");
  assert.match(db.notes[0].body, /not confirmation/);
  await report({ path: "/api/auth/login", status: 429, method: "POST" });
  assert.equal(db.notes.length, 2);
});
test("alert queue failures do not escape into website responses", async () => {
  let logged = false;
  const report = createOperationalReporter({
    db: {
      transaction: async () => {
        throw Error("database unavailable");
      },
    },
    logger: {
      error() {
        logged = true;
      },
    },
  });
  await assert.doesNotReject(
    report({ path: "/api/orders", status: 500, method: "POST" }),
  );
  assert.equal(logged, true);
});
test("mounted middleware preserves response and correlates the alert without private query values", async () => {
  let delivered;
  const ready = new Promise((resolve) => (delivered = resolve));
  const db = fakeDatabase(delivered),
    app = express();
  app.use("/api", operationalAlerts({ db }));
  app.get("/api/catalogue", (_req, res) =>
    res.status(503).json({ error: "unavailable" }),
  );
  const response = await request(app)
    .get("/api/catalogue?private=must-not-appear")
    .expect(503);
  const queued = await ready;
  const payload = JSON.parse(queued.payload);
  assert.match(response.headers["x-request-id"], /^[a-f0-9-]{36}$/);
  assert(payload.alert.reference.includes(response.headers["x-request-id"]));
  assert(!queued.payload.includes("must-not-appear"));
  assert.equal(db.notes[0].type, "WEBSITE_FAILURE");
});
