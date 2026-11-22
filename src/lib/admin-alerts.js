import { randomUUID } from "node:crypto";
import { adminRecipients } from "./admin-recipients.js";
import { notify } from "./notifications.js";
import { isUniqueError } from "../middleware/session.js";
import { readCaches } from "./read-cache.js";

export async function alertAdministrators(
  db,
  {
    type,
    title,
    summary,
    action,
    reference,
    href = "/notifications",
    eventKey,
  },
) {
  for (const user of await adminRecipients(db)) {
    await notify(db, {
      userId: user.id,
      type,
      title,
      body:
        summary +
        (reference ? " Reference: " + reference + "." : "") +
        " Next step: " +
        action,
      href,
      entityId: reference || randomUUID(),
      eventKey: eventKey + ":" + user.id,
      emailDetails: {
        summary,
        action,
        reference,
        severity: "Attention required",
      },
    });
  }
}

export function createOperationalReporter({
  db,
  logger = console,
  now = () => Date.now(),
  onQueued = () => {},
}) {
  const windows = new Map();
  const windowMs = 15 * 60 * 1000;
  return async function report({ path, status, method, requestId }) {
    const security =
      (status === 429 && path === "/api/auth/login") ||
      (status === 403 && path.startsWith("/api/admin"));
    if (status < 500 && !security) return;
    const category = security ? "SECURITY_ALERT" : "WEBSITE_FAILURE";
    const area = path.startsWith("/api/auth")
      ? "Sign-in and account access"
      : path.startsWith("/api/admin")
        ? "Administrator dashboard"
        : path.startsWith("/api/seller/verification")
          ? "Seller identity verification"
          : path.startsWith("/api/media")
            ? "Product media"
            : path.startsWith("/api/catalogue") ||
                path.startsWith("/api/categories")
              ? "Product catalogue"
              : path.startsWith("/api/logistics")
                ? "Logistics service"
                : path.startsWith("/api/order") ||
                    path.startsWith("/api/payments")
                  ? "Orders and payments"
                  : "Website API";
    const bucket = Math.floor(now() / windowMs);
    const key = category + ":" + area + ":" + bucket;
    for (const [old, value] of windows)
      if (value.bucket !== bucket) windows.delete(old);
    const state = windows.get(key) || { bucket, count: 0, sent: false };
    state.count++;
    windows.set(key, state);
    if (
      state.sent ||
      state.retryAfter > now() ||
      (security && status === 403 && state.count < 5)
    )
      return;
    state.sent = true;
    try {
      await db.transaction((tx) =>
        alertAdministrators(tx, {
          type: category,
          title: security
            ? "Repeated access attempts were blocked"
            : "A website request failed",
          summary: security
            ? `${area}: the service blocked repeated access attempts (HTTP ${status}). This is a security warning, not confirmation that the website was hacked.`
            : `${area}: a ${method} request returned HTTP ${status}. That request failed; this does not by itself mean the whole website is offline.`,
          action: security
            ? "Review the access logs and affected accounts. Do not assume an account is compromised without further evidence."
            : "Check Render application logs and database/storage availability. Retry the affected workflow after resolving the cause.",
          reference: area + (requestId ? "; request " + requestId : ""),
          eventKey: "operational:" + key,
        }),
      );
      readCaches(db).unread.clear();
      onQueued();
    } catch (error) {
      if (!isUniqueError(error)) {
        state.sent = false;
        state.retryAfter = now() + 60000;
        logger.error(
          { code: "ADMIN_ALERT_QUEUE_FAILED" },
          "Could not queue an administrator alert",
        );
      }
    }
  };
}

export function operationalAlerts({ db, logger, onQueued }) {
  const report = createOperationalReporter({ db, logger, onQueued });
  return (req, res, next) => {
    const path = req.originalUrl.split("?")[0];
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set("X-Request-Id", requestId);
    res.once("finish", () => {
      void report({
        path,
        status: res.statusCode,
        method: req.method,
        requestId,
      });
    });
    next();
  };
}
