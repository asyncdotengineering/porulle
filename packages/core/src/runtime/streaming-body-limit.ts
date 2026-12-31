import type { Context, MiddlewareHandler } from "hono";

export class BodyLimitExceededError extends Error {
  readonly status = 413 as const;
  readonly code: "FILE_TOO_LARGE" | "PAYLOAD_TOO_LARGE";
  readonly maxSize: number;

  constructor(code: "FILE_TOO_LARGE" | "PAYLOAD_TOO_LARGE", maxSize: number, message: string) {
    super(message);
    this.name = "BodyLimitExceededError";
    this.code = code;
    this.maxSize = maxSize;
  }
}

export interface StreamingBodyLimitOptions {
  readonly maxSize: number;
  readonly code: "FILE_TOO_LARGE" | "PAYLOAD_TOO_LARGE";
  readonly message: string;
}

function parseContentLength(headers: Headers): number | null {
  if (headers.has("transfer-encoding")) return null;
  const raw = headers.get("content-length");
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Wraps a `ReadableStream<Uint8Array>` with a lazy byte counter that aborts
 * immediately once `maxSize` bytes have been read — without buffering the body
 * in memory ahead of authentication or route handlers.
 */
export function createByteLimitedStream(
  source: ReadableStream<Uint8Array>,
  options: StreamingBodyLimitOptions,
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let total = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        reader ??= source.getReader();
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > options.maxSize) {
            await reader.cancel().catch(() => undefined);
            controller.error(
              new BodyLimitExceededError(options.code, options.maxSize, options.message),
            );
            return;
          }
          controller.enqueue(value);
        }
      },
      async cancel(reason) {
        if (reader) {
          await reader.cancel(reason).catch(() => undefined);
        } else {
          await source.cancel(reason).catch(() => undefined);
        }
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * Matches exact paths (e.g. `"/api/media/upload"`) and parameterized path
 * templates (e.g. `"/api/vendor/me/disputes/:id/evidence"`), never prefixes.
 */
export function compileUploadPathMatcher(paths: readonly string[]): (pathname: string) => boolean {
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  for (const entry of paths) {
    if (entry.includes(":")) {
      const escaped = entry
        .split("/")
        .map((seg) => (seg.startsWith(":") ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("/");
      patterns.push(new RegExp(`^${escaped}$`));
    } else {
      exact.add(entry);
    }
  }
  return (pathname: string) => {
    if (exact.has(pathname)) return true;
    for (const re of patterns) {
      if (re.test(pathname)) return true;
    }
    return false;
  };
}

/**
 * Zero-buffering body size limit middleware.
 *
 * 1. If `Content-Length` is present and exceeds `maxSize`, immediately cancels
 *    the unread stream and returns `413` with 0 bytes allocated.
 * 2. Otherwise wraps `c.req.raw.body` lazily in a byte-counting `ReadableStream`
 *    without reading a single byte in middleware — so unauthenticated requests
 *    are rejected `401` before reading any body bytes, and streaming handlers
 *    never pay a double-buffering copy.
 */
export function streamingBodyLimit(options: StreamingBodyLimitOptions): MiddlewareHandler {
  return async (c: Context, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      await next();
      return;
    }

    const declared = parseContentLength(c.req.raw.headers);
    if (declared !== null && declared > options.maxSize) {
      await c.req.raw.body?.cancel().catch(() => undefined);
      return c.json({ error: { code: options.code, message: options.message } }, 413);
    }

    const body = c.req.raw.body;
    if (body !== null && !c.req.raw.bodyUsed) {
      const limitedBody = createByteLimitedStream(body, options);
      const init: RequestInit & { duplex?: "half" } = {
        method: c.req.raw.method,
        headers: c.req.raw.headers,
        body: limitedBody,
        duplex: "half",
      };
      const wrapped = new Request(c.req.raw.url, init);
      Object.defineProperty(c.req, "raw", {
        value: wrapped,
        configurable: true,
        writable: true,
      });
    }

    try {
      await next();
    } catch (err) {
      if (err instanceof BodyLimitExceededError) {
        return c.json({ error: { code: err.code, message: err.message } }, 413);
      }
      throw err;
    }
  };
}
