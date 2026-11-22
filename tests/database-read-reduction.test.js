import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { createHash } from "node:crypto";
import {
  createReadCache,
  readCaches,
  afterSuccessfulMutation,
} from "../src/lib/read-cache.js";
import { markEmailQueued } from "../src/lib/request-work.js";
import { createAdaptiveWorker } from "../src/lib/adaptive-worker.js";
import { databaseReady } from "../src/lib/readiness.js";
import { createApp } from "../src/app.js";

test("concurrent catalogue loads share one query, expire, and remain bounded", async () => {
  let now = 0,
    reads = 0;
  const cache = createReadCache({ maxEntries: 2, now: () => now });
  const load = async () => ++reads;
  assert.deepEqual(
    await Promise.all(
      Array.from({ length: 20 }, () => cache.get("catalogue", load, 30)),
    ),
    Array(20).fill(1),
  );
  assert.equal(reads, 1);
  now = 31;
  assert.equal(await cache.get("catalogue", load, 30), 2);
  await cache.get("two", load, 30);
  await cache.get("three", load, 30);
  await cache.get("catalogue", load, 30);
  assert.equal(reads, 5);
});
test("an invalidated in-flight read cannot repopulate stale cache data", async () => {
  const cache = createReadCache();
  let finish;
  const old = cache.get(
    "key",
    () => new Promise((resolve) => (finish = resolve)),
    1000,
  );
  await Promise.resolve();
  cache.clear();
  assert.equal(await cache.get("key", async () => "new", 1000), "new");
  finish("old");
  assert.equal(await old, "old");
  assert.equal(await cache.get("key", () => assert.fail(), 1000), "new");
  await assert.rejects(
    cache.get(
      "failure",
      async () => {
        throw Error("temporary");
      },
      1000,
    ),
  );
  assert.equal(
    await cache.get("failure", async () => "recovered", 1000),
    "recovered",
  );
});
test("readiness coalesces health pings; failures are not cached as successes", async () => {
  let reads = 0;
  const db = {
    orm: {
      public: {
        User: {
          select: () => ({
            limit: () => ({
              all: async () => {
                reads++;
                return [];
              },
            }),
          }),
        },
      },
    },
  };
  assert(
    (
      await Promise.all(Array.from({ length: 20 }, () => databaseReady(db)))
    ).every(Boolean),
  );
  assert.equal(reads, 1);
  await databaseReady(db);
  assert.equal(reads, 1);
  let broken = true;
  const retryDb = {
    orm: {
      public: {
        User: {
          select: () => ({
            limit: () => ({
              all: async () => {
                if (broken) throw Error("offline");
                return [];
              },
            }),
          }),
        },
      },
    },
  };
  assert.equal(await databaseReady(retryDb), false);
  broken = false;
  assert.equal(await databaseReady(retryDb), true);
});
test("successful committed writes invalidate reads and wake email only when mail was queued", async () => {
  const db = {},
    cache = readCaches(db).catalogue,
    app = express();
  let wakes = 0,
    value = 1;
  app.use(afterSuccessfulMutation({ db, onMutation: () => wakes++ }));
  app.get("/data", async (_req, res) =>
    res.json(await cache.get("data", async () => ({ value }), 60000)),
  );
  app.post("/api/admin/catalogue/categories", (_req, res) => {
    value++;
    markEmailQueued();
    res.json({ ok: true });
  });
  app.post("/failed", (_req, res) => {
    markEmailQueued();
    res.status(409).json({ ok: false });
  });
  assert.equal((await request(app).get("/data")).body.value, 1);
  await request(app).post("/api/admin/catalogue/categories").expect(200);
  assert.equal(wakes, 1);
  assert.equal((await request(app).get("/data")).body.value, 2);
  await request(app).post("/failed").expect(409);
  assert.equal(wakes, 1);
});
test("idle email work backs off, wakes promptly, never overlaps and stops cleanly", async () => {
  const timers = new Map();
  let id = 0;
  const delays = [];
  let calls = 0,
    finish;
  const worker = createAdaptiveWorker({
    minDelay: 10,
    maxDelay: 40,
    task: async () => {
      calls++;
      if (calls === 3) return new Promise((resolve) => (finish = resolve));
      return false;
    },
    setTimer: (fn, delay) => {
      timers.set(++id, fn);
      delays.push(delay);
      return id;
    },
    clearTimer: (key) => timers.delete(key),
  });
  async function tick() {
    const [key, fn] = timers.entries().next().value;
    timers.delete(key);
    await fn();
  }
  worker.start();
  await tick();
  await tick();
  assert.deepEqual(delays, [0, 20, 40]);
  worker.wake();
  assert.equal(delays.at(-1), 100);
  const pending = tick();
  await Promise.resolve();
  worker.wake();
  worker.wake();
  assert.equal(calls, 3);
  finish(false);
  await pending;
  assert.equal(delays.at(-1), 100);
  worker.stop();
  assert.equal(timers.size, 0);
});

test("real API routes cache public browsing and isolate badge counts while rechecking sessions", async () => {
  const counts = {
    categories: 0,
    products: 0,
    totals: 0,
    sessions: 0,
    notifications: 0,
    messages: 0,
  };
  const unread = { a: 3, b: 7 };
  const active = { a: true, b: true };
  const tokenA = "a".repeat(64),
    tokenB = "b".repeat(64),
    hash = (value) => createHash("sha256").update(value).digest("hex");
  const chain = (end) => ({
    select() {
      return this;
    },
    orderBy() {
      return this;
    },
    include() {
      return this;
    },
    where() {
      return this;
    },
    limit() {
      return this;
    },
    offset() {
      return this;
    },
    ...end,
  });
  const db = {
    orm: {
      public: {
        Category: chain({
          async all() {
            counts.categories++;
            return [
              { id: "category", name: "Food", slug: "food", subcategories: [] },
            ];
          },
        }),
        CatalogueProduct: chain({
          async all() {
            counts.products++;
            return [
              { id: "product", name: "Rice", slug: "rice", listings: [] },
            ];
          },
          async aggregate() {
            counts.totals++;
            return { total: 1 };
          },
        }),
        RefreshToken: {
          where(condition) {
            return chain({
              async first() {
                counts.sessions++;
                const id =
                  condition.tokenHash === hash(tokenA)
                    ? "a"
                    : condition.tokenHash === hash(tokenB)
                      ? "b"
                      : null;
                return id
                  ? {
                      user: {
                        id,
                        isActive: active[id],
                        emailVerifiedAt: new Date(),
                        roles: [],
                      },
                    }
                  : null;
              },
            });
          },
        },
        Notification: {
          where({ userId }) {
            return chain({
              async aggregate() {
                counts.notifications++;
                return { total: unread[userId] };
              },
              async updateAll() {
                unread[userId] = 0;
                return 1;
              },
            });
          },
        },
        Message: chain({
          async aggregate() {
            counts.messages++;
            return { total: 2 };
          },
        }),
      },
    },
  };
  const app = createApp({ db });
  const call = (token) =>
    request(app)
      .get("/api/notifications/summary")
      .set("Cookie", "nostra_session=" + token);
  await Promise.all(
    Array.from({ length: 10 }, () =>
      request(app).get("/api/categories").expect(200),
    ),
  );
  assert.equal(counts.categories, 1);
  await request(app)
    .get("/api/catalogue-products?limit=1")
    .expect(200)
    .expect("X-Data-Cache", "MISS");
  await request(app)
    .get("/api/catalogue-products?limit=1")
    .expect(200)
    .expect("X-Data-Cache", "HIT");
  assert.equal(counts.products, 1);
  assert.equal(counts.totals, 1);
  assert.equal((await call(tokenA)).body.data.unreadNotifications, 3);
  assert.equal((await call(tokenA)).body.data.unreadNotifications, 3);
  assert.equal((await call(tokenB)).body.data.unreadNotifications, 7);
  assert.equal(counts.sessions, 3);
  assert.equal(counts.notifications, 2);
  assert.equal(counts.messages, 2);
  await request(app).get("/api/notifications/summary").expect(401);
  assert.equal(counts.notifications, 2);
  const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173")
    .split(",")[0]
    .trim();
  await request(app)
    .post("/api/notifications/read-all")
    .set("Origin", origin)
    .set("Cookie", "nostra_session=" + tokenA)
    .send({})
    .expect(200);
  assert.equal((await call(tokenA)).body.data.unreadNotifications, 0);
  assert.equal(counts.notifications, 3);
  active.a = false;
  await call(tokenA).expect(401);
  assert.equal(counts.notifications, 3);
});
