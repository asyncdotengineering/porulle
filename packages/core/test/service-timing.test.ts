import { describe, expect, it, vi } from "vitest";
import { withTiming } from "../src/kernel/service-timing.js";

describe("withTiming proxy memoization", () => {
  it("reuses the same wrapper closure across repeated reads of an unchanged method", async () => {
    const logger = { info: vi.fn(), error: vi.fn() };
    const service = withTiming(
      {
        async ping(x: number) {
          return x + 1;
        },
      },
      "demo",
      logger,
    );

    const first = service.ping;
    const second = service.ping;
    expect(first).toBe(second);
    expect(await service.ping(41)).toBe(42);
  });

  it("observes methods wrapped via Object.defineProperty or property assignment after initial read", async () => {
    const logger = { info: vi.fn(), error: vi.fn() };
    const base = {
      async adjust(value: number) {
        return value;
      },
      async setAbsolute(value: number) {
        return value;
      },
    };
    const service = withTiming(base, "inventory", logger);

    // Mirrors plugin guards: read the original method through the proxy, then
    // replace it via Object.defineProperty or direct assignment.
    const originalAdjust = service.adjust.bind(service);
    let adjustIntercepted = 0;
    Object.defineProperty(service, "adjust", {
      configurable: true,
      writable: true,
      value: async (value: number) => {
        adjustIntercepted += 1;
        return (await originalAdjust(value)) * 10;
      },
    });

    const originalSet = service.setAbsolute.bind(service);
    let setIntercepted = 0;
    service.setAbsolute = async (value: number) => {
      setIntercepted += 1;
      return (await originalSet(value)) + 100;
    };

    expect(await service.adjust(3)).toBe(30);
    expect(adjustIntercepted).toBe(1);
    expect(await service.setAbsolute(5)).toBe(105);
    expect(setIntercepted).toBe(1);

    // Repeated reads of the patched method still reuse the memoized wrapper.
    expect(service.adjust).toBe(service.adjust);
    expect(service.setAbsolute).toBe(service.setAbsolute);
  });
});
