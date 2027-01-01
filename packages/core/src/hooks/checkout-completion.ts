import type { Step } from "../kernel/compensation/types.js";
import type { CheckoutData } from "./checkout.js";
import { Ok, Err } from "../kernel/result.js";
import { CommerceValidationError } from "../kernel/errors.js";

// Service type narrowing — these mirror the actual service interfaces
// without creating circular imports.

interface InventoryServiceLike {
  reserveMany?(
    inputs: ReadonlyArray<{
      entityId: string;
      variantId?: string;
      quantity: number;
      orderId: string;
      performedBy: string;
    }>,
    actor?: unknown,
  ): Promise<{ ok: boolean; error?: { message: string } }>;
  reserve(input: {
    entityId: string;
    variantId?: string;
    quantity: number;
    orderId: string;
    performedBy: string;
  }, actor?: unknown): Promise<{ ok: boolean; error?: { message: string } }>;
  release(input: {
    entityId: string;
    variantId?: string;
    quantity: number;
    orderId: string;
    performedBy: string;
  }, actor?: unknown): Promise<unknown>;
}

interface PaymentsServiceLike {
  capture(
    paymentIntentId: string,
    amount?: number,
    paymentMethodId?: string,
  ): Promise<{
    ok: boolean;
    value?: { status?: string; amountCaptured: number; currency?: string };
    error?: { message: string };
  }>;
  refund(
    paymentId: string,
    amount: number,
    reason?: string,
    paymentMethodId?: string,
  ): Promise<unknown>;
}

/**
 * Payment intent statuses that represent asynchronous or deferred payment
 * collection (e.g. Cash on Delivery, hosted redirects like PayHere, bank
 * transfers). Checkout must NOT synchronously capture these intents or mark
 * the order as paid — payment is settled later via webhook or manual capture.
 */
const DEFERRED_PAYMENT_INTENT_STATUSES = new Set([
  "pending",
  "requires_action",
  "requires_payment_method",
  "awaiting_payment",
  "awaiting_collection",
  "processing",
  "open",
]);

/** Capture statuses indicating funds were actually collected. */
const CAPTURED_PAYMENT_STATUSES = new Set([
  "succeeded",
  "captured",
  "paid",
]);

function isCodProviderId(providerId: string | undefined): boolean {
  if (!providerId) return false;
  const normalized = providerId.toLowerCase();
  return normalized === "cod" || normalized === "cash_on_delivery" || normalized === "cash-on-delivery";
}

interface OrdersServiceLike {
  updateStatus?(
    orderId: string,
    status: string,
    reason?: string,
  ): Promise<unknown>;
}

/**
 * Reservation record produced by the reserve-inventory step.
 * Passed to compensate() so it knows exactly what to undo.
 */
export interface InventoryReservation {
  entityId: string;
  variantId: string | undefined;
  quantity: number;
  orderId: string;
}

/**
 * Step 1: Reserve inventory.
 *
 * Output: the list of reservations created.
 * Compensate: release each reservation.
 *
 * Inventory reservation runs BEFORE payment capture. This is deliberate:
 * if stock is unavailable, we should find out before charging the customer.
 * The compensation for this step releases the reserved quantities.
 */
export const reserveInventoryStep: Step<
  CheckoutData,
  InventoryReservation[]
> = {
  id: "reserve-inventory",

  async run(data, ctx) {
    const inventory = ctx.hook.services.inventory as InventoryServiceLike;
    const performedBy = ctx.hook.actor?.userId ?? "system";

    if (typeof inventory.reserveMany === "function") {
      const inputs = data.lineItems.map((item) => ({
        entityId: item.entityId,
        ...(item.variantId != null ? { variantId: item.variantId } : {}),
        quantity: item.quantity,
        orderId: data.checkoutId,
        performedBy,
      }));
      const result = await inventory.reserveMany(inputs, ctx.hook.actor);
      if (!result.ok) {
        return Err(
          new CommerceValidationError(
            `Inventory reservation failed: ${result.error?.message ?? "unknown"}`,
          ),
        );
      }
      return Ok(
        data.lineItems.map((item) => ({
          entityId: item.entityId,
          variantId: item.variantId,
          quantity: item.quantity,
          orderId: data.checkoutId,
        })),
      );
    }

    const reservations: InventoryReservation[] = [];

    for (const item of data.lineItems) {
      const result = await inventory.reserve(
        {
          entityId: item.entityId,
          ...(item.variantId != null ? { variantId: item.variantId } : {}),
          quantity: item.quantity,
          orderId: data.checkoutId,
          performedBy,
        },
        ctx.hook.actor,
      );

      if (!result.ok) {
        return Err(
          new CommerceValidationError(
            `Inventory reservation failed for ${item.title ?? item.entityId}: ${result.error?.message ?? "unknown"}`,
          ),
        );
      }

      reservations.push({
        entityId: item.entityId,
        variantId: item.variantId,
        quantity: item.quantity,
        orderId: data.checkoutId,
      });
    }

    return Ok(reservations);
  },

  async compensate(reservations, ctx) {
    const inventory = ctx.hook.services.inventory as InventoryServiceLike;
    const performedBy = ctx.hook.actor?.userId ?? "system";

    for (const r of reservations) {
      await inventory.release(
        {
          entityId: r.entityId,
          ...(r.variantId != null ? { variantId: r.variantId } : {}),
          quantity: r.quantity,
          orderId: r.orderId,
          performedBy,
        },
        ctx.hook.actor,
      );
    }
  },
};

/**
 * Step 2: Capture payment.
 *
 * Output: the captured payment intent ID and amount.
 * Compensate: issue a full refund via the payments service.
 *
 * Runs AFTER inventory reservation. If capture fails, inventory reservations
 * are released by the compensation chain. If capture succeeds but a later step
 * fails, a refund is issued.
 */
export const capturePaymentStep: Step<
  CheckoutData,
  { paymentIntentId: string; amount: number; paymentMethodId?: string | undefined }
> = {
  id: "capture-payment",

  async run(data, ctx) {
    if (!data.paymentIntentId) {
      return Err(
        new CommerceValidationError(
          "No authorized payment intent to capture.",
        ),
      );
    }

    const providerId = data.paymentMethodId || undefined;
    const orders = ctx.hook.services.orders as {
      updateOrder?(
        orderId: string,
        data: { amountCaptured?: number },
        actor?: unknown,
      ): Promise<{ ok: boolean }>;
    };

    const normalizedIntentStatus = data.paymentIntentStatus?.toLowerCase();
    const isDeferredIntent =
      Boolean(data.paymentRedirectUrl) ||
      (normalizedIntentStatus !== undefined &&
        DEFERRED_PAYMENT_INTENT_STATUSES.has(normalizedIntentStatus));

    // Deferred / async payment flows (COD, hosted redirect gateways like PayHere):
    // do not synchronously capture at checkout and explicitly record amountCaptured = 0
    // so downstream refund/cancel guards never treat an unpaid order as paid.
    if (isDeferredIntent) {
      if (orders.updateOrder) {
        const updated = await orders.updateOrder(
          data.checkoutId,
          { amountCaptured: 0 },
          ctx.hook.actor,
        );
        if (!updated.ok) {
          return Err(new CommerceValidationError("Failed to persist initial captured payment amount."));
        }
      }
      return Ok({
        paymentIntentId: data.paymentIntentId,
        amount: 0,
        paymentMethodId: providerId,
      });
    }

    const payments = ctx.hook.services.payments as PaymentsServiceLike;
    // Always pass providerId so multi-gateway setups never fall back to adapters[0]
    // (e.g. capturing a PayHere/card order through a COD adapter).
    const result = await payments.capture(
      data.paymentIntentId,
      data.total,
      providerId,
    );

    if (!result.ok) {
      return Err(
        new CommerceValidationError(
          `Payment capture failed: ${result.error?.message ?? "unknown"}`,
        ),
      );
    }

    const captureStatus = result.value?.status?.toLowerCase();
    const reported = result.value?.amountCaptured;
    const reportedCurrency = result.value?.currency?.trim().toUpperCase();
    const expectedCurrency = data.currency.trim().toUpperCase();
    if (reportedCurrency && reportedCurrency !== expectedCurrency) {
      return Err(
        new CommerceValidationError(
          `Payment capture currency mismatch: expected ${expectedCurrency}, received ${reportedCurrency}.`,
        ),
      );
    }
    const isCapturedStatus =
      captureStatus === undefined || CAPTURED_PAYMENT_STATUSES.has(captureStatus);

    // Reject under-capture on synchronous full checkout capture (e.g. Rs. 1
    // captured for an Rs. 8,900 order) so an underpaid order never passes checkout.
    if (
      isCapturedStatus &&
      !isCodProviderId(providerId) &&
      typeof reported === "number" &&
      reported > 0 &&
      reported !== data.total
    ) {
      return Err(
        new CommerceValidationError(
          `Payment capture amount mismatch: expected ${data.total} ${expectedCurrency} minor units, received ${reported}.`,
        ),
      );
    }

    // Never fabricate a full capture when the adapter explicitly reports a
    // non-captured status (e.g. "pending") or when a COD adapter returns 0.
    // Preserve back-compat for synchronous card/test mocks that return
    // `{ status: "succeeded", amountCaptured: 0 }` without echoing the amount.
    const amountCaptured = !isCapturedStatus
      ? Math.max(0, typeof reported === "number" ? reported : 0)
      : typeof reported === "number" && reported > 0
        ? reported
        : isCodProviderId(providerId)
          ? 0
          : data.total;

    if (orders.updateOrder) {
      const updated = await orders.updateOrder(
        data.checkoutId,
        { amountCaptured },
        ctx.hook.actor,
      );
      if (!updated.ok) {
        return Err(new CommerceValidationError("Failed to persist captured payment amount."));
      }
    }

    return Ok({
      paymentIntentId: data.paymentIntentId,
      amount: amountCaptured,
      paymentMethodId: providerId,
    });
  },

  async compensate({ paymentIntentId, amount, paymentMethodId }, ctx) {
    if (amount <= 0) return;
    const payments = ctx.hook.services.payments as PaymentsServiceLike;
    await payments.refund(
      paymentIntentId,
      amount,
      "Checkout compensation: downstream step failed after payment capture",
      paymentMethodId,
    );
  },
};

/**
 * Step 3: Initiate fulfillment.
 *
 * Output: the order ID (for logging).
 * No compensate: fulfillment initiation is best-effort and idempotent.
 * A failed fulfillment should be retried through the job queue, not
 * compensated by rolling back the entire checkout.
 */
export const initiateFulfillmentStep: Step<
  CheckoutData,
  { orderId: string }
> = {
  id: "initiate-fulfillment",

  async run(data, ctx) {
    const fulfillment = ctx.hook.services.fulfillment as {
      fulfillOrder(orderId: string, actor?: unknown): Promise<unknown>;
    };

    try {
      await fulfillment.fulfillOrder(data.checkoutId, ctx.hook.actor);
    } catch (error) {
      // Fulfillment initiation failure should not fail the checkout.
      // The order is paid and inventory is reserved — fulfillment can be retried.
      ctx.hook.logger.warn(
        `Fulfillment initiation failed for order ${data.checkoutId}. Will need manual retry.`,
        { error },
      );
    }

    return Ok({ orderId: data.checkoutId });
  },

  // No compensate — fulfillment is best-effort at this stage
};

/**
 * Step 4: Send confirmation email.
 *
 * Output: void (best-effort).
 * No compensate: you cannot unsend an email.
 */
export const sendConfirmationStep: Step<
  CheckoutData,
  { sent: boolean }
> = {
  id: "send-confirmation",

  async run(data, ctx) {
    const customers = ctx.hook.services.customers as {
      getByUserId(
        userId: string,
        actor?: unknown,
      ): Promise<{ ok: boolean; value?: { email?: string } }>;
    };
    const email = ctx.hook.services.email as
      | {
          send(input: {
            template: string;
            to: string;
            data?: Record<string, unknown>;
          }): Promise<void>;
        }
      | undefined;

    if ((!data.customerId && !data.customerEmail) || !email?.send) {
      return Ok({ sent: false });
    }

    try {
      let recipientEmail = data.customerEmail;
      if (data.customerId) {
        const customer = await customers.getByUserId(data.customerId, ctx.hook.actor);
        if (customer.ok && customer.value?.email) {
          recipientEmail = customer.value.email;
        }
      }
      if (recipientEmail) {
        await email.send({
          template: "order-confirmation",
          to: recipientEmail,
          data: { orderId: data.checkoutId, total: data.total, currency: data.currency },
        });
        return Ok({ sent: true });
      }
    } catch (error) {
      // Email failure should not fail checkout
      ctx.hook.logger.warn(
        `Confirmation email failed for order ${data.checkoutId}.`,
        { error },
      );
    }

    return Ok({ sent: false });
  },

  // No compensate — cannot unsend an email
};
