import { OpenAPIHono } from "@hono/zod-openapi";
import type { Kernel } from "../../../runtime/kernel.js";
import { checkoutRoute } from "../schemas/checkout.js";
import {
  applyPromotionCodes,
  authorizePayment,
  calculateShipping,
  calculateTax,
  checkInventoryAvailability,
  completeCheckout,
  resolveCurrentPrices,
  validateCartNotEmpty,
  validatePaymentMethod,
  type CheckoutData,
  type OrderResult,
} from "../../../hooks/checkout.js";
import { runAfterHooks, runBeforeHooks } from "../../../kernel/hooks/executor.js";
import { createHookContext } from "../../../kernel/hooks/create-context.js";
import type { AfterHook, BeforeHook, ServiceContainer } from "../../../kernel/hooks/types.js";
import type { PluginDb } from "../../../kernel/database/plugin-types.js";
import { type AppEnv, errorBody, mapErrorToStatus } from "../utils.js";
import { isCommerceError } from "../../../kernel/errors.js";
import { assertPermission } from "../../../auth/permissions.js";
import { resolveOrgIdForCommerce } from "../../../auth/org.js";
import { makeDeterministicId, makeIdempotencyScope } from "../../../utils/id.js";
import type { ShippingAddress } from "../../../modules/shipping/calculator.js";
import type { Actor } from "../../../auth/types.js";
import { describeError } from "../../../utils/describe-error.js";

/**
 * SEC-07 — resolve the customer profile a checkout order is attributed to.
 * A self-service actor may ONLY attribute the order to its own customer
 * profile; only actors with org-level `customers:read` (staff/clienteling) may
 * name an arbitrary `customerId`. Returns undefined for guests / unresolved
 * (guest checkout). Exported for unit testing.
 */
export async function resolveCheckoutCustomerUuid(
  customers: Kernel["services"]["customers"],
  actor: Actor | null,
  customerId: string | undefined,
): Promise<string | undefined> {
  const actorUserId = actor?.userId;
  let canActForOthers = false;
  if (actorUserId) {
    try {
      assertPermission(actor, "customers:read");
      canActForOthers = true;
    } catch {
      canActForOthers = false;
    }
  }

  if (customerId) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (uuidRe.test(customerId)) {
      const byId = await customers.getById(customerId, actor);
      // Honor a profile UUID only if it is the actor's own, or the actor may
      // act for other customers.
      if (byId.ok && (canActForOthers || byId.value.userId === actorUserId)) {
        return byId.value.id;
      }
    }
    if (canActForOthers) {
      // Staff may resolve/create a customer by a supplied user_id.
      const byUser = await customers.getByUserId(customerId, actor);
      if (byUser.ok) return byUser.value.id;
    }
  }

  // Self-service default: the authenticated actor's own customer profile.
  if (actorUserId && !canActForOthers) {
    const own = await customers.getByUserId(actorUserId, actor);
    if (own.ok) return own.value.id;
  }
  return undefined;
}

export function checkoutRoutes(kernel: Kernel) {
  const router = new OpenAPIHono<AppEnv>();

  // @ts-expect-error -- openapi() enforces strict response typing but our handler
  // returns union responses (201 | 400 | 422). The route definition documents the
  // contract; the defaultHook handles Zod validation; the handler returns dynamic status.
  router.openapi(checkoutRoute, async (c) => {
    const body = c.req.valid("json");

    const actor = c.get("actor");
    const cartSecret = c.req.header("x-cart-secret") ?? undefined;

    // Idempotent replay is authorized by the order service before payment runs.
    // This preflight only preserves the no-double-payment fast path; the create
    // primitive repeats the same binding for direct callers and race losers.
    let replay: Awaited<ReturnType<typeof kernel.services.orders.getByIdempotencyKey>> | undefined;
    if (body.idempotencyKey) {
      replay = await kernel.services.orders.getByIdempotencyKey(
        body.idempotencyKey,
        actor,
        undefined,
        cartSecret,
      );
      if (!replay.ok) {
        return c.json(errorBody(replay.error), mapErrorToStatus(replay.error));
      }
      if (replay.value) return c.json({ data: replay.value }, 201);
    }

    // Authenticate the cart once at the HTTP boundary. Guest checkout is
    // authorized by the cart secret; customer checkout is authorized by the
    // customer cart ownership check. The hook pipeline uses its explicit
    // internal cart-read path instead of carrying this credential inward.
    const cartAccess = await kernel.services.cart.getById(
      body.cartId,
      actor,
      undefined,
      cartSecret,
    );
    if (!cartAccess.ok) {
      return c.json(
        errorBody(cartAccess.error),
        mapErrorToStatus(cartAccess.error),
      );
    }
    const idempotencyScope = body.idempotencyKey
      ? await makeIdempotencyScope(actor, cartSecret, body.cartId)
      : undefined;
    const orderId = body.idempotencyKey
      ? await makeDeterministicId(
          `checkout:${resolveOrgIdForCommerce(actor, kernel.config)}:${idempotencyScope}:${body.idempotencyKey}`,
        )
      : crypto.randomUUID();
    const customerPhone =
      body.customerPhone?.trim() ||
      body.phone?.trim() ||
      body.shippingAddress?.phone?.trim() ||
      undefined;
    const customerEmail =
      body.customerEmail?.trim() ||
      body.email?.trim() ||
      body.shippingAddress?.email?.trim() ||
      cartAccess.value.email?.trim() ||
      undefined;
    const orderNote =
      body.note?.trim() ||
      body.orderNote?.trim() ||
      body.customerNote?.trim() ||
      undefined;
    const checkoutData: CheckoutData = {
      checkoutId: crypto.randomUUID(),
      orderId,
      cartId: body.cartId,
      currency: body.currency ?? "USD",
      paymentMethodId: body.paymentMethodId,
      ...(body.paymentMethodToken !== undefined
        ? { paymentMethodToken: body.paymentMethodToken }
        : {}),
      ...(body.idempotencyKey !== undefined
        ? { idempotencyKey: body.idempotencyKey }
        : {}),
      ...(body.returnUrl !== undefined ? { returnUrl: body.returnUrl } : {}),
      ...(body.cancelUrl !== undefined ? { cancelUrl: body.cancelUrl } : {}),
      lineItems: [],
      subtotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      shippingTotal: 0,
      total: 0,
      ...(body.customerId !== undefined ? { customerId: body.customerId } : {}),
      ...(customerEmail !== undefined ? { customerEmail } : {}),
      ...(customerPhone !== undefined ? { customerPhone } : {}),
      ...(orderNote !== undefined ? { note: orderNote } : {}),
      ...(body.customerGroupIds !== undefined
        ? { customerGroupIds: body.customerGroupIds }
        : {}),
      ...(body.promotionCodes !== undefined
        ? { promotionCodes: body.promotionCodes }
        : {}),
      ...(body.shippingAddress != null
        ? {
            shippingAddress: {
              line1: body.shippingAddress.line1,
              city: body.shippingAddress.city,
              country: body.shippingAddress.country,
              ...(body.shippingAddress.postalCode != null && body.shippingAddress.postalCode.trim() !== ""
                ? { postalCode: body.shippingAddress.postalCode.trim() }
                : {}),
              ...(body.shippingAddress.line2 != null ? { line2: body.shippingAddress.line2 } : {}),
              ...(body.shippingAddress.state != null ? { state: body.shippingAddress.state } : {}),
              ...(body.shippingAddress.phone?.trim()
                ? { phone: body.shippingAddress.phone.trim() }
                : customerPhone !== undefined
                  ? { phone: customerPhone }
                  : {}),
              ...(body.shippingAddress.email?.trim()
                ? { email: body.shippingAddress.email.trim() }
                : customerEmail !== undefined
                  ? { email: customerEmail }
                  : {}),
              ...(body.shippingAddress.firstName != null ? { firstName: body.shippingAddress.firstName } : {}),
              ...(body.shippingAddress.lastName != null ? { lastName: body.shippingAddress.lastName } : {}),
              ...(body.shippingAddress.name != null ? { name: body.shippingAddress.name } : {}),
            },
          }
        : {}),
    };

    // ── Phase 1: Validate & Calculate (inside DB transaction — fast SQL only) ──
    const validationHooks: BeforeHook<CheckoutData>[] = [
      validateCartNotEmpty,
      resolveCurrentPrices,
      checkInventoryAvailability,
      applyPromotionCodes,
      // Shipping BEFORE tax: calculateTax reads data.shippingTotal for
      // appliesToShipping rates, so shipping must be computed first or shipping
      // tax is silently never collected (audit C1).
      calculateShipping,
      calculateTax,
      ...(kernel.hooks.resolve("checkout.beforePayment") as BeforeHook<CheckoutData>[]),
      validatePaymentMethod,
    ];

    // ── Phase 2: Payment Authorization (outside transaction — external API call) ──
    const paymentHooks: BeforeHook<CheckoutData>[] = [
      authorizePayment,
      ...(kernel.hooks.resolve("checkout.beforeCreate") as BeforeHook<CheckoutData>[]),
    ];

    const afterHooks: AfterHook<OrderResult>[] = [
      completeCheckout,
      ...(kernel.hooks.resolve("checkout.afterCreate") as AfterHook<OrderResult>[]),
    ];

    const context = createHookContext({
      actor,
      logger: kernel.logger,
      services: kernel.services as ServiceContainer,
      context: { moduleName: "checkout" },
      origin: "rest",
      database: { db: kernel.database.db as PluginDb },
      commerceConfig: kernel.config,
    });

    let pipelineStage = "validate-and-calculate";
    try {
      // Phase 1: DB transaction for validation — releases connection immediately after
      const validated = await kernel.database.transaction(async (_tx) => {
        context.tx = _tx;
        return runBeforeHooks(
          validationHooks,
          checkoutData,
          "create",
          context,
        );
      });

      // Phase 2: Payment authorization — NO DB connection held while calling Stripe/etc.
      // If Stripe takes 5s, the DB connection pool is not affected.
      pipelineStage = "authorize-payment";
      context.tx = null;
      const processed = await runBeforeHooks(
        paymentHooks,
        validated,
        "create",
        context,
      );

      // SEC-07: resolve the order's customer server-side. A self-service actor
      // can only attribute the order to its own profile; a client-supplied
      // foreign customerId is ignored unless the actor is staff.
      pipelineStage = "resolve-customer";
      const customerUuid = await resolveCheckoutCustomerUuid(
        kernel.services.customers,
        actor,
        processed.customerId,
      );
      const resolvedPhone =
        processed.customerPhone ?? processed.shippingAddress?.phone ?? undefined;
      const resolvedEmail =
        processed.customerEmail ?? processed.shippingAddress?.email ?? undefined;
      const resolvedNote = processed.note ?? undefined;

      // Persist the customer's phone / email onto their profile when not already set
      // so order lookup and fulfillment have it without requiring a separate PATCH.
      if (customerUuid && (resolvedPhone || resolvedEmail)) {
        try {
          const existingCustomer = await kernel.services.customers.getById(customerUuid, actor);
          if (existingCustomer.ok) {
            const updates: { phone?: string; email?: string } = {};
            if (resolvedPhone && !existingCustomer.value.phone) updates.phone = resolvedPhone;
            if (resolvedEmail && !existingCustomer.value.email) updates.email = resolvedEmail;
            if (updates.phone || updates.email) {
              await kernel.services.customers.updateByUserId(
                existingCustomer.value.userId,
                updates,
                actor,
              );
            }
          }
        } catch (contactError) {
          kernel.logger.warn(
            `Failed to persist customer contact details during checkout for customer ${customerUuid}.`,
            { error: describeError(contactError) },
          );
        }
      }

      const orderPayload = {
        id: processed.orderId ?? orderId,
        ...(body.idempotencyKey !== undefined
          ? { idempotencyKey: body.idempotencyKey }
          : {}),
        currency: processed.currency,
        subtotal: processed.subtotal,
        taxTotal: processed.taxTotal,
        shippingTotal: processed.shippingTotal,
        discountTotal: processed.discountTotal,
        grandTotal: processed.total,
        paymentIntentId: processed.paymentIntentId,
        paymentMethodId: processed.paymentMethodId,
        metadata: {
          // H2 fix: Merge hook-injected metadata (e.g., BNPL fee) before core fields
          ...(typeof processed.metadata === "object" && processed.metadata !== null
            ? processed.metadata
            : {}),
          cartId: processed.cartId,
          paymentIntentId: processed.paymentIntentId,
          checkoutId: processed.checkoutId,
          promotionCodes: processed.promotionCodes,
          appliedPromotions: processed.appliedPromotions,
          shippingAddress: processed.shippingAddress,
          ...(resolvedEmail !== undefined ? { customerEmail: resolvedEmail } : {}),
          ...(resolvedPhone !== undefined ? { customerPhone: resolvedPhone } : {}),
          ...(resolvedNote !== undefined ? { note: resolvedNote, orderNote: resolvedNote } : {}),
        },
        lineItems: processed.lineItems.map((lineItem) => {
          const payload = {
            entityId: lineItem.entityId,
            entityType: lineItem.entityType ?? "product",
            title: lineItem.title ?? lineItem.entityId,
            quantity: lineItem.quantity,
            unitPrice: lineItem.resolvedUnitPrice ?? 0,
            totalPrice: lineItem.resolvedTotal ?? 0,
            // Per-line tax from product tax classes (issue #57)
            taxAmount: lineItem.taxAmount ?? 0,
            metadata: lineItem.metadata ?? {},
            ...(lineItem.discountAmount !== undefined
              ? { discountAmount: lineItem.discountAmount }
              : {}),
          };
          return lineItem.variantId !== undefined
            ? { ...payload, variantId: lineItem.variantId }
            : payload;
        }),
        ...(customerUuid !== undefined
          ? { customerId: customerUuid }
          : {}),
      };

      // Checkout is a trusted, already-server-priced pipeline (resolveCurrentPrices
      // + promotions/tax) and reserves stock in its own after-hooks — so it hands
      // the order primitive precomputed totals rather than re-deriving them.
      pipelineStage = "create-order";
      const order = await kernel.services.orders.create(orderPayload, actor, undefined, {
        trustedPricing: true,
        ...(cartSecret !== undefined ? { guestCredential: cartSecret } : {}),
      });

      if (!order.ok) {
        return c.json(
          errorBody(order.error),
          mapErrorToStatus(order.error),
        );
      }

      if (order.ok && (processed.appliedPromotions?.length ?? 0) > 0) {
        pipelineStage = "record-promotion-usage";
        await kernel.services.promotions.recordUsage({
          promotions: processed.appliedPromotions ?? [],
          organizationId: order.value.organizationId,
          orderId: order.value.id,
          ...(customerUuid !== undefined
            ? { customerId: customerUuid }
            : {}),
        });
      }

      if (order.ok) {
        pipelineStage = "report-tax-transaction";
        await kernel.services.tax.reportTransaction({
          transactionId: order.value.id,
          transactionDate: new Date(),
          currency: processed.currency,
          amount:
            processed.subtotal -
            processed.discountTotal +
            processed.shippingTotal,
          shipping: processed.shippingTotal,
          salesTax: processed.taxTotal,
          lineItems: processed.lineItems.map((lineItem, index) => ({
            id: lineItem.id ?? `${order.value.id}-${index + 1}`,
            entityId: lineItem.entityId,
            description: lineItem.title ?? lineItem.entityId,
            quantity: lineItem.quantity,
            unitPrice: lineItem.resolvedUnitPrice ?? 0,
            ...(lineItem.discountAmount !== undefined
              ? { discount: lineItem.discountAmount }
              : {}),
          })),
          ...(customerUuid !== undefined
            ? { customerId: customerUuid }
            : {}),
          ...(processed.shippingAddress !== undefined
            ? { toAddress: processed.shippingAddress }
            : {}),
        });
      }

      // Stash paymentMethodId for completeCheckout compensation chain
      context.context.paymentMethodId = processed.paymentMethodId;

      pipelineStage = "complete-checkout";
      const afterReport = await runAfterHooks(
        afterHooks,
        null,
        order.value,
        "create",
        context,
      );

      pipelineStage = "mark-cart-checked-out";
      await kernel.services.cart.markAsCheckedOut(body.cartId, actor);

      return c.json(
        {
          data: {
            ...order.value,
            // Stripe Elements requires clientSecret to collect card details on the frontend
            ...(processed.paymentClientSecret
              ? { paymentClientSecret: processed.paymentClientSecret }
              : {}),
            ...(processed.paymentRedirectUrl
              ? { paymentRedirectUrl: processed.paymentRedirectUrl }
              : {}),
          },
          meta: afterReport.hasErrors
            ? { hookErrors: afterReport.errors }
            : undefined,
        },
        201,
      );
    } catch (error) {
      // Validation, payment authorization, or compensated completion may fail
      // after the cart's atomic active -> checking_out claim. Release only
      // that transient state so the shopper can correct the problem and retry.
      // Releasing is scoped to this attempt's claim token: an attempt that lost
      // the claim never held it, so its failure cannot reopen a cart another
      // checkout is still working through.
      await kernel.services.cart.releaseCheckoutClaim(body.cartId, checkoutData.checkoutId).catch(
        (releaseError: unknown) => {
          console.error("[checkout] Failed to release cart claim:", {
            cartId: body.cartId,
            error: describeError(releaseError),
          });
        },
      );
      // Always log the real error — hidden errors in checkout are unacceptable
      const rawMessage = error instanceof Error ? error.message : String(error);
      const realMessage = rawMessage === "[object ErrorEvent]"
        ? `Checkout stage "${pipelineStage}" failed: ${rawMessage}`
        : rawMessage;
      console.error("[checkout] Pipeline failed:", { stage: pipelineStage, error: describeError(error) });

      const message = isCommerceError(error)
        ? error.message
        : realMessage;
      return c.json(
        {
          error: {
            code: "CHECKOUT_FAILED",
            message,
          },
        },
        422,
      );
    }
  });

  return router;
}
