import { CommerceValidationError } from "../../kernel/errors.js";
import { Err, Ok, type Result } from "../../kernel/result.js";
import type { PaymentWebhookEvent } from "./adapter.js";

/**
 * ISO-4217 currencies with 0 decimal places (minor unit == major unit).
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW",
  "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);

/**
 * ISO-4217 currencies with 3 decimal places (1 major unit == 1000 minor units).
 */
const THREE_DECIMAL_CURRENCIES = new Set([
  "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND",
]);

export function currencyExponent(currency: string): number {
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

/**
 * Parse a decimal major-unit amount string (e.g. `"8900.00"`, `"49.99"`, `"3500"`)
 * into exact integer minor units for `currency` without floating-point rounding drift.
 * Returns `undefined` if malformed, negative, or more precise than the currency allows.
 */
export function decimalStringToMinorUnits(
  raw: string,
  currency: string,
): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
  const exp = currencyExponent(currency);
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  if (fracPart.length > exp) {
    // Reject extra non-zero sub-minor precision; allow trailing zeros like "3500.00" for JPY? No —
    // reject non-zero digits beyond currency exponent, allow trailing zeros.
    const extra = fracPart.slice(exp);
    if (!/^0*$/.test(extra)) return undefined;
  }
  const paddedFrac = fracPart.slice(0, exp).padEnd(exp, "0");
  const combined = `${wholePart}${paddedFrac}`;
  const value = Number(combined);
  if (!Number.isSafeInteger(value) || value < 0) return undefined;
  return value;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeCurrency(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string") {
      const code = v.trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(code)) return code;
    }
  }
  return undefined;
}

function integerMinorUnits(...values: unknown[]): number | undefined {
  for (const v of values) {
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) {
      return v;
    }
  }
  return undefined;
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

export interface ExtractedPaidDetails {
  amountMinor: number | undefined;
  currency: string | undefined;
}

/**
 * Extract the settled amount (in minor units) and ISO-4217 currency code from
 * any gateway's verified webhook event in a currency- and provider-agnostic way.
 */
export function extractPaidPaymentDetails(
  event: PaymentWebhookEvent,
): ExtractedPaidDetails {
  const data = asRecord(event.data);
  const currency = normalizeCurrency(
    event.currency,
    data?.currency,
    data?.payhereCurrency,
    data?.payhere_currency,
    data?.currencyCode,
    data?.currency_code,
  );

  let amountMinor = integerMinorUnits(
    event.amountCaptured,
    data?.amountCaptured,
    data?.amount_captured,
    data?.amountCents,
    data?.amount_cents,
    data?.amount_received,
    data?.amountMinor,
    data?.amount_minor,
    data?.amount,
  );

  if (amountMinor === undefined && currency !== undefined) {
    const decimalStr = firstNonEmptyString(
      data?.payhereAmount,
      data?.payhere_amount,
      data?.amountFormatted,
      data?.amount_formatted,
      typeof data?.amount === "string" ? data.amount : undefined,
    );
    if (decimalStr !== undefined) {
      amountMinor = decimalStringToMinorUnits(decimalStr, currency);
    }
  }

  return { amountMinor, currency };
}

export interface ValidatePaidPaymentInput {
  orderGrandTotal: number;
  orderCurrency: string;
  reportedAmountMinor: number | undefined;
  reportedCurrency: string | undefined;
}

/**
 * Validate that a "paid" payment notification or capture matches the order's
 * frozen grandTotal and currency exactly. Rejects missing amount, missing
 * currency, mismatched currency, and under- or over-payments for any currency.
 */
export function validatePaidPayment(
  input: ValidatePaidPaymentInput,
): Result<number> {
  const expectedCurrency = input.orderCurrency.trim().toUpperCase();

  if (input.reportedAmountMinor === undefined) {
    return Err(
      new CommerceValidationError(
        "Paid payment notification is missing the settled payment amount.",
        undefined,
        { reason: "PAYMENT_AMOUNT_MISSING" },
      ),
    );
  }

  if (!input.reportedCurrency) {
    return Err(
      new CommerceValidationError(
        "Paid payment notification is missing the payment currency.",
        undefined,
        { reason: "PAYMENT_CURRENCY_MISSING" },
      ),
    );
  }

  const receivedCurrency = input.reportedCurrency.trim().toUpperCase();
  if (receivedCurrency !== expectedCurrency) {
    return Err(
      new CommerceValidationError(
        `Payment currency mismatch: order requires ${expectedCurrency}, received ${receivedCurrency}.`,
        undefined,
        { reason: "PAYMENT_CURRENCY_MISMATCH", expectedCurrency, receivedCurrency },
      ),
    );
  }

  if (input.reportedAmountMinor !== input.orderGrandTotal) {
    return Err(
      new CommerceValidationError(
        `Payment amount mismatch: order requires ${input.orderGrandTotal} ${expectedCurrency} minor units, received ${input.reportedAmountMinor}.`,
        undefined,
        {
          reason: "PAYMENT_AMOUNT_MISMATCH",
          expectedAmount: input.orderGrandTotal,
          receivedAmount: input.reportedAmountMinor,
          currency: expectedCurrency,
        },
      ),
    );
  }

  return Ok(input.reportedAmountMinor);
}
