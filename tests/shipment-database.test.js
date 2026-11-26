import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { providerChoices } from "../src/lib/delivery.js";
import { testRateCard } from "./shipping-fixtures.js";

// Explicit opt-in: this compiles and executes the new ORM queries against the
// configured database. Every fixture write is rolled back in one transaction.
test(
  "new shipment fields, hourly estimates and capacity joins work in PostgreSQL",
  {
    skip: process.env.RUN_SHIPMENT_DB_CHECK !== "true",
  },
  async () => {
    const { db } = await import("../src/prisma/db.js");
    const rollback = new Error("ROLL_BACK_SHIPMENT_CHECK");
    let checked = false;
    try {
      await db.transaction(async (tx) => {
        const account = await tx.orm.public.User.create({
          name: "Synthetic shipment check",
          email: `shipment-${randomUUID()}@example.invalid`,
          passwordHash: "not-a-password",
        });
        const provider = await tx.orm.public.LogisticsProvider.create({
          userId: account.id,
          displayName: "Synthetic shipment carrier",
          verificationStatus: "VERIFIED",
          dashboardEnabled: true,
          isActive: true,
        });
        const region = `Shipment ${randomUUID()}`;
        await tx.orm.public.LogisticsServiceArea.create({
          providerId: provider.id,
          destinationCode: randomUUID(),
          originCountry: "ZZ",
          originRegion: region,
          country: "ZZ",
          region,
          currency: "TST",
          fee: "500",
          estimatedDaysMin: 1,
          estimatedDaysMax: 1,
          estimatedMinutesMin: 60,
          estimatedMinutesMax: 180,
          rateCard: JSON.stringify(testRateCard()),
        });
        const area = { country: "ZZ", region, city: "Fixture city" };
        const load = {
          ready: true,
          weightKg: 10,
          capacityWeightKg: 11,
          sellingUnits: 1,
          volumeM3: 0,
          volumeKnown: false,
          preparationHours: 0,
          fragile: false,
          nonStackable: false,
          urgent: false,
          temperature: "AMBIENT",
          bulkiness: "SMALL",
        };
        const options = await providerChoices(tx, area, area, "TST", load);
        assert.equal(options.length, 1);
        assert.equal(options[0].providerId, provider.id);
        assert.equal(options[0].estimatedMinutesMax, 180);
        assert.equal(options[0].fee, "500.00");
        assert.equal(options[0].availableWeightKg, 1000);
        await tx.orm.public.Product.where({ id: randomUUID() })
          .select("shippingDetails")
          .first();
        await tx.orm.public.SellerDeliveryOption.where({ id: randomUUID() })
          .select("estimatedMinutesMin", "estimatedMinutesMax")
          .first();
        checked = true;
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback && error.message !== rollback.message) throw error;
    }
    assert.equal(checked, true);
  },
);
