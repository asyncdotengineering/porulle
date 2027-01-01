import { describe, expect, it } from "vitest";
import { createTestServer, makeRequest, parseJsonResponse } from "../src/test-utils/rest-api-test-utils.js";
import { allowHookFailure } from "../src/test-utils/hook-failures.js";
import { testActor } from "../src/test-utils/test-actors.js";
import { Err, Ok } from "../src/kernel/result.js";
import { CommerceValidationError } from "../src/kernel/errors.js";
import type { PaymentAdapter } from "../src/modules/payments/adapter.js";

function createSignedGatewayAdapter(providerId: string): PaymentAdapter {
  return {
    providerId,
    async createPaymentIntent(p) {
      return Ok({
        id: `pi_${providerId}_${p.orderId}`,
        status: "requires_action",
        amount: p.amount,
        currency: p.currency,
        redirectUrl: `https://pay.example.test/${providerId}/${p.orderId}`,
      });
    },
    async capturePayment(id, amount) {
      return Ok({ id, status: "pending", amountCaptured: 0 });
    },
    async refundPayment(id, amount) {
      return Ok({ id: `re_${id}`, status: "succeeded", amountRefunded: amount });
    },
    async cancelPaymentIntent() {
      return Ok(undefined);
    },
    async verifyWebhook(req) {
      if (req.headers.get("x-gateway-sig") !== "valid-sig") {
        return Err(new CommerceValidationError("Invalid gateway webhook signature."));
      }
      const body = (await req.json()) as {
        eventId: string;
        type: string;
        data: Record<string, unknown>;
      };
      return Ok({
        id: body.eventId,
        type: body.type,
        data: body.data,
      });
    },
  };
}

async function createPendingOrder(
  harness: Awaited<ReturnType<typeof createTestServer>>,
  opts: { currency: string; amount: number; providerId: string },
): Promise<string> {
  const { server, kernel } = harness;
  await kernel.services.inventory.createWarehouse(
    { name: "Main", code: `WH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    testActor,
  );
  const entityRes = await makeRequest(server, {
    method: "POST",
    url: "http://localhost/api/catalog/entities",
    body: {
      type: "product",
      slug: `pay-val-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      metadata: { title: "Val Item", basePrice: opts.amount },
    },
    actor: testActor,
  });
  const entity = (await parseJsonResponse<{ data: { id: string } }>(entityRes)).data;
  await kernel.services.inventory.adjust(
    { entityId: entity.id, adjustment: 20, reason: "stock" },
    testActor,
  );
  const cartRes = await makeRequest(server, {
    method: "POST",
    url: "http://localhost/api/carts",
    body: { currency: opts.currency },
    actor: testActor,
  });
  const cart = (await parseJsonResponse<{ data: { id: string } }>(cartRes)).data;
  await makeRequest(server, {
    method: "POST",
    url: `http://localhost/api/carts/${cart.id}/items`,
    body: { entityId: entity.id, quantity: 1 },
    actor: testActor,
  });
  const coRes = await makeRequest(server, {
    method: "POST",
    url: "http://localhost/api/checkout",
    body: {
      cartId: cart.id,
      paymentMethodId: opts.providerId,
      currency: opts.currency,
      shippingAddress: { line1: "1 Main St", city: "Colombo", postalCode: "00300", country: "LK" },
    },
    actor: testActor,
  });
  expect(coRes.status).toBe(201);
  return (await parseJsonResponse<{ data: { id: string } }>(coRes)).data.id;
}

async function getOrder(
  harness: Awaited<ReturnType<typeof createTestServer>>,
  orderId: string,
): Promise<{ status: string; amountCaptured: number | null; grandTotal: number; currency: string }> {
  const res = await makeRequest(harness.server, {
    method: "GET",
    url: `http://localhost/api/orders/${orderId}`,
    actor: testActor,
  });
  return (await parseJsonResponse<{ data: { status: string; amountCaptured: number | null; grandTotal: number; currency: string } }>(res)).data;
}

describe("currency-agnostic payment amount & currency validation in core", () => {
  it("LKR order (890000 minor = Rs 8,900): rejects under-payment (Rs 1), wrong currency (USD), missing amount, missing currency, and bad sig; accepts exact match", async () => {
    const harness = await createTestServer({
      payments: [createSignedGatewayAdapter("payhere")],
    });
    try {
      const orderId = await createPendingOrder(harness, {
        currency: "LKR",
        amount: 890000,
        providerId: "payhere",
      });

      // 1. Under-payment: Rs. 1 (100 minor units) for an Rs. 8,900 order -> REJECTED
      const underpaid = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_lkr_underpaid",
          type: "payhere.payment.success",
          data: { orderId, amountCaptured: 100, currency: "LKR" },
        },
      });
      expect(underpaid.status).toBe(422);
      expect((await getOrder(harness, orderId)).status).toBe("pending");
      expect((await getOrder(harness, orderId)).amountCaptured).toBe(0);

      // 2. Wrong currency: USD instead of LKR -> REJECTED
      const wrongCurrency = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_lkr_wrong_currency",
          type: "payhere.payment.success",
          data: { orderId, amountCaptured: 890000, currency: "USD" },
        },
      });
      expect(wrongCurrency.status).toBe(422);
      expect((await getOrder(harness, orderId)).status).toBe("pending");

      // 3. Missing amount -> REJECTED
      const missingAmount = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_lkr_missing_amount",
          type: "payhere.payment.success",
          data: { orderId, currency: "LKR" },
        },
      });
      expect(missingAmount.status).toBe(422);
      expect((await getOrder(harness, orderId)).status).toBe("pending");

      // 4. Missing currency -> REJECTED
      const missingCurrency = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_lkr_missing_currency",
          type: "payhere.payment.success",
          data: { orderId, amountCaptured: 890000 },
        },
      });
      expect(missingCurrency.status).toBe(422);
      expect((await getOrder(harness, orderId)).status).toBe("pending");

      // 5. Invalid signature (even with exact amount & currency) -> REJECTED
      const badSig = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "forged" },
        body: {
          eventId: "evt_lkr_bad_sig",
          type: "payhere.payment.success",
          data: { orderId, payhereAmount: "8900.00", payhereCurrency: "LKR" },
        },
      });
      expect(badSig.status).toBe(422);
      expect((await getOrder(harness, orderId)).status).toBe("pending");

      // 6. Exact match (valid signature + decimal string "8900.00" + "LKR") -> ACCEPTED
      const exact = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_lkr_exact",
          type: "payhere.payment.success",
          data: { orderId, payhereAmount: "8900.00", payhereCurrency: "LKR" },
        },
      });
      expect(exact.status).toBe(200);
      const confirmed = await getOrder(harness, orderId);
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.amountCaptured).toBe(890000);
    } finally {
      await harness.cleanup();
    }
  });

  it("USD order (4999 cents) & EUR order (12500 cents) & JPY zero-decimal (3500): enforces currency-agnostic validation across adapters", async () => {
    const harness = await createTestServer({
      payments: [createSignedGatewayAdapter("adyen"), createSignedGatewayAdapter("generic-pay")],
    });
    try {
      // USD order via "adyen"
      const usdOrderId = await createPendingOrder(harness, {
        currency: "USD",
        amount: 4999,
        providerId: "adyen",
      });

      // Off by 1 cent -> REJECTED
      const offByOne = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/adyen",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_usd_under",
          type: "payment.paid",
          data: { orderId: usdOrderId, amount: 4998, currency: "usd" },
        },
      });
      expect(offByOne.status).toBe(422);
      expect((await getOrder(harness, usdOrderId)).status).toBe("pending");

      // Wrong currency (EUR instead of USD) -> REJECTED
      const eurForUsd = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/adyen",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_usd_wrong_curr",
          type: "payment.paid",
          data: { orderId: usdOrderId, amount: 4999, currency: "EUR" },
        },
      });
      expect(eurForUsd.status).toBe(422);
      expect((await getOrder(harness, usdOrderId)).status).toBe("pending");

      // Exact USD match (case-insensitive "usd" === "USD") -> ACCEPTED
      const usdExact = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/adyen",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_usd_ok",
          type: "payment.paid",
          data: { orderId: usdOrderId, amount: 4999, currency: "usd" },
        },
      });
      expect(usdExact.status).toBe(200);
      expect((await getOrder(harness, usdOrderId)).status).toBe("confirmed");
      expect((await getOrder(harness, usdOrderId)).amountCaptured).toBe(4999);

      // EUR order via "generic-pay"
      const eurOrderId = await createPendingOrder(harness, {
        currency: "EUR",
        amount: 12500,
        providerId: "generic-pay",
      });
      const eurMissing = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/generic-pay",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_eur_missing",
          type: "payment.succeeded",
          data: { orderId: eurOrderId, currency: "EUR" },
        },
      });
      expect(eurMissing.status).toBe(422);
      expect((await getOrder(harness, eurOrderId)).status).toBe("pending");

      const eurExact = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/generic-pay",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_eur_ok",
          type: "payment.succeeded",
          data: { orderId: eurOrderId, amountFormatted: "125.00", currency: "EUR" },
        },
      });
      expect(eurExact.status).toBe(200);
      expect((await getOrder(harness, eurOrderId)).status).toBe("confirmed");
      expect((await getOrder(harness, eurOrderId)).amountCaptured).toBe(12500);

      // JPY zero-decimal order (3500 JPY = "3500")
      const jpyOrderId = await createPendingOrder(harness, {
        currency: "JPY",
        amount: 3500,
        providerId: "generic-pay",
      });
      const jpyExact = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/generic-pay",
        headers: { "x-gateway-sig": "valid-sig" },
        body: {
          eventId: "evt_jpy_ok",
          type: "payment.succeeded",
          data: { orderId: jpyOrderId, amountFormatted: "3500", currency: "JPY" },
        },
      });
      expect(jpyExact.status).toBe(200);
      expect((await getOrder(harness, jpyOrderId)).status).toBe("confirmed");
      expect((await getOrder(harness, jpyOrderId)).amountCaptured).toBe(3500);
    } finally {
      await harness.cleanup();
    }
  });

  it("synchronous capture rejects under-captured amount or mismatched currency", async () => {
    allowHookFailure("completeCheckout");
    const underCapturingAdapter: PaymentAdapter = {
      providerId: "under-card",
      async createPaymentIntent(p) {
        return Ok({ id: `pi_uc_${p.orderId}`, status: "requires_capture", amount: p.amount, currency: p.currency });
      },
      async capturePayment(id) {
        // Returns 100 when 5000 was requested!
        return Ok({ id, status: "succeeded", amountCaptured: 100 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook() {
        return Ok({ id: "evt", type: "noop", data: {} });
      },
    };

    const harness = await createTestServer({ payments: [underCapturingAdapter] });
    try {
      await harness.kernel.services.inventory.createWarehouse({ name: "Main", code: "WH-UC" }, testActor);
      const entity = (
        await parseJsonResponse<{ data: { id: string } }>(
          await makeRequest(harness.server, {
            method: "POST",
            url: "http://localhost/api/catalog/entities",
            body: { type: "product", slug: `uc-${Date.now()}`, metadata: { title: "Coat", basePrice: 5000 } },
            actor: testActor,
          }),
        )
      ).data;
      await harness.kernel.services.inventory.adjust({ entityId: entity.id, adjustment: 10, reason: "stock" }, testActor);
      const cart = (
        await parseJsonResponse<{ data: { id: string } }>(
          await makeRequest(harness.server, {
            method: "POST",
            url: "http://localhost/api/carts",
            body: { currency: "USD" },
            actor: testActor,
          }),
        )
      ).data;
      await makeRequest(harness.server, {
        method: "POST",
        url: `http://localhost/api/carts/${cart.id}/items`,
        body: { entityId: entity.id, quantity: 1 },
        actor: testActor,
      });

      const res = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: cart.id,
          paymentMethodId: "under-card",
          currency: "USD",
          shippingAddress: { line1: "1 Main St", city: "NY", postalCode: "10001", country: "US" },
        },
        actor: testActor,
      });
      // Checkout after-hook compensation fails and marks order cancelled / surfaces hookError
      const body = await parseJsonResponse<{ data?: { id: string }; meta?: { hookErrors?: string[] } }>(res);
      expect(body.meta?.hookErrors?.length ?? 0).toBeGreaterThan(0);
      if (body.data?.id) {
        const order = await getOrder(harness, body.data.id);
        expect(order.status).toBe("cancelled");
        expect(order.amountCaptured ?? 0).toBe(0);
      }
    } finally {
      await harness.cleanup();
    }
  });
});
