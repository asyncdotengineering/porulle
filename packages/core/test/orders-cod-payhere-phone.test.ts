import { describe, expect, it } from "vitest";
import { createTestServer, makeRequest, parseJsonResponse } from "../src/test-utils/rest-api-test-utils.js";
import { testActor, testAdminActor } from "../src/test-utils/test-actors.js";
import { Ok } from "../src/kernel/result.js";
import type { PaymentAdapter } from "../src/modules/payments/adapter.js";

const SHIPPING_ADDRESS_WITH_PHONE = {
  line1: "42 Galle Road",
  city: "Colombo",
  postalCode: "00300",
  country: "LK",
  phone: "+94771234567",
};

async function seedCartWithProduct(
  harness: Awaited<ReturnType<typeof createTestServer>>,
  price = 5000,
): Promise<{ cartId: string; entityId: string }> {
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
      slug: `order-fix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      metadata: { title: "Linen Shirt", basePrice: price },
    },
    actor: testActor,
  });
  const entity = await parseJsonResponse<{ data: { id: string } }>(entityRes);

  await kernel.services.inventory.adjust(
    { entityId: entity.data.id, adjustment: 20, reason: "initial" },
    testActor,
  );

  const cartRes = await makeRequest(server, {
    method: "POST",
    url: "http://localhost/api/carts",
    body: { currency: "LKR" },
    actor: testActor,
  });
  const cart = await parseJsonResponse<{ data: { id: string } }>(cartRes);

  await makeRequest(server, {
    method: "POST",
    url: `http://localhost/api/carts/${cart.data.id}/items`,
    body: { entityId: entity.data.id, quantity: 1 },
    actor: testActor,
  });

  return { cartId: cart.data.id, entityId: entity.data.id };
}

describe("orders, payments (COD & PayHere), webhooks, and customer phone invariants", () => {
  it("1. COD order is NOT recorded as fully paid (both pending-intent and zero-capture COD adapters)", async () => {
    const codCalls: string[] = [];
    const codPendingAdapter: PaymentAdapter = {
      providerId: "cod",
      async createPaymentIntent(p) {
        return Ok({ id: `cod_${p.orderId}`, status: "pending", amount: p.amount, currency: p.currency });
      },
      async capturePayment(id) {
        codCalls.push(`capture:${id}`);
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook() {
        return Ok({ id: "evt_cod", type: "cod.noop", data: {} });
      },
    };

    const codRequiresCaptureZeroAdapter: PaymentAdapter = {
      providerId: "cod_zero",
      async createPaymentIntent(p) {
        return Ok({ id: `cod0_${p.orderId}`, status: "requires_capture", amount: p.amount, currency: p.currency });
      },
      async capturePayment(id) {
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook() {
        return Ok({ id: "evt_cod0", type: "cod.noop", data: {} });
      },
    };

    const harness = await createTestServer({
      payments: [codPendingAdapter, codRequiresCaptureZeroAdapter],
    });
    try {
      // Case A: COD returns status: "pending" on createPaymentIntent
      const { cartId: cartA } = await seedCartWithProduct(harness, 5000);
      const resA = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: cartA,
          paymentMethodId: "cod",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testActor,
      });
      expect(resA.status).toBe(201);
      const orderA = (await parseJsonResponse<{ data: { id: string } }>(resA)).data;
      const gotA = (
        await parseJsonResponse<{ data: { status: string; amountCaptured: number | null; grandTotal: number } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${orderA.id}`,
            actor: testActor,
          }),
        )
      ).data;

      expect(codCalls).toEqual([]);
      expect(gotA.status).toBe("pending");
      expect(gotA.amountCaptured).toBe(0);
      expect(gotA.amountCaptured).toBeLessThan(gotA.grandTotal);

      // Case B: COD returns requires_capture, then capturePayment returns { status: "pending", amountCaptured: 0 }
      const { cartId: cartB } = await seedCartWithProduct(harness, 6500);
      const resB = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: cartB,
          paymentMethodId: "cod_zero",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testActor,
      });
      expect(resB.status).toBe(201);
      const orderB = (await parseJsonResponse<{ data: { id: string } }>(resB)).data;
      const gotB = (
        await parseJsonResponse<{ data: { status: string; amountCaptured: number | null; grandTotal: number } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${orderB.id}`,
            actor: testActor,
          }),
        )
      ).data;
      expect(gotB.status).toBe("pending");
      expect(gotB.amountCaptured).toBe(0);
    } finally {
      await harness.cleanup();
    }
  });

  it("2. PayHere-style order is NEVER captured through the COD adapter, and card adapter captures through itself", async () => {
    const captures: Array<{ provider: string; intentId: string; amount?: number | undefined }> = [];

    const codAdapter: PaymentAdapter = {
      providerId: "cod",
      async createPaymentIntent(p) {
        return Ok({ id: `pi_cod_${p.orderId}`, status: "pending", amount: p.amount, currency: p.currency });
      },
      async capturePayment(id, amount) {
        captures.push({ provider: "cod", intentId: id, amount });
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_cod_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook() {
        return Ok({ id: "evt_cod", type: "cod.noop", data: {} });
      },
    };

    const payhereAdapter: PaymentAdapter = {
      providerId: "payhere",
      async createPaymentIntent(p) {
        return Ok({
          id: `pi_payhere_${p.orderId}`,
          status: "requires_action",
          amount: p.amount,
          currency: p.currency,
          redirectUrl: `https://sandbox.payhere.lk/pay/${p.orderId}`,
        });
      },
      async capturePayment(id, amount) {
        captures.push({ provider: "payhere", intentId: id, amount });
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_ph_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook(req) {
        const body = (await req.json()) as { eventId: string; type: string; orderId: string; amountCaptured?: number };
        return Ok({
          id: body.eventId,
          type: body.type,
          data: { orderId: body.orderId, amountCaptured: body.amountCaptured },
        });
      },
    };

    const cardAdapter: PaymentAdapter = {
      providerId: "card",
      async createPaymentIntent(p) {
        return Ok({ id: `pi_card_${p.orderId}`, status: "requires_capture", amount: p.amount, currency: p.currency, clientSecret: "cs_card" });
      },
      async capturePayment(id, amount) {
        captures.push({ provider: "card", intentId: id, amount });
        return Ok({ id, status: "succeeded", amountCaptured: amount ?? 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_card_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook() {
        return Ok({ id: "evt_card", type: "payment.succeeded", data: {} });
      },
    };

    // COD is deliberately registered FIRST (defaultAdapter)
    const harness = await createTestServer({
      payments: [codAdapter, payhereAdapter, cardAdapter],
    });
    try {
      // PayHere redirect order
      const { cartId: phCart } = await seedCartWithProduct(harness, 7500);
      const phRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: phCart,
          paymentMethodId: "payhere",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testActor,
      });
      expect(phRes.status).toBe(201);
      const phOrder = (await parseJsonResponse<{ data: { id: string; paymentRedirectUrl?: string } }>(phRes)).data;
      expect(phOrder.paymentRedirectUrl).toContain("sandbox.payhere.lk");
      // Neither COD nor PayHere capture should have fired at checkout for a redirect gateway
      expect(captures).toEqual([]);

      const phFetched = (
        await parseJsonResponse<{ data: { status: string; amountCaptured: number; paymentMethodId: string } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${phOrder.id}`,
            actor: testActor,
          }),
        )
      ).data;
      expect(phFetched.paymentMethodId).toBe("payhere");
      expect(phFetched.status).toBe("pending");
      expect(phFetched.amountCaptured).toBe(0);

      // Immediate card order (adapter #3) MUST capture through `card`, NEVER through `cod` (adapter #1)
      const { cartId: cardCart } = await seedCartWithProduct(harness, 4000);
      const cardRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: cardCart,
          paymentMethodId: "card",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testActor,
      });
      expect(cardRes.status).toBe(201);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.provider).toBe("card");
      expect(captures[0]?.amount).toBe(4000);
    } finally {
      await harness.cleanup();
    }
  });

  it("3. PayHere-style 'paid' webhook moves the order out of pending and records amountCaptured", async () => {
    const codAdapter: PaymentAdapter = {
      providerId: "cod",
      async createPaymentIntent(p) {
        return Ok({ id: `pi_cod_${p.orderId}`, status: "pending", amount: p.amount, currency: p.currency });
      },
      async capturePayment(id) {
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_cod_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook(req) {
        const body = (await req.json()) as { eventId: string; orderId: string };
        return Ok({ id: body.eventId, type: "paid", data: { orderId: body.orderId } });
      },
    };

    const payhereAdapter: PaymentAdapter = {
      providerId: "payhere",
      async createPaymentIntent(p) {
        return Ok({
          id: `pi_payhere_${p.orderId}`,
          status: "requires_action",
          amount: p.amount,
          currency: p.currency,
          redirectUrl: `https://sandbox.payhere.lk/pay/${p.orderId}`,
        });
      },
      async capturePayment(id) {
        return Ok({ id, status: "pending", amountCaptured: 0 });
      },
      async refundPayment(id, amount) {
        return Ok({ id: `re_ph_${id}`, status: "succeeded", amountRefunded: amount });
      },
      async cancelPaymentIntent() {
        return Ok(undefined);
      },
      async verifyWebhook(req) {
        const body = (await req.json()) as { eventId: string; type: string; orderId: string; amountCaptured?: number; currency?: string };
        return Ok({
          id: body.eventId,
          type: body.type,
          data: {
            orderId: body.orderId,
            ...(body.amountCaptured !== undefined ? { amountCaptured: body.amountCaptured } : {}),
            ...(body.currency !== undefined ? { currency: body.currency } : {}),
          },
        });
      },
    };

    const harness = await createTestServer({ payments: [codAdapter, payhereAdapter] });
    try {
      const { cartId } = await seedCartWithProduct(harness, 8900);
      const res = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId,
          paymentMethodId: "payhere",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testActor,
      });
      expect(res.status).toBe(201);
      const order = (await parseJsonResponse<{ data: { id: string } }>(res)).data;

      // Cross-provider isolation: a webhook arriving on /webhook/cod must NOT confirm a payhere order
      const wrongProviderRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/cod",
        body: { eventId: "evt_wrong_provider", orderId: order.id },
      });
      expect(wrongProviderRes.status).toBe(200);
      const stillPending = (
        await parseJsonResponse<{ data: { status: string; amountCaptured: number } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${order.id}`,
            actor: testActor,
          }),
        )
      ).data;
      expect(stillPending.status).toBe("pending");
      expect(stillPending.amountCaptured).toBe(0);

      // Genuine PayHere "paid" webhook moves order out of pending -> confirmed and records amountCaptured
      const whRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/payments/webhook/payhere",
        body: { eventId: "evt_ph_paid_1", type: "payhere.payment.success", orderId: order.id, amountCaptured: 8900, currency: "LKR" },
      });
      expect(whRes.status).toBe(200);

      const after = (
        await parseJsonResponse<{ data: { status: string; amountCaptured: number } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${order.id}`,
            actor: testActor,
          }),
        )
      ).data;
      expect(after.status).toBe("confirmed");
      expect(after.amountCaptured).toBe(8900);
    } finally {
      await harness.cleanup();
    }
  });

  it("4. Customer phone number is persisted on checkout (order shippingAddress, metadata, customer profile, and lookup)", async () => {
    const harness = await createTestServer();
    try {
      // Create a customer profile without a phone number yet (admin has customers:create + customers:read)
      const custRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/customers",
        body: { firstName: "Kavindi", lastName: "Silva", email: "kavindi@example.com" },
        actor: testAdminActor,
      });
      expect(custRes.status).toBe(201);
      const customer = (await parseJsonResponse<{ data: { id: string; phone: string | null } }>(custRes)).data;
      expect(customer.phone).toBeNull();

      const { cartId } = await seedCartWithProduct(harness, 4500);
      const checkoutRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId,
          customerId: customer.id,
          paymentMethodId: "test-payments",
          currency: "LKR",
          shippingAddress: SHIPPING_ADDRESS_WITH_PHONE,
        },
        actor: testAdminActor,
      });
      expect(checkoutRes.status).toBe(201);
      const order = (await parseJsonResponse<{ data: { id: string } }>(checkoutRes)).data;

      // Order persists shippingAddress.phone and customerPhone
      const gotOrder = (
        await parseJsonResponse<{
          data: {
            metadata?: {
              customerPhone?: string;
              shippingAddress?: { phone?: string };
            };
          };
        }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${order.id}`,
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(gotOrder.metadata?.shippingAddress?.phone).toBe("+94771234567");
      expect(gotOrder.metadata?.customerPhone).toBe("+94771234567");

      // Linked customer profile also persists phone (and is findable via /api/orders/lookup?q=...)
      const gotCust = (
        await parseJsonResponse<{ data: { phone: string | null } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/customers/${customer.id}`,
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(gotCust.phone).toBe("+94771234567");

      const lookup = (
        await parseJsonResponse<{ data: { items: Array<{ id: string }> } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: "http://localhost/api/orders/lookup?q=771234567",
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(lookup.items.some((item) => item.id === order.id)).toBe(true);

      // Guest / unlinked checkout with top-level customerPhone also persists & is searchable via lookup
      const { cartId: guestCartId } = await seedCartWithProduct(harness, 3200);
      const guestCheckoutRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/checkout",
        body: {
          cartId: guestCartId,
          paymentMethodId: "test-payments",
          currency: "LKR",
          customerPhone: "+94719876543",
          shippingAddress: {
            line1: "10 Ward Place",
            city: "Colombo",
            postalCode: "00700",
            country: "LK",
          },
        },
        actor: testActor,
      });
      expect(guestCheckoutRes.status).toBe(201);
      const guestOrder = (await parseJsonResponse<{ data: { id: string } }>(guestCheckoutRes)).data;
      const gotGuestOrder = (
        await parseJsonResponse<{
          data: {
            metadata?: {
              customerPhone?: string;
              shippingAddress?: { phone?: string };
            };
          };
        }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${guestOrder.id}`,
            actor: testActor,
          }),
        )
      ).data;
      expect(gotGuestOrder.metadata?.customerPhone).toBe("+94719876543");
      expect(gotGuestOrder.metadata?.shippingAddress?.phone).toBe("+94719876543");

      const guestLookup = (
        await parseJsonResponse<{ data: { items: Array<{ id: string }> } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: "http://localhost/api/orders/lookup?q=719876543",
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(guestLookup.items.some((item) => item.id === guestOrder.id)).toBe(true);
    } finally {
      await harness.cleanup();
    }
  });
});
