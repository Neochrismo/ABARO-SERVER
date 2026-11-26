import { z } from "zod";
import { ShopError } from "./shop-settings.js";

export const weightUnits = { KG: 1, GRAM: 0.001, TONNE: 1000 };

// Checkout and payment use the same account/provider lock order. A payment
// finishing near reservation expiry cannot race with a new capacity booking.
export async function lockProviderCapacity(tx, providerIds) {
  for (const id of [...new Set(providerIds)].sort()) {
    const provider = await tx.orm.public.LogisticsProvider.where({
      id,
    }).first();
    if (provider)
      await tx.orm.public.User.where({ id: provider.userId })
        .forNoKeyUpdate()
        .first();
    await tx.orm.public.LogisticsProvider.where({ id })
      .forNoKeyUpdate()
      .first();
  }
}
export const coordinatesInput = z
  .object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
  })
  .strict();

export const shippingDetailsInput = z
  .object({
    unitWeightKg: z.number().finite().positive().max(1000000),
    fragile: z.boolean(),
    stackable: z.boolean(),
    temperature: z.enum(["AMBIENT", "CHILLED", "FROZEN"]),
    urgent: z.boolean(),
    bulkiness: z.enum(["SMALL", "MEDIUM", "LARGE"]),
    dimensionsCm: z
      .object({
        length: z.number().positive().max(5000),
        width: z.number().positive().max(5000),
        height: z.number().positive().max(5000),
      })
      .strict()
      .optional(),
    preparationHours: z.number().finite().min(0).max(4320),
    harvestedOnOrder: z.boolean(),
  })
  .strict();

export function readShipping(value, unit) {
  try {
    const data = typeof value === "string" ? JSON.parse(value) : value;
    const result = shippingDetailsInput.safeParse(data);
    if (!result.success) return null;
    return {
      ...result.data,
      unitWeightKg: weightUnits[unit] ?? result.data.unitWeightKg,
    };
  } catch {
    return null;
  }
}

export function saveShipping(value, unit, { required = false } = {}) {
  if (value == null) {
    if (required)
      throw new ShopError(
        "SHIPPING_DETAILS_REQUIRED",
        "Add the weight and handling details before submitting this listing.",
        400,
      );
    return null;
  }
  const parsed = shippingDetailsInput.parse(value);
  return JSON.stringify({
    ...parsed,
    unitWeightKg: weightUnits[unit] ?? parsed.unitWeightKg,
  });
}

// Integer grams and thousandths of a selling unit avoid rounding capacity down.
export function shipmentFor(items) {
  let grams = 0n,
    volumeM3 = 0,
    units = 0,
    preparationHours = 0,
    volumeKnown = true;
  const flags = {
    fragile: false,
    nonStackable: false,
    urgent: false,
    temperature: "AMBIENT",
    bulkiness: "SMALL",
  };
  const rank = {
    AMBIENT: 0,
    CHILLED: 1,
    FROZEN: 2,
    SMALL: 0,
    MEDIUM: 1,
    LARGE: 2,
  };
  const temperatures = new Set();
  for (const item of items) {
    const data = readShipping(item.shippingDetails, item.unit);
    if (!data)
      return {
        ready: false,
        reason:
          "The seller needs to add shipping weight and handling information for every item.",
      };
    temperatures.add(data.temperature);
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9)
      throw new ShopError(
        "INVALID_SHIPMENT",
        "Invalid shipment quantity.",
        400,
      );
    const thousandths = BigInt(Math.round(quantity * 1000));
    const gramsPerUnit = BigInt(Math.ceil(data.unitWeightKg * 1000));
    grams += (gramsPerUnit * thousandths + 999n) / 1000n;
    if (weightUnits[item.unit] == null) units += quantity;
    if (!data.dimensionsCm) volumeKnown = false;
    if (data.dimensionsCm)
      volumeM3 +=
        (quantity *
          data.dimensionsCm.length *
          data.dimensionsCm.width *
          data.dimensionsCm.height) /
        1e6;
    flags.fragile ||= data.fragile;
    flags.nonStackable ||= !data.stackable;
    flags.urgent ||= data.urgent;
    if (rank[data.temperature] > rank[flags.temperature])
      flags.temperature = data.temperature;
    if (rank[data.bulkiness] > rank[flags.bulkiness])
      flags.bulkiness = data.bulkiness;
    preparationHours = Math.max(preparationHours, data.preparationHours);
  }
  if (temperatures.has("CHILLED") && temperatures.has("FROZEN"))
    return {
      ready: false,
      reason:
        "Chilled and frozen items need separate temperature-controlled deliveries. Arrange this with the seller.",
    };
  return {
    ready: true,
    weightKg: Number(grams) / 1000,
    capacityWeightKg: Number((grams * 110n + 99n) / 100n) / 1000,
    sellingUnits: Math.ceil(units),
    volumeM3,
    volumeKnown,
    preparationHours,
    ...flags,
  };
}

const money = z.string().regex(/^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/);
export const rateCardInput = z
  .object({
    baseFee: money,
    distanceMode: z.enum(["ROUTE", "PER_KM", "BANDS"]),
    includedKm: z.number().finite().min(0).max(50000),
    perKm: money,
    bands: z
      .array(
        z
          .object({
            upToKm: z.number().finite().positive().max(50000),
            fee: money,
          })
          .strict(),
      )
      .max(12),
    fragileFee: money,
    urgentFee: money,
    loadingFee: money,
    vehicles: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            name: z.string().trim().min(2).max(80),
            type: z.enum([
              "BIKE",
              "TRICYCLE",
              "VAN",
              "PICKUP",
              "LIGHT_TRUCK",
              "HEAVY_TRUCK",
            ]),
            maxWeightKg: z.number().finite().positive().max(1000000),
            minWeightKg: z.number().finite().min(0).max(1000000),
            fleetCount: z.number().int().min(1).max(1000),
            maxUnits: z.number().int().positive().max(1000000),
            maxVolumeM3: z.number().finite().positive().max(1000).nullable(),
            maxBulkiness: z.enum(["SMALL", "MEDIUM", "LARGE"]),
            fragile: z.boolean(),
            nonStackable: z.boolean(),
            temperatures: z
              .array(z.enum(["AMBIENT", "CHILLED", "FROZEN"]))
              .min(1)
              .max(3),
            fee: money,
            perKg: money,
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict()
  .superRefine((card, ctx) => {
    if (
      card.distanceMode === "BANDS" &&
      (!card.bands.length ||
        card.bands.some(
          (band, i) => i > 0 && band.upToKm <= card.bands[i - 1].upToKm,
        ))
    )
      ctx.addIssue({
        code: "custom",
        path: ["bands"],
        message: "Enter increasing, non-overlapping distance band limits.",
      });
    const names = card.vehicles.map((v) => v.name.toLowerCase());
    if (new Set(names).size !== names.length)
      ctx.addIssue({
        code: "custom",
        path: ["vehicles"],
        message: "Give each vehicle tier a different name.",
      });
    if (
      new Set(card.vehicles.map((v) => v.id)).size !== card.vehicles.length ||
      card.vehicles.some((v) => v.minWeightKg > v.maxWeightKg)
    )
      ctx.addIssue({
        code: "custom",
        path: ["vehicles"],
        message:
          "Vehicle IDs must be unique and minimum weight cannot exceed maximum weight.",
      });
  });

export function readRateCard(value) {
  try {
    const result = rateCardInput.safeParse(
      typeof value === "string" ? JSON.parse(value) : value,
    );
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function validLoad(load) {
  return (
    load?.shipment?.ready === true &&
    typeof load.vehicle?.id === "string" &&
    Number.isInteger(load.vehicle.slot) &&
    load.vehicle.slot >= 0 &&
    ["weightKg", "capacityWeightKg", "sellingUnits", "volumeM3"].every(
      (key) => Number.isFinite(load.shipment[key]) && load.shipment[key] >= 0,
    ) &&
    load.shipment.capacityWeightKg > 0
  );
}

export function fleetCapacity(areas, reservations) {
  const vehicles = new Map();
  for (const area of areas)
    for (const vehicle of readRateCard(area.rateCard)?.vehicles || [])
      vehicles.set(vehicle.id, vehicle);
  const unresolved = reservations.some(
    (load) =>
      !validLoad(load) ||
      !vehicles.has(load.vehicle.id) ||
      load.vehicle.slot >= vehicles.get(load.vehicle.id).fleetCount,
  );
  return {
    unresolved,
    vehicles: [...vehicles.values()].map((vehicle) => {
      const reservedWeightKg = reservations
        .filter((load) => validLoad(load) && load.vehicle.id === vehicle.id)
        .reduce((sum, load) => sum + load.shipment.capacityWeightKg, 0);
      return {
        id: vehicle.id,
        name: vehicle.name,
        fleetCount: vehicle.fleetCount,
        totalWeightKg: vehicle.maxWeightKg * vehicle.fleetCount,
        reservedWeightKg,
        availableWeightKg: unresolved
          ? 0
          : Math.max(
              0,
              vehicle.maxWeightKg * vehicle.fleetCount - reservedWeightKg,
            ),
      };
    }),
  };
}

export function distanceKm(from, to) {
  if (
    !coordinatesInput.safeParse(from).success ||
    !coordinatesInput.safeParse(to).success
  )
    return null;
  const radians = (n) => (n * Math.PI) / 180;
  const a =
    Math.sin(radians(to.latitude - from.latitude) / 2) ** 2 +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      Math.sin(radians(to.longitude - from.longitude) / 2) ** 2;
  return (
    Math.ceil(
      6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))) * 10,
    ) / 10
  );
}

const toCents = (s) => {
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};
const format = (n) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;

export function priceShipment(
  cardValue,
  shipment,
  pickup,
  destination,
  reservations = [],
  serviceAreaId = "",
  knownFleet,
) {
  const card = readRateCard(cardValue);
  if (!card || !shipment?.ready) return null;
  const km = distanceKm(pickup?.coordinates, destination?.coordinates);
  if (card.distanceMode !== "ROUTE" && km == null) return null;
  const rank = { SMALL: 0, MEDIUM: 1, LARGE: 2 };
  if (
    reservations.some(
      (r) =>
        !validLoad(r) ||
        !(knownFleet || card.vehicles).some(
          (v) => v.id === r.vehicle.id && r.vehicle.slot < v.fleetCount,
        ),
    )
  )
    return null;
  const compatible = [];
  for (const v of card.vehicles) {
    if (
      rank[v.maxBulkiness] < rank[shipment.bulkiness] ||
      (shipment.fragile && !v.fragile) ||
      (shipment.nonStackable && !v.nonStackable) ||
      !v.temperatures.includes(shipment.temperature)
    )
      continue;
    for (let slot = 0; slot < v.fleetCount; slot++) {
      const loads = reservations.filter(
        (r) => r.vehicle.id === v.id && r.vehicle.slot === slot,
      );
      if (
        loads.some(
          (r) =>
            r.serviceAreaId !== serviceAreaId ||
            r.shipment.temperature !== shipment.temperature,
        )
      )
        continue;
      const used = loads.reduce(
        (sum, r) => ({
          weight: sum.weight + r.shipment.capacityWeightKg,
          actualWeight: sum.actualWeight + r.shipment.weightKg,
          units: sum.units + r.shipment.sellingUnits,
          volume: sum.volume + r.shipment.volumeM3,
        }),
        { weight: 0, actualWeight: 0, units: 0, volume: 0 },
      );
      if (
        used.weight + shipment.capacityWeightKg > v.maxWeightKg + 1e-9 ||
        used.actualWeight + shipment.weightKg < v.minWeightKg ||
        used.units + shipment.sellingUnits > v.maxUnits ||
        (v.maxVolumeM3 &&
          (!shipment.volumeKnown ||
            loads.some((r) => !r.shipment.volumeKnown) ||
            used.volume + shipment.volumeM3 > v.maxVolumeM3))
      )
        continue;
      compatible.push({
        ...v,
        slot,
        availableWeightKg: Math.max(0, v.maxWeightKg - used.weight),
      });
      break;
    }
  }
  const vehicle = compatible.sort(
    (a, b) => a.maxWeightKg - b.maxWeightKg || a.name.localeCompare(b.name),
  )[0];
  if (!vehicle) return null;
  const breakdown = [
    { label: "Pickup", amount: toCents(card.baseFee) },
    { label: vehicle.name, amount: toCents(vehicle.fee) },
  ];
  if (card.distanceMode === "PER_KM")
    breakdown.push({
      label: "Estimated distance",
      amount:
        (toCents(card.perKm) *
          BigInt(Math.ceil(Math.max(0, km - card.includedKm) * 1000)) +
          999n) /
        1000n,
    });
  if (card.distanceMode === "BANDS") {
    const band = card.bands.find((b) => km <= b.upToKm);
    if (!band) return null;
    breakdown.push({
      label: `Distance up to ${band.upToKm} km`,
      amount: toCents(band.fee),
    });
  }
  breakdown.push({
    label: "Weight",
    amount:
      (toCents(vehicle.perKg) * BigInt(Math.ceil(shipment.weightKg * 1000)) +
        999n) /
      1000n,
  });
  if (shipment.fragile)
    breakdown.push({
      label: "Fragile handling",
      amount: toCents(card.fragileFee),
    });
  if (shipment.urgent)
    breakdown.push({
      label: "Urgent delivery",
      amount: toCents(card.urgentFee),
    });
  breakdown.push({
    label: "Loading / offloading",
    amount: toCents(card.loadingFee),
  });
  const total = breakdown.reduce((sum, line) => sum + line.amount, 0n);
  if (total > 999999999999n) return null;
  return {
    fee: format(total),
    serviceAreaId,
    vehicle: {
      id: vehicle.id,
      slot: vehicle.slot,
      name: vehicle.name,
      type: vehicle.type,
      minWeightKg: vehicle.minWeightKg,
      maxWeightKg: vehicle.maxWeightKg,
    },
    availableWeightKg: vehicle.availableWeightKg,
    distanceKm: km,
    distanceBasis:
      card.distanceMode === "ROUTE"
        ? "AGREED_ZONE_RATE"
        : "STRAIGHT_LINE_ESTIMATE",
    breakdown: breakdown
      .filter((line) => line.amount > 0n)
      .map((line) => ({ label: line.label, amount: format(line.amount) })),
    shipment,
  };
}

export async function activeReservations(db, providerId, now = new Date()) {
  const rows = await db.orm.public.DeliveryPlan.where({
    logisticsProviderId: providerId,
  })
    .where((p) =>
      p.bookingStatus.in([
        "REQUESTED",
        "ACCEPTED",
        "COLLECTED",
        "IN_TRANSIT",
        "ISSUE",
      ]),
    )
    .select("routeSnapshot")
    .include("sellerOrder", (s) =>
      s
        .select("status")
        .include("order", (o) =>
          o.select("status", "paymentStatus", "reservationExpiresAt"),
        ),
    )
    .all();
  return rows
    .filter((r) => {
      const order = r.sellerOrder?.order;
      return (
        order &&
        !["CANCELLED", "REFUNDED"].includes(order.status) &&
        !["CANCELLED", "REFUNDED"].includes(r.sellerOrder.status) &&
        (order.paymentStatus === "PAID" ||
          (order.paymentStatus === "UNPAID" &&
            new Date(order.reservationExpiresAt) > now))
      );
    })
    .map((r) => {
      try {
        return JSON.parse(r.routeSnapshot);
      } catch {
        return {};
      }
    });
}

export function optionSignature(value) {
  const {
    availableWeightKg,
    providerRatingAvg,
    providerRatingCount,
    ...stable
  } = value;
  void availableWeightKg;
  void providerRatingAvg;
  void providerRatingCount;
  return JSON.stringify(stable);
}

export const estimateFields = {
  estimatedMinutesMin: z
    .number()
    .int()
    .min(1)
    .max(259200)
    .nullable()
    .optional(),
  estimatedMinutesMax: z
    .number()
    .int()
    .min(1)
    .max(259200)
    .nullable()
    .optional(),
};
export function validEstimate(v) {
  return (
    (v.estimatedMinutesMin == null && v.estimatedMinutesMax == null) ||
    (v.estimatedMinutesMin != null &&
      v.estimatedMinutesMax != null &&
      v.estimatedMinutesMax >= v.estimatedMinutesMin)
  );
}
