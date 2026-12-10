import { describe, expect, it } from "vitest";
import { annualiseFunding, basisBps, carryNote, carryRows, feeDragApr, oldestLegAge, pickSpot, rankCarry, ROUND_TRIP_FEE } from "./basis";

const at = 1_800_000_000_000;

describe("annualised funding", () => {
  it("normalises venues with different funding intervals", () => {
    expect(annualiseFunding(0.0001, 8)).toBeCloseTo(0.1095, 6); // 10.95% a year
    expect(annualiseFunding(0.0001, 1)).toBeCloseTo(0.876, 6); // same rate every hour is 8x the carry
    expect(annualiseFunding(-0.0001, 4)).toBeCloseTo(-0.219, 6);
  });
  it("refuses nonsense instead of inventing a number", () => {
    expect(Number.isNaN(annualiseFunding(0.0001, 0))).toBe(true);
    expect(Number.isNaN(annualiseFunding(Number.NaN, 8))).toBe(true);
  });
});

describe("basis", () => {
  it("is the perp premium over spot in basis points", () => {
    expect(basisBps(101_000, 100_000)).toBeCloseTo(100, 6);
    expect(basisBps(99_000, 100_000)).toBeCloseTo(-100, 6);
    expect(basisBps(100_000, 100_000)).toBe(0);
  });
  it("returns null rather than a number when a leg is missing", () => {
    expect(basisBps(null, 100_000)).toBeNull();
    expect(basisBps(100_000, null)).toBeNull();
    expect(basisBps(100_000, 0)).toBeNull();
  });
});

describe("fee drag", () => {
  it("spreads the round trip over the stated hold", () => {
    expect(feeDragApr(ROUND_TRIP_FEE, 30)).toBeCloseTo(0.002 * (365 / 30), 9);
    expect(Number.isNaN(feeDragApr(ROUND_TRIP_FEE, 0))).toBe(true);
  });
});

describe("spot leg choice", () => {
  it("prefers the same exchange's own quote", () => {
    const spot = [
      { venue: "Kraken", last: 100_000, at: at - 1_000, quoteCcy: "USD" as const },
      { venue: "OKX", last: 100_100, at: at - 9_000, quoteCcy: "USDT" as const },
    ];
    expect(pickSpot("OKX", spot)?.venue).toBe("OKX");
  });
  it("falls back to the freshest quote and the row says it was cross-venue", () => {
    const spot = [
      { venue: "Kraken", last: 100_000, at: at - 9_000, quoteCcy: "USD" as const },
      { venue: "Coinbase", last: 100_050, at: at - 500, quoteCcy: "USD" as const },
    ];
    const [row] = carryRows([{ venue: "Bybit", mark: 100_200, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(row.spotVenue).toBe("Coinbase"); // freshest of the only currency available
    expect(row.sameVenue).toBe(false);
    expect(row.ccyMismatch).toBe(true); // and the row says the currencies differ
    expect(row.basisBps).toBeCloseTo(((100_200 - 100_050) / 100_050) * 10_000, 6);
  });
  it("ignores a spot leg with no price", () => {
    const spot = [
      { venue: "OKX", last: null, at, quoteCcy: "USDT" as const },
      { venue: "Kraken", last: 100_000, at: at - 1_000, quoteCcy: "USD" as const },
    ];
    expect(pickSpot("OKX", spot)?.venue).toBe("Kraken");
  });
});

describe("carry note", () => {
  it("says which of the two reasons made the carry negative", () => {
    expect(carryNote(-0.05, -0.07)).toContain("funding is negative here");
    expect(carryNote(0.01, -0.015)).toContain("fee assumption outweighs it");
    expect(carryNote(0.10, 0.075)).toContain("above the fee assumption");
    expect(carryNote(null, null)).toContain("no funding rate");
  });
});

describe("quote currency", () => {
  it("prefers a USDT spot leg and ignores a fresher USD one", () => {
    const spot = [
      { venue: "Coinbase", last: 100_500, at: at - 100, quoteCcy: "USD" as const },
      { venue: "OKX", last: 100_000, at: at - 9_000, quoteCcy: "USDT" as const },
    ];
    expect(pickSpot("Bitget", spot)?.venue).toBe("OKX");
    const [row] = carryRows([{ venue: "Bitget", mark: 100_100, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(row.ccyMismatch).toBe(false);
    expect(row.basisBps).toBeCloseTo(10, 6);
  });

  it("uses a USD leg only when nothing else exists, and says the basis mixes assets", () => {
    const spot = [{ venue: "Coinbase", last: 100_000, at: at - 100, quoteCcy: "USD" as const }];
    const [row] = carryRows([{ venue: "Bitget", mark: 100_100, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(row.spotCcy).toBe("USD");
    expect(row.ccyMismatch).toBe(true);
    expect(row.error).toContain("mixes two assets");
  });
});

describe("carry rows", () => {
  const spot = [
    { venue: "OKX", last: 100_000, at: at - 2_000, quoteCcy: "USDT" as const },
    { venue: "Bitget", last: 100_100, at: at - 3_000, quoteCcy: "USDT" as const },
  ];

  it("nets the fee assumption off the annualised funding", () => {
    const [row] = carryRows([{ venue: "OKX", mark: 100_100, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(row.sameVenue).toBe(true);
    expect(row.basisBps).toBeCloseTo(10, 6);
    expect(row.carryApr).toBeCloseTo(0.1095 - row.feeDragApr, 9);
    expect(row.error).toBeNull();
  });

  it("names why a row could not be computed instead of showing zero", () => {
    const [noMark] = carryRows([{ venue: "Bybit", mark: null, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(noMark.carryApr).toBeNull();
    expect(noMark.error).toContain("mark price");
    const [noSpot] = carryRows([{ venue: "Binance", mark: 100_000, fundingRate: 0.0001, intervalHours: 8, at, error: null }], []);
    expect(noSpot.error).toContain("no spot quote");
    const [noFunding] = carryRows([{ venue: "OKX", mark: 100_000, fundingRate: null, intervalHours: 8, at, error: null }], spot);
    expect(noFunding.carryApr).toBeNull();
    expect(noFunding.basisBps).not.toBeNull(); // the basis is still real even when funding is missing
  });

  it("ranks by net carry and puts rows it could not compute last", () => {
    const rows = carryRows(
      [
        { venue: "OKX", mark: 100_100, fundingRate: 0.0001, intervalHours: 8, at, error: null },
        { venue: "Bitget", mark: 100_200, fundingRate: 0.0003, intervalHours: 8, at, error: null },
        { venue: "Bybit", mark: null, fundingRate: 0.0009, intervalHours: 8, at, error: null },
      ],
      spot,
    );
    const ranked = rankCarry(rows);
    expect(ranked[0].perpVenue).toBe("Bitget");
    expect(ranked[1].perpVenue).toBe("OKX");
    expect(ranked[2].perpVenue).toBe("Bybit");
  });

  it("keeps a refused venue apart from one that answered without a price", () => {
    const [blocked] = carryRows([{ venue: "Binance", mark: null, fundingRate: null, intervalHours: 8, at, error: "Failed to fetch" }], spot);
    expect(blocked.error).toContain("did not answer from this browser on this network");
    // The browser's raw error text stays available for a tooltip but never reaches the panel prose.
    expect(blocked.error).not.toContain("Failed to fetch");
    expect(blocked.rawError).toBe("Failed to fetch");
    const [gap] = carryRows([{ venue: "Binance", mark: null, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(gap.error).toContain("answered but returned no mark price");
  });

  it("reports the age of the older leg", () => {
    const [row] = carryRows([{ venue: "OKX", mark: 100_100, fundingRate: 0.0001, intervalHours: 8, at, error: null }], spot);
    expect(oldestLegAge(row, at)).toBe(2_000);
  });
});
