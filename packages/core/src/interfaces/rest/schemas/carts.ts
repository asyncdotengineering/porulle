import { z, createRoute } from "@hono/zod-openapi";
import { ErrorSchema, errorResponses, UuidParamSchema, DeletedResponseSchema } from "./shared.js";
import { CartResponse } from "./responses.js";
import {
  CreateCartBodySchema,
  AddCartItemBodySchema,
  UpdateCartItemQuantityBodySchema,
} from "../../../modules/cart/schemas.js";

export { CreateCartBodySchema, AddCartItemBodySchema, UpdateCartItemQuantityBodySchema };

// ─── Response Schemas ───────────────────────────────────────────────────────

export const CartResponseSchema = CartResponse;

// ─── Path Params ────────────────────────────────────────────────────────────

const CartIdParam = z.object({
  id: z.uuid().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
});

const CartItemParams = z.object({
  id: z.uuid().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
  itemId: z.uuid().openapi({ example: "660e8400-e29b-41d4-a716-446655440000" }),
});

// ─── Route Definitions ──────────────────────────────────────────────────────

export const listCartsRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["Carts"],
  summary: "List carts (admin) — abandoned-checkout recovery filters",
  description: "Lists carts with status/olderThan/hasCustomer filters and pagination. Includes shopper identity (cart email + linked customer email). Requires cart:manage.",
  request: {
    query: z.object({
      status: z.enum(["active", "checking_out", "merged", "checked_out", "abandoned"]).optional(),
      olderThan: z.string().optional().openapi({ example: "2026-06-30T00:00:00Z", description: "Only carts not updated since this ISO timestamp" }),
      hasCustomer: z.string().optional().openapi({ example: "true" }),
      page: z.string().optional(),
      limit: z.string().optional(),
    }),
  },
  responses: {
    200: {
      content: { "application/json": { schema: CartResponse } },
      description: "Carts",
    },
    ...errorResponses,
  },
});

export const recoverCartRoute = createRoute({
  method: "post",
  path: "/{id}/recover",
  tags: ["Carts"],
  summary: "Recover an abandoned cart (admin)",
  description: "Reactivates the cart, extends its expiry, and returns a resume secret suitable for a recovery email's resume/checkout link. Fires the cart.afterRecover hook. Requires cart:manage.",
  request: { params: CartIdParam },
  responses: {
    200: {
      content: { "application/json": { schema: CartResponse } },
      description: "Recovery payload (cartId, secret, expiresAt, shopper identity).",
    },
    ...errorResponses,
  },
});

export const getCartRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["Carts"],
  summary: "Get a cart by ID",
  request: { params: CartIdParam },
  responses: {
    200: {
      content: { "application/json": { schema: CartResponseSchema } },
      description: "Cart retrieved.",
    },
    ...errorResponses,
  },
});

export const removeCartItemRoute = createRoute({
  method: "delete",
  path: "/{id}/items/{itemId}",
  tags: ["Carts"],
  summary: "Remove an item from a cart",
  request: { params: CartItemParams },
  responses: {
    200: {
      content: { "application/json": { schema: DeletedResponseSchema } },
      description: "Item removed.",
    },
    ...errorResponses,
  },
});

export const createCartRoute = createRoute({
  method: "post",
  path: "/",
  tags: ["Carts"],
  summary: "Create a new cart",
  request: {
    body: {
      content: {
        "application/json": { schema: CreateCartBodySchema },
      },
      required: true,
    },
  },
  responses: {
    201: {
      content: { "application/json": { schema: CartResponseSchema } },
      description: "Cart created successfully.",
    },
    ...errorResponses,
  },
});

export const addCartItemRoute = createRoute({
  method: "post",
  path: "/{id}/items",
  tags: ["Carts"],
  summary: "Add an item to a cart",
  request: {
    params: CartIdParam,
    body: {
      content: {
        "application/json": { schema: AddCartItemBodySchema },
      },
      required: true,
    },
  },
  responses: {
    201: {
      content: { "application/json": { schema: CartResponseSchema } },
      description: "Item added to cart.",
    },
    ...errorResponses,
  },
});

export const QuoteCartBodySchema = z.object({
  currency: z.string().length(3).optional().openapi({ example: "USD" }),
  promotionCodes: z.array(z.string()).optional().openapi({ example: ["SUMMER10"] }),
  shippingAddress: z.object({
    line1: z.string().optional(),
    line2: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
    country: z.string(),
  }).optional(),
}).openapi("QuoteCartRequest");

export const QuoteCartResponseSchema = z.object({
  data: z.object({
    currency: z.string(),
    subtotal: z.number(),
    discountTotal: z.number(),
    shippingTotal: z.number(),
    taxTotal: z.number(),
    grandTotal: z.number(),
    lineItems: z.array(z.object({
      entityId: z.string(),
      variantId: z.string().optional(),
      quantity: z.number(),
      unitPrice: z.number(),
      totalPrice: z.number(),
      discountAmount: z.number(),
      taxAmount: z.number(),
    })),
  }),
}).openapi("QuoteCartResponse");

export const quoteCartRoute = createRoute({
  method: "post",
  path: "/{id}/quote",
  tags: ["Carts"],
  summary: "Preview cart totals including delivery charge before checkout",
  description: "Calculates live prices, promotions, delivery charge (shippingTotal), tax, and grandTotal for a cart without creating an order or authorizing payment. Guests authenticate with x-cart-secret.",
  request: {
    params: CartIdParam,
    body: {
      content: {
        "application/json": { schema: QuoteCartBodySchema },
      },
      required: false,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: QuoteCartResponseSchema } },
      description: "Cart pricing breakdown including delivery charge.",
    },
    ...errorResponses,
  },
});

export const updateCartItemQuantityRoute = createRoute({
  method: "patch",
  path: "/{id}/items/{itemId}",
  tags: ["Carts"],
  summary: "Update the quantity of a cart line item",
  request: {
    params: CartItemParams,
    body: {
      content: {
        "application/json": { schema: UpdateCartItemQuantityBodySchema },
      },
      required: true,
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: CartResponseSchema } },
      description: "Cart item quantity updated.",
    },
    ...errorResponses,
  },
});
