import { randomUUID } from "node:crypto";
export const testShippingDetails = {
  unitWeightKg: 1,
  fragile: false,
  stackable: true,
  temperature: "AMBIENT",
  urgent: false,
  bulkiness: "SMALL",
  preparationHours: 0,
  harvestedOnOrder: false,
};
export function testRateCard(fee = "500") {
  return {
    baseFee: fee,
    distanceMode: "ROUTE",
    includedKm: 0,
    perKm: "0",
    bands: [],
    fragileFee: "0",
    urgentFee: "0",
    loadingFee: "0",
    vehicles: [
      {
        id: randomUUID(),
        name: "Synthetic van",
        type: "VAN",
        minWeightKg: 0,
        maxWeightKg: 1000,
        fleetCount: 2,
        maxUnits: 1000,
        maxVolumeM3: null,
        maxBulkiness: "LARGE",
        fragile: true,
        nonStackable: true,
        temperatures: ["AMBIENT", "CHILLED", "FROZEN"],
        fee: "0",
        perKg: "0",
      },
    ],
  };
}
