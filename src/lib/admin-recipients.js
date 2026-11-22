export function testNotificationsEnabled() {
  return (
    process.env.ABAROVIA_TEST_MODE === "true" ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.includes("--test")
  );
}

export async function adminRecipients(db) {
  let query = db.orm.public.User.where({ isActive: true }).where((user) =>
    user.roles.some((role) => role.role.eq("ADMIN")),
  );
  // Tests share a database with the hosted service. Never select real admins.
  if (testNotificationsEnabled())
    query = query.where((user) => user.email.ilike("%.invalid"));
  return query
    .select("id")
    .orderBy((user) => user.id.asc())
    .forShare()
    .all();
}
