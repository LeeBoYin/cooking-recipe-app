import { describe, expect, it } from "vitest";
import { pruneUrlEntries } from "./photos.ts";

const HOUR = 3_600_000;

describe("pruneUrlEntries", () => {
  const now = 1_000_000_000;
  const entry = (hoursLeft: number): [string, { url: string; expiresAt: number }] => [
    `p${hoursLeft}`,
    { url: `u${hoursLeft}`, expiresAt: now + hoursLeft * HOUR },
  ];

  it("去掉一小時內就到期的", () => {
    const kept = pruneUrlEntries([entry(0.5), entry(2), entry(30)], now);
    expect(kept.map(([p]) => p)).toEqual(["p2", "p30"]);
  });

  it("太多時留下最晚到期的", () => {
    const kept = pruneUrlEntries([entry(5), entry(40), entry(20), entry(30)], now, 2);
    expect(kept.map(([p]) => p)).toEqual(["p40", "p30"]);
  });
});
