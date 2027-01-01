import type { Result } from "../../kernel/result.js";

export interface PaymentIntent {
  id: string;
  status: string;
  amount: number;
  currency: string;
  clientSecret?: string | null;
  redirectUrl?: string | null;
}

export interface PaymentCapture {
  id: string;
  status: string;
  amountCaptured: number;
  /** Optional ISO-4217 currency code reported by the gateway on capture. */
  currency?: string;
}

export interface PaymentRefund {
  id: string;
  status: string;
  amountRefunded: number;
}

export interface PaymentWebhookEvent {
  id: string;
  type: string;
  data: unknown;
  /** Optional normalized order id extracted by the adapter. */
  orderId?: string;
  /** Optional normalized organization id extracted by the adapter. */
  organizationId?: string;
  /** Optional captured amount in minor units extracted by the adapter. */
  amountCaptured?: number;
  /** Optional ISO-4217 currency code extracted by the adapter. */
  currency?: string;
  /** Optional normalized lifecycle outcome for provider-agnostic webhook reconciliation. */
  outcome?: "paid" | "failed" | "refunded" | "pending";
}

export interface CreatePaymentIntentParams {
  amount: number;
  currency: string;
  orderId: string;
  customerId?: string;
  metadata?: Record<string, string>;
  /** Provider token for the shopper-selected payment instrument. */
  paymentMethodToken?: string;
  /** Stable key forwarded to the provider so retries cannot create a second intent. */
  idempotencyKey?: string;
  returnUrl?: string;
  cancelUrl?: string;
  terminalId?: string;
}

export interface PaymentAdapter {
  readonly providerId: string;
  createPaymentIntent(params: CreatePaymentIntentParams): Promise<Result<PaymentIntent>>;
  capturePayment(paymentIntentId: string, amount?: number): Promise<Result<PaymentCapture>>;
  refundPayment(paymentId: string, amount: number, reason?: string): Promise<Result<PaymentRefund>>;
  cancelPaymentIntent(paymentIntentId: string): Promise<Result<void>>;
  verifyWebhook(request: Request): Promise<Result<PaymentWebhookEvent>>;
}
