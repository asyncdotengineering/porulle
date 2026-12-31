import { describe, expect, it } from "vitest";
import { BoundedRateLimitStore } from "../src/runtime/bounded-rate-limiter.js";

describe("BoundedRateLimitStore", () => {
  it("caps retained keys under high-cardinality IP traffic without timers", () => {
    const store = new BoundedRateLimitStore(128);
    store.init({ windowMs: 60_000 });

    for (let i = 0; i < 5_000; i += 1) {
      store.increment(`10.${Math.floor(i / 256)}.${i % 256}.1`);
    }

    expect(store.size).toBeLessThanOrEqual(128);
    // Most recently seen key is retained and increments accurately
    const hit = store.increment(`10.${Math.floor(4999 / 256)}.${4999 % 256}.1`);
    expect(hit.totalHits).toBe(2);
  });
});
