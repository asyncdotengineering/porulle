export { defineConfig } from "./config/define-config.js";
export type {
  CommerceConfig,
  CommercePlugin,
  ApiKeyScopeDefinition,
  GuestOrderAccessStrategy,
} from "./config/types.js";
export { defineCommercePlugin } from "./kernel/plugin/manifest.js";
export type {
  CommercePluginManifest,
  PluginContext,
  PluginHookRegistration,
  PluginLogger,
  PluginPermission,
  PluginRouteRegistration,
} from "./kernel/plugin/manifest.js";

export { router } from "./interfaces/rest/router.js";
export { markPublicRoute, markRoutePermissionGuard, requirePerm } from "./interfaces/rest/utils.js";
export { webhookRouter, type WebhookRouterResult } from "./interfaces/rest/webhook-router.js";
export { isPrivateUrl, isPrivateIp } from "./modules/webhooks/ssrf-guard.js";
// The server and commerce factories load on first call: their module graph (kernel, every module's
// tables, Hono, zod-openapi) is most of core's module-init CPU, which a Worker pays at upload time.
export const createServer: typeof import("./runtime/server.js").createServer = async (config) =>
  (await import("./runtime/server.js")).createServer(config);
export { createClientIpResolver } from "./runtime/client-ip.js";
export type { ClientIpResolver, ClientIpContext, RuntimeConfig } from "./runtime/client-ip.js";
export { createLogger } from "./runtime/logger.js";
export type { Logger as PinoLogger } from "./runtime/logger.js";
export { setupGracefulShutdown } from "./runtime/shutdown.js";
export { createKernel } from "./runtime/kernel.js";
export type { Kernel, ConfigRouteKernel, ConfigRouteDatabase } from "./runtime/kernel.js";
// Test utilities moved to @porulle/core/testing sub-path export.
// Import from "@porulle/core/testing" instead of "@porulle/core".
// This avoids pulling drizzle-kit/tsx/esbuild into Turbopack's bundle graph.

export type { Actor } from "./auth/types.js";
export {
  AUTH_COOKIE_PREFIX,
  resolveActor,
  SESSION_COOKIE_NAME,
} from "./auth/actor.js";
export { resolveOrgId, resolveOrgIdForCommerce, ensureDefaultOrg, DEFAULT_ORG_ID } from "./auth/org.js";
export { createSystemActor } from "./auth/system-actor.js";
export { OrganizationService } from "./modules/organization/service.js";
export { createScopedDb } from "./kernel/database/scoped-db.js";
export type { ScopedOrganizationId } from "./kernel/database/scoped-db.js";
export { IDENTITY_FREE_ROUTES, isIdentityFreeRoute } from "./auth/identity-free-routes.js";
export { SUPPRESSED_AUTH_PATHS, SUPPRESSED_AUTH_PATH_LIST } from "./auth/suppressed-auth-paths.js";
export type { SuppressedAuthPath } from "./auth/suppressed-auth-paths.js";
export type { IdentityFreeRoute } from "./auth/identity-free-routes.js";
export {
  AUTHENTICATION_REQUIRED_MESSAGE,
  assertOwnership,
  assertPermission,
  isUnauthenticatedActor,
  requireUserId,
} from "./auth/permissions.js";

export { HookRegistry } from "./kernel/hooks/registry.js";
export type {
  BeforeHook,
  AfterHook,
  HookContext,
  HookOperation,
  HookOrigin,
  Logger,
  ServiceContainer,
} from "./kernel/hooks/types.js";
export { runBeforeHooks, runAfterHooks } from "./kernel/hooks/executor.js";
export { createHookContext } from "./kernel/hooks/create-context.js";
export type { CreateHookContextArgs } from "./kernel/hooks/create-context.js";
export type {
  JobsAdapter,
  EnqueueOptions,
  ExecutionDriver,
  ExecutionEngine,
  ExecutionEngineSetup,
  RunJobsOptions,
  RunJobsResult,
} from "./kernel/jobs/adapter.js";
export { NullJobsAdapter } from "./kernel/jobs/adapter.js";
export { DrizzleJobsAdapter } from "./kernel/jobs/drizzle-adapter.js";
export { prepareEnqueue, type PreparedEnqueue } from "./kernel/jobs/prepare-enqueue.js";
export { runPendingJobs } from "./kernel/jobs/runner.js";
export type { RunPendingJobsArgs } from "./kernel/jobs/runner.js";
export type {
  TaskDefinition,
  TaskContext,
  TaskStep,
  TaskJobMeta,
  TaskRetryConfig,
  JobInstanceStatus,
  JobProcessingOrder,
  JobProcessingOrderField,
  JobProcessingOrderRecord,
} from "./kernel/jobs/types.js";
export { TaskNonRetryableError } from "./kernel/jobs/types.js";
export { createPassThroughTaskStep } from "./kernel/jobs/step.js";
export {
  staleJobReaperTask,
  runStaleJobReaper,
  getJobReapThresholdMs,
  getJobsReaperIntervalMs,
} from "./kernel/jobs/reaper.js";

export { createLocalAPI } from "./kernel/local-api.js";
export type { CommerceLocalAPI, LocalAPIOptions } from "./kernel/local-api.js";
export const createCommerce: typeof import("./runtime/commerce.js").createCommerce = async (config) =>
  (await import("./runtime/commerce.js")).createCommerce(config);
export type { CommerceInstance } from "./runtime/commerce.js";

export { createAuditService, createNullAuditService } from "./modules/audit/service.js";
export type {
  AuditService,
  AuditEntry,
  RecordArgs,
  ListForEntityArgs,
} from "./modules/audit/service.js";

export type { Result, PluginResult, PluginResultErr } from "./kernel/result.js";
export { Ok, Err, PluginErr } from "./kernel/result.js";
export type { PluginDb, PluginTxFn } from "./kernel/database/plugin-types.js";
export { withTiming } from "./kernel/service-timing.js";

export {
  CommerceNotFoundError,
  CommerceValidationError,
  CommerceForbiddenError,
  CommerceUnauthorizedError,
  CommerceReauthRequiredError,
  CommerceTwoFactorRequiredError,
  CommerceConflictError,
  CommerceInvalidTransitionError,
  OrgResolutionError,
} from "./kernel/errors.js";

export { mapErrorToStatus } from "./kernel/error-mapper.js";

export {
  canTransition,
  assertTransition,
  orderStateMachine,
  extendOrderStateMachine,
} from "./kernel/state-machine/machine.js";

export type {
  PaymentAdapter,
  PaymentCapture,
  PaymentIntent,
  PaymentRefund,
  PaymentWebhookEvent,
  CreatePaymentIntentParams,
} from "./modules/payments/adapter.js";
export { CHANNEL_CANCEL_REFUSED, CHANNEL_CREDENTIALS_REJECTED, CHANNEL_OUT_OF_STOCK, CHANNEL_TOTAL_MISMATCH, defineChannelConnector } from "./modules/channels/adapter.js";
export {
  channelCatalogImageSchema,
  channelCatalogItemSchema,
  channelCatalogLocalizedAttributesSchema,
  channelCatalogOptionTypeSchema,
  channelCatalogPriceSchema,
  channelCatalogVariantSchema,
  channelInventoryLevelSchema,
} from "./modules/channels/catalog-schema.js";
export type {
  ChannelCatalogImage,
  ChannelCatalogItem,
  ChannelCatalogLocalizedAttributes,
  ChannelCatalogOptionType,
  ChannelCatalogPage,
  ChannelCatalogPrice,
  ChannelCatalogVariant,
  ChannelConnector,
  ChannelConnectorCapabilities,
  ChannelInventoryLevel,
  ChannelOrderLine,
  ChannelOrderSlice,
  ChannelConnectorError,
  ChannelPushCatalogField,
  ChannelPushCatalogImage,
  ChannelPushCatalogIntent,
  ChannelPushCatalogItem,
  ChannelPushCatalogImageOutcome,
  ChannelPushCatalogItemOutcome,
  ChannelPushCatalogPreviousField,
  ChannelPushCatalogResult,
  ChannelPushCatalogVariant,
  ChannelOrderStatus,
  ChannelCancelOrderInput,
  ChannelCancelReason,
  ChannelRefundRecord,
  ChannelReturnInput,
  ChannelReturnResult,
  ChannelPushOrderResult,
  ChannelRefundResult,
  ChannelReservation,
  ChannelAppWebhookEvent,
  ChannelOrderAddress,
  ChannelStore,
  ChannelStoreProfile,
  ChannelWebhookEvent,
  ChannelEvent,
  ChannelShipment,
  ChannelWebhookHealth,
} from "./modules/channels/adapter.js";
export type { StorageAdapter } from "./modules/media/adapter.js";
export { noopStorageAdapter } from "./modules/media/noop-adapter.js";
export { getStreamLength, tagStreamLength } from "./modules/media/stream-length.js";
export { BodyLimitExceededError } from "./runtime/streaming-body-limit.js";
export {
  BoundedRateLimitStore,
  boundedRateLimiter,
  type RateLimitClientRecord,
  type RateLimitStore,
} from "./runtime/bounded-rate-limiter.js";
export type {
  SearchAdapter,
  SearchDocument,
  SearchFilters,
  SearchHit,
  SearchQueryParams,
  SearchQueryResult,
  SearchSuggestParams,
} from "./modules/search/adapter.js";
export type { DatabaseAdapter } from "./kernel/database/adapter.js";
export { normalizeExecuteShape } from "./kernel/database/adapter.js";
export { createPGliteTransaction, type PGliteExec } from "./kernel/database/pglite-transaction.js";
export { isValidFieldPath, validateFieldPath } from "./modules/catalog/ownership.js";
export type { FieldPath, FieldOwner } from "./modules/catalog/ownership.js";
export type {
  ImportErrorPolicy,
  ImportProduct,
  ImportProductAttributes,
  ImportProductOption,
  ImportProductPrice,
  ImportProductRowResult,
  ImportProductVariant,
  ImportProductsOptions,
  ImportProductsReport,
  ImportRowFailureCode,
} from "./modules/catalog/import-service.js";
export { writeEntityLinks, removeEntityLinks, linkFieldPaths } from "./modules/catalog/entity-links.js";
/** The `inventory.afterAdjustMany` payload: a page's changed levels, grouped by product. */
export type { InventoryAdjustManyResult, InventoryAvailabilityChange } from "./modules/inventory/service.js";
export type { InventoryLevel } from "./modules/inventory/repository/index.js";
export { resolvePriceAt } from "./modules/pricing/service.js";
export type { PricedEntity, PriceSelectionInput, ResolvedPrice } from "./modules/pricing/service.js";
export type { ResolvablePrice, ResolvableModifier } from "./modules/pricing/repository/index.js";
export type { EntityLinkRemovals, EntityLinkRows, EntityMediaRole, WrittenEntityLinks } from "./modules/catalog/entity-links.js";
export type {
  TxContext,
  WithTransactionOptions,
  CatalogWriteContext,
  HookContextCarrier,
} from "./kernel/database/tx-context.js";
export {
  createTxContext,
  withTransaction,
  isWriteContextTransactional,
  resolveWriteContextHookContext,
} from "./kernel/database/tx-context.js";
export type {
  TaxAdapter,
  TaxAddress,
  TaxCalculationParams,
  TaxCalculationResult,
  TaxLineItem,
  TaxReportParams,
  TaxVoidParams,
} from "./modules/tax/adapter.js";

export {
  getSchema,
  buildSchema,
  getSchemaFiles,
  pushSchema,
} from "./kernel/database/migrate.js";
export { consoleEmailAdapter } from "./adapters/console-email.js";
export { renderEmail, type EmailData, type EmailTemplateMap, type RenderEmailOptions } from "./adapters/email-render.js";
export { escapeHtml } from "./utils/escape-html.js";
export { currencyExponent, formatAmount, toMinorUnits } from "./utils/money.js";

export { promotionTypeEnum, type PromotionType } from "./modules/promotions/schemas.js";

export { parseJson, err } from "./interfaces/rest/parse-json.js";
export type { ValidationIssue, ErrorDetails } from "./interfaces/rest/parse-json.js";

export { auditMiddleware } from "./interfaces/rest/audit-middleware.js";
export type { AuditVars } from "./interfaces/rest/audit-middleware.js";

export { runCompensationChain } from "./kernel/compensation/executor.js";
export type {
  CompensationContext,
  Step,
} from "./kernel/compensation/types.js";





export { staleOrderCleanupTask } from "./modules/orders/stale-order-cleanup.js";
export {
  windowedGuestOrderAccess,
  defaultGuestOrderAccess,
  parseAccessWindow,
} from "./modules/orders/guest-access.js";
export { COMMERCE_AGENT_SYSTEM_PROMPT } from "./utils/agent-prompt.js";

export { DrizzleAnalyticsAdapter } from "./modules/analytics/drizzle-adapter.js";
export { BUILTIN_ANALYTICS_MODELS } from "./modules/analytics/models.js";
export { buildAnalyticsScope } from "./modules/analytics/types.js";
export type {
  AnalyticsAdapter,
  AnalyticsQueryParams,
  AnalyticsQueryResult,
  AnalyticsMeta,
  AnalyticsModelDefinition,
  AnalyticsScope,
  AnalyticsModel,
  AnalyticsScopeRule,
  AnalyticsMeasure,
  AnalyticsDimension,
  AnalyticsJoin,
  // Deprecated aliases (remove in next major)
  CubeScopeRule,
  CubeDefinition,
  MeasureDefinition,
  DimensionDefinition,
  JoinDefinition,
} from "./modules/analytics/types.js";
