import { describe, expect, it } from "vitest";
import { createTestServer, makeRequest, parseJsonResponse } from "../src/test-utils/rest-api-test-utils.js";
import { testActor, testAdminActor } from "../src/test-utils/test-actors.js";
import { Ok } from "../src/kernel/result.js";
import type { PaymentAdapter } from "../src/modules/payments/adapter.js";

const codAdapter: PaymentAdapter = {
  providerId: "cod",
  async createPaymentIntent(p) {
    return Ok({ id: `pi_cod_${p.orderId}`, status: "pending", amount: p.amount, currency: p.currency });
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
    return Ok({ id: "evt", type: "cod.noop", data: {} });
  },
};

describe("complete guest checkout (email, note, optional postalCode, pre-checkout delivery quote)", () => {
  it("full guest flow: anonymous cart -> preview delivery charge -> checkout with email + note + no postalCode -> order persisted & searchable", async () => {
    const harness = await createTestServer({
      payments: [codAdapter],
      shipping: {
        type: "flat",
        flatRate: 450,
        freeShippingThreshold: 100_000,
        brackets: [],
        fallbackCost: 450,
      },
      auth: {
        defaultOrganizationId: "org_default",
        storeResolver: () => "org_default",
        allowTestActor: true,
        requireEmailVerification: false,
        roles: {
          admin: { permissions: ["*:*"] },
          staff: { permissions: ["*:*"] },
          customer: { permissions: ["catalog:read", "cart:create", "cart:read", "cart:update", "orders:create"] },
        },
      },
    });

    try {
      // Admin seeds one shippable product + stock
      await harness.kernel.services.inventory.createWarehouse({ name: "Main", code: "WH-GUEST" }, testAdminActor);
      const prodRes = await makeRequest(harness.server, {
        method: "POST",
        url: "http://localhost/api/catalog/entities",
        body: {
          type: "product",
          slug: `guest-shirt-${Date.now()}`,
          status: "active",
          metadata: { title: "Cotton Shirt", basePrice: 3500 },
        },
        actor: testAdminActor,
      });
      expect(prodRes.status).toBe(201);
      const product = (await parseJsonResponse<{ data: { id: string } }>(prodRes)).data;
      await harness.kernel.services.inventory.adjust(
        { entityId: product.id, adjustment: 15, reason: "initial" },
        testAdminActor,
      );

      // 1. Anonymous guest creates cart (NO auth header, NO x-test-actor)
      const createCartRes = await harness.server.request("http://localhost/api/carts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currency: "LKR" }),
      });
      expect(createCartRes.status).toBe(201);
      const cart = (await parseJsonResponse<{ data: { id: string; secret: string } }>(createCartRes)).data;
      expect(cart.secret).toBeTruthy();

      // 2. Anonymous guest adds item using x-cart-secret
      const addItemRes = await harness.server.request(`http://localhost/api/carts/${cart.id}/items`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-cart-secret": cart.secret,
        },
        body: JSON.stringify({ entityId: product.id, quantity: 2 }),
      });
      expect(addItemRes.status).toBe(201);

      // 3. Unauthorized quote without x-cart-secret must be refused
      const unauthQuoteRes = await harness.server.request(`http://localhost/api/carts/${cart.id}/quote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shippingAddress: { line1: "15 Park Street", city: "Colombo", country: "LK" },
        }),
      });
      expect([401, 403, 404]).toContain(unauthQuoteRes.status);

      // 4. Guest previews delivery charge BEFORE placing order (NO postalCode required!)
      const quoteRes = await harness.server.request(`http://localhost/api/carts/${cart.id}/quote`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-cart-secret": cart.secret,
        },
        body: JSON.stringify({
          shippingAddress: {
            line1: "15 Park Street",
            city: "Colombo",
            country: "LK",
          },
        }),
      });
      expect(quoteRes.status).toBe(200);
      const quote = (
        await parseJsonResponse<{
          data: {
            currency: string;
            subtotal: number;
            shippingTotal: number;
            taxTotal: number;
            discountTotal: number;
            grandTotal: number;
          };
        }>(quoteRes)
      ).data;
      expect(quote.currency).toBe("LKR");
      expect(quote.subtotal).toBe(7000);
      expect(quote.shippingTotal).toBe(450);
      expect(quote.grandTotal).toBe(7450);

      // 5. Guest places order with email, order note, phone, and NO postalCode
      const checkoutRes = await harness.server.request("http://localhost/api/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-cart-secret": cart.secret,
        },
        body: JSON.stringify({
          cartId: cart.id,
          paymentMethodId: "cod",
          currency: "LKR",
          email: "guest.shopper@example.com",
          note: "Call on arrival, leave with security",
          shippingAddress: {
            firstName: "Nimal",
            lastName: "Perera",
            line1: "15 Park Street",
            city: "Colombo",
            country: "LK",
            phone: "+94775551234",
            // postalCode deliberately omitted!
          },
        }),
      });
      expect(checkoutRes.status).toBe(201);
      const placed = (
        await parseJsonResponse<{
          data: {
            id: string;
            subtotal: number;
            shippingTotal: number;
            grandTotal: number;
          };
        }>(checkoutRes)
      ).data;

      // Quoted totals match placed order totals exactly
      expect(placed.subtotal).toBe(quote.subtotal);
      expect(placed.shippingTotal).toBe(quote.shippingTotal);
      expect(placed.grandTotal).toBe(quote.grandTotal);

      // Order persists email, note, phone, and omitted postalCode
      const fetched = (
        await parseJsonResponse<{
          data: {
            status: string;
            amountCaptured: number;
            metadata?: {
              customerEmail?: string;
              customerPhone?: string;
              note?: string;
              orderNote?: string;
              shippingAddress?: { line1?: string; city?: string; country?: string; postalCode?: string; phone?: string };
            };
          };
        }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: `http://localhost/api/orders/${placed.id}`,
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(fetched.status).toBe("pending");
      expect(fetched.amountCaptured).toBe(0);
      expect(fetched.metadata?.customerEmail).toBe("guest.shopper@example.com");
      expect(fetched.metadata?.note).toBe("Call on arrival, leave with security");
      expect(fetched.metadata?.orderNote).toBe("Call on arrival, leave with security");
      expect(fetched.metadata?.customerPhone).toBe("+94775551234");
      expect(fetched.metadata?.shippingAddress?.postalCode).toBeUndefined();

      // Admin lookup finds the guest order by email
      const emailLookup = (
        await parseJsonResponse<{ data: { items: Array<{ id: string }> } }>(
          await makeRequest(harness.server, {
            method: "GET",
            url: "http://localhost/api/orders/lookup?q=guest.shopper@example.com",
            actor: testAdminActor,
          }),
        )
      ).data;
      expect(emailLookup.items.some((item) => item.id === placed.id)).toBe(true);
    } finally {
      await harness.cleanup();
    }
  });
});
