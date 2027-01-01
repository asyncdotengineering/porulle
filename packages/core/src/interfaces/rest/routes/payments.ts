import { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Kernel } from "../../../runtime/kernel.js";
import { type AppEnv, errorBody, isUUID, mapErrorToStatus } from "../utils.js";
import { processedWebhookEvents } from "../../../modules/webhooks/schema.js";
import { orders } from "../../../modules/orders/schema.js";
import type { PaymentWebhookEvent } from "../../../modules/payments/adapter.js";
import { extractPaidPaymentDetails, validatePaidPayment } from "../../../modules/payments/reconciliation.js";
import type { Actor } from "../../../auth/types.js";
import { isCommerceError, toCommerceError } from "../../../kernel/errors.js";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Determine whether a verified webhook event from `providerId` signals that
 * payment succeeded / was captured.
 *
 * Stripe uses `payment_intent.succeeded`. Foreign gateways must NOT trigger on
 * Stripe's event vocabulary unless they explicitly set `outcome: "paid"` — this
 * preserves provider isolation (see payments-webhook-provider-addressed T3).
 */
function isPaidWebhookEvent(providerId: string, event: PaymentWebhookEvent): boolean {
  if (event.outcome === "paid") return true;
  if (event.outcome !== undefined) return false;
  const type = event.type.toLowerCase();
  if (providerId === "stripe") {
    return type === "payment_intent.succeeded";
  }
  if (type === "payment_intent.succeeded") {
    return false;
  }
  return (
    type === "paid" ||
    type === "payment.paid" ||
    type === "payment.succeeded" ||
    type === "payment.captured" ||
    type.endsWith(".paid") ||
    type.endsWith(".payment.success") ||
    type.endsWith(".payment.succeeded") ||
    type.endsWith(".payment.captured")
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function nonEmptyString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

export function paymentRoutes(kernel: Kernel) {
  const router = new OpenAPIHono<AppEnv>();

  router.post("/webhook/:provider", async (c) => {
    const provider = c.req.param("provider");
    if (!provider) return c.notFound();

    const resolvedAdapter = kernel.services.payments.resolveAdapter(provider);
    if (!resolvedAdapter.ok) return c.notFound();

    const adapter = resolvedAdapter.value;
    const result = await adapter.verifyWebhook(c.req.raw);
    if (!result.ok) {
      return c.json(errorBody(result.error), mapErrorToStatus(result.error));
    }

    const event = result.value;
    try {
      const outcome = await kernel.database.transaction(async (transaction) => {
        const db = transaction as Db;

        // Claim and process in one transaction. If reconciliation throws (e.g.
        // mismatched amount or currency), the claim rolls back so neither
        // commerce state nor the dedupe ledger is corrupted.
        const [inserted] = await db
          .insert(processedWebhookEvents)
          .values({
            eventId: event.id,
            provider: adapter.providerId,
            eventType: event.type,
          })
          .onConflictDoNothing()
          .returning({ id: processedWebhookEvents.id });

        if (!inserted) return { duplicate: true };

        if (isPaidWebhookEvent(adapter.providerId, event)) {
          const data = asRecord(event.data);
          const metadata = asRecord(data?.metadata);
          const rawOrderId = nonEmptyString(
            event.orderId,
            data?.orderId,
            data?.order_id,
            metadata?.orderId,
            metadata?.order_id,
            data?.reference,
          );
          const paymentIntentId = nonEmptyString(
            data?.paymentIntentId,
            data?.payment_intent_id,
            data?.payment_id,
          );

          let orderRow:
            | {
                id: string;
                organizationId: string;
                status: string;
                currency: string;
                grandTotal: number;
                amountCaptured: number | null;
                paymentMethodId: string | null;
              }
            | undefined;

          if (rawOrderId && isUUID(rawOrderId)) {
            const rows = await db
              .select({
                id: orders.id,
                organizationId: orders.organizationId,
                status: orders.status,
                currency: orders.currency,
                grandTotal: orders.grandTotal,
                amountCaptured: orders.amountCaptured,
                paymentMethodId: orders.paymentMethodId,
              })
              .from(orders)
              .where(eq(orders.id, rawOrderId))
              .limit(1);
            orderRow = rows[0];
          } else if (paymentIntentId) {
            const rows = await db
              .select({
                id: orders.id,
                organizationId: orders.organizationId,
                status: orders.status,
                currency: orders.currency,
                grandTotal: orders.grandTotal,
                amountCaptured: orders.amountCaptured,
                paymentMethodId: orders.paymentMethodId,
              })
              .from(orders)
              .where(eq(orders.paymentIntentId, paymentIntentId))
              .limit(1);
            orderRow = rows[0];
          }

          if (orderRow) {
            // Cross-provider isolation: a webhook from provider A must never
            // mark an order paid/confirmed when that order belongs to provider B.
            if (orderRow.paymentMethodId && orderRow.paymentMethodId !== adapter.providerId) {
              return { duplicate: false };
            }

            // Currency-agnostic amount & currency verification: never confirm
            // an order on a missing amount, missing currency, under-payment,
            // over-payment, or mismatched currency.
            const { amountMinor, currency } = extractPaidPaymentDetails(event);
            const validated = validatePaidPayment({
              orderGrandTotal: orderRow.grandTotal,
              orderCurrency: orderRow.currency,
              reportedAmountMinor: amountMinor,
              reportedCurrency: currency,
            });
            if (!validated.ok) {
              throw validated.error;
            }

            const nextCaptured = Math.max(orderRow.amountCaptured ?? 0, validated.value);

            await db
              .update(orders)
              .set({ amountCaptured: nextCaptured })
              .where(eq(orders.id, orderRow.id));

            if (orderRow.status === "pending") {
              const organizationId =
                nonEmptyString(event.organizationId, data?.organizationId, metadata?.organizationId) ??
                orderRow.organizationId;
              const actor: Actor = {
                type: "api_key",
                userId: `${adapter.providerId}-webhook`,
                email: null,
                name: `${adapter.providerId} webhook`,
                vendorId: null,
                organizationId,
                role: "system",
                permissions: ["orders:update"],
              };
              const changed = await kernel.services.orders.changeStatus(
                {
                  orderId: orderRow.id,
                  newStatus: "confirmed",
                  reason: `${adapter.providerId}_webhook_${event.type}`,
                },
                actor,
                {
                  tx: transaction,
                  actor,
                  requestId: c.get("requestId"),
                },
              );
              if (!changed.ok) throw toCommerceError(changed.error);
            }
          } else if (adapter.providerId === "stripe" && rawOrderId) {
            // Preserve Stripe error behavior if an explicit unknown orderId is passed.
            const actor: Actor = {
              type: "api_key",
              userId: "stripe-webhook",
              email: null,
              name: "Stripe webhook",
              vendorId: null,
              organizationId: nonEmptyString(event.organizationId, metadata?.organizationId) ?? null,
              role: "system",
              permissions: ["orders:update"],
            };
            const changed = await kernel.services.orders.changeStatus(
              {
                orderId: rawOrderId,
                newStatus: "confirmed",
                reason: "stripe_webhook_payment_intent_succeeded",
              },
              actor,
              {
                tx: transaction,
                actor,
                requestId: c.get("requestId"),
              },
            );
            if (!changed.ok) throw toCommerceError(changed.error);
          }
        }

        return { duplicate: false };
      });

      return c.json({ data: { received: true, ...(outcome.duplicate ? { duplicate: true } : {}) } });
    } catch (error) {
      if (isCommerceError(error)) {
        return c.json(errorBody(error), mapErrorToStatus(error));
      }
      throw error;
    }
  });

  return router;
}
