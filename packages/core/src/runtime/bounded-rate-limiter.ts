import type { Context, MiddlewareHandler } from "hono";

const DEFAULT_MAX_KEYS_PER_STORE = 2048;

export interface RateLimitClientRecord {
  totalHits: number;
  resetTime: Date;
}

export interface RateLimitStore {
  init?(options: { windowMs: number }): void;
  get?(key: string): RateLimitClientRecord | undefined | Promise<RateLimitClientRecord | undefined>;
  increment(key: string): RateLimitClientRecord | Promise<RateLimitClientRecord>;
  decrement?(key: string): void | Promise<void>;
  resetKey?(key: string): void | Promise<void>;
  resetAll?(): void | Promise<void>;
  shutdown?(): void | Promise<void>;
}

/**
 * Bounded, timer-free in-memory rate-limit store built for 128 MiB serverless
 * isolates. Uses lazy window rotation (zero `setInterval` timers) and caps
 * retained keys via FIFO/LRU eviction so high-cardinality IP traffic can never
 * grow isolate memory without bound.
 */
export class BoundedRateLimitStore implements RateLimitStore {
  private windowMs = 60_000;
  private lastRotateMs = 0;
  private previous = new Map<string, RateLimitClientRecord>();
  private current = new Map<string, RateLimitClientRecord>();
  private readonly maxKeys: number;

  constructor(maxKeys = DEFAULT_MAX_KEYS_PER_STORE) {
    this.maxKeys = Math.max(64, maxKeys);
  }

  init(options: { windowMs: number }): void {
    this.windowMs = options.windowMs;
    this.lastRotateMs = Date.now();
  }

  private maybeRotate(now: number): void {
    if (now - this.lastRotateMs >= this.windowMs) {
      this.previous = this.current;
      this.current = new Map();
      this.lastRotateMs = now;
    }
  }

  private getOrCreate(key: string, now: number): RateLimitClientRecord {
    this.maybeRotate(now);
    const existing = this.current.get(key);
    if (existing !== undefined) return existing;

    const fromPrev = this.previous.get(key);
    let client: RateLimitClientRecord;
    if (fromPrev !== undefined) {
      this.previous.delete(key);
      client = fromPrev;
    } else {
      client = { totalHits: 0, resetTime: new Date(now + this.windowMs) };
    }

    if (this.current.size >= this.maxKeys) {
      const oldest = this.current.keys().next().value;
      if (oldest !== undefined) this.current.delete(oldest);
    }
    this.current.set(key, client);
    return client;
  }

  get(key: string): RateLimitClientRecord | undefined {
    this.maybeRotate(Date.now());
    return this.current.get(key) ?? this.previous.get(key);
  }

  increment(key: string): RateLimitClientRecord {
    const now = Date.now();
    const client = this.getOrCreate(key, now);
    if (client.resetTime.getTime() <= now) {
      client.totalHits = 0;
      client.resetTime.setTime(now + this.windowMs);
    }
    client.totalHits += 1;
    return client;
  }

  decrement(key: string): void {
    const client = this.getOrCreate(key, Date.now());
    if (client.totalHits > 0) client.totalHits -= 1;
  }

  resetKey(key: string): void {
    this.current.delete(key);
    this.previous.delete(key);
  }

  resetAll(): void {
    this.current.clear();
    this.previous.clear();
  }

  shutdown(): void {
    this.resetAll();
  }

  /** Current tracked key count across active and previous rotation windows. */
  get size(): number {
    return this.current.size + this.previous.size;
  }
}

export interface BoundedRateLimiterOptions {
  windowMs?: number;
  limit?: number | ((c: Context) => number | Promise<number>);
  standardHeaders?: boolean | "draft-6" | "draft-7";
  keyGenerator: (c: Context) => string | Promise<string>;
  skip?: (c: Context) => boolean | Promise<boolean>;
  store?: RateLimitStore;
  maxKeys?: number;
}

export function boundedRateLimiter(options: BoundedRateLimiterOptions): MiddlewareHandler {
  const windowMs = options.windowMs ?? 60_000;
  const limitOption = options.limit ?? 5;
  const standardHeaders = options.standardHeaders ?? "draft-6";
  const bucket = options.store ?? new BoundedRateLimitStore(options.maxKeys);
  bucket.init?.({ windowMs });

  return async (c, next) => {
    if (options.skip !== undefined && (await options.skip(c))) {
      await next();
      return;
    }

    const key = await options.keyGenerator(c);
    const limit = typeof limitOption === "function" ? await limitOption(c) : limitOption;
    const client = await bucket.increment(key);
    const remaining = Math.max(0, limit - client.totalHits);
    const resetSeconds = Math.max(0, Math.ceil((client.resetTime.getTime() - Date.now()) / 1000));
    const windowSeconds = Math.ceil(windowMs / 1000);

    if (standardHeaders === "draft-7") {
      c.header("RateLimit-Policy", `${limit};w=${windowSeconds}`);
      c.header("RateLimit", `limit=${limit}, remaining=${remaining}, reset=${resetSeconds}`);
    } else if (standardHeaders === true || standardHeaders === "draft-6") {
      c.header("RateLimit-Policy", `${limit};w=${windowSeconds}`);
      c.header("RateLimit-Limit", String(limit));
      c.header("RateLimit-Remaining", String(remaining));
      if (resetSeconds > 0) c.header("RateLimit-Reset", String(resetSeconds));
    }

    if (client.totalHits > limit) {
      if (resetSeconds > 0) c.header("Retry-After", String(resetSeconds));
      return c.text("Too many requests, please try again later.", 429);
    }

    await next();
  };
}
