import {
  lockProviderCapacity,
  coordinatesInput,
  shipmentFor,
  priceShipment,
  activeReservations,
  optionSignature,
  readRateCard,
} from "./shipment.js";

import { z } from "zod";
import { ShopError } from "./shop-settings.js";
import { cents, decimal, digest } from "./commerce.js";

// --------------------------------------------------
// VALIDATION
// --------------------------------------------------

export const destinationInput = z
  .object({
    coordinates: coordinatesInput.optional(),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
    region: z.string().trim().min(1).max(100),
    city: z.string().trim().min(1).max(100),
  })
  .strict();

export const pickupInput = destinationInput
  .extend({
    address: z.string().trim().min(5).max(250),
    contactName: z.string().trim().min(2).max(100),
    contactPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,25}$/),
  })
  .strict();

const fail = (code, message, status = 409) => {
  throw new ShopError(code, message, status);
};

const fold = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export const normalizedDestination = (value) => ({
  ...(value.coordinates ? { coordinates: value.coordinates } : {}),
  country: String(value.country).toUpperCase(),
  region: fold(value.region),
  city: fold(value.city),
});

export function matchesDestination(option, destination) {
  return (
    option.country === destination.country.toUpperCase() &&
    (!option.region || fold(option.region) === fold(destination.region)) &&
    (!option.city || fold(option.city) === fold(destination.city))
  );
}

// --------------------------------------------------
// FIELDS
// --------------------------------------------------

export const deliveryFields = [
  "estimatedMinutesMin",
  "estimatedMinutesMax",
  "id",
  "profileId",
  "name",
  "country",
  "region",
  "city",
  "currency",
  "fee",
  "estimatedDaysMin",
  "estimatedDaysMax",
  "isActive",
  "updatedAt",
];

export const routeFields = [
  "rateCard",
  "estimatedMinutesMin",
  "estimatedMinutesMax",
  "id",
  "providerId",
  "originCountry",
  "originRegion",
  "originCity",
  "country",
  "region",
  "city",
  "currency",
  "fee",
  "estimatedDaysMin",
  "estimatedDaysMax",
  "isActive",
  "updatedAt",
];

// --------------------------------------------------
// DELIVERY SNAPSHOTS
// --------------------------------------------------

export function deliveryView(row) {
  return {
    ...row,
    fee: String(row.fee),
  };
}

export function deliverySnapshot(row) {
  return {
    optionId: row.id,
    name: row.name,
    country: row.country,
    region: row.region,
    city: row.city,
    currency: row.currency,
    fee: decimal(cents(row.fee), 2),
    estimatedMinutesMin: row.estimatedMinutesMin ?? row.estimatedDaysMin * 1440,
    estimatedMinutesMax: row.estimatedMinutesMax ?? row.estimatedDaysMax * 1440,
    estimatedDaysMin: row.estimatedDaysMin,
    estimatedDaysMax: row.estimatedDaysMax,
    version: new Date(row.updatedAt).toISOString(),
  };
}

export function pickupOf(profile) {
  try {
    const value = JSON.parse(profile?.pickupLocation || "null");

    const result = pickupInput.safeParse(value);

    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------
// PROVIDER ROUTE MATCHING
// --------------------------------------------------

export function routeMatches(area, pickup, destination) {
  return Boolean(
    pickup &&
    area.originCountry &&
    area.currency &&
    area.fee !== null &&
    area.fee !== undefined &&
    area.estimatedDaysMin != null &&
    area.estimatedDaysMax != null &&
    matchesDestination(area, destination) &&
    matchesDestination(
      {
        country: area.originCountry,
        region: area.originRegion,
        city: area.originCity,
      },
      pickup,
    ),
  );
}

export function providerOption(area, provider) {
  return {
    ...deliverySnapshot(area),
    optionId: `provider:${area.id}`,
    method: "BUYER_SELECTED_LOGISTICS",
    providerId: provider.id,
    providerName: provider.displayName,
    providerRatingAvg: provider.ratingAvg,
    providerRatingCount: provider.ratingCount,
    name: provider.displayName,
    providerVersion: new Date(provider.updatedAt).toISOString(),
    originCountry: area.originCountry,
    originRegion: area.originRegion,
    originCity: area.originCity,
  };
}

export async function providerChoices(
  db,
  pickup,
  destination,
  currency,
  shipment,
  pendingReservations = [],
) {
  if (!pickup || !shipment?.ready) return [];

  const rows = await db.orm.public.LogisticsServiceArea.where({
    isActive: true,
    country: destination.country,
    originCountry: pickup.country,
    currency,
  })
    .select(...routeFields)
    .include("provider", (p) =>
      p
        .select(
          "id",
          "userId",
          "displayName",
          "ratingAvg",
          "ratingCount",
          "verificationStatus",
          "dashboardEnabled",
          "isActive",
          "updatedAt",
        )
        .include("user", (u) => u.select("isActive")),
    )
    .all();

  const choices = [];
  const loads = new Map();
  const fleets = new Map();
  for (const area of rows) {
    if (!loads.has(area.providerId))
      loads.set(area.providerId, await activeReservations(db, area.providerId));
  }
  for (const area of rows) {
    const allowed = ((area) => {
      const provider = area.provider;

      return (
        provider &&
        provider.user?.isActive &&
        provider.isActive &&
        provider.dashboardEnabled &&
        provider.verificationStatus === "VERIFIED" &&
        routeMatches(area, pickup, destination)
      );
    })(area);
    if (
      !allowed ||
      (shipment.urgent &&
        (area.estimatedMinutesMax ?? area.estimatedDaysMax * 1440) > 1440)
    )
      continue;
    const reservations = [
      ...loads.get(area.providerId),
      ...pendingReservations.filter((r) => r.providerId === area.providerId),
    ];
    const routeFleet = readRateCard(area.rateCard)?.vehicles || [];
    if (
      reservations.some(
        (load) => !routeFleet.some((v) => v.id === load.vehicle?.id),
      ) &&
      !fleets.has(area.providerId)
    ) {
      const fleetAreas = await db.orm.public.LogisticsServiceArea.where({
        providerId: area.providerId,
        isActive: true,
      })
        .select("rateCard")
        .all();
      fleets.set(
        area.providerId,
        fleetAreas.flatMap((a) => readRateCard(a.rateCard)?.vehicles || []),
      );
    }
    const priced = priceShipment(
      area.rateCard,
      shipment,
      pickup,
      destination,
      reservations,
      area.id,
      fleets.get(area.providerId),
    );
    if (priced)
      choices.push({ ...providerOption(area, area.provider), ...priced });
  }
  return choices.sort(
    (a, b) =>
      Number(a.fee) - Number(b.fee) || a.optionId.localeCompare(b.optionId),
  );
}

// --------------------------------------------------
// SELLER DELIVERY RULES
// --------------------------------------------------

function sellerItems(items, sellerId) {
  return items.filter((item) => item.sellerId === sellerId);
}

function sellerDeliveryAllowed(items, sellerId) {
  const lines = sellerItems(items, sellerId);

  return (
    lines.length > 0 &&
    lines.every((item) => item.deliveryMode !== "PLATFORM_OPTIONS")
  );
}

function requireCartCurrency(items) {
  if (!Array.isArray(items) || items.length === 0) {
    fail("EMPTY_DELIVERY", "There are no items requiring delivery.", 400);
  }

  const currency = items[0].currency;

  if (!currency || items.some((item) => item.currency !== currency)) {
    fail("CURRENCY_MISMATCH", "All items must use the same currency.", 409);
  }

  return currency;
}

// --------------------------------------------------
// AVAILABLE DELIVERY CHOICES
// --------------------------------------------------

export async function deliveryChoices(db, items, destination) {
  const currency = requireCartCurrency(items);
  const area = normalizedDestination(destinationInput.parse(destination));

  const groups = [];

  const sellers = [...new Set(items.map((item) => item.sellerId))].sort();

  for (const sellerId of sellers) {
    const profile = await db.orm.public.SellerProfile.where({ sellerId })
      .select("id", "displayName", "pickupLocation")
      .first();

    const pickup = pickupOf(profile);

    const allowSellerDelivery = sellerDeliveryAllowed(items, sellerId);

    const rows =
      profile && allowSellerDelivery
        ? await db.orm.public.SellerDeliveryOption.where({
            profileId: profile.id,
            isActive: true,
            country: area.country,
            currency,
          })
            .select(...deliveryFields)
            .orderBy([(o) => o.fee.asc(), (o) => o.id.asc()])
            .all()
        : [];

    const options = rows
      .filter((row) => matchesDestination(row, area))
      .map((row) => ({
        ...deliverySnapshot(row),
        method: "SELLER_DELIVERY",
      }));

    const providers = await providerChoices(
      db,
      pickup,
      area,
      currency,
      shipmentFor(sellerItems(items, sellerId)),
    );

    options.push(...providers);

    options.push({
      optionId: "direct",
      method: "DIRECT_ARRANGEMENT",
      name: "Arrange delivery directly with the seller",
      currency,
      fee: "0.00",
    });

    const seller = items.find((item) => item.sellerId === sellerId);

    groups.push({
      sellerId,
      sellerName: seller.sellerName,
      pickup: pickup
        ? { country: pickup.country, region: pickup.region, city: pickup.city }
        : null,
      pickupVersion: pickup ? digest(pickup) : null,
      shipment: shipmentFor(sellerItems(items, sellerId)),
      options,
    });
  }

  return {
    destination: area,
    groups,
  };
}

// --------------------------------------------------
// VALIDATE CHECKOUT DELIVERY SELECTIONS
// --------------------------------------------------

export async function validateDeliverySelections(
  tx,
  quote,
  items,
  selections,
  shipping,
) {
  if (!quote.deliveryPayload) {
    fail(
      "DELIVERY_REVIEW_REQUIRED",
      "Review delivery options before placing your order.",
    );
  }

  const currency = requireCartCurrency(items);

  if (currency !== quote.currency) {
    fail(
      "CURRENCY_MISMATCH",
      "The cart currency changed. Review checkout again.",
    );
  }

  let payload;

  try {
    payload = JSON.parse(quote.deliveryPayload);
  } catch {
    fail(
      "DELIVERY_REVIEW_REQUIRED",
      "The delivery quote is invalid. Review delivery again.",
    );
  }

  if (!payload || !Array.isArray(payload.groups) || !payload.destination) {
    fail("DELIVERY_REVIEW_REQUIRED", "The delivery quote is incomplete.");
  }

  const destination = normalizedDestination({
    country: shipping.shippingCountry,
    region: shipping.shippingRegion,
    city: shipping.shippingCity,
    ...(shipping.shippingLatitude != null
      ? {
          coordinates: {
            latitude: shipping.shippingLatitude,
            longitude: shipping.shippingLongitude,
          },
        }
      : {}),
  });

  if (digest(destination) !== digest(payload.destination)) {
    fail(
      "DELIVERY_ADDRESS_CHANGED",
      "Your delivery area changed. Review delivery again.",
    );
  }

  const sellers = [...new Set(items.map((item) => item.sellerId))].sort();

  if (
    !Array.isArray(selections) ||
    selections.length !== sellers.length ||
    new Set(selections.map((selection) => selection.sellerId)).size !==
      sellers.length ||
    selections.some((selection) => !sellers.includes(selection.sellerId))
  ) {
    fail(
      "DELIVERY_SELECTION_REQUIRED",
      "Choose exactly one delivery option for each seller.",
      400,
    );
  }

  const choices = new Map();
  const groups = new Map();

  for (const group of payload.groups) {
    if (
      !group ||
      !sellers.includes(group.sellerId) ||
      groups.has(group.sellerId) ||
      !Array.isArray(group.options)
    ) {
      fail(
        "DELIVERY_REVIEW_REQUIRED",
        "The delivery quote is inconsistent. Review delivery again.",
      );
    }

    groups.set(group.sellerId, group);
  }

  if (groups.size !== sellers.length) {
    fail(
      "DELIVERY_REVIEW_REQUIRED",
      "The delivery quote does not match the cart.",
    );
  }

  for (const choice of selections) {
    const group = groups.get(choice.sellerId);

    const matches = group.options.filter(
      (option) => option.optionId === choice.optionId,
    );

    if (matches.length !== 1) {
      fail(
        "DELIVERY_SELECTION_INVALID",
        "Choose a delivery option from the reviewed quote.",
        400,
      );
    }

    const expected = matches[0];

    if (expected.currency !== quote.currency) {
      fail("DELIVERY_CHANGED", "The delivery currency changed.");
    }

    choices.set(choice.sellerId, {
      choice,
      group,
      expected,
    });
  }

  // Lock logistics providers and their rate rows
  // in a stable order to reduce deadlock risk.
  const providerOptions = [...choices.values()]
    .map((entry) => entry.expected)
    .filter((option) => option.method === "BUYER_SELECTED_LOGISTICS");

  const providerIds = [
    ...new Set(providerOptions.map((option) => option.providerId)),
  ].sort();

  await lockProviderCapacity(tx, providerIds);

  const routeIds = [
    ...new Set(
      providerOptions.map((option) => {
        if (
          typeof option.optionId !== "string" ||
          !option.optionId.startsWith("provider:")
        ) {
          fail(
            "DELIVERY_SELECTION_INVALID",
            "Invalid logistics provider option.",
            400,
          );
        }

        return option.optionId.slice("provider:".length);
      }),
    ),
  ].sort();

  for (const id of routeIds) {
    await tx.orm.public.LogisticsServiceArea.where({ id })
      .forNoKeyUpdate()
      .first();
  }

  const selected = {};
  const pendingReservations = [];
  let total = 0n;

  for (const sellerId of sellers) {
    const { choice, group, expected } = choices.get(sellerId);

    const profile = await tx.orm.public.SellerProfile.where({ sellerId })
      .select("id", "pickupLocation")
      .first();

    let snapshot;

    // ----------------------------------------------
    // DIRECT ARRANGEMENT
    // ----------------------------------------------

    if (expected.method === "DIRECT_ARRANGEMENT") {
      if (expected.optionId !== "direct") {
        fail(
          "DELIVERY_SELECTION_INVALID",
          "Invalid direct delivery arrangement.",
          400,
        );
      }

      if (!choice.directArrangementConfirmed) {
        fail(
          "DELIVERY_AGREEMENT_REQUIRED",
          "Confirm that delivery will be arranged directly with the seller.",
          400,
        );
      }

      snapshot = {
        ...expected,
        destination,
        deliveryCostAgreed: true,
        agreementConfirmation: "BUYER_DECLARATION",
        agreementConfirmedAt: new Date().toISOString(),
      };
    }

    // ----------------------------------------------
    // LOGISTICS PROVIDER
    // ----------------------------------------------
    else if (expected.method === "BUYER_SELECTED_LOGISTICS") {
      const pickup = pickupOf(profile);

      if (!pickup || digest(pickup) !== group.pickupVersion) {
        fail(
          "PICKUP_CHANGED",
          "The seller pickup location changed. Review delivery again.",
        );
      }

      const options = await providerChoices(
        tx,
        pickup,
        destination,
        quote.currency,
        shipmentFor(sellerItems(items, sellerId)),
        pendingReservations,
      );

      const current = options.find(
        (option) => option.optionId === choice.optionId,
      );

      if (!current || optionSignature(current) !== optionSignature(expected)) {
        fail(
          "DELIVERY_CHANGED",
          "The logistics provider changed its availability or rates. Review delivery again.",
        );
      }

      pendingReservations.push(current);
      snapshot = {
        ...current,
        destination,
        pickup,
      };
    }

    // ----------------------------------------------
    // SELLER DELIVERY
    // ----------------------------------------------
    else if (expected.method === "SELLER_DELIVERY") {
      if (!profile || !sellerDeliveryAllowed(items, sellerId)) {
        fail(
          "DELIVERY_CHANGED",
          "Seller delivery is no longer available. Review delivery again.",
        );
      }

      const current = await tx.orm.public.SellerDeliveryOption.where({
        id: choice.optionId,
        profileId: profile.id,
        isActive: true,
      })
        .select(...deliveryFields)
        .first();

      const candidate = current
        ? {
            ...deliverySnapshot(current),
            method: "SELLER_DELIVERY",
          }
        : null;

      if (
        !current ||
        !matchesDestination(current, destination) ||
        current.currency !== quote.currency ||
        digest(candidate) !== digest(expected)
      ) {
        fail(
          "DELIVERY_CHANGED",
          "The seller changed their delivery service or price. Review delivery again.",
        );
      }

      snapshot = {
        ...expected,
        destination,
        method: "SELLER_DELIVERY",
      };
    }

    // ----------------------------------------------
    // UNKNOWN METHOD
    // ----------------------------------------------
    else {
      fail("DELIVERY_SELECTION_INVALID", "Unsupported delivery method.", 400);
    }

    const fee = cents(snapshot.fee);

    if (fee < 0n) {
      fail("INVALID_DELIVERY_FEE", "Delivery fees cannot be negative.", 409);
    }

    selected[sellerId] = snapshot;
    total += fee;
  }

  const orderTotal = cents(quote.subtotal) + total;

  if (orderTotal < 0n || orderTotal > 999999999999n) {
    fail(
      "ORDER_LIMIT",
      "The order including delivery exceeds the supported amount.",
    );
  }

  return {
    selected,
    total: decimal(total, 2),
    orderTotal: decimal(orderTotal, 2),
  };
}
