import { AsyncLocalStorage } from "node:async_hooks";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  shipmentFor,
  priceShipment,
  saveShipping,
  readShipping,
  rateCardInput,
  activeReservations,
  validEstimate,
} from "../src/lib/shipment.js";
import {
  deliveryChoices,
  validateDeliverySelections,
  providerChoices,
} from "../src/lib/delivery.js";
import { simulatePayment } from "../src/lib/order-payments.js";

const details = {
  unitWeightKg: 10,
  fragile: false,
  stackable: true,
  temperature: "AMBIENT",
  urgent: false,
  bulkiness: "SMALL",
  preparationHours: 2,
  harvestedOnOrder: false,
};
const item = (quantity = "1", patch = {}) => ({
  sellerId: "seller",
  sellerName: "Farm",
  currency: "NGN",
  unit: "BAG",
  deliveryMode: "PLATFORM_OPTIONS",
  quantity,
  shippingDetails: JSON.stringify(details),
  ...patch,
});
const vehicle = {
  id: randomUUID(),
  name: "Small van",
  type: "VAN",
  minWeightKg: 0,
  maxWeightKg: 100,
  fleetCount: 1,
  maxUnits: 10,
  maxVolumeM3: null,
  maxBulkiness: "LARGE",
  fragile: true,
  nonStackable: true,
  temperatures: ["AMBIENT", "CHILLED"],
  fee: "100",
  perKg: "2",
};
const card = {
  baseFee: "50",
  distanceMode: "ROUTE",
  includedKm: 0,
  perKm: "0",
  bands: [],
  fragileFee: "20",
  urgentFee: "30",
  loadingFee: "5",
  vehicles: [vehicle],
};
const pickup = {
  country: "NG",
  region: "Lagos",
  city: "Ikeja",
  address: "Private farm address",
  contactName: "Farmer",
  contactPhone: "+2348000000000",
  coordinates: { latitude: 6.6, longitude: 3.3 },
};
const destination = {
  country: "NG",
  region: "Lagos",
  city: "Ikeja",
  coordinates: { latitude: 6.7, longitude: 3.3 },
};
const shipment = (quantity = "1", patch = {}) =>
  shipmentFor([item(quantity, { shippingDetails: { ...details, ...patch } })]);
const price = (load, reservations = [], config = card) =>
  priceShipment(config, load, pickup, destination, reservations, "area");
const paid = (route) => ({
  logisticsProviderId: "provider",
  bookingStatus: "ACCEPTED",
  routeSnapshot: JSON.stringify(route),
  sellerOrder: {
    status: "PROCESSING",
    order: { status: "PROCESSING", paymentStatus: "PAID" },
  },
});

test("mass units are normalized; non-weight units need explicit valid metadata", () => {
  assert.equal(readShipping(saveShipping(details, "KG"), "KG").unitWeightKg, 1);
  assert.equal(shipmentFor([item("2", { unit: "GRAM" })]).weightKg, 0.002);
  assert.equal(shipmentFor([item("1.5", { unit: "TONNE" })]).weightKg, 1500);
  assert.equal(
    shipmentFor([item("1", { shippingDetails: null })]).ready,
    false,
  );
  assert.throws(
    () => saveShipping(null, "BAG", { required: true }),
    /weight and handling/,
  );
});

test("same-seller line weights aggregate with a 10% capacity allowance and exact charges", () => {
  const load = shipmentFor([
    item("3"),
    item("2", {
      shippingDetails: {
        ...details,
        unitWeightKg: 5,
        fragile: true,
        stackable: false,
      },
    }),
  ]);
  assert.equal(load.weightKg, 40);
  assert.equal(load.capacityWeightKg, 44);
  assert.equal(load.sellingUnits, 5);
  assert.equal(load.fragile, true);
  assert.equal(load.nonStackable, true);
  const quote = price(load);
  assert.equal(quote.fee, "255.00"); // pickup 50 + vehicle 100 + weight 80 + fragile 20 + loading 5
  assert.equal(
    quote.breakdown.reduce((s, l) => s + Math.round(Number(l.amount) * 100), 0),
    25500,
  );
});

test("minimum/maximum payload, unit counts and handling constraints exclude unsuitable vehicles", () => {
  assert.equal(price(shipment("10")), null); // 110kg reserved
  assert.equal(
    price(shipment("1"), [], {
      ...card,
      vehicles: [{ ...vehicle, minWeightKg: 20 }],
    }),
    null,
  );
  assert.equal(
    price(shipment("2"), [], {
      ...card,
      vehicles: [{ ...vehicle, maxUnits: 1 }],
    }),
    null,
  );
  assert.equal(
    price(shipment("1", { fragile: true }), [], {
      ...card,
      vehicles: [{ ...vehicle, fragile: false }],
    }),
    null,
  );
  assert.equal(price(shipment("1", { temperature: "FROZEN" })), null);
  assert.equal(
    price(shipment("1", { stackable: false }), [], {
      ...card,
      vehicles: [{ ...vehicle, nonStackable: false }],
    }),
    null,
  );
});

test("remaining capacity is used; full fleets disappear and shared routes cannot double-book vehicles", () => {
  const existing = price(shipment("6")); // reserves 66kg
  assert.equal(price(shipment("3"), [existing]).availableWeightKg, 34);
  assert.equal(price(shipment("4"), [existing]), null);
  assert.equal(
    price(shipment("1"), [{ ...existing, serviceAreaId: "other-route" }]),
    null,
  );
  assert.equal(
    price(shipment("4"), [existing], {
      ...card,
      vehicles: [{ ...vehicle, fleetCount: 2 }],
    }).vehicle.slot,
    1,
  );
  assert.equal(
    price(shipment("1"), [
      { ...existing, vehicle: { id: randomUUID(), slot: 0 } },
    ]),
    null,
  );
});

test("volume-limited vehicles require dimensions and obey occupied volume", () => {
  const config = { ...card, vehicles: [{ ...vehicle, maxVolumeM3: 1 }] };
  assert.equal(price(shipment(), [], config), null);
  const load = shipment("1", {
    dimensionsCm: { length: 100, width: 100, height: 60 },
  });
  const first = price(load, [], config);
  assert(first);
  assert.equal(price(load, [first], config), null);
});

test("distance rates need consented points; bands and fractional-km money are rounded conservatively", () => {
  const config = {
    ...card,
    distanceMode: "PER_KM",
    perKm: "10",
    includedKm: 0,
  };
  assert.equal(
    priceShipment(config, shipment(), pickup, { country: "NG" }, [], "area"),
    null,
  );
  const q = price(shipment(), [], config);
  assert.equal(q.distanceBasis, "STRAIGHT_LINE_ESTIMATE");
  assert(q.distanceKm > 11);
  assert.equal(
    price(shipment(), [], {
      ...card,
      distanceMode: "BANDS",
      bands: [{ upToKm: 1, fee: "20" }],
    }),
    null,
  );
  assert.equal(
    rateCardInput.safeParse({
      ...card,
      distanceMode: "BANDS",
      bands: [
        { upToKm: 10, fee: "20" },
        { upToKm: 5, fee: "30" },
      ],
    }).success,
    false,
  );
});

// Small in-memory query adapter exercises the production choice/revalidation path
// without consuming hosted database quota. Provider locks serialize transactions.
function database() {
  const provider = {
    id: "provider",
    userId: "carrier",
    displayName: "Trusted carrier",
    ratingAvg: 4.5,
    ratingCount: 12,
    verificationStatus: "VERIFIED",
    dashboardEnabled: true,
    isActive: true,
    updatedAt: new Date("2026-01-01"),
    user: { isActive: true },
  };
  const area = {
    id: "area",
    providerId: provider.id,
    provider,
    isActive: true,
    country: "NG",
    region: "Lagos",
    city: "",
    originCountry: "NG",
    originRegion: "Lagos",
    originCity: "",
    currency: "NGN",
    fee: "0",
    rateCard: JSON.stringify(card),
    estimatedDaysMin: 1,
    estimatedDaysMax: 1,
    estimatedMinutesMin: 60,
    estimatedMinutesMax: 180,
    updatedAt: new Date("2026-01-01"),
  };
  const records = {
    LogisticsProvider: [provider],
    LogisticsServiceArea: [area],
    SellerProfile: [
      {
        id: "profile",
        sellerId: "seller",
        pickupLocation: JSON.stringify(pickup),
      },
    ],
    SellerDeliveryOption: [],
    DeliveryPlan: [],
    User: [{ id: "carrier" }],
  };
  let tail = Promise.resolve();
  const context = new AsyncLocalStorage();
  const db = { orm: { public: {} }, records };
  const make = (model, rows, locked = false) => ({
    where(filter) {
      if (typeof filter === "object")
        return make(
          model,
          rows.filter((r) =>
            Object.entries(filter).every(([k, v]) => r[k] === v),
          ),
          locked,
        );
      const fields = new Proxy(
        {},
        {
          get: (_, key) => ({ in: (values) => (r) => values.includes(r[key]) }),
        },
      );
      return make(model, rows.filter(filter(fields)), locked);
    },
    select() {
      return this;
    },
    include() {
      return this;
    },
    orderBy() {
      return this;
    },
    forNoKeyUpdate() {
      return make(model, rows, true);
    },
    async first() {
      if (locked && model === "LogisticsProvider")
        await context.getStore()?.acquire();
      return rows[0] || null;
    },
    async all() {
      return rows;
    },
  });
  for (const model of Object.keys(records))
    db.orm.public[model] = {
      where: (filter) => make(model, records[model]).where(filter),
    };
  db.transaction = async (fn) => {
    let release,
      held = false;
    const state = {
      acquire: async () => {
        if (held) return;
        const previous = tail;
        tail = new Promise((resolve) => {
          release = resolve;
        });
        await previous;
        held = true;
      },
    };
    return context.run(state, async () => {
      try {
        return await fn(db);
      } finally {
        release?.();
      }
    });
  };
  return db;
}

test("choices include company ratings and exclude full, unverified, paused and urgent-incompatible providers", async () => {
  const db = database();
  const load = shipment("6");
  let choices = await providerChoices(db, pickup, destination, "NGN", load);
  assert.equal(choices[0].providerRatingAvg, 4.5);
  assert.equal(choices[0].providerRatingCount, 12);
  db.records.DeliveryPlan.push(paid(choices[0]));
  assert.equal(
    (await providerChoices(db, pickup, destination, "NGN", load)).length,
    0,
  );
  db.records.DeliveryPlan.length = 0;
  db.records.LogisticsProvider[0].isActive = false;
  assert.equal(
    (await providerChoices(db, pickup, destination, "NGN", load)).length,
    0,
  );
  db.records.LogisticsProvider[0].isActive = true;
  db.records.LogisticsProvider[0].verificationStatus = "PENDING";
  assert.equal(
    (await providerChoices(db, pickup, destination, "NGN", load)).length,
    0,
  );
  db.records.LogisticsProvider[0].verificationStatus = "VERIFIED";
  db.records.LogisticsServiceArea[0].estimatedMinutesMax = 3000;
  assert.equal(
    (
      await providerChoices(
        db,
        pickup,
        destination,
        "NGN",
        shipment("1", { urgent: true }),
      )
    ).length,
    0,
  );
});

test("expired unpaid, delivered, declined, cancelled and refunded bookings release capacity; issues retain it", async () => {
  const db = database(),
    route = price(shipment("6"));
  const row = paid(route);
  db.records.DeliveryPlan.push(row);
  assert.equal((await activeReservations(db, "provider")).length, 1);
  row.bookingStatus = "ISSUE";
  assert.equal((await activeReservations(db, "provider")).length, 1);
  for (const status of ["DELIVERED", "DECLINED", "CANCELLED"]) {
    row.bookingStatus = status;
    assert.equal((await activeReservations(db, "provider")).length, 0);
  }
  row.bookingStatus = "REQUESTED";
  row.sellerOrder.order.paymentStatus = "UNPAID";
  row.sellerOrder.order.reservationExpiresAt = new Date(Date.now() - 1000);
  assert.equal((await activeReservations(db, "provider")).length, 0);
  row.sellerOrder.order.reservationExpiresAt = new Date(Date.now() + 60000);
  assert.equal((await activeReservations(db, "provider")).length, 1);
  row.sellerOrder.order.status = "CANCELLED";
  assert.equal((await activeReservations(db, "provider")).length, 0);
  row.sellerOrder.order.status = "REFUNDED";
  assert.equal((await activeReservations(db, "provider")).length, 0);
});

test("checkout rechecks under provider lock, prevents overbooking, and hides exact pickup points in previews", async () => {
  const db = database(),
    items = [item("6")];
  const delivery = await deliveryChoices(db, items, destination);
  assert.equal(delivery.groups[0].pickup.coordinates, undefined);
  assert.equal(delivery.groups[0].pickup.address, undefined);
  const quote = {
    currency: "NGN",
    subtotal: "100",
    deliveryPayload: JSON.stringify(delivery),
  };
  const selections = [{ sellerId: "seller", optionId: "provider:area" }];
  const shipping = {
    shippingCountry: "NG",
    shippingRegion: "Lagos",
    shippingCity: "Ikeja",
    shippingLatitude: 6.7,
    shippingLongitude: 3.3,
  };
  // Both buyers reviewed before the first reservation existed.
  const place = () =>
    db.transaction(async (tx) => {
      const result = await validateDeliverySelections(
        tx,
        quote,
        items,
        selections,
        shipping,
      );
      tx.records.DeliveryPlan.push(paid(result.selected.seller));
      return result;
    });
  const results = await Promise.allSettled([place(), place()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.equal(db.records.DeliveryPlan.length, 1);
  assert.equal(
    (await providerChoices(db, pickup, destination, "NGN", shipment("6")))
      .length,
    0,
  );
});

test("hour estimates require both ordered endpoints", () => {
  assert(validEstimate({ estimatedMinutesMin: 60, estimatedMinutesMax: 180 }));
  assert(!validEstimate({ estimatedMinutesMin: 60 }));
  assert(!validEstimate({ estimatedMinutesMin: 180, estimatedMinutesMax: 60 }));
});

test("a busy truck on another route does not hide a separate available local van", async () => {
  const db = database();
  const truck = {
    ...vehicle,
    id: randomUUID(),
    name: "Interstate truck",
    type: "HEAVY_TRUCK",
    maxWeightKg: 5000,
  };
  db.records.LogisticsServiceArea.push({
    ...db.records.LogisticsServiceArea[0],
    id: "other-area",
    country: "GH",
    rateCard: JSON.stringify({ ...card, vehicles: [truck] }),
  });
  const reserved = priceShipment(
    { ...card, vehicles: [truck] },
    shipment("6"),
    pickup,
    destination,
    [],
    "other-area",
  );
  db.records.DeliveryPlan.push(paid(reserved));
  const options = await providerChoices(
    db,
    pickup,
    destination,
    "NGN",
    shipment("3"),
  );
  assert.equal(options.length, 1);
  assert.equal(options[0].vehicle.id, vehicle.id);
});

test("two seller groups in one checkout cannot reuse the same remaining capacity", async () => {
  const db = database();
  db.records.SellerProfile.push({
    id: "profile2",
    sellerId: "seller2",
    pickupLocation: JSON.stringify(pickup),
  });
  const items = [
    item("6"),
    item("6", { sellerId: "seller2", sellerName: "Other farm" }),
  ];
  const delivery = await deliveryChoices(db, items, destination);
  const quote = {
    currency: "NGN",
    subtotal: "100",
    deliveryPayload: JSON.stringify(delivery),
  };
  const selections = items.map((i) => ({
    sellerId: i.sellerId,
    optionId: "provider:area",
  }));
  const shipping = {
    shippingCountry: "NG",
    shippingRegion: "Lagos",
    shippingCity: "Ikeja",
    shippingLatitude: 6.7,
    shippingLongitude: 3.3,
  };
  await assert.rejects(
    db.transaction((tx) =>
      validateDeliverySelections(tx, quote, items, selections, shipping),
    ),
    /availability or rates/,
  );
  assert.equal(db.records.DeliveryPlan.length, 0);
});

test("payment waiting for the provider lock rechecks expiry before making an order paid", async () => {
  const previousMode = process.env.PAYMENT_MODE,
    previousEnvironment = process.env.NODE_ENV;
  process.env.PAYMENT_MODE = "simulation";
  process.env.NODE_ENV = "test";
  const order = {
    id: "order",
    buyerId: "buyer",
    status: "PENDING",
    paymentStatus: "UNPAID",
    paymentEnvironment: "SIMULATION",
    reservationExpiresAt: new Date(Date.now() + 60000),
    currency: "NGN",
    total: "100",
  };
  const attempt = {
    id: "attempt",
    orderId: "order",
    status: "PENDING",
    environment: "SIMULATION",
    expiresAt: new Date(Date.now() + 60000),
    amount: "100",
    orderCurrency: "NGN",
  };
  let providerLocked = false,
    paid = false;
  const query = (row, update) => ({
    where() {
      return this;
    },
    select() {
      return this;
    },
    forNoKeyUpdate() {
      return this;
    },
    async first() {
      return row;
    },
    async update(patch) {
      return update?.(patch) || Object.assign(row, patch);
    },
  });
  const providerQuery = {
    ...query({ id: "provider", userId: "carrier" }),
    forNoKeyUpdate() {
      return {
        ...this,
        first: async () => {
          providerLocked = true;
          order.reservationExpiresAt = new Date(Date.now() - 1000);
          return { id: "provider", userId: "carrier" };
        },
      };
    },
  };
  const tx = {
    orm: {
      public: {
        OrderPaymentAttempt: query(attempt),
        Order: query(order, (patch) => {
          paid = patch.paymentStatus === "PAID";
          return Object.assign(order, patch);
        }),
        DeliveryPlan: {
          where() {
            return this;
          },
          select() {
            return this;
          },
          async all() {
            return [{ logisticsProviderId: "provider" }];
          },
        },
        LogisticsProvider: providerQuery,
        User: query({ id: "carrier" }),
        AuditLog: {
          async create() {
            return { id: "audit" };
          },
        },
      },
    },
  };
  try {
    const result = await simulatePayment(
      { transaction: (fn) => fn(tx) },
      "buyer",
      "attempt",
      "SUCCEEDED",
    );
    assert.equal(providerLocked, true);
    assert.equal(paid, false);
    assert.equal(result.attempt.status, "EXPIRED");
    assert.match(result.message, /expired/);
  } finally {
    if (previousMode == null) delete process.env.PAYMENT_MODE;
    else process.env.PAYMENT_MODE = previousMode;
    if (previousEnvironment == null) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  }
});

test("the safety allowance does not turn an under-minimum actual load into an eligible booking", () => {
  const config = {
    ...card,
    vehicles: [
      { ...vehicle, minWeightKg: 100, maxWeightKg: 200, maxUnits: 100 },
    ],
  };
  assert.equal(price(shipment("9.5"), [], config), null);
  assert(price(shipment("10"), [], config));
});
