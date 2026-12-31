import { describe, expect, it } from "vitest";
import { createServer } from "../src/runtime/server.js";
import { markPublicRoute } from "../src/interfaces/rest/utils.js";
import { createTestConfig } from "../src/test-utils/create-test-config.js";

describe("lazy per-domain REST route mounting", () => {
  it("matches eager createServer behavior for health, guarded core routes, security headers, and plugin fallthrough", async () => {
    const pluginRoutes = (app: Parameters<NonNullable<Awaited<ReturnType<typeof createTestConfig>>["routes"]>>[0]) => {
      app.get("/api/me/custom-plugin", markPublicRoute((c) => c.json({ plugin: "me-fallthrough" })));
      app.get("/api/custom/ping", markPublicRoute((c) => c.json({ pong: true })));
    };

    const [eager, lazy] = await Promise.all([
      createServer(await createTestConfig({ exposeOpenApiSpec: false, lazyRoutes: false, routes: pluginRoutes })),
      createServer(await createTestConfig({ exposeOpenApiSpec: false, lazyRoutes: true, routes: pluginRoutes })),
    ]);

    for (const [path, init] of [
      ["/api/health", undefined],
      ["/api/catalog/entities", undefined],
      ["/api/orders", undefined],
      ["/api/me/profile", undefined],
      ["/api/me/custom-plugin", undefined],
      ["/api/custom/ping", undefined],
      ["/api/doc", undefined],
    ] as const) {
      const [eRes, lRes] = await Promise.all([
        eager.app.fetch(new Request(`http://localhost${path}`, init)),
        lazy.app.fetch(new Request(`http://localhost${path}`, init)),
      ]);
      expect(lRes.status, `status parity on ${path}`).toBe(eRes.status);
      expect(await lRes.json(), `body parity on ${path}`).toEqual(await eRes.json());
      expect(lRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(lRes.headers.get("x-frame-options")).toBe("DENY");
      expect(lRes.headers.get("x-request-id")).toBeTruthy();
      if (eRes.status === 401) {
        expect(lRes.headers.get("www-authenticate")).toBe(eRes.headers.get("www-authenticate"));
      }
    }
  });

  it("still enforces assertRouteCoverage on unguarded plugin routes", async () => {
    const config = await createTestConfig({
      exposeOpenApiSpec: false,
      lazyRoutes: true,
      routes: (app) => {
        app.get("/api/custom/unguarded-leak", (c) => c.json({ oops: true }));
      },
    });
    await expect(createServer(config)).rejects.toThrow("Unclassified routes: GET /api/custom/unguarded-leak");
  });

  it("applies the customer-portal session guard to plugin routes under /api/me identically to eager mode", async () => {
    const routes = (app: Parameters<NonNullable<Awaited<ReturnType<typeof createTestConfig>>["routes"]>>[0]) => {
      app.post("/api/me/plugin-action", (c) => c.json({ ok: true }));
    };
    const [eager, lazy] = await Promise.all([
      createServer(await createTestConfig({ exposeOpenApiSpec: false, lazyRoutes: false, routes })),
      createServer(await createTestConfig({ exposeOpenApiSpec: false, lazyRoutes: true, routes })),
    ]);
    const [eRes, lRes] = await Promise.all([
      eager.app.fetch(new Request("http://localhost/api/me/plugin-action", { method: "POST" })),
      lazy.app.fetch(new Request("http://localhost/api/me/plugin-action", { method: "POST" })),
    ]);
    expect(lRes.status).toBe(401);
    expect(lRes.status).toBe(eRes.status);
    expect(await lRes.json()).toEqual(await eRes.json());
  });

  it("does not fall through to plugins when a matched core route returns 404", async () => {
    const config = await createTestConfig({
      exposeOpenApiSpec: false,
      lazyRoutes: true,
      routes: (app) => {
        app.get("/api/carts/:id", markPublicRoute((c) => c.json({ shadowed: true })));
      },
    });
    const { app } = await createServer(config);
    const res = await app.fetch(new Request("http://localhost/api/carts/00000000-0000-4000-8000-000000000000"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toEqual({ shadowed: true });
  });

  it("rewrites entity aliases cleanly before dispatching lazy core domains", async () => {
    const config = await createTestConfig({
      exposeOpenApiSpec: false,
      lazyRoutes: true,
      entities: {
        product: { alias: "products", fields: [], variants: { enabled: false }, fulfillment: "physical" },
      },
    });
    const { app } = await createServer(config);
    const res = await app.fetch(new Request("http://localhost/api/products"));
    expect(res.status).toBe(401);
  });
});
