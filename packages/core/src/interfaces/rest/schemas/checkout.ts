import { z, createRoute } from "@hono/zod-openapi";
import { ErrorSchema, errorResponses } from "./shared.js";

// ─── Request Schema ──────────────────────────────────────────────────────────

export const CheckoutBodySchema = z.object({
  cartId: z.uuid().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
  paymentMethodId: z.string().openapi({
    example: "stripe",
    description: "Registered Porulle payment adapter/provider id.",
  }),
  paymentMethodToken: z.string().min(3).max(255).optional().openapi({
    example: "pm_card_visa",
    description: "Provider-issued token for the shopper's payment instrument. This is not the Porulle adapter id.",
  }),
  idempotencyKey: z.string().min(8).max(255).optional().openapi({
    example: "checkout-8f14e45f-1738312200",
    description: "Client-supplied retry key. A re-submitted checkout with the same key returns the already-created order without re-authorizing payment (safe offline-queue replay).",
  }),
  returnUrl: z.string().url().optional().openapi({
    example: "https://example.com/checkout/return",
    description: "URL where the payment provider returns the shopper after payment.",
  }),
  cancelUrl: z.string().url().optional().openapi({
    example: "https://example.com/checkout/cancel",
    description: "URL where the payment provider returns the shopper after cancellation.",
  }),
  customerId: z.string().optional().openapi({ example: "customer-uuid-or-user-id" }),
  customerEmail: z.string().email().optional().openapi({
    example: "shopper@example.com",
    description: "Customer contact email persisted on the order (required for guest order confirmation & lookup).",
  }),
  email: z.string().email().optional().openapi({
    example: "shopper@example.com",
    description: "Alias for customerEmail.",
  }),
  customerPhone: z.string().min(3).max(64).optional().openapi({
    example: "+94771234567",
    description: "Customer contact phone number persisted on the order and linked customer profile.",
  }),
  phone: z.string().min(3).max(64).optional().openapi({
    example: "+94771234567",
    description: "Alias for customerPhone.",
  }),
  note: z.string().max(2000).optional().openapi({
    example: "Leave at the front gate.",
    description: "Optional delivery or order note from the shopper.",
  }),
  orderNote: z.string().max(2000).optional().openapi({
    example: "Leave at the front gate.",
    description: "Alias for note.",
  }),
  customerNote: z.string().max(2000).optional().openapi({
    example: "Leave at the front gate.",
    description: "Alias for note.",
  }),
  customerGroupIds: z.array(z.string()).optional(),
  currency: z.string().length(3).optional().openapi({ example: "USD" }),
  promotionCodes: z.array(z.string()).optional().openapi({ example: ["SUMMER10"] }),
  shippingAddress: z.object({
    line1: z.string(),
    line2: z.string().optional(),
    city: z.string(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
    country: z.string(),
    phone: z.string().min(3).max(64).optional(),
    email: z.string().email().optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    name: z.string().optional(),
  }).optional(),
}).openapi("CheckoutRequest");

// ─── Response Schema ─────────────────────────────────────────────────────────

export const OrderResponseSchema = z.object({
  data: z.object({
    id: z.uuid(),
    orderNumber: z.string(),
    status: z.string(),
    currency: z.string(),
    subtotal: z.number(),
    taxTotal: z.number(),
    shippingTotal: z.number(),
    discountTotal: z.number(),
    grandTotal: z.number(),
    placedAt: z.string(),
    paymentClientSecret: z.string().optional(),
    paymentRedirectUrl: z.string().optional(),
  }),
  meta: z.object({
    hookErrors: z.array(z.string()),
  }).optional(),
}).openapi("CheckoutResponse");

// ─── Route Definition ────────────────────────────────────────────────────────

export const checkoutRoute = createRoute({
  method: "post",
  path: "/",
  tags: ["Checkout"],
  summary: "Process checkout and create an order",
  description: "Validates cart, reserves inventory, authorizes payment, calculates tax/shipping, and creates the order.",
  request: {
    body: {
      content: {
        "application/json": { schema: CheckoutBodySchema },
      },
      required: true,
    },
  },
  responses: {
    201: {
      content: { "application/json": { schema: OrderResponseSchema } },
      description: "Order created successfully.",
    },
    ...errorResponses,
  },
});
