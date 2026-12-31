import { OpenAPIHono } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import type { Context, ExecutionContext } from "hono";
import type { Actor } from "../../auth/types.js";
import type { AuthInstance } from "../../auth/setup.js";
import { applyAuthenticateChallenge } from "../../auth/middleware.js";
import { mapErrorToResponse } from "../../kernel/error-mapper.js";
import type { Kernel } from "../../runtime/kernel.js";
import type { Logger } from "../../runtime/logger.js";
import { assertRouteCoverage } from "./route-coverage.js";
import { customerPortalSessionGuard } from "./customer-portal-guard.js";
import { requireAnyPerm, requirePerm, type AppEnv } from "./utils.js";

type ParentVars = {
  actor: Actor | null;
  auth: AuthInstance;
  requestId: string;
  logger: Logger;
};

type DomainSubAppEnv = AppEnv & {
  Variables: AppEnv["Variables"] & ParentVars;
};

type DomainLoader = (kernel: Kernel) => Promise<ReadonlyArray<OpenAPIHono<AppEnv>>>;

interface LazyDomainSpec {
  readonly prefix: string;
  readonly load: DomainLoader;
}

const LAZY_CORE_DOMAINS: readonly LazyDomainSpec[] = [
  { prefix: "/api/catalog", load: async (k) => [(await import("./routes/catalog.js")).catalogRoutes(k)] },
  { prefix: "/api/inventory", load: async (k) => [(await import("./routes/inventory.js")).inventoryRoutes(k)] },
  { prefix: "/api/media", load: async (k) => [(await import("./routes/media.js")).mediaRoutes(k)] },
  { prefix: "/api/carts", load: async (k) => [(await import("./routes/carts.js")).cartRoutes(k)] },
  { prefix: "/api/checkout", load: async (k) => [(await import("./routes/checkout.js")).checkoutRoutes(k)] },
  {
    prefix: "/api/orders",
    load: async (k) => {
      const [{ orderRoutes }, { documentRoutes }] = await Promise.all([
        import("./routes/orders.js"),
        import("./routes/documents.js"),
      ]);
      return [orderRoutes(k), documentRoutes(k)];
    },
  },
  { prefix: "/api/payments", load: async (k) => [(await import("./routes/payments.js")).paymentRoutes(k)] },
  { prefix: "/api/webhooks", load: async (k) => [(await import("./routes/webhooks.js")).webhookRoutes(k)] },
  { prefix: "/api/pricing", load: async (k) => [(await import("./routes/pricing.js")).pricingRoutes(k)] },
  { prefix: "/api/shipping", load: async (k) => [(await import("./routes/shipping.js")).shippingRoutes(k)] },
  { prefix: "/api/tax", load: async (k) => [(await import("./routes/tax.js")).taxRoutes(k)] },
  { prefix: "/api/settings", load: async (k) => [(await import("./routes/settings.js")).settingsRoutes(k)] },
  { prefix: "/api/analytics", load: async (k) => [(await import("./routes/analytics.js")).analyticsRoutes(k)] },
  { prefix: "/api/promotions", load: async (k) => [(await import("./routes/promotions.js")).promotionRoutes(k)] },
  { prefix: "/api/search", load: async (k) => [(await import("./routes/search.js")).searchRoutes(k)] },
  { prefix: "/api/customers", load: async (k) => [(await import("./routes/customers.js")).customerRoutes(k)] },
  { prefix: "/api/audit", load: async (k) => [(await import("./routes/audit.js")).auditRoutes(k)] },
  {
    prefix: "/api/admin",
    load: async (k) => {
      const [
        { adminJobRoutes },
        { compensationFailureAdminRoutes },
        { adminPermissionsRoutes },
        { adminStaffRoutes },
        { adminEntityFieldDefinitionRoutes },
        { adminCustomFieldProposalRoutes },
      ] = await Promise.all([
        import("./routes/admin-jobs.js"),
        import("./routes/admin/compensation-failures.js"),
        import("./routes/admin/permissions.js"),
        import("./routes/admin/staff.js"),
        import("./routes/admin/entity-field-definitions.js"),
        import("./routes/admin/custom-field-proposals.js"),
      ]);
      return [
        adminJobRoutes(k),
        compensationFailureAdminRoutes(k),
        adminPermissionsRoutes(k),
        adminStaffRoutes(k),
        adminEntityFieldDefinitionRoutes(k),
        adminCustomFieldProposalRoutes(k),
      ];
    },
  },
  {
    prefix: "/api/me",
    load: async (k) => [(await import("./customer-portal.js")).createCustomerPortalRoutes(k)],
  },
];

function safeExecutionCtx(c: Context): ExecutionContext | undefined {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

export interface MountLazyRestOptions {
  readonly isProd: boolean;
  readonly logger: Logger;
}

export function mountLazyRestRoutes<E extends { Variables: ParentVars }>(
  app: OpenAPIHono<E>,
  kernel: Kernel,
  options: MountLazyRestOptions,
): void {
  const { isProd, logger } = options;

  app.get("/api/health", async (c) => {
    try {
      const db = kernel.database.db;
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("health check timeout")), 5000),
      );
      await Promise.race([
        (db as { execute: (q: unknown) => Promise<unknown> }).execute(sql`SELECT 1`),
        timeout,
      ]);
      return c.json({ status: "ok" });
    } catch {
      return c.json({ status: "down" }, 503);
    }
  });

  const forwardedVars = new WeakMap<Request, ParentVars>();
  const unmatchedResponses = new WeakSet<Response>();
  const domainCache = new Map<string, Promise<OpenAPIHono<DomainSubAppEnv>>>();

  function loadDomain(spec: LazyDomainSpec): Promise<OpenAPIHono<DomainSubAppEnv>> {
    let pending = domainCache.get(spec.prefix);
    if (pending !== undefined) return pending;

    pending = (async () => {
      const subApp = new OpenAPIHono<DomainSubAppEnv>({
        defaultHook: (result, c) => {
          if (!result.success) {
            return c.json(
              {
                error: {
                  code: "VALIDATION_FAILED",
                  message: isProd
                    ? "Invalid input."
                    : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
                },
              },
              422,
            );
          }
        },
      });

      subApp.use("*", async (c, next) => {
        const vars = forwardedVars.get(c.req.raw);
        if (vars !== undefined) {
          c.set("actor", vars.actor);
          c.set("auth", vars.auth);
          c.set("requestId", vars.requestId);
          c.set("logger", vars.logger);
        }
        await next();
      });

      subApp.onError((err, c) => {
        const { body, status } = mapErrorToResponse(err, isProd, logger);
        const response = c.json(body, status);
        applyAuthenticateChallenge(response);
        return response;
      });

      subApp.notFound(() => {
        const miss = new Response(null, { status: 404 });
        unmatchedResponses.add(miss);
        return miss;
      });

      const routers = await spec.load(kernel);
      for (const router of routers) {
        subApp.route(spec.prefix, router);
      }
      assertRouteCoverage(subApp);
      return subApp;
    })().catch((err) => {
      domainCache.delete(spec.prefix);
      throw err;
    });

    domainCache.set(spec.prefix, pending);
    return pending;
  }

  // Mirror core wildcard prefix guards so plugin routes mounted under these
  // prefixes inherit identical authorization and assertRouteCoverage behavior
  // without eagerly importing the core domain route modules.
  app.use("/api/customers", requirePerm("customers:read"));
  app.use("/api/customers/*", requirePerm("customers:read"));
  app.use("/api/webhooks/*", requirePerm("webhooks:manage"));
  app.use("/api/search/*", requirePerm("catalog:read"));
  const meGuard = customerPortalSessionGuard();
  app.use("/api/me", meGuard);
  app.use("/api/me/*", meGuard);

  for (const spec of LAZY_CORE_DOMAINS) {
    const dispatch = async (c: Context<E>, next: () => Promise<void>) => {
      const subApp = await loadDomain(spec);
      forwardedVars.set(c.req.raw, {
        actor: c.get("actor"),
        auth: c.get("auth"),
        requestId: c.get("requestId"),
        logger: c.get("logger"),
      });
      try {
        const response = await subApp.fetch(c.req.raw, c.env, safeExecutionCtx(c));
        if (unmatchedResponses.has(response)) {
          await next();
          return;
        }
        return response;
      } finally {
        forwardedVars.delete(c.req.raw);
      }
    };
    app.use(spec.prefix, dispatch);
    app.use(`${spec.prefix}/*`, dispatch);
    if (spec.prefix === "/api/orders") {
      app.use("/api/orders/*", requireAnyPerm(["orders:read", "orders:read:own"]));
    }
  }
}
