import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { hyperdriveAdapter, withDatabaseScope } from "../src/index.js";

/**
 * Minimal PostgreSQL v3 wire-protocol TCP server for testing real `pg.Pool`
 * connection and teardown semantics deterministically without an external DB.
 * Supports Simple Query ('Q') and Extended Query ('P'/'B'/'D'/'E'/'S') messages
 * with configurable per-query delay so in-flight and queued queries stay active
 * past `withDatabaseScope()` resolution.
 */
function buildPgMessage(type: string, payload: Buffer): Buffer {
  const buf = Buffer.alloc(1 + 4 + payload.length);
  buf.write(type, 0, 1, "ascii");
  buf.writeInt32BE(4 + payload.length, 1);
  payload.copy(buf, 5);
  return buf;
}

function authOkAndReady(): Buffer {
  const authOk = buildPgMessage("R", Buffer.from([0, 0, 0, 0]));
  const ready = buildPgMessage("Z", Buffer.from("I", "ascii"));
  return Buffer.concat([authOk, ready]);
}

function selectOneResponse(val = "1"): Buffer {
  // RowDescription: 1 column "n", int4 oid 23, text format 0
  const colName = Buffer.from("n\0", "ascii");
  const rd = Buffer.alloc(2 + colName.length + 18);
  rd.writeInt16BE(1, 0);
  colName.copy(rd, 2);
  let off = 2 + colName.length;
  rd.writeInt32BE(0, off); off += 4;
  rd.writeInt16BE(0, off); off += 2;
  rd.writeInt32BE(23, off); off += 4;
  rd.writeInt16BE(4, off); off += 2;
  rd.writeInt32BE(-1, off); off += 4;
  rd.writeInt16BE(0, off);

  // DataRow: 1 column
  const valBuf = Buffer.from(val, "ascii");
  const dr = Buffer.alloc(2 + 4 + valBuf.length);
  dr.writeInt16BE(1, 0);
  dr.writeInt32BE(valBuf.length, 2);
  valBuf.copy(dr, 6);

  const cmdComplete = buildPgMessage("C", Buffer.from("SELECT 1\0", "ascii"));
  const ready = buildPgMessage("Z", Buffer.from("I", "ascii"));

  return Buffer.concat([
    buildPgMessage("T", rd),
    buildPgMessage("D", dr),
    cmdComplete,
    ready,
  ]);
}

function startFakePgServer(queryDelayMs: number): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer((socket: Socket) => {
      let started = false;
      let buf = Buffer.alloc(0);

      socket.on("data", (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 4) {
          if (!started) {
            const len = buf.readInt32BE(0);
            if (buf.length < len) return;
            const code = len >= 8 ? buf.readInt32BE(4) : 0;
            buf = buf.subarray(len);
            // SSLRequest (80877103) -> reply 'N' (no SSL)
            if (code === 80877103) {
              socket.write(Buffer.from("N", "ascii"));
              continue;
            }
            started = true;
            socket.write(authOkAndReady());
            continue;
          }

          if (buf.length < 5) return;
          const type = String.fromCharCode(buf[0]!);
          const len = buf.readInt32BE(1);
          if (buf.length < 1 + len) return;
          buf = buf.subarray(1 + len);

          if (type === "X") {
            socket.end();
            return;
          }
          if (type === "Q") {
            setTimeout(() => {
              if (!socket.destroyed) socket.write(selectOneResponse("1"));
            }, queryDelayMs);
          } else if (type === "S") {
            // Sync at end of extended query
            const parseComplete = buildPgMessage("1", Buffer.alloc(0));
            const bindComplete = buildPgMessage("2", Buffer.alloc(0));
            setTimeout(() => {
              if (!socket.destroyed) {
                socket.write(Buffer.concat([parseComplete, bindComplete, selectOneResponse("1")]));
              }
            }, queryDelayMs);
          }
        }
      });
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("unexpected server address");
      resolve({
        server,
        url: `postgres://test:test@127.0.0.1:${addr.port}/test`,
      });
    });
  });
}

describe("withDatabaseScope / hyperdriveAdapter pool lifetime", () => {
  let pgServer: Server;
  let connectionString: string;

  beforeAll(async () => {
    const started = await startFakePgServer(40);
    pgServer = started.server;
    connectionString = started.url;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => pgServer.close(() => resolve()));
  });

  it("does NOT call pool.end() on scope exit and allows 6+ in-flight queries started before response to complete", async () => {
    const endSpy = vi.spyOn(Pool.prototype, "end");
    try {
      const adapter = hyperdriveAdapter({ connectionString });

      // Start 6 concurrent queries (exceeding max: 5 so query #6 is queued in pg-pool)
      // plus a post-response async continuation (like ctx.waitUntil / detached hook),
      // then return from withDatabaseScope immediately as the HTTP response is sent.
      let postResponseWork!: Promise<unknown>;
      const pendingQueries = await withDatabaseScope(async () => {
        const queries = Array.from({ length: 6 }, (_, i) =>
          adapter.db.execute(sql.raw(`SELECT ${i + 1}`)),
        );
        // Post-response work inherits AsyncLocalStorage from the request scope.
        postResponseWork = (async () => {
          await queries[0];
          return adapter.db.execute(sql.raw("SELECT 7"));
        })();
        return queries;
      });

      // All 6 in-flight queries + the post-response follow-up MUST settle cleanly
      // within 2s (no hang, no "Cannot use a pool after calling end").
      const settled = await Promise.race([
        Promise.all([...pendingQueries, postResponseWork]),
        new Promise<"TIMEOUT">((resolve) => setTimeout(() => resolve("TIMEOUT"), 2_000)),
      ]);
      expect(settled).not.toBe("TIMEOUT");
      expect(Array.isArray(settled)).toBe(true);
      expect((settled as unknown[]).length).toBe(7);

      // Must align with Cloudflare Workers Hyperdrive guidance & adapters.mdx:
      // never call pool.end() on scope exit.
      expect(endSpy).not.toHaveBeenCalled();

      // Normal scoped request paths continue to work cleanly as well.
      const normalResult = await withDatabaseScope(async () => {
        return adapter.db.execute(sql.raw("SELECT 42"));
      });
      expect(normalResult).toBeDefined();
    } finally {
      endSpy.mockRestore();
    }
  });

  it("still isolates distinct withDatabaseScope invocations and rejects unscoped access", async () => {
    const adapter = hyperdriveAdapter({ connectionString });

    expect(() => adapter.db.execute(sql.raw("SELECT 1"))).toThrow(/withDatabaseScope/);

    const [a, b] = await Promise.all([
      withDatabaseScope(() => adapter.db.execute(sql.raw("SELECT 1"))),
      withDatabaseScope(() => adapter.db.execute(sql.raw("SELECT 2"))),
    ]);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
  });
});
