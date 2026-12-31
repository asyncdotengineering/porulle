import { OpenAPIHono } from "@hono/zod-openapi";
import { boundedRateLimiter } from "../../../runtime/bounded-rate-limiter.js";
import { createClientIpResolver } from "../../../runtime/client-ip.js";
import type { Kernel } from "../../../runtime/kernel.js";
import { createPromotionRoute, updatePromotionRoute, validatePromotionRoute, deactivatePromotionRoute, listPromotionsRoute } from "../schemas/promotions.js";
import type { PromotionStatusFilter } from "../../../modules/promotions/service.js";
import { type AppEnv, errorBody, mapErrorToStatus, requireMethodPerm, requirePerm } from "../utils.js";
import { resolveOrgIdForCommerce } from "../../../auth/org.js";
import { assertPermission } from "../../../auth/permissions.js";

export function promotionRoutes(kernel: Kernel) {
  const router = new OpenAPIHono<AppEnv>();

  // Rate limit promo code validation — prevents brute-force code enumeration
  const getClientIp = createClientIpResolver(kernel.config);
  const promoMaxKeys = kernel.config.rateLimits?.maxKeys;
  const promoCreateStore = kernel.config.rateLimits?.createStore;
  router.use(
    "/validate",
    boundedRateLimiter({
      windowMs: 60 * 1000,
      limit: 10,
      keyGenerator: getClientIp,
      ...(promoMaxKeys !== undefined ? { maxKeys: promoMaxKeys } : {}),
      ...(promoCreateStore ? { store: promoCreateStore() } : {}),
    }),
  );

  router.use("/", requirePerm("promotions:manage"));

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (201 | 400 | 422). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(createPromotionRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = c.get("actor");
    const result = await kernel.services.promotions.create(body, actor);
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: result.value }, 201);
  });

  // List promotions — supports ?status= filter (active/inactive/expired/scheduled)
  // @ts-expect-error -- openapi handler union return type
  router.openapi(listPromotionsRoute, async (c) => {
    const actor = c.get("actor");
    const status = c.req.query("status") as PromotionStatusFilter | undefined;
    const result = await kernel.services.promotions.list(
      status ? { status } : undefined,
      actor,
    );
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: result.value });
  });

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (200 | 400 | 404). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(validatePromotionRoute, async (c) => {
    const payload = c.req.valid("json");
    const actor = c.get("actor");
    const orgId = resolveOrgIdForCommerce(actor, kernel.config);

    // Apply (not just validate) so the response carries the authoritative
    // discount the cart would receive — the same computation checkout runs.
    // Returning only the promotion forces callers to re-derive the amount, which
    // drifts from checkout and shows customers a wrong number. apply() still
    // Err's on an invalid / inapplicable code (it validates first).
    const result = await kernel.services.promotions.apply(payload.code, {
      orgId,
      currency: payload.currency,
      subtotal: payload.subtotal,
      lineItems: payload.lineItems,
      ...(payload.customerId !== undefined ? { customerId: payload.customerId } : {}),
      ...(payload.customerGroupIds !== undefined ? { customerGroupIds: payload.customerGroupIds } : {}),
    });

    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }

    return c.json({ data: result.value });
  });

  // Guard inline (not via router.use("/:id")) because a "/:id" middleware
  // would also match single-segment routes like POST /validate.
  router.use("/:id", requireMethodPerm(["PATCH"], "promotions:manage"));

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (200 | 400 | 404 | 422). The route definition
  // documents the contract; the handler returns dynamic status.
  router.openapi(updatePromotionRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = c.get("actor");
    try {
      assertPermission(actor, "promotions:manage");
    } catch (error) {
      return c.json(errorBody(error), mapErrorToStatus(error));
    }
    const orgId = resolveOrgIdForCommerce(actor, kernel.config);
    const result = await kernel.services.promotions.update(orgId, c.req.param("id"), body, actor);
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: result.value });
  });

  router.use("/:id/deactivate", requirePerm("promotions:manage"));

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (200 | 400 | 404). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(deactivatePromotionRoute, async (c) => {
    const actor = c.get("actor");
    const orgId = resolveOrgIdForCommerce(actor, kernel.config);
    const result = await kernel.services.promotions.deactivate(orgId, c.req.param("id"));
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }
    return c.json({ data: result.value });
  });

  return router;
}
