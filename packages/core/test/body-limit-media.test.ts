/**
 * Configurable body limit / media upload exemption (#21) + zero-buffering streaming guard
 *
 * The global 1MB body limit blocked product image uploads (phone photos are
 * 3–8MB). POST /api/media/upload is exempt from the global limit and has its
 * own configurable limit (config.media.maxUploadSize, default 10MB).
 *
 * streamingBodyLimit enforces Content-Length immediately with 0 bytes buffered,
 * and lazily caps chunked/headerless streams as downstream handlers read them —
 * preventing unauthenticated OOM DoS and double-buffering on Cloudflare Workers.
 */

import { describe, it, expect } from "vitest";
import { createServer } from "../src/runtime/server.js";
import { createTestConfig } from "../src/test-utils/create-test-config.js";
import { testActor } from "../src/test-utils/test-actors.js";

const MB = 1024 * 1024;

describe("body limit / media upload exemption (#21)", () => {
  it("media upload above 1MB is NOT rejected by the global limit", async () => {
    const { app } = await createServer(await createTestConfig({ media: { maxUploadSize: 4 * MB } }));
    const body = "x".repeat(2 * MB);
    const res = await app.request("http://localhost/api/media/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "content-length": String(body.length) },
      body,
    });
    expect(res.status).not.toBe(413);
  });

  it("media upload above the media limit returns 413 FILE_TOO_LARGE with 0 bytes buffered", async () => {
    const { app } = await createServer(await createTestConfig({ media: { maxUploadSize: 4 * MB } }));
    const body = "x".repeat(5 * MB);
    const res = await app.request("http://localhost/api/media/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "content-length": String(body.length) },
      body,
    });
    expect(res.status).toBe(413);
    const parsed = (await res.json()) as { error: { code: string } };
    expect(parsed.error.code).toBe("FILE_TOO_LARGE");
  });

  it("unauthenticated chunked upload rejects 401 without draining the stream", async () => {
    const { app } = await createServer(await createTestConfig({ media: { maxUploadSize: 4 * MB } }));
    let pulledChunks = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulledChunks += 1;
          controller.enqueue(new Uint8Array(64 * 1024));
          if (pulledChunks >= 80) controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request("http://localhost/api/media/upload", {
      method: "POST",
      headers: { "content-type": "image/jpeg" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const res = await app.request(req);
    expect(res.status).toBe(401);
    expect(pulledChunks).toBe(0);
  });

  it("authenticated chunked upload exceeding maxUploadSize aborts mid-stream with 413 FILE_TOO_LARGE", async () => {
    const { app } = await createServer(await createTestConfig({ media: { maxUploadSize: 256 * 1024 } }));
    let emitted = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = new Uint8Array(64 * 1024);
        if (emitted === 0) {
          chunk[0] = 0xff;
          chunk[1] = 0xd8;
          chunk[2] = 0xff;
        }
        emitted += chunk.byteLength;
        controller.enqueue(chunk);
        if (emitted >= 512 * 1024) controller.close();
      },
    });
    const req = new Request("http://localhost/api/media/upload", {
      method: "POST",
      headers: {
        "content-type": "image/jpeg",
        "x-test-actor": JSON.stringify(testActor),
      },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const res = await app.request(req);
    expect(res.status).toBe(413);
    const parsed = (await res.json()) as { error: { code: string } };
    expect(parsed.error.code).toBe("FILE_TOO_LARGE");
  });

  it("a non-media route above 1MB is still rejected by the global limit", async () => {
    const { app } = await createServer(await createTestConfig());
    const body = "x".repeat(2 * MB);
    const res = await app.request("http://localhost/api/catalog/entities", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(body.length) },
      body,
    });
    expect(res.status).toBe(413);
    const parsed = (await res.json()) as { error: { code: string } };
    expect(parsed.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  describe("config.media.uploadPaths", () => {
    const evidence = "/api/me/disputes/evidence";
    const post = async (config: Parameters<typeof createTestConfig>[0], path: string, bytes: number) => {
      const { app } = await createServer(await createTestConfig(config));
      const body = "x".repeat(bytes);
      return app.request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "content-length": String(body.length) },
        body,
      });
    };

    it("a listed path takes a body up to maxUploadSize (not 413 at 2 MB)", async () => {
      const res = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [evidence] } }, evidence, 2 * MB);
      expect(res.status).not.toBe(413);
    });

    it("a listed path above maxUploadSize answers 413 FILE_TOO_LARGE", async () => {
      const res = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [evidence] } }, evidence, 5 * MB);
      expect(res.status).toBe(413);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("FILE_TOO_LARGE");
    });

    it("a parameterized uploadPath matches concrete segments without prefix-matching deeper paths", async () => {
      const pattern = "/api/vendor/me/disputes/:id/evidence";
      const okRes = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [pattern] } }, "/api/vendor/me/disputes/disp-1/evidence", 2 * MB);
      expect(okRes.status).not.toBe(413);
      const deeperRes = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [pattern] } }, "/api/vendor/me/disputes/disp-1/evidence/extra", 2 * MB);
      expect(deeperRes.status).toBe(413);
    });

    it("an UNLISTED path still answers 413 PAYLOAD_TOO_LARGE above 1 MB", async () => {
      const res = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [evidence] } }, "/api/me/disputes/other", 2 * MB);
      expect(res.status).toBe(413);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("matching is exact: a path that merely STARTS with a listed one keeps the 1 MB limit", async () => {
      const res = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [evidence] } }, `${evidence}/extra`, 2 * MB);
      expect(res.status).toBe(413);
    });

    it("/api/media/upload keeps the media limit when uploadPaths is set", async () => {
      const res = await post({ media: { maxUploadSize: 4 * MB, uploadPaths: [evidence] } }, "/api/media/upload", 2 * MB);
      expect(res.status).not.toBe(413);
    });
  });
});
