import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { initCommand } from "../src/commands/init.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliRoot = resolve(__dirname, "..");

describe("porulle init — offline bundled starter & first-run invariants", () => {
  it("bundles templates/ in package.json files and removes giget remote downloads", async () => {
    const pkg = JSON.parse(await readFile(join(cliRoot, "package.json"), "utf8")) as {
      files?: string[];
      dependencies?: Record<string, string>;
    };
    expect(pkg.files).toContain("templates");
    expect(pkg.dependencies?.giget).toBeUndefined();

    const initSource = await readFile(join(cliRoot, "src/commands/init.ts"), "utf8");
    expect(initSource).not.toContain("unifiedcommerce/templates");
    expect(initSource).not.toContain("giget");
    expect(initSource).not.toContain("downloadTemplate");
  });

  it("scaffolds offline from bundled templates and refuses unknown templates locally", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "porulle-init-offline-"));
    const prevCwd = process.cwd();
    const origFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error("Network must never be called by porulle init");
    }) as typeof fetch;

    try {
      process.chdir(workDir);
      await initCommand.run!({
        args: { projectName: "my-offline-store", template: "starter", _: [] },
        rawArgs: [],
        cmd: initCommand,
      });

      const projectDir = join(workDir, "my-offline-store");
      expect(fetchCalled).toBe(false);
      expect(existsSync(join(projectDir, "commerce.config.ts"))).toBe(true);
      expect(existsSync(join(projectDir, "src/dev-server.ts"))).toBe(true);
      expect(existsSync(join(projectDir, "src/load-env.ts"))).toBe(true);
      expect(existsSync(join(projectDir, "drizzle.config.ts"))).toBe(true);
      expect(existsSync(join(projectDir, ".env.example"))).toBe(true);

      const pkg = JSON.parse(await readFile(join(projectDir, "package.json"), "utf8")) as {
        name: string;
        scripts: Record<string, string>;
        dependencies: Record<string, string>;
      };
      expect(pkg.name).toBe("my-offline-store");
      expect(pkg.dependencies["@porulle/core"]).toMatch(/^\^\d+\.\d+\.\d+/);

      // Starter config must declare storeResolver (guest carts) and MUST NOT hardcode
      // defaultOrganizationId so Porulle automatically creates org_default in a fresh DB.
      const configSource = await readFile(join(projectDir, "commerce.config.ts"), "utf8");
      expect(configSource).not.toMatch(/defaultOrganizationId\s*:/);
      expect(configSource).toContain("storeResolver");
      expect(configSource).toContain("load-env");

      // Starter dev-server and drizzle.config must load .env on first run
      const serverSource = await readFile(join(projectDir, "src/dev-server.ts"), "utf8");
      expect(serverSource).toContain("load-env");
      const drizzleSource = await readFile(join(projectDir, "drizzle.config.ts"), "utf8");
      expect(drizzleSource).toContain("load-env");

      // Unknown template must fail locally without touching network
      await expect(
        initCommand.run!({
          args: { projectName: "bad-store", template: "does-not-exist", _: [] },
          rawArgs: [],
          cmd: initCommand,
        }),
      ).rejects.toThrow(/Unknown template/i);
      expect(fetchCalled).toBe(false);

      // Path traversal must be rejected
      await expect(
        initCommand.run!({
          args: { projectName: "escape-store", template: "../src", _: [] },
          rawArgs: [],
          cmd: initCommand,
        }),
      ).rejects.toThrow(/Unknown template|Invalid template/i);
      expect(fetchCalled).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
      process.chdir(prevCwd);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("starter load-env helper loads .env into process.env without clobbering existing vars", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "porulle-env-test-"));
    const prevDb = process.env.DATABASE_URL;
    const prevSecret = process.env.BETTER_AUTH_SECRET;
    const prevCustom = process.env.PORULLE_TEST_KEEP;
    try {
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;
      process.env.PORULLE_TEST_KEEP = "from-shell";

      await writeFile(
        join(workDir, ".env"),
        [
          "# comment line",
          "DATABASE_URL=postgres://localhost:5432/starter_test",
          'BETTER_AUTH_SECRET="0123456789abcdef0123456789abcdef"',
          "PORULLE_TEST_KEEP=from-dotenv",
        ].join("\n"),
        "utf8",
      );

      const loadEnvPath = join(cliRoot, "templates/starter/src/load-env.ts");
      expect(existsSync(loadEnvPath)).toBe(true);
      const { loadEnv } = (await import(loadEnvPath)) as { loadEnv: (dir?: string) => void };
      loadEnv(workDir);

      expect(process.env.DATABASE_URL).toBe("postgres://localhost:5432/starter_test");
      expect(process.env.BETTER_AUTH_SECRET).toBe("0123456789abcdef0123456789abcdef");
      expect(process.env.PORULLE_TEST_KEEP).toBe("from-shell");
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = prevSecret;
      if (prevCustom === undefined) delete process.env.PORULLE_TEST_KEEP;
      else process.env.PORULLE_TEST_KEEP = prevCustom;
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("first-run E2E: init -> .env loaded -> server boots -> /api/health 200 & anonymous guest cart 201", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
    const { createServer } = await import("../../core/dist/index.js");

    const workDir = await mkdtemp(join(tmpdir(), "porulle-first-run-"));
    const prevCwd = process.cwd();
    const prevDb = process.env.DATABASE_URL;
    const prevSecret = process.env.BETTER_AUTH_SECRET;
    const prevOrg = process.env.PORULLE_ORG_ID;

    const pg = new PGlite();
    const socketServer = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
    await socketServer.start();
    const portMatch = socketServer.getServerConn().match(/:(\d+)$/);
    const port = portMatch ? Number(portMatch[1]) : 5432;
    const dbUrl = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;

    // Fresh empty database schema — deliberately ZERO rows in `organization`!
    // Porulle's boot must create the default organization automatically without manual seeding.
    await pg.exec(`
      CREATE TABLE IF NOT EXISTS organization (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE,
        logo TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata TEXT
      );

      CREATE TABLE IF NOT EXISTS carts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
        customer_id UUID,
        status TEXT NOT NULL DEFAULT 'active',
        currency TEXT NOT NULL DEFAULT 'USD',
        email TEXT,
        secret TEXT,
        checkout_claim_token TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cart_line_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        cart_id UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
        entity_id UUID NOT NULL,
        variant_id UUID,
        quantity INTEGER NOT NULL DEFAULT 1,
        unit_price_snapshot INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        notes TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    try {
      process.chdir(workDir);
      await initCommand.run!({
        args: { projectName: "fresh-store", template: "starter", _: [] },
        rawArgs: [],
        cmd: initCommand,
      });

      const projectDir = join(workDir, "fresh-store");
      await writeFile(
        join(projectDir, ".env"),
        [
          `DATABASE_URL=${dbUrl}`,
          "BETTER_AUTH_SECRET=0123456789abcdef0123456789abcdef",
          "BETTER_AUTH_URL=http://localhost:4000",
        ].join("\n"),
        "utf8",
      );

      // Clear env vars so only the starter's own .env loader can supply them
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;
      delete process.env.PORULLE_ORG_ID;
      process.chdir(projectDir);

      // Load the starter's load-env.ts + config via its workspace packages
      const { loadEnv } = (await import(join(projectDir, "src/load-env.ts"))) as {
        loadEnv: (dir?: string) => void;
      };
      loadEnv(projectDir);
      expect(process.env.DATABASE_URL).toBe(dbUrl);
      expect(process.env.BETTER_AUTH_SECRET).toBe("0123456789abcdef0123456789abcdef");

      // Import the generated starter config with workspace resolution shim
      const configText = await readFile(join(projectDir, "commerce.config.ts"), "utf8");
      const rewrittenConfig = configText
        .replace('"@porulle/core"', JSON.stringify(resolve(cliRoot, "../core/dist/index.js")))
        .replace('"@porulle/adapter-postgres"', JSON.stringify(resolve(cliRoot, "../adapters/adapter-postgres/dist/index.js")))
        .replace('"@porulle/adapter-local-storage"', JSON.stringify(resolve(cliRoot, "../adapters/adapter-local-storage/dist/index.js")));
      const runnableConfigPath = join(projectDir, "commerce.config.runnable.ts");
      await writeFile(runnableConfigPath, rewrittenConfig, "utf8");

      const configMod = (await import(runnableConfigPath)) as { default: Promise<Parameters<typeof createServer>[0]> };
      const config = await configMod.default;
      const { app } = await createServer(config);

      // 1. Health check works
      const healthRes = await app.request("http://localhost:4000/api/health");
      expect(healthRes.status).toBe(200);

      // 2. Guest cart creation works out of the box (no auth header, no API key)
      const cartRes = await app.request("http://localhost:4000/api/carts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currency: "USD" }),
      });
      expect(cartRes.status).toBe(201);
      const cartJson = (await cartRes.json()) as { data?: { id?: string; secret?: string } };
      expect(cartJson.data?.id).toBeTruthy();
      expect(cartJson.data?.secret).toBeTruthy();

      // 3. Guest can read their own cart back with x-cart-secret
      const getCartRes = await app.request(`http://localhost:4000/api/carts/${cartJson.data!.id}`, {
        headers: { "x-cart-secret": cartJson.data!.secret! },
      });
      expect(getCartRes.status).toBe(200);
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = prevSecret;
      if (prevOrg === undefined) delete process.env.PORULLE_ORG_ID;
      else process.env.PORULLE_ORG_ID = prevOrg;
      process.chdir(prevCwd);
      await socketServer.stop();
      await pg.close();
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
