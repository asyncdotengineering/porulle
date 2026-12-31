import { OpenAPIHono } from "@hono/zod-openapi";
import type { Kernel } from "../../../runtime/kernel.js";
import type { AttachMediaInput } from "../../../modules/media/service.js";
import { BodyLimitExceededError } from "../../../runtime/streaming-body-limit.js";
import { attachMediaRoute, getMediaRoute, deleteMediaRoute } from "../schemas/media.js";
import { type AppEnv, errorBody, mapErrorToStatus, requireMethodPerm, requirePerm } from "../utils.js";

const CRLF_CRLF = new Uint8Array([0x0d, 0x0a, 0x0d, 0x0a]);
const MAX_PART_HEADER_BYTES = 64 * 1024;
const MAX_ALT_BYTES = 8 * 1024;

function findBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  const limit = haystack.length - needle.length;
  outer: for (let i = from; i <= limit; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) return b;
  if (b.byteLength === 0) return a;
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function parsePartHeaders(raw: string): {
  name?: string | undefined;
  filename?: string | undefined;
  contentType?: string | undefined;
} {
  let name: string | undefined;
  let filename: string | undefined;
  let contentType: string | undefined;
  for (const line of raw.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (key === "content-disposition") {
      const nameMatch = val.match(/;\s*name="([^"]*)"/i);
      if (nameMatch?.[1]) name = nameMatch[1];
      const fileMatch = val.match(/;\s*filename="([^"]*)"/i);
      if (fileMatch?.[1] !== undefined) filename = fileMatch[1];
    } else if (key === "content-type") {
      contentType = val.split(";", 1)[0]?.trim() || undefined;
    }
  }
  return { name, filename, contentType };
}

interface StreamingMultipartFile {
  filename: string;
  contentType: string;
  alt: string;
  stream: ReadableStream<Uint8Array>;
}

/**
 * Incrementally scans a `multipart/form-data` request body until the `file`
 * part begins, then exposes ONLY that part's bytes as a streaming
 * `ReadableStream<Uint8Array>` — eliminating `c.req.parseBody()` and
 * `file.arrayBuffer()` full-payload copies inside 128 MiB Worker isolates.
 */
async function extractMultipartFileStream(
  body: ReadableStream<Uint8Array>,
  boundary: string,
): Promise<StreamingMultipartFile | null> {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const openBoundary = enc.encode(`--${boundary}`);
  const nextBoundary = enc.encode(`\r\n--${boundary}`);
  const reader = body.getReader();

  let buf: Uint8Array = new Uint8Array(0);
  let eof = false;
  let alt = "";

  const ensureBytes = async (minBytes: number): Promise<void> => {
    while (!eof && buf.byteLength < minBytes) {
      const step = await reader.read();
      if (step.done) {
        eof = true;
        break;
      }
      if (step.value && step.value.byteLength > 0) {
        buf = concatBytes(buf, step.value);
      }
    }
  };

  // Locate first boundary
  let bIdx = -1;
  while (bIdx === -1) {
    bIdx = findBytes(buf, openBoundary);
    if (bIdx !== -1) break;
    if (eof || buf.byteLength > MAX_PART_HEADER_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    const step = await reader.read();
    if (step.done) {
      eof = true;
      break;
    }
    if (step.value && step.value.byteLength > 0) {
      buf = concatBytes(buf, step.value);
    }
  }
  if (bIdx === -1) {
    await reader.cancel().catch(() => undefined);
    return null;
  }
  buf = buf.subarray(bIdx + openBoundary.byteLength);

  // Iterate parts until we reach `name="file"`
  for (;;) {
    await ensureBytes(2);
    if (buf.byteLength < 2) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    // Final boundary `--`
    if (buf[0] === 0x2d && buf[1] === 0x2d) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    // Skip `\r\n` after boundary
    if (buf[0] === 0x0d && buf[1] === 0x0a) {
      buf = buf.subarray(2);
    }

    // Read part headers up to `\r\n\r\n`
    let headerEnd = -1;
    while (headerEnd === -1) {
      headerEnd = findBytes(buf, CRLF_CRLF);
      if (headerEnd !== -1) break;
      if (eof || buf.byteLength > MAX_PART_HEADER_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      const step = await reader.read();
      if (step.done) {
        eof = true;
        break;
      }
      if (step.value && step.value.byteLength > 0) {
        buf = concatBytes(buf, step.value);
      }
    }
    if (headerEnd === -1) {
      await reader.cancel().catch(() => undefined);
      return null;
    }

    const headerText = dec.decode(buf.subarray(0, headerEnd));
    const meta = parsePartHeaders(headerText);
    buf = buf.subarray(headerEnd + 4);

    if (meta.name === "file") {
      const tailKeep = nextBoundary.byteLength + 4;
      let carry = buf;
      let finished = false;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          for (;;) {
            if (finished) {
              controller.close();
              return;
            }
            const endIdx = findBytes(carry, nextBoundary);
            if (endIdx !== -1) {
              if (endIdx > 0) {
                controller.enqueue(carry.subarray(0, endIdx));
              }
              carry = new Uint8Array(0);
              finished = true;
              await reader.cancel().catch(() => undefined);
              controller.close();
              return;
            }
            if (carry.byteLength > tailKeep) {
              const emitLen = carry.byteLength - tailKeep;
              const emitSlice = carry.subarray(0, emitLen);
              carry = carry.subarray(emitLen);
              controller.enqueue(emitSlice);
              return;
            }
            if (eof) {
              if (carry.byteLength > 0) {
                const rest = carry;
                carry = new Uint8Array(0);
                controller.enqueue(rest);
              }
              finished = true;
              controller.close();
              return;
            }
            const step = await reader.read();
            if (step.done) {
              eof = true;
            } else if (step.value && step.value.byteLength > 0) {
              carry = concatBytes(carry, step.value);
            }
          }
        },
        async cancel(reason) {
          finished = true;
          await reader.cancel(reason).catch(() => undefined);
        },
      });

      return {
        filename: meta.filename || "upload.bin",
        contentType: meta.contentType || "application/octet-stream",
        alt,
        stream,
      };
    }

    // Non-file part (e.g., `alt`): scan until nextBoundary (bounded to avoid buffering large unrelated fields)
    let endIdx = -1;
    while (endIdx === -1) {
      endIdx = findBytes(buf, nextBoundary);
      if (endIdx !== -1) break;
      if (eof || buf.byteLength > MAX_PART_HEADER_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      const step = await reader.read();
      if (step.done) {
        eof = true;
        break;
      }
      if (step.value && step.value.byteLength > 0) {
        buf = concatBytes(buf, step.value);
      }
    }
    if (endIdx === -1) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    if (meta.name === "alt" && endIdx <= MAX_ALT_BYTES) {
      alt = dec.decode(buf.subarray(0, endIdx));
    }
    buf = buf.subarray(endIdx + nextBoundary.byteLength);
  }
}

function parseKnownContentLength(headers: Headers): number | undefined {
  if (headers.has("transfer-encoding")) return undefined;
  const raw = headers.get("content-length");
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function mediaRoutes(kernel: Kernel) {
  const router = new OpenAPIHono<AppEnv>();

  // Upload requires authentication + media:write permission
  router.use("/upload", requirePerm("media:write"));
  router.use("/:id", requireMethodPerm(["DELETE"], "media:write"));

  router.post("/upload", async (c) => {
    // No storage configured (the default no-op adapter) → media is disabled.
    if (kernel.config.storage?.providerId === "noop") {
      await c.req.raw.body?.cancel().catch(() => undefined);
      return c.json({
        error: { code: "storage_not_supported", message: "Media storage is not configured." },
      }, 501);
    }

    const actor = c.get("actor");
    const maxBytes = kernel.config.media?.maxUploadSize ?? 10 * 1024 * 1024;
    const rawContentType = c.req.header("content-type") ?? "";
    const mediaType = rawContentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";

    // Path A: Zero-copy raw binary streaming upload (`Content-Type: image/*` or `application/pdf`)
    // Avoids multipart boundary scanning and uses FixedLengthStream when Content-Length is provided.
    if (mediaType && mediaType !== "multipart/form-data") {
      const body = c.req.raw.body;
      if (!body) {
        return c.json({ error: { code: "VALIDATION_FAILED", message: "file is required" } }, 422);
      }
      const filename =
        c.req.header("x-filename") ??
        c.req.query("filename") ??
        `upload.${mediaType.split("/", 2)[1] ?? "bin"}`;
      const alt = c.req.header("x-alt") ?? c.req.query("alt") ?? "";
      const sizeBytes = parseKnownContentLength(c.req.raw.headers);

      const result = await kernel.services.media.upload({
        filename,
        contentType: mediaType,
        data: body,
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        maxBytes,
        alt,
      }, actor);

      if (!result.ok) {
        return c.json(errorBody(result.error), mapErrorToStatus(result.error));
      }
      c.set("auditEntityId" as never, result.value.id as never);
      return c.json({ data: result.value }, 201);
    }

    // Path B: Streaming multipart/form-data upload (backwards-compatible with all existing callers)
    const boundaryMatch = rawContentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    const body = c.req.raw.body;
    if (!boundaryMatch || !body) {
      return c.json({ error: { code: "VALIDATION_FAILED", message: "file is required" } }, 422);
    }
    const boundary = boundaryMatch[1] ?? boundaryMatch[2]!;

    let extracted: StreamingMultipartFile | null;
    try {
      extracted = await extractMultipartFileStream(body, boundary);
    } catch (err) {
      if (err instanceof BodyLimitExceededError) {
        return c.json({ error: { code: err.code, message: err.message } }, 413);
      }
      throw err;
    }

    if (!extracted) {
      return c.json({ error: { code: "VALIDATION_FAILED", message: "file is required" } }, 422);
    }

    const result = await kernel.services.media.upload({
      filename: extracted.filename,
      contentType: extracted.contentType,
      data: extracted.stream,
      maxBytes,
      alt: extracted.alt,
    }, actor);

    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }

    c.set("auditEntityId" as never, result.value.id as never);
    return c.json({ data: result.value }, 201);
  });

  router.openapi(getMediaRoute, async (c) => {
    const signed = c.req.query("signed") === "true";
    const actor = c.get("actor");

    if (!actor && !signed) {
      return c.json({ error: { code: "NOT_FOUND", message: "Media not found." } }, 404);
    }

    // Signed URLs require authentication
    if (signed && !actor) {
      return c.json(
        { error: { code: "UNAUTHORIZED", message: "Authentication required for signed URLs." } },
        401,
      );
    }

    const result = signed
      ? await kernel.services.media.getSignedUrl(c.req.param("id"), undefined, actor)
      : await kernel.services.media.getUrl(c.req.param("id"), actor);

    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }

    return c.redirect(result.value, 302);
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(deleteMediaRoute, async (c) => {
    const actor = c.get("actor");
    if (!actor || (!actor.permissions.includes("media:write") && !actor.permissions.includes("*:*"))) {
      return c.json({ error: { code: "FORBIDDEN", message: "media:write permission required." } }, 403);
    }
    const result = await kernel.services.media.delete(c.req.param("id"), actor);
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: { deleted: true } });
  });

  // Attach requires media:write
  router.use("/attach", requirePerm("media:write"));

  // @ts-expect-error -- openapi handler union return type
  router.openapi(attachMediaRoute, async (c) => {
    const body = c.req.valid("json") as AttachMediaInput;
    const result = await kernel.services.media.attachToEntity(body, c.get("actor"));
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: { attached: true } }, 201);
  });

  return router;
}
