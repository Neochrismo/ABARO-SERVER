import { ShopError } from "./shop-settings.js";

// ==================================================
// DASHBOARD ACCESS ERRORS
// ==================================================

const sellerDashboardError = () =>
  new ShopError(
    "SELLER_DASHBOARD_INACTIVE",
    "Your seller dashboard needs administrator approval and activation. Complete seller verification in Profile Settings.",
    403,
  );

const logisticsDashboardError = () =>
  new ShopError(
    "LOGISTICS_DASHBOARD_INACTIVE",
    "Your logistics dashboard needs administrator approval and activation. Check your application status.",
    403,
  );

// ==================================================
// SELLER DASHBOARD AUTHORIZATION
// ==================================================

export async function requireSellerDashboard(
  db,
  userId,
  { lock = false } = {},
) {
  if (!userId) {
    throw sellerDashboardError();
  }

  let query = db.orm.public.SellerProfile.where({ sellerId: userId });

  if (lock) {
    query = query.forNoKeyUpdate();
  }

  const profile = await query.first();

  if (
    !profile ||
    profile.deletedAt ||
    profile.verificationStatus !== "VERIFIED" ||
    !profile.dashboardEnabled
  ) {
    throw sellerDashboardError();
  }

  // Confirm that the underlying user account
  // is still active.
  let userQuery = db.orm.public.User.where({ id: userId });

  if (lock) {
    userQuery = userQuery.forNoKeyUpdate();
  }

  const user = await userQuery.first();

  if (!user || !user.isActive) {
    throw sellerDashboardError();
  }

  return profile;
}

// ==================================================
// LOGISTICS DASHBOARD AUTHORIZATION
// ==================================================

export async function requireLogisticsDashboard(
  db,
  userId,
  { lock = false } = {},
) {
  if (!userId) {
    throw logisticsDashboardError();
  }

  // Use the same lock order as checkout: account first, then provider.
  if (lock)
    await db.orm.public.User.where({ id: userId }).forNoKeyUpdate().first();
  let query = db.orm.public.LogisticsProvider.where({ userId });

  if (lock) {
    query = query.forNoKeyUpdate();
  }

  const provider = await query.first();

  if (
    !provider ||
    provider.verificationStatus !== "VERIFIED" ||
    !provider.dashboardEnabled
  ) {
    throw logisticsDashboardError();
  }

  // isActive controls availability for new deliveries. A provider who pauses
  // availability still needs this dashboard to finish jobs and resume service.
  // Administrator suspension is enforced by dashboardEnabled above.

  // Ensure a suspended or deactivated user
  // cannot access the logistics dashboard.
  let userQuery = db.orm.public.User.where({ id: userId });

  if (lock) {
    userQuery = userQuery.forNoKeyUpdate();
  }

  const user = await userQuery.first();

  if (!user || !user.isActive) {
    throw logisticsDashboardError();
  }

  return provider;
}
