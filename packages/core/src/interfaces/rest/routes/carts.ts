import { OpenAPIHono } from "@hono/zod-openapi";
import type { Kernel } from "../../../runtime/kernel.js";
import type { CreateCartInput, AddCartItemInput } from "../../../modules/cart/schemas.js";
import { createCartRoute, addCartItemRoute, updateCartItemQuantityRoute, getCartRoute, removeCartItemRoute, listCartsRoute, recoverCartRoute, quoteCartRoute } from "../schemas/carts.js";
import { computeOrderPricing } from "../../../modules/orders/quote.js";
import type { ShippingAddress } from "../../../modules/shipping/calculator.js";
import { type AppEnv, errorBody, mapErrorToStatus, parsePagination, requireMethodPerm, requirePerm } from "../utils.js";

export function cartRoutes(kernel: Kernel) {
  const router = new OpenAPIHono<AppEnv>();

  router.use("/", requireMethodPerm(["GET"], "cart:manage"));
  router.use("/:id/recover", requirePerm("cart:manage"));

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (201 | 400 | 422). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(createCartRoute, async (c) => {
    const actor = c.get("actor");
    if (!actor) {
      return c.json({ error: { code: "NOT_FOUND", message: "Cart not found." } }, 404);
    }
    const result = await kernel.services.cart.create(c.req.valid("json") as CreateCartInput, actor);
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: result.value }, 201);
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(listCartsRoute, async (c) => {
    const actor = c.get("actor");
    const pagination = parsePagination(c.req.query());
    const status = c.req.query("status");
    const olderThanRaw = c.req.query("olderThan");
    const hasCustomerRaw = c.req.query("hasCustomer");

    let olderThan: Date | undefined;
    if (olderThanRaw) {
      const d = new Date(olderThanRaw);
      if (Number.isNaN(d.getTime())) {
        return c.json({ error: { code: "VALIDATION_FAILED", message: "olderThan must be an ISO timestamp." } }, 422);
      }
      olderThan = d;
    }

    const result = await kernel.services.cart.list(
      {
        page: pagination.page,
        limit: pagination.limit,
        ...(status !== undefined ? { status } : {}),
        ...(olderThan !== undefined ? { olderThan } : {}),
        ...(hasCustomerRaw === "true" ? { hasCustomer: true } : {}),
        ...(hasCustomerRaw === "false" ? { hasCustomer: false } : {}),
      },
      actor,
    );
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({
      data: result.value.items,
      meta: { pagination: result.value.pagination },
    });
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(recoverCartRoute, async (c) => {
    const result = await kernel.services.cart.recover(c.req.param("id"), c.get("actor"));
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: result.value });
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(getCartRoute, async (c) => {
    const actor = c.get("actor");
    const secretHeader = c.req.header("x-cart-secret");
    const result = await kernel.services.cart.getById(
      c.req.param("id"),
      actor,
      undefined,
      secretHeader ?? undefined,
    );
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: result.value });
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(quoteCartRoute, async (c) => {
    const actor = c.get("actor");
    const secretHeader = c.req.header("x-cart-secret") ?? undefined;
    const cartResult = await kernel.services.cart.getById(
      c.req.param("id"),
      actor,
      undefined,
      secretHeader,
    );
    if (!cartResult.ok) {
      return c.json(errorBody(cartResult.error), mapErrorToStatus(cartResult.error));
    }

    const cart = cartResult.value;
    if (cart.lineItems.length === 0) {
      return c.json(
        { error: { code: "VALIDATION_FAILED", message: "Cannot quote an empty cart." } },
        422,
      );
    }

    let body: {
      currency?: string;
      promotionCodes?: string[];
      shippingAddress?: ShippingAddress;
    } = {};
    try {
      const parsed = c.req.valid("json");
      if (parsed && typeof parsed === "object") {
        body = parsed as typeof body;
      }
    } catch {
      // Optional body — empty POST body is valid for a default delivery quote.
    }

    try {
      const breakdown = await computeOrderPricing(
        kernel,
        {
          currency: body.currency ?? cart.currency ?? "USD",
          lineItems: cart.lineItems.map((item) => ({
            entityId: item.entityId,
            quantity: item.quantity,
            ...(item.variantId != null ? { variantId: item.variantId } : {}),
          })),
          ...(cart.customerId != null ? { customerId: cart.customerId } : {}),
          ...(body.promotionCodes !== undefined ? { promotionCodes: body.promotionCodes } : {}),
          ...(body.shippingAddress !== undefined ? { shippingAddress: body.shippingAddress } : {}),
        },
        actor,
      );
      return c.json({ data: breakdown });
    } catch (error) {
      return c.json(errorBody(error), mapErrorToStatus(error));
    }
  });

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (201 | 400 | 422). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(addCartItemRoute, async (c) => {
    const secret = c.req.header("x-cart-secret") ?? undefined;
    const result = await kernel.services.cart.addItem(
      { ...c.req.valid("json"), cartId: c.req.param("id") } as AddCartItemInput,
      c.get("actor"),
      undefined,
      secret,
    );
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: result.value }, 201);
  });

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (200 | 400 | 422). The route definition documents the
  // contract; the handler returns dynamic status.
  router.openapi(updateCartItemQuantityRoute, async (c) => {
    const body = c.req.valid("json");
    const secret = c.req.header("x-cart-secret") ?? undefined;
    const result = await kernel.services.cart.updateQuantity(
      {
        cartId: c.req.param("id"),
        itemId: c.req.param("itemId"),
        quantity: body.quantity,
      },
      c.get("actor"),
      undefined,
      secret,
    );
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: result.value });
  });

  // @ts-expect-error -- openapi handler union return type
  router.openapi(removeCartItemRoute, async (c) => {
    const secret = c.req.header("x-cart-secret") ?? undefined;
    const result = await kernel.services.cart.removeItem(
      c.req.param("id"),
      c.req.param("itemId"),
      c.get("actor"),
      undefined,
      secret,
    );
    if (!result.ok)
      return c.json(
        errorBody(result.error),
        mapErrorToStatus(result.error),
      );
    return c.json({ data: { deleted: true } });
  });

  return router;
}
