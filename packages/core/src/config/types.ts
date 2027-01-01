import type { betterAuth } from "better-auth";
import type { Hono, MiddlewareHandler } from "hono";
import type { Actor } from "../auth/types.js";
import type { BeforeHook, AfterHook } from "../kernel/hooks/types.js";
import type { PaymentAdapter } from "../modules/payments/adapter.js";
import type { StorageAdapter } from "../modules/media/adapter.js";
import type { ConfigRouteKernel } from "../runtime/kernel.js";
import type { AuthInstance } from "../auth/setup.js";
import type { DatabaseAdapter } from "../kernel/database/adapter.js";
import type { TaxAdapter } from "../modules/tax/adapter.js";
import type { SearchAdapter } from "../modules/search/adapter.js";
import type { ExecutionEngine } from "../kernel/jobs/adapter.js";
import type {
  JobProcessingOrder,
  TaskDefinition,
} from "../kernel/jobs/types.js";
import type { JwtPluginOptions } from "../auth/jwt-plugin-options.js";

/** Better Auth's own options type, read off the function so no named export is required. */
type BetterAuthOptions = Parameters<typeof betterAuth>[0];

export interface RoleDefinition {
  permissions: string[];
}

/**
 * Permission scope declared by a plugin manifest.
 * Collected at config resolution and exposed on the kernel and GET /api/admin/permissions.
 */
export interface PluginPermission {
  scope: string;
  description: string;
  /** Set when collected from defineCommercePlugin (the manifest `id`). */
  pluginId?: string;
}

export type FieldType = "text" | "number" | "boolean" | "date" | "json" | "relation" | "select";

export interface EntityFieldDefinition {
  name: string;
  type: FieldType;
  filterable?: boolean;
  localized?: boolean;
  unit?: string;
  schema?: unknown;
  target?: string;
  options?: string[];
  sortOrder?: number;
}

export interface EntityVariantConfig {
  enabled: boolean;
  optionTypes?: string[];
}

export interface EntityHooks {
  beforeCreate?: BeforeHook<unknown>[];
  afterCreate?: AfterHook<unknown>[];
  beforeUpdate?: BeforeHook<unknown>[];
  afterUpdate?: AfterHook<unknown>[];
  beforeDelete?: BeforeHook<unknown>[];
  afterDelete?: AfterHook<unknown>[];
  /**
   * Runs after global `catalog.beforeRead` hooks. Registered at `catalog.{entityType}.beforeRead`
   * (see kernel entity hook registration). Payload `{ id, slug?, options? }` — `id` is set once the
   * entity row is resolved; hooks may transform `id` / `slug` before hydration.
   */
  beforeRead?: BeforeHook<unknown>[];
  /**
   * Runs after global `catalog.afterRead`. Registered at `catalog.{entityType}.afterRead`.
   * Receives the hydrated entity as `result` (same shape as `catalog.afterRead`).
   */
  afterRead?: AfterHook<unknown>[];
  /**
   * Runs after global `catalog.beforeList` when `filter.type` matches this entity type (after global
   * hooks). Registered at `catalog.{entityType}.beforeList`. Payload matches catalog `list` params:
   * optional `filter`, `sort`, and `pagination`.
   */
  beforeList?: BeforeHook<unknown>[];
  /**
   * Runs after global `catalog.afterList` when the list request’s `filter.type` (after all before-hooks)
   * matches this entity type. Registered at `catalog.{entityType}.afterList`. Payload `result` is
   * `{ items: CatalogEntityHydrated[]; pagination: { page, limit, total, totalPages } }`.
   */
  afterList?: AfterHook<unknown>[];
}

export interface EntityConfig {
  fields: EntityFieldDefinition[];
  variants: EntityVariantConfig;
  fulfillment: string;
  hooks?: EntityHooks;
  /** Optional URL alias. Generates ergonomic CRUD routes at `/api/{alias}` that delegate to the catalog service with `type` pre-injected. E.g., `alias: "products"` creates `GET /api/products`, `POST /api/products`, etc. */
  alias?: string;
}

/**
 * A predefined API key scope — a named set of permissions, prefix, and rate limit.
 * Used with `bunx @porulle/cli api-key create --scope <name>`.
 *
 * Permissions use Better Auth's native format: Record<string, string[]>
 * where keys are resource types and values are arrays of allowed actions.
 */
export interface ApiKeyScopeDefinition {
  /** Prefix for generated keys (e.g., "uc_pub_", "uc_adm_"). */
  prefix: string;
  /** Human description shown in CLI output. */
  description: string;
  /** Permissions in Better Auth format: { catalog: ["read"], orders: ["create", "read"] } */
  permissions: Record<string, string[]>;
  /** Rate limiting for keys created with this scope. */
  rateLimit?: {
    maxRequests: number;
    /** Time window in milliseconds. */
    timeWindow: number;
  };
  /**
   * Expiry bounds for keys minted under this scope, in DAYS (Better Auth
   * semantics; fractions allowed — 1/24 = one hour). Better Auth defaults
   * minExpiresIn to 1 day, which blocks short-lived credentials like
   * per-shift POS keys (issue #51).
   */
  keyExpiration?: {
    minExpiresIn?: number;
    maxExpiresIn?: number;
  };
  /** Better Auth ownership model — POS shift keys bind to an organization. */
  references?: "user" | "organization";
  /** Allow metadata on keys minted under this scope (e.g. operatorId on POS shift keys). */
  enableMetadata?: boolean;
}

export interface AuthConfig {
  /**
   * Canonical public origin used by Better Auth when constructing callback
   * URLs and validating requests. Set this explicitly in deployed runtimes
   * instead of relying on request-header inference.
   *
   * @example "https://commerce.example.com"
   */
  baseURL?: string;
  /**
   * The default organization ID for single-store deployments.
   * Created by the seed script via `auth.api.createOrganization()`.
   * Used as fallback when a request has no org context (no session org,
   * no storeResolver match). If not set and no storeResolver is configured,
   * falls back to `"org_default"` with a deprecation warning.
   *
   * @example
   * ```ts
   * defaultOrganizationId: process.env.UC_ORG_ID,
   * ```
   */
  defaultOrganizationId?: string;
  requireEmailVerification?: boolean;
  sessionDuration?: number;
  socialProviders?: Record<string, { clientId: string; clientSecret: string }>;
  twoFactor?: { enabled: boolean; requiredForRoles?: string[] };
  apiKeys?: {
    enabled: boolean;
    /** Default permissions for API keys that don't specify their own. */
    defaultPermissions?: string[];
  };
  posPin?: { enabled: boolean };
  roles?: Record<string, RoleDefinition>;
  customerPermissions?: string[];
  /** Origins allowed for CSRF protection (Better Auth `trustedOrigins`). */
  trustedOrigins?: string[];
  /**
   * Request headers the auth rate limiter reads the client IP from, in order (Better Auth
   * `advanced.ipAddress.ipAddressHeaders`). Unset keeps Better Auth's default: `x-forwarded-for`, one value.
   *
   * On Cloudflare Workers set `["cf-connecting-ip"]`. An internet request to a Worker carries no
   * `x-forwarded-for`, so under the default every caller has NO IP and shares one per-path bucket — one
   * client flooding sign-in throttles everyone's. Cloudflare sets `cf-connecting-ip` and overwrites any
   * client-sent value; over a service binding only the calling Worker can set it, so that Worker must
   * forward a verified client IP or nothing.
   */
  ipAddressHeaders?: string[];
  /**
   * Predefined API key scopes. Each scope defines a named permission set
   * that can be used with `bunx @porulle/cli api-key create --scope <name>`.
   *
   * Better Auth's API key plugin is configured with one config per scope.
   */
  apiKeyScopes?: Record<string, ApiKeyScopeDefinition>;
  /**
   * Resolves which organization (store) a request belongs to.
   *
   * Used in multi-store SaaS deployments where each store is a separate
   * organization. The resolver runs when a customer has no org membership
   * (i.e., they're not an admin/staff/vendor).
   *
   * Common patterns:
   * - Header-based: read `x-store-id` header set by the frontend
   * - Domain-based: resolve org from request origin/host
   * - Path-based: extract org slug from URL prefix
   *
   * Single-store and marketplace deployments don't need this — all data
   * is scoped to org_default automatically.
   *
   * @example
   * ```ts
   * storeResolver: async (request) => {
   *   // Header-based: frontend sends x-store-id
   *   const storeId = request.headers.get("x-store-id");
   *   if (storeId) return storeId;
   *
   *   // Domain-based: resolve from origin
   *   const origin = request.headers.get("origin");
   *   if (origin) return await lookupOrgByDomain(origin);
   *
   *   return null; // falls back to org_default
   * }
   * ```
   */
  storeResolver?: (request: Request) => string | null | Promise<string | null>;
  /**
   * Routes this app serves that read no actor, as `"<METHOD> <exact path>"` —
   * e.g. `["POST /api/payments/notify", "GET /api/out/:token"]`. Matching is
   * exact; there are no globs, because a glob is how one entry silently widens
   * to cover a route that does need an identity.
   *
   * Additive to core's own list, and it can never remove one. Core's defaults
   * are in `auth/identity-free-routes.ts` with the evidence for each.
   *
   * The route then resolves NO actor, which also means it gets no plugin
   * database scope — that scope is derived from the actor. Such a route must
   * open its own, the way a signed webhook builds its actor from the payload it
   * verified. Listing a route that reads `c.get("actor")` will not fail loudly.
   */
  identityFreeRoutes?: readonly string[];
  /**
   * Governs two layers, and its default differs between them.
   *
   * In the store-resolver middleware, `true` makes a failing `storeResolver`
   * return HTTP 503 rather than continuing with `actor = null`; that layer
   * still defaults to the lenient behaviour.
   *
   * In organization resolution it **fails closed by default**: an actor-less
   * request with no explicit organization and no `defaultOrganizationId` is
   * refused rather than served a fallback tenant. Set this to `false`, or the
   * env var `STRICT_ORG_RESOLUTION` to `"false"`, to restore the old fallback
   * during a migration.
   */
  strictOrgResolution?: boolean;
  /**
   * Phone number OTP authentication via Better Auth's phoneNumber plugin.
   * When configured, users can sign in/up with phone + OTP instead of email/password.
   * You provide the SMS delivery callback; Better Auth handles OTP generation,
   * storage, expiry, brute force protection, and session creation.
   */
  phoneAuth?: {
    /** Send OTP to the phone number. Implement with Twilio, AWS SNS, or any SMS gateway. */
    sendOTP: (params: { phoneNumber: string; code: string }, ctx: unknown) => void | Promise<void>;
    /** Optional custom OTP verification (e.g., Twilio Verify). Overrides internal logic. */
    verifyOTP?: (params: { phoneNumber: string; code: string }, ctx: unknown) => boolean | Promise<boolean>;
    /** OTP length. Default: 6. */
    otpLength?: number;
    /** OTP expiry in seconds. Default: 300 (5 minutes). */
    expiresIn?: number;
    /** Auto-create user on first OTP verification. Default: generates temp email from phone. */
    signUpOnVerification?: {
      getTempEmail: (phoneNumber: string) => string;
      getTempName?: (phoneNumber: string) => string;
    };
  };
  /**
   * Extra Better Auth plugins to inject (e.g., `@better-auth/expo`).
   * Appended to the core plugin list (organization, bearer, jwt, etc.).
   */
  extraAuthPlugins?: unknown[];
  /**
   * Extra Drizzle table definitions for plugin-owned auth models (for example
   * `oauth_*` tables from `npx @better-auth/cli generate`). Merged into the
   * schema passed to the drizzle adapter in `createAuth` and into schema push
   * when `databaseAdapter.autoMigrate` is set.
   */
  extraAuthSchema?: Record<string, unknown>;
  /** Options passed into core's built-in `jwt()` plugin call. */
  jwt?: JwtPluginOptions;
  /**
   * Additional Better Auth paths refused via `disabledPaths`, alongside core's
   * suppressed session-token routes (`/list-sessions`, `/revoke-session`).
   */
  suppressedAuthPaths?: readonly string[];
  /**
   * When true (and NODE_ENV === "test"), the `x-test-actor` header may inject
   * a trusted actor for integration tests. Default false.
   */
  allowTestActor?: boolean;
  /**
   * Password policy and reset behaviour, forwarded into Better Auth's
   * `emailAndPassword` block.
   *
   * These are surfaced deliberately rather than left to `extend`, because core
   * OWNS `emailAndPassword` (it injects `sendResetPassword` and
   * `sendVerificationEmail` from `config.email`), so a consumer cannot supply
   * that block wholesale without losing the transactional email wiring.
   *
   * Every field here is one Better Auth honours and core previously dropped on
   * the floor: setting them in a consumer config typechecked and did nothing.
   */
  password?: {
    /** Minimum password length. Better Auth's own default is 8. */
    minLength?: number;
    /** Maximum password length. Better Auth's own default is 128. */
    maxLength?: number;
    /** Block new email+password registrations. */
    disableSignUp?: boolean;
    /** Sign the user in immediately after sign-up. */
    autoSignIn?: boolean;
    /**
     * End every other session when a password is reset. Better Auth defaults
     * this to FALSE, which leaves an attacker's session live through the one
     * action a compromised user takes to evict them. Set it to true unless you
     * have a specific reason not to.
     */
    revokeSessionsOnPasswordReset?: boolean;
    /** Seconds a reset token stays valid. Better Auth's own default is 3600. */
    resetTokenExpiresIn?: number;
    /** Audit hook fired after a password is successfully changed. */
    onPasswordReset?: (
      data: { user: { id: string; email: string; name: string } },
      request?: Request,
    ) => Promise<void>;
  };
  /**
   * Upstream Better Auth options core does not own, passed straight through.
   *
   * This is the escape hatch that stops the next upstream option from being
   * silently dropped. The keys core builds itself are `Omit`ted, so setting one
   * here is a COMPILE ERROR naming the key rather than a value that is accepted
   * and ignored — the failure mode this option exists to remove.
   *
   * Spread FIRST in `createAuth`, so a core-owned key can never be clobbered.
   */
  extend?: Omit<
    BetterAuthOptions,
    | "database"
    | "trustedOrigins"
    | "emailAndPassword"
    | "socialProviders"
    | "session"
    | "advanced"
    | "user"
    | "plugins"
  >;
}

export interface CartConfig {
  ttlMinutes?: number;
  hooks?: {
    beforeAddItem?: BeforeHook<unknown>[];
    afterAddItem?: AfterHook<unknown>[];
    beforeRemoveItem?: BeforeHook<unknown>[];
    afterRemoveItem?: AfterHook<unknown>[];
    beforeUpdateQuantity?: BeforeHook<unknown>[];
    afterUpdateQuantity?: AfterHook<unknown>[];
  };
}

export interface CheckoutConfig {
  hooks?: {
    beforeCreate?: BeforeHook<unknown>[];
    afterCreate?: AfterHook<unknown>[];
  };
}

/**
 * Decides whether a guest bearer credential (a cart secret) may still read a
 * placed order. The authenticated customer who owns an order is never subject
 * to this — ownership grants permanent access.
 *
 * Modelled on Vendure's `OrderByCodeAccessStrategy`: the value of the seam is
 * that the policy has one home, rather than being an emergent property of the
 * read path.
 */
export interface GuestOrderAccessStrategy {
  canAccessOrder(order: { placedAt: Date }, now: Date): boolean;
}

export interface OrdersConfig {
  /**
   * How long a guest cart secret keeps reading an order after placement.
   * Defaults to `windowedGuestOrderAccess("7d")`.
   */
  guestAccessStrategy?: GuestOrderAccessStrategy;
  hooks?: {
    beforeCreate?: BeforeHook<unknown>[];
    afterCreate?: AfterHook<unknown>[];
    beforeStatusChange?: BeforeHook<unknown>[];
    afterStatusChange?: AfterHook<unknown>[];
    afterGet?: AfterHook<unknown>[];
    beforeDelete?: BeforeHook<unknown>[];
  };
  /**
   * Extend the order state machine with custom transitions.
   * New states (e.g., "payment_initiated", "shipped", "delivered", "defaulted")
   * are added to the default machine. Existing transitions are preserved.
   * See extendOrderStateMachine() for the merge logic.
   */
  customTransitions?: Record<string, string[]>;
}

export interface InventoryConfig {
  hooks?: {
    afterAdjust?: AfterHook<unknown>[];
    /** One page of changed levels grouped by product (`inventory.setAbsoluteMany`). Required alongside `afterAdjust`. */
    afterAdjustMany?: AfterHook<unknown>[];
    /** A reservation, its release or a fulfillment deduction changed one variant's available quantity (`InventoryAvailabilityChange`). */
    afterAvailabilityChange?: AfterHook<unknown>[];
  };
}

export interface ShippingConfig {
  type: "flat" | "weight_based";
  flatRate: number;
  freeShippingThreshold?: number;
  brackets: Array<{ upToGrams: number; cost: number }>;
  fallbackCost: number;
}

export interface TaxConfig {
  adapter?: TaxAdapter;
  defaultFromAddress?: {
    country: string;
    postalCode?: string;
    state?: string;
    city?: string;
    line1?: string;
  };
}

export interface AnalyticsConfig {
  customSchemaPath?: string;
  models?: unknown[];
}

export interface SearchConfig {
  adapter?: SearchAdapter;
  defaultFacets?: string[];
}

/**
 * A CommercePlugin is a config transform function (PayloadCMS pattern).
 * Receives the current config, returns the modified config.
 * All plugins — simple or complex — are just functions.
 *
 * Use `defineCommercePlugin()` for a structured way to build plugins,
 * or write a raw transform function for full control.
 */
export type CommercePlugin = (
  config: CommerceConfig,
) => CommerceConfig | Promise<CommerceConfig>;

export interface CommerceConfig {
  storeName?: string;
  version?: string;
  database: {
    provider: "postgresql";
  };
  databaseAdapter?: DatabaseAdapter;
  auth?: AuthConfig;
  entities?: Record<string, EntityConfig>;
  cart?: CartConfig;
  checkout?: CheckoutConfig;
  orders?: OrdersConfig;
  inventory?: InventoryConfig;
  shipping?: ShippingConfig;
  payments?: PaymentAdapter[];
  storage?: StorageAdapter;
  /**
   * Runtime/edge overrides. `getClientIp` lets edge deployments (Workers,
   * Vercel Edge, Fly) resolve the client IP from the platform header instead
   * of the Node socket. Defaults to Node behavior.
   */
  runtime?: import("../runtime/client-ip.js").RuntimeConfig;
  media?: {
    allowedMimeTypes?: string[];
    allowSvg?: boolean;
    /**
     * Max request body size (bytes) for `POST /api/media/upload`. Phone photos
     * are typically 3–8MB, so this path is exempt from the global 1MB body
     * limit. Defaults to 10MB.
     */
    maxUploadSize?: number;
    /**
     * Further routes that take photos and so get `maxUploadSize` instead of the global 1MB body
     * limit, matched by EXACT path (e.g. `"/api/me/disputes/evidence"`). `/api/media/upload` is
     * always included.
     */
    uploadPaths?: string[];
  };
  email?: {
    send(input: {
      template: string;
      to: string;
      data?: Record<string, unknown>;
    }): Promise<void>;
  };
  tax?: TaxConfig;
  analytics?: AnalyticsConfig;
  search?: SearchConfig;
  jobs?: {
    adapter?: ExecutionEngine;
    tasks?: TaskDefinition[];
    processingOrder?: JobProcessingOrder;
    autorun?: {
      enabled: boolean;
      intervalMs?: number;
    };
  };
  /**
   * Additional Drizzle table definitions — new tables or extended core tables.
   * Each entry is an object of `{ exportName: pgTable(...) }`.
   *
   * These are merged with core schema by `buildSchema(config)` and must also
   * be listed in the app's `drizzle.config.ts` for `db:push` / `db:generate`.
   *
   * Plugins push into this array automatically via `defineCommercePlugin({ schema })`.
   * Apps can also add entries directly — no plugin wrapper needed:
   *
   * ```ts
   * import { reviewsTable } from "./schema/reviews.js";
   * import { extendedProducts } from "./schema/extended-products.js";
   *
   * defineConfig({
   *   schema: [
   *     { reviewsTable },
   *     { extendedProducts },
   *   ],
   *   // ...
   * });
   * ```
   */
  schema?: Array<Record<string, unknown>>;
  /** @internal Merged from `schema` + plugin schemas. Use `schema` instead. */
  customSchemas?: Array<Record<string, unknown>>;
  /**
   * Permission scopes declared by plugins via defineCommercePlugin (`manifest.permissions`).
   * Populated during plugin transforms; each entry includes `pluginId`.
   */
  pluginPermissions?: PluginPermission[];
  hooks?: Record<string, Array<(...args: unknown[]) => unknown>>;
  plugins?: CommercePlugin[];
  middleware?: MiddlewareHandler[];
  /**
   * Custom route registration. Receives the Better Auth instance as the
   * third argument so integrations can mint/revoke API keys or call
   * `auth.api.*` without module-global holder shims.
   */
  routes?: (app: Hono<any>, kernel: ConfigRouteKernel, auth?: AuthInstance) => void;
  /** Log level for structured logging. Default: "info". */
  logLevel?: "fatal" | "error" | "warn" | "info" | "debug" | "trace";
  /**
   * Expose the OpenAPI spec (`/api/doc`) and Swagger UI (`/api/reference`).
   * Default: `true` in development, `false` in production.
   */
  exposeOpenApiSpec?: boolean;
  /**
   * Lazily import and mount each core REST domain router on its first matching request
   * instead of loading all 24 domain route modules during `createServer()`.
   * Default: `true` in production when `exposeOpenApiSpec` is false; `false` otherwise.
   */
  lazyRoutes?: boolean;
  /** Rate limiting overrides. */
  rateLimits?: {
    /** Requests per minute for general API. Default: 100. */
    api?: number;
    /** Requests per minute for auth endpoints. Default: 10. */
    auth?: number;
    /** Requests per minute for session reads. Default: 120. */
    session?: number;
    /** Requests per minute for checkout. Default: 5. */
    checkout?: number;
    /** Attempts per 15 minutes for sign-in per email. Default: 10. */
    signInPerEmail?: number;
    /** Maximum distinct keys retained per in-memory rate-limiter bucket. Default: 2048. */
    maxKeys?: number;
    /** Optional custom store factory (e.g. Redis / Cloudflare KV / Workers Rate Limiting). */
    createStore?: () => import("../runtime/bounded-rate-limiter.js").RateLimitStore;
  };
  /**
   * Security header hooks.
   *
   * `default` applies to all responses.
   * `perRoute` overrides by request path. Use exact paths or prefix patterns
   * ending with `*` (for example `/api/checkout/*`).
   */
  security?: {
    csp?: {
      default?: string;
      perRoute?: Record<string, string>;
    };
  };
}


export interface AuthSessionLike {
  user: {
    id: string;
    email?: string | null;
    name?: string | null;
    vendorId?: string | null;
    /** Set by Better Auth's twoFactor plugin once the user has enrolled. */
    twoFactorEnabled?: boolean | null;
  };
  session: {
    activeOrganizationId?: string | null;
    /** When the session was minted — the moment the human last authenticated. */
    createdAt?: Date | string | null;
  };
}

export interface KernelFactoryContext {
  config: CommerceConfig;
  actor: Actor | null;
}
