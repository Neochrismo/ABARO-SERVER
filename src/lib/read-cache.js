import { requestWork } from "./request-work.js";
export function createReadCache({
  maxEntries = 100,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  let generation = 0;
  return {
    async get(key, load, ttlMs) {
      const existing = entries.get(key);
      if (existing && (existing.promise || existing.expiresAt > now())) {
        entries.delete(key);
        entries.set(key, existing);
        return existing.promise || existing.value;
      }
      entries.delete(key);
      const version = generation,
        entry = {};
      entry.promise = Promise.resolve()
        .then(load)
        .then(
          (value) => {
            if (generation === version && entries.get(key) === entry) {
              entry.value = value;
              entry.expiresAt = now() + ttlMs;
              delete entry.promise;
            }
            return value;
          },
          (error) => {
            if (entries.get(key) === entry) entries.delete(key);
            throw error;
          },
        );
      entries.set(key, entry);
      while (entries.size > maxEntries)
        entries.delete(entries.keys().next().value);
      return entry.promise;
    },
    clear() {
      generation++;
      entries.clear();
    },
    deleteMatching(predicate) {
      for (const key of entries.keys()) if (predicate(key)) entries.delete(key);
    },
  };
}

const scopes = new WeakMap();
export function readCaches(db) {
  if (!scopes.has(db))
    scopes.set(db, {
      catalogue: createReadCache(),
      unread: createReadCache({ maxEntries: 500 }),
    });
  return scopes.get(db);
}
export function invalidateReadCaches(db) {
  const caches = scopes.get(db);
  caches?.catalogue.clear();
  caches?.unread.clear();
}

export function afterSuccessfulMutation({ db, onMutation = () => {} }) {
  return (req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const work = { emailQueued: false };
    const path = req.originalUrl.split("?")[0];
    res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const caches = readCaches(db);
      if (
        work.emailQueued ||
        /^\/api\/(notifications|messages|order-care|admin\/order-care)(\/|$)/.test(
          path,
        )
      )
        caches.unread.clear();
      if (path.startsWith("/api/admin/catalogue")) caches.catalogue.clear();
      else if (
        /^\/api\/(admin|seller\/products|seller\/profile|checkout|orders|seller-orders|payments|order-care)(\/|$)/.test(
          path,
        )
      )
        caches.catalogue.deleteMatching((key) => key.startsWith("products:"));
      // The HTTP response is finished only after the transaction commits.
      if (work.emailQueued) onMutation();
    });
    requestWork.run(work, next);
  };
}
