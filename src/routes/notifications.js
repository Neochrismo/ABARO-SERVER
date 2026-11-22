import { readCaches } from "../lib/read-cache.js";
import { Router } from "express";
import { z } from "zod";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { requireSession, requireOrigin } from "../middleware/session.js";
import { visibleNotifications } from "../lib/notifications.js";
export function notificationsRouter({ db, origins }) {
  const router = Router();
  router.use(requireOrigin(origins), requireSession(db));
  router.get("/summary", async (req, res) => {
    // Authentication above stays fresh; only these two read-only counts are cached.
    const data = await readCaches(db).unread.get(
      req.account.id,
      async () => {
        const unread = visibleNotifications(db, req.account.id).where((n) =>
          n.readAt.isNull(),
        );
        const [alerts, messages] = await Promise.all([
          unread.aggregate((n) => ({ total: n.count() })),
          db.orm.public.Message.where((m) =>
            and(m.readAt.isNull(), m.senderId.neq(req.account.id)),
          )
            .where((m) =>
              m.conversation.some((c) =>
                or(c.buyerId.eq(req.account.id), c.sellerId.eq(req.account.id)),
              ),
            )
            .aggregate((m) => ({ total: m.count() })),
        ]);
        return {
          unreadNotifications: alerts.total,
          unreadMessages: messages.total,
        };
      },
      15000,
    );
    res.set("Cache-Control", "private, no-store").json({ data });
  });
  router.get("/", async (req, res) => {
    const { page } = z
        .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
        .strict()
        .parse(req.query),
      query = visibleNotifications(db, req.account.id);
    const [data, total] = await Promise.all([
      query
        .select(
          "id",
          "type",
          "title",
          "body",
          "href",
          "entityId",
          "readAt",
          "createdAt",
        )
        .orderBy([(n) => n.createdAt.desc(), (n) => n.id.desc()])
        .limit(25)
        .offset((page - 1) * 25)
        .all(),
      query.aggregate((n) => ({ total: n.count() })),
    ]);
    res.json({
      data,
      pagination: {
        page,
        total: total.total,
        hasNextPage: page * 25 < total.total,
      },
    });
  });
  router.post("/read-all", async (req, res) => {
    z.object({}).strict().parse(req.body);
    const now = new Date();
    await visibleNotifications(db, req.account.id)
      .where((n) => and(n.readAt.isNull(), n.createdAt.lte(now)))
      .updateAll({ readAt: now });
    res.json({ data: { read: true } });
  });
  router.post("/:id/read", async (req, res) => {
    z.object({}).strict().parse(req.body);
    const row = await visibleNotifications(db, req.account.id)
      .where({ id: z.string().uuid().parse(req.params.id) })
      .first();
    if (!row)
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Notification not found." },
      });
    if (!row.readAt)
      await db.orm.public.Notification.where({
        id: row.id,
        userId: req.account.id,
      }).update({ readAt: new Date() });
    res.json({ data: { read: true } });
  });
  return router;
}
