import { describe, expect, it, vi } from "vitest";
import { createBatchLoader, pruneUrlEntries } from "./photos.ts";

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

describe("createBatchLoader", () => {
  it("同一瞬間要的人合成一次請求，各自拿到自己的結果", async () => {
    const fetchMany = vi.fn(async (keys: string[]) => new Map(keys.filter((k) => k !== "none").map((k) => [k, { thumb_path: `p-${k}` }])));
    const load = createBatchLoader(fetchMany, 0);
    const [a, b, none, a2] = await Promise.all([load("a"), load("b"), load("none"), load("a")]);
    expect(fetchMany).toHaveBeenCalledTimes(1);
    expect(fetchMany.mock.calls[0]![0]).toEqual(["a", "b", "none"]);
    expect(a).toEqual({ thumb_path: "p-a" });
    expect(a2).toEqual({ thumb_path: "p-a" });
    expect(b).toEqual({ thumb_path: "p-b" });
    expect(none).toBeNull();
  });

  it("隔一段時間再要是新的一批", async () => {
    const fetchMany = vi.fn(async (keys: string[]) => new Map(keys.map((k) => [k, k])));
    const load = createBatchLoader(fetchMany, 0);
    await load("a");
    await load("b");
    expect(fetchMany).toHaveBeenCalledTimes(2);
  });

  it("請求失敗時這一批的人都收到錯誤，下一批照常", async () => {
    let fail = true;
    const fetchMany = vi.fn(async (keys: string[]) => {
      if (fail) throw new Error("boom");
      return new Map(keys.map((k) => [k, k]));
    });
    const load = createBatchLoader(fetchMany, 0);
    const results = await Promise.allSettled([load("a"), load("b")]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    fail = false;
    await expect(load("a")).resolves.toBe("a");
  });
});
