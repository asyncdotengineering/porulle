# @porulle/core

## 0.93.0

### Minor Changes

- - **Fresh-DB starter default organization (`@porulle/cli`, PR [#224](https://github.com/asyncdotengineering/porulle/issues/224))**: Remove `auth.defaultOrganizationId` from the starter template (and `PORULLE_ORG_ID` from `.env.example`) while keeping `storeResolver: () => "org_default"` so Porulle automatically creates `org_default` in an empty database on first boot and anonymous guest carts succeed without manual DB seeding.
  - **Currency-agnostic payment amount & currency validation (`@porulle/core`, `@porulle/adapter-stripe`, PR [#224](https://github.com/asyncdotengineering/porulle/issues/224))**:
    - Add ISO-4217 currency-agnostic reconciliation (`reconciliation.ts`) supporting 0-, 2-, and 3-decimal currencies with exact integer parsing.
    - `POST /api/payments/webhook/:provider` rejects any `"paid"` event with missing amount, missing currency, mismatched currency, or under-/over-payment with HTTP 422 (leaving the order `pending` with `amountCaptured = 0`).
    - `capturePaymentStep` and `OrdersService.capture` reject mismatched capture currency and under-captured amounts.
  - **Complete guest checkout (`@porulle/core`, PR [#224](https://github.com/asyncdotengineering/porulle/issues/224))**:
    - Add guest-accessible `POST /api/carts/:id/quote` (authenticated by `x-cart-secret` or customer ownership) so guests see exact delivery charges (`shippingTotal`) and order totals before placing an order.
    - Make `postalCode` optional across `ShippingAddress`, `TaxAddress`, checkout, and quote schemas.
    - Add `email`/`customerEmail` and `note`/`orderNote`/`customerNote` fields to checkout, persist them on order metadata, enable guest confirmation emails, and search `metadata->>'customerEmail'` in `/api/orders/lookup`.

## 0.92.0

### Minor Changes

- - **Security & starter reliability (`@porulle/cli`, PR [#221](https://github.com/asyncdotengineering/porulle/issues/221))**: Remove remote `gh:unifiedcommerce/templates` download (`giget`) and bundle `templates/` directly inside `@porulle/cli` so `porulle init` works completely offline. Generated starter auto-loads `.env` on first run (Bun, Node, tsx, drizzle-kit), configures `auth.defaultOrganizationId` + `auth.storeResolver`, and enables guest carts by default.
  - **Orders, payments & phone invariants (`@porulle/core`, PR [#222](https://github.com/asyncdotengineering/porulle/issues/222))**:
    - COD and deferred/hosted-redirect orders (`pending`, `requires_action`, `redirectUrl`, etc.) are no longer synchronously captured or recorded as fully paid (`amountCaptured = 0`, `status = "pending"`).
    - Multi-gateway capture and refund paths always forward `order.paymentMethodId` so PayHere/card orders are never routed through `adapters[0]` (e.g. COD).
    - `POST /api/payments/webhook/:provider` reconciles paid webhooks for any registered provider (including PayHere-style `*.payment.success` / `*.paid` / normalized `outcome: "paid"`), enforcing cross-provider isolation and Stripe vocabulary isolation (T3), recording `amountCaptured` and moving orders from `pending` to `confirmed`.
    - Checkout accepts and persists `shippingAddress.phone` and top-level `customerPhone` / `phone` onto order metadata, linked customer profiles, and `/api/orders/lookup`.
  - **Pool lifetime & skill accuracy (`@porulle/adapter-postgres`, skills, PR [#223](https://github.com/asyncdotengineering/porulle/issues/223))**:
    - Remove `pool.end()` from `withDatabaseScope`'s `finally` block (aligning with Cloudflare Workers Hyperdrive guidance and `adapters.mdx`), setting `idleTimeoutMillis: 1_000` and `allowExitOnIdle: true` so in-flight and post-response queries never hang.
    - Remove stale `/mcp` and `toolBuilder` claims from `packages/skills/porulle/SKILL.md` and docs scaffold.

## 0.91.1

### Patch Changes

- Key `withTiming` proxy wrapper cache by underlying function identity (`WeakMap<Function, Function>`) instead of property name so plugin and tenant-isolation guards that wrap or redefine service methods after reading the original method take effect immediately while preserving zero-allocation steady-state memoization. ([#220](https://github.com/asyncdotengineering/porulle/issues/220))

## 0.91.0

### Minor Changes

- Close structural OOM, full-table scan, and unbounded in-memory failure modes under 128 MiB Cloudflare Workers isolates:

  - Zero-buffering `streamingBodyLimit` middleware (lazy byte counter with `highWaterMark: 0`, rejects unauthenticated requests with 0 body bytes read and supports `:param` templates in `uploadPaths`), streaming multipart + raw binary `POST /api/media/upload`, and streaming `r2StorageAdapter` (`FixedLengthStream` + 5 MiB R2 multipart upload + bounded `list()`). ([#216](https://github.com/asyncdotengineering/porulle/issues/216))
  - SQL pushdown for `pgSearchAdapter` facets/totals + batched 50-doc indexing, `SearchService.suggest` without full-catalog loads, and SQL-paged `CatalogRepository.findEntitiesPaged`, `OrderRepository.findPaged`/`getCustomerTotals`, and `CartRepository.listPaged`. ([#217](https://github.com/asyncdotengineering/porulle/issues/217))
  - Chunked 10-item `importProducts` transactions with per-chunk revision flushes, batched checkout validation & single-tx `InventoryService.reserveMany`, timer-free bounded LRU `BoundedRateLimitStore` across all 6 built-in rate limiters, and size-guarded response cloning in `auditMiddleware` and server error formatting. ([#218](https://github.com/asyncdotengineering/porulle/issues/218))
  - Sharded KV queue (`SHARD_SIZE = 128`, ~2.5 KiB/key) + `porulleJobCoordinatorSql` SQLite DO option, `withDatabaseScope` automatic `pg.Pool` teardown, memoized `withTiming` proxy, webhook response body cancellation, and bounded customer reorder concurrency. ([#219](https://github.com/asyncdotengineering/porulle/issues/219))

## 0.90.0

### Minor Changes

- [#215](https://github.com/asyncdotengineering/porulle/pull/215) [`953d2e0`](https://github.com/asyncdotengineering/porulle/commit/953d2e06b8c5c786723234b1db6c48c3a164f8ad) Thanks [@octalpixel](https://github.com/octalpixel)! - Lazily import and mount each core REST domain router on its first matching request in production (`lazyRoutes`, default `true` when `NODE_ENV === "production"` and `exposeOpenApiSpec` is false), and pre-split guard/route path segments in `findUncoveredRoutes` to reduce cold-isolate `createServer()` CPU and heap overhead without altering route-coverage enforcement or request behavior.

## 0.89.0

## 0.88.0

### Minor Changes

- [#209](https://github.com/asyncdotengineering/porulle/pull/209) [`c3474ab`](https://github.com/asyncdotengineering/porulle/commit/c3474abd434a64c2281def0ee893d7ffb17240be) Thanks [@octalpixel](https://github.com/octalpixel)! - A grant records the app that issued it, and refusals are compared with the grant that was refused.

  - `ShopifyCredentials.clientId` is written by every grant and kept on renewal.
  - `ChannelConnector.acceptsAppWebhook` lets a connector say whether a verified delivery's signer is the store's own app; `decodeWebhookNeedsCredentials` lets a delivery decode after the credentials are gone (an uninstall, the redaction that follows it).
  - A compliance delivery whose signed shop differs from its header is refused.
  - A refused renewal marks a store `error` only while it still holds the refused credentials.
  - `onAppWebhookUnclaimed`, `storeApp`; unexpected errors return a stable sentence without query parameters.

- [#210](https://github.com/asyncdotengineering/porulle/pull/210) [`9ebe3dd`](https://github.com/asyncdotengineering/porulle/commit/9ebe3dd9037627209cfd6b5fa2c6584e962885c1) Thanks [@octalpixel](https://github.com/octalpixel)! - Webhook deliveries are minimized before they are queued, erasure matches exactly, and a bag's unavailable stores are named.

  - `ChannelConnector.minimizeWebhookPayload` keeps only what decoding reads; Shopify implements it.
  - Compliance requests match the orders Shopify names (and their email), else the email; never the union. Deferred redactions are kept per store.
  - `refreshLineStock` answers `unavailableStores`, reports unmapped lines, drops a late answer and writes several levels with `setAbsoluteMany`.
  - `channel/apply-webhook` parses its input.

## 0.87.0

### Minor Changes

- [#203](https://github.com/asyncdotengineering/porulle/pull/203) [`273273e`](https://github.com/asyncdotengineering/porulle/commit/273273e172a485ac94428e240b71d3ffe49fed72) Thanks [@octalpixel](https://github.com/octalpixel)! - Price, stock and hydrate many products in a constant number of queries.

  - `PricingService.resolveMany({ items, currency, quantity, customerGroupIds?, timestamp?, entities? }, actor, ctx?)` prices every (entity, variant) pair with one prices read and one modifiers read, plus one entity read (none when `entities` is passed). Currency, quantity window, validity window and customer group are filtered in SQL. Each pair carries its own `Result`, so one unpriced item never fails the batch. `resolve` is now a one-item call to it; the pricing rules are unchanged.
  - `InventoryService.getAvailableMany(items, actor?, ctx?)` returns available quantity for many (entity, variant) pairs in one query, keyed `${entityId}:${variantId ?? ""}`. `getAvailable` is now a one-item call to it.
  - `CatalogService.getManyForInternalUse(ids, organizationId, options?, ctx?)` hydrates many entities with one read per included relation: variants come with their option value ids and option types with their values in a single join each. `getByIdForInternalUse` is now a one-item call to it.
  - New indexes on `variants(entity_id)`, `option_types(entity_id)` and `option_values(option_type_id)`. Generate and apply a migration in your app.

- [#203](https://github.com/asyncdotengineering/porulle/pull/203) [`f8d082e`](https://github.com/asyncdotengineering/porulle/commit/f8d082e7d0e1c14ec84739822dc9b34474b5ddec) Thanks [@octalpixel](https://github.com/octalpixel)! - Every write that changes a product's prices, variants, options or SKU now announces itself in the writer's transaction.

  - Pricing hooks run in the writer's transaction for a hook marked `inTransaction`. `setBasePrice`, `createModifier` and `updateModifier` used to run every hook after commit with `tx: null`, so a derived copy of a price could be read stale after the new row was stored.
  - `pricing.afterDelete` (new) runs after `deleteModifier` with the deleted modifier, in the caller's transaction for a hook marked `inTransaction`. It is audited (`price` / `deleted`) and delivered to webhooks subscribed to `pricing.delete`. A deleted modifier announced nothing before.
  - `catalog.afterUpdate` now fires (once per call, in the caller's transaction) from `createOptionType`, `createOptionValue`, `createVariant`, `generateVariants`, `quickCreateVariant` and `bulkCreateVariants` when they write, and from `restoreEntityRevision`, which rewrites the slug and metadata.
  - The channel connector calls `notifyEntityChanged` after it relabels or reorders option types and values, rewrites a variant's option values (inside that write's transaction) and applies an upstream SKU or barcode (inside that write's transaction).

- [#203](https://github.com/asyncdotengineering/porulle/pull/203) [`7c3d376`](https://github.com/asyncdotengineering/porulle/commit/7c3d376d60597c72339fc746c91062169ae8e712) Thanks [@octalpixel](https://github.com/octalpixel)! - A caller can store what a product's price is chosen from and price it later, and learns every write that changes available stock.

  - `inventory.afterAvailabilityChange` runs after `reserve`, `release` and `deductForFulfillment`, in the caller's transaction for a hook marked `inTransaction`, with `{ organizationId, entityId, variantId, operation }`. Those writes change available quantity and announced nothing.
  - `resolvePriceAt` (exported) prices one pair from candidate rows: it keeps the rows in their quantity bounds, valid at the moment and for the customer groups, then applies the selection rules. `resolveMany` prices through it.
  - `pricing.priceCandidates` reads every price and modifier that can ever apply to some products in a currency, windows and bounds unfiltered. `ResolvableModifier` now carries its customer group, quantity bounds and validity window.
  - The batched variant read (`includeVariants`) returns each variant once with its option value ids aggregated in SQL, instead of one row per option value.

## 0.86.0

## 0.85.0

### Minor Changes

- [#200](https://github.com/asyncdotengineering/porulle/pull/200) [`cc84aed`](https://github.com/asyncdotengineering/porulle/commit/cc84aed32233bfd41f0e608801b7be50187a89d4) Thanks [@octalpixel](https://github.com/octalpixel)! - An API key acts only as what the server knows it is. Its organization is the key's `referenceId` (organization-referenced
  scopes) and its user is the `referenceId` (user-referenced scopes). Key metadata is client-writable, so `organizationId` and
  `operatorId` in it are claims: one is accepted only when the `member` table says that user belongs to that organization, and a
  key whose claim does not hold is refused `401`. Before this, any organization owner could write another user's id into a key's
  metadata and read that person's profile, orders and addresses through `/api/me`.

  - The customer portal (`/api/me/*`) refuses every API key (`403`), including one that names a person.
  - A customer profile copies the auth user's email only once it is verified.
  - `catalog.listProposedCustomFields(params, actor)` is the service method behind `GET /api/admin/custom-field-proposals`, with a
    `sourceStoreIds` filter (an empty list matches nothing), so a plugin can confine the list the way it confines `catalog.list`.
  - Breaking for `@porulle/plugin-pos`: PIN login no longer creates a user row for the operator and refuses an operator who is not
    a member of the store organization. Give each cashier a membership (any role; the shift key carries its own permissions).

## 0.84.2

### Patch Changes

- [#199](https://github.com/asyncdotengineering/porulle/pull/199) [`8c2872a`](https://github.com/asyncdotengineering/porulle/commit/8c2872af3dcbba391cfc659534212a587aefec73) Thanks [@octalpixel](https://github.com/octalpixel)! - `describeError` no longer copies message text into `frames`. It took every stack line starting `at `, and a stack's header is
  `name: message`, which can span lines (a provider's response body) and contain such a line, so a body could reach a log as a
  "frame". The whole header is now cut off before frames are read, and a stack that does not begin with its header (a rewritten
  message, another engine's format) gives no frames rather than a guess.

## 0.84.1

### Patch Changes

- [#198](https://github.com/asyncdotengineering/porulle/pull/198) [`b204f7e`](https://github.com/asyncdotengineering/porulle/commit/b204f7ece8a6105df2d779ef0f043e1547b7a2d3) Thanks [@octalpixel](https://github.com/octalpixel)! - Logs never carry a caught error's message, the error object or its stack text. Every core log of a failed call (the kernel's
  service timing, hook and compensation executors, the job runner and reaper, the REST checkout/catalog/search routes, the auth
  middleware, shutdown and stale-order cleanup) now logs `describeError(error)`: name, code (SQLSTATE, errno, provider code), HTTP
  status and the `at …` call frames, for the error and each cause. Before, a failed order insert logged the whole `DrizzleQueryError`,
  whose `params` hold the customer's name, phone and address.

## 0.84.0

### Minor Changes

- [#197](https://github.com/asyncdotengineering/porulle/pull/197) [`80b8c1a`](https://github.com/asyncdotengineering/porulle/commit/80b8c1a80385119a3dd3c41203bc0ab4faba21bc) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: a cart holds one line per variant, enforced by the database, and adding to it is one atomic statement. `CartItemMatcher` and `defaultCartItemMatcher` are removed from the public API (nothing in this repo or its consumers passed a matcher; `CartServiceDeps.cartItemMatcher` was never wired from the kernel), and `CartRepository.createLineItem` / `findLineItemByEntity` are replaced by `CartRepository.addToLine`.

  - `cart_line_items` gains the unique constraint `cart_line_items_cart_entity_variant_unique` on `(cart_id, entity_id, variant_id)` with `NULLS NOT DISTINCT` (Postgres 15+), so a product without variants also has one line.
  - `CartService.addItem` is an upsert: `INSERT … ON CONFLICT (cart_id, entity_id, variant_id) DO UPDATE SET quantity = cart_line_items.quantity + excluded.quantity`. It used to read the lines, then write `existing + n` (absolute) or insert: two concurrent adds of one variant made two lines, and an add that read before another writer (a payment settling the line) wrote a stale quantity back. An existing line keeps its price snapshot, currency and metadata; the price is resolved for every add (the insert needs it).
  - `CartService.merge` moves lines onto the target's line for the same variant instead of inserting a second one.

  Migration for an existing database: merge duplicate `(cart_id, entity_id, variant_id)` lines into one (sum the quantities, keep the earliest row) before adding the constraint, or the constraint cannot be created. minimal-draft-suite ships this as `apps/merchant-center-api/drizzle/apply-cart-line-unique.sql`.

## 0.83.0

### Minor Changes

- [#196](https://github.com/asyncdotengineering/porulle/pull/196) [`ee99129`](https://github.com/asyncdotengineering/porulle/commit/ee99129d60d33e9832977d0818f3d0d2621541af) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: Add `auth.extraAuthSchema`, `auth.jwt`, and `auth.suppressedAuthPaths` so consumer Better Auth plugins (for example `@better-auth/mcp`) can merge plugin-owned Drizzle tables, forward jwt() options, and suppress extra auth paths without patching core. OAuth provider tables are no longer duplicated in core's auth-schema — generate them with `@better-auth/cli` in the consumer app. Bump better-auth to 1.7.18 and drop `account.issuer` (removed upstream).

## 0.82.1

## 0.82.0

### Minor Changes

- [#194](https://github.com/asyncdotengineering/porulle/pull/194) [`d10b4b4`](https://github.com/asyncdotengineering/porulle/commit/d10b4b4884695012247708295cac73852a17c211) Thanks [@octalpixel](https://github.com/octalpixel)! - Order and channel state machines hold their invariants under retries and concurrency.

  - A partly refunded order can be fulfilled. `orders.changeStatus` refuses `fulfilled` only when every line is fully refunded.
  - `approveReturn` claims a held return before paying, so two approvals pay once and a decline cannot land on a return being paid. A retry finds the refund by its reason, so a crash after the claim still pays the shopper.
  - `channel/push-order` retries a transient failure, up to five attempts with exponential backoff. `exportOrder` still returns the failure as a value.

## 0.81.0

### Minor Changes

- [`fc4b42c`](https://github.com/asyncdotengineering/porulle/commit/fc4b42c84be1970064962f186cb6a13546b01295) Thanks [@octalpixel](https://github.com/octalpixel)! - Load heavy module-scope work on first use instead of at import. `createServer` and `createCommerce` now import their implementation (kernel, REST routes and their zod schemas, Hono, better-auth setup) when first called, and `@porulle/core` declares `"sideEffects": false` so a bundler drops what a consumer never uses. A Cloudflare Worker that bundles core no longer pays that module-init CPU at upload time (Cloudflare refuses an upload whose startup exceeds 1 s). Public API and behaviour are unchanged; the two factories were already async.

## 0.80.0

### Minor Changes

- [#192](https://github.com/asyncdotengineering/porulle/pull/192) [`96c8cfa`](https://github.com/asyncdotengineering/porulle/commit/96c8cfa88f62f394601b6a7c410b288dc54d707c) Thanks [@octalpixel](https://github.com/octalpixel)! - `POST /api/carts/:id/items` accepts optional `metadata` on the line: a flat map of at most 16 keys (key up to 64 characters; value a string up to 256 characters, a number, a boolean or null). A storefront records why the piece was added — the search that showed it, whether it is a gift — and the line carries it on. The core checkout (`/api/checkout`) now copies each cart line's metadata onto its order line; it used to build the order lines without it. Lines still merge on entity and variant (`defaultCartItemMatcher`): adding a piece already in the cart raises the quantity and keeps the first add's metadata.

## 0.79.1

## 0.79.0

## 0.78.0

## 0.77.1

## 0.77.0

### Minor Changes

- [#187](https://github.com/asyncdotengineering/porulle/pull/187) [`8997db5`](https://github.com/asyncdotengineering/porulle/commit/8997db50ccc1114c8ca92cd2ba900d15240fa401) Thanks [@octalpixel](https://github.com/octalpixel)! - A refund is priced from what was actually paid back, in its parts.

  - `orders.refundLines` takes `shippingAmount` (delivery paid back, at most the delivery not yet refunded) and `adjustmentAmount` (money with no line behind it), alongside or instead of lines; the total is bounded by what is left of the order. `order_refunds` records both, so delivery and goodwill are never refunded twice. **Schema:** `order_refunds` gains `shipping_amount` and `adjustment_amount` (integer, not null, default 0); `channel_refund_requests` gains both, and `channel_returns` gains `shipping_amount`.
  - `refund.created` carries `shippingAmount`. The connector prices a store refund as its lines (never above what the shopper paid for them, now including each line's share of an order discount), plus delivery, plus goodwill only when the refund names no lines; a refund worth 0 creates nothing. It approves on its own only an exact match of whole lines and delivery.
  - Shopify: `amount` is the sum of the refund's successful transactions and `shippingAmount` comes from `refund_shipping_lines`, so a partial refund is paid as partial. WooCommerce: `shippingAmount` from the refund's shipping lines, and `recordRefund` books delivery on the order's shipping line.
  - A platform-held return can be approved with `{ refundShipping: true }`; `listReturns` answers the order number, the items by title, and the delivery still refundable. `listRefundRequests` answers the order number.
  - An order slice pushed to a store carries each line's discount, so the store's own refund of a line matches what the shopper paid.

## 0.76.0

### Minor Changes

- [#186](https://github.com/asyncdotengineering/porulle/pull/186) [`aeef73d`](https://github.com/asyncdotengineering/porulle/commit/aeef73daa24094b36153a71728cdff6b6a6b7312) Thanks [@octalpixel](https://github.com/octalpixel)! - Returns for stores with none of their own. A connector may implement `recordRefund` (book at the store a refund the marketplace already paid, moving no money there). For a store whose connector has `recordRefund` and no `requestReturn`, a shopper's return is held on the platform (`remote_return_id` prefixed `platform:`), listed at `GET /channels/returns`, and approved or declined by its merchant (`POST /channels/returns/{id}/approve|decline`, `channels:connect`, confined to the merchant's stores). Approving pays the shopper back for the returned lines, books the refund at the store with the stock put back, and keeps it as an executed refund request under the store's own refund id, so the store's webhook for it pays nobody twice. WooCommerce implements `recordRefund`.

## 0.75.0

### Minor Changes

- [#185](https://github.com/asyncdotengineering/porulle/pull/185) [`8716ab8`](https://github.com/asyncdotengineering/porulle/commit/8716ab81c62c14186808e6abc3bd319bf64df0d4) Thanks [@octalpixel](https://github.com/octalpixel)! - A store refund for part of a line pays back exactly that part. `refund.created` carries the store's refunded `amount` when the store says it; the connector records the lesser of that and the platform's own price for the lines, keeps the refunded lines on the request (`channel_refund_requests.lines`), auto-approves only a whole-line refund, and `orders.refundLines` takes an `amount` to pay back less than the lines' value. WooCommerce reports its refund amount.

## 0.74.5

## 0.74.4

## 0.74.3

## 0.74.2

### Patch Changes

- [#181](https://github.com/asyncdotengineering/porulle/pull/181) [`162c4ad`](https://github.com/asyncdotengineering/porulle/commit/162c4ad92de86515f838fa9ff51b8c7cc275c3be) Thanks [@octalpixel](https://github.com/octalpixel)! - Fixes found by driving a WooCommerce store end to end.

  - **core:** the CSRF guard no longer refuses a request that carries no cookie (outside `/api/auth/*`). A forged request needs an ambient credential to ride; a store webhook has none, and WooCommerce's subscription ping (a cookieless, Origin-less form POST) was refused 403 — so WooCommerce never created a subscription and no store could connect. Login CSRF on the auth routes is still refused.
  - **plugin:** "retry export" ran nothing: it moved the export to `exported` and never called the store. It now queues the push again (the connector finds an order it already created before creating one). Stock for a product whose only variant shares its id (a WooCommerce simple product) lands on the variant, in webhook updates and in reconcile's levelling, as it already did in the paged sync. A store marked `error` by a refused credential now carries the reason the merchant reads.
  - **adapter-woocommerce:** a firewall page while creating an order is retriable, never a definitive refusal that would cancel the shopper's order; an http store address is refused with "must be https" in every mode.

## 0.74.1

### Patch Changes

- [#180](https://github.com/asyncdotengineering/porulle/pull/180) [`b00ab8d`](https://github.com/asyncdotengineering/porulle/commit/b00ab8d6b7fef07fe69b3a46b5723a3f9dd950d0) Thanks [@octalpixel](https://github.com/octalpixel)! - A store is probed at OAuth start, and refused there with the connector's reason. `ChannelConnector.probeStore` (optional) checks what the merchant typed before they are sent anywhere; the WooCommerce adapter answers "must be https", "not a public website", "a firewall is blocking us", "turn on pretty permalinks" or "not WooCommerce" instead of sending the merchant to a broken page on their own site. The WooCommerce adapter takes an http callback only for a store on this machine (`allowPrivateHosts`), as WooCommerce itself refuses one.

## 0.74.0

### Minor Changes

- [#179](https://github.com/asyncdotengineering/porulle/pull/179) [`5234288`](https://github.com/asyncdotengineering/porulle/commit/52342881291d7998c5f23b8c43d0e521836bc3b3) Thanks [@octalpixel](https://github.com/octalpixel)! - Real WooCommerce stores, and store webhooks decoded by their connector.

  - **Core channels contract.** A connector now decodes its own deliveries into provider-neutral `ChannelEvent`s (`decodeWebhook`), declares the topics it subscribes a store to (`webhookTopics`), can remove its subscriptions (`unregisterWebhooks`), check and repair them (`webhookHealth`), and answer an order's current state as events (`orderEvents`). `verifyWebhook` may answer `Ok(null)` for a delivery to acknowledge without acting on (a subscription ping). `completeAuth` receives the `state` it was started with. New code `CHANNEL_TOTAL_MISMATCH`; store status `connecting`.
  - **Channel plugin.** `handleWebhook` acts on `ChannelEvent`s only — no Shopify topic or payload field reaches it — and reports a delivery its connector does not map as `processed: false`. The per-store webhook route answers 200 for anything verified and applies it as a `channel/apply-webhook` job, deduplicated per store. A WooCommerce key callback is saved and answered at once and finished by `channel/complete-connect`; the browser's return lands on the store, and a merchant's "deny" on a message saying so. Disconnect removes the store's subscriptions. New: `POST /stores/{id}/health` (on a merchant's visit, at most every 10 minutes), `refreshStaleRemoteOrders` + `channel/refresh-order` for read points, store columns `status_reason`, `health`, `last_event_at`, export column `remote_checked_at`. A product change read fresh now reports skipped and conflicting fields in the store's reconcile report (it reported only warnings). The payload-converge webhook path, which no real connector reached, is removed.
  - **Shopify adapter.** Decodes its own webhooks (`decodeWebhook`); a stock delivery's inventory item is resolved to its variant and summed stock by `inventoryItem { variant }`.
  - **WooCommerce adapter, rewritten against WooCommerce 11.1.2.** https-only store URLs (sub-directory installs kept, private hosts refused), Basic-header auth with query-string fallback learned once and persisted, firewall pages and revoked keys classified, every answer parsed. Imports simple products as one priced variant with sale/compare-at prices, permalinks and variation images; skips grouped and external products; reads stock per variation including untracked products. Orders go in at exactly the shopper's total (zero-rate lines, discount allocated, delivery as a shipping line), are found by our meta key before any create (no duplicates on retry), are refused when the store lacks the stock, and are cancelled again if the store oversold or totalled them differently. Store cancels, fulfilments with tracking (native fulfilments, Shipment Tracking, meta, or status only) and refunds decode to events; a cancel at the store restocks.

## 0.73.3

## 0.73.2

## 0.73.1

## 0.73.0

### Minor Changes

- [#175](https://github.com/asyncdotengineering/porulle/pull/175) [`740dd11`](https://github.com/asyncdotengineering/porulle/commit/740dd11e8552eb346380a6fe4b5f008ebfa6e891) Thanks [@octalpixel](https://github.com/octalpixel)! - Returns. Connectors gain an optional `requestReturn` (Shopify: the order's fulfilment lines are matched by variant and `returnRequest` asks the store to take them back, with the shopper's reason as the customer note). The channel connector's `requestReturn(orgId, orderId, { lines, reason, note })` names each line by the store's own variant id, refuses a line the store has no record of before asking anything, and records the return in `channel_returns`; `returns/approve|decline|close|cancel|reopen` move it. The refund arrives on `refunds/create` as before.

## 0.72.0

### Minor Changes

- [`df5b5f7`](https://github.com/asyncdotengineering/porulle/commit/df5b5f78a831a0622c5acf955bd794ce07ceb280) Thanks [@octalpixel](https://github.com/octalpixel)! - Send a discounted order's discount to the store. `ChannelOrderSlice.discount` carries the code the shopper used (`DISCOUNT` when none was typed) and the amount, when the slice is the whole order, and the slice total has it taken off. Shopify receives it as `discountCode.itemFixedDiscountCode`, so the store's total equals what the shopper paid.

## 0.71.0

### Minor Changes

- [#173](https://github.com/asyncdotengineering/porulle/pull/173) [`7b19139`](https://github.com/asyncdotengineering/porulle/commit/7b191394ea3a81759e29311c644b0293df0b3d2d) Thanks [@octalpixel](https://github.com/octalpixel)! - A store refusing an order for stock now cancels the platform order. Connectors answer `CHANNEL_OUT_OF_STOCK` for that refusal (Shopify: `orderCreate`'s `INVENTORY_CLAIM_FAILED`); the channel connector fails the export for good and cancels the order, so the host's cancel path refunds the shopper. Any other refusal still waits for an operator.

## 0.70.2

## 0.70.1

## 0.70.0

## 0.69.0

### Minor Changes

- [#169](https://github.com/asyncdotengineering/porulle/pull/169) [`6d42ee6`](https://github.com/asyncdotengineering/porulle/commit/6d42ee6bb797f034839f9f63f45664573b4a155d) Thanks [@octalpixel](https://github.com/octalpixel)! - Cancel channel orders in both directions. Connectors gain an optional `cancelOrder` (Shopify: `orderCancel`, restocking, refunding nothing at the store, notifying no one), and a store refusal answers `CHANNEL_CANCEL_REFUSED`. The channel connector cancels at the store before the platform cancels, so a store that has shipped blocks the cancel; a store's `orders/cancelled` cancels the platform order without cancelling back; an order cancelled before its push ran is never pushed.

## 0.68.4

### Patch Changes

- [#168](https://github.com/asyncdotengineering/porulle/pull/168) [`51e3a25`](https://github.com/asyncdotengineering/porulle/commit/51e3a2585bd5a17d32c6b2638111fe85030b2c35) Thanks [@octalpixel](https://github.com/octalpixel)! - Send the order's delivery charge to the merchant's store. `ChannelOrderSlice` gains an optional `shipping`, filled when the slice is the whole order and the charge is above zero, and `grandTotal` now includes it. The Shopify adapter sends it as a `shippingLines` entry, so the order total matches the payment. Found on a real store: the shopper paid Rs 24,900 + Rs 350 delivery, and the merchant's order read Rs 24,900 with no shipping line. An order split across stores still carries no shipping, because one charge cannot be divided honestly.

## 0.68.3

### Patch Changes

- [#167](https://github.com/asyncdotengineering/porulle/pull/167) [`8e81888`](https://github.com/asyncdotengineering/porulle/commit/8e8188840dd4da549b8917919554bddb24fa9e75) Thanks [@octalpixel](https://github.com/octalpixel)! - Fulfilment no longer deducts stock imported from a connected store. That stock mirrors the store's available count, which the store lowers when it accepts the order and does not lower again when it ships; deducting on fulfilment took a second unit off the mirror for every sale (found on a real Shopify store: 7 in stock, one sold, the mirror read 5). Platform-owned stock still deducts, and the reservation is still released.

## 0.68.2

## 0.68.1

### Patch Changes

- [#165](https://github.com/asyncdotengineering/porulle/pull/165) [`73ea076`](https://github.com/asyncdotengineering/porulle/commit/73ea0768eec7d525f245eb44ce95d8a8b499fc50) Thanks [@octalpixel](https://github.com/octalpixel)! - Call `fetch` unbound on Cloudflare Workers. The Shopify adapter called its fetch as `target.fetchImpl(...)` and core's webhook delivery as `this.fetchImpl(...)`; workerd's global `fetch` throws "Illegal invocation" for any `this` but the global scope, so every Admin API call (store profile, import, orders) failed on a Worker while every Node test passed. The adapter now carries a workerd test that runs it with the runtime's own `fetch`.

## 0.68.0

### Minor Changes

- [#164](https://github.com/asyncdotengineering/porulle/pull/164) [`abb4c23`](https://github.com/asyncdotengineering/porulle/commit/abb4c23d151df9fe6f050ce91292b1829deeacc0) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: recover from a credential the provider retires early; refuse an owned shop before OAuth; level stock on a first reconcile.

  - `@porulle/core` exports `CHANNEL_CREDENTIALS_REJECTED`, and `liveCredentials(store, { force })` may be asked to refresh regardless of the stated expiry.
  - `@porulle/adapter-shopify` answers a 401/403 from the Admin API with `CHANNEL_CREDENTIALS_REJECTED` (was `SHOPIFY_UNAUTHORIZED`) and refreshes on `force`.
  - `@porulle/plugin-channel-connector` retries a call rejected that way ONCE on credentials refreshed by force; a second rejection is the answer, and a refused refresh marks the store for reconnection. `ConnectClaims` receives the canonical `storeDomain`, and OAuth start resolves claims AFTER normalising the shop and BEFORE redirecting — a provider such as Shopify retires a shop's other grants as soon as a new one is issued, so a refusal must happen before the merchant reaches the consent screen.
  - Fix: `reconcile` levelled stock against the mappings it read before converging, so a reconcile that imported products for the first time left them with no inventory level. It now levels against the mappings after convergence.
  - Fix: the editor convergence path (every reconcile) created and updated variants without their `metadata`, so a reconciled variant lost the provider facts the import fast path keeps — Shopify's inventory item id (what a stock webhook resolves its variant by) and the weight shipping prices by. Variant metadata now merges per key on every path; an unchanged variant writes nothing. An unchanged reconcile keeps its statement budget: mappings are re-read for stock levelling only when convergence wrote something.

## 0.67.0

## 0.66.0

### Minor Changes

- [#162](https://github.com/asyncdotengineering/porulle/pull/162) [`9f3af48`](https://github.com/asyncdotengineering/porulle/commit/9f3af484b356975ae32fcfe62043bf456a851e4a) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: connect real Shopify stores end to end.

  **`@porulle/adapter-shopify` is GraphQL-only, on Admin API 2026-10.** Shopify made REST legacy, deprecated its product and variant endpoints in 2024-04, and requires public apps to use GraphQL and expiring offline tokens. The connector now:

  - runs OAuth as the authorization code grant with `expiring=1`, refuses a grant missing a required scope, and refreshes the one-hour token through `liveCredentials` (rotating refresh token);
  - imports catalogue pages, re-reads products by id (`fetchCatalogItems`), reads inventory, the store profile, and creates paid orders (`orderCreate`, deduplicated on `sourceIdentifier`), all via GraphQL, with throttle-aware retries;
  - reports `storefrontUrl` from `onlineStoreUrl`, never a guessed URL;
  - takes `{ clientId, clientSecret, fetchImpl?, shopOrigin? }`. `appUrl`, `apiVersion`, `scopes` and `baseUrl` are gone; `shopOrigin(shop)` replaces `baseUrl` so a stand-in still sees the shop in the request.
  - `REQUIRED_SCOPES` is `read_products, write_products, read_inventory, write_orders`. `pushCatalog` (REST) and the push-catalog exports are removed; `registerWebhooks` is removed — Shopify subscriptions are app-level, declared in `shopify.app.toml`.

  **`@porulle/core` `ChannelConnector`:** new optional `normalizeStoreDomain`, `liveCredentials`, `fetchStoreProfile`, `fetchCatalogItems`; `verifyWebhook` is optional; `verifyAppWebhook` returns `{ id, topic, shopDomain, data }`; `ChannelCatalogItem.storefrontUrl`; `ChannelOrderSlice.customer.shippingAddress` is a typed `ChannelOrderAddress` (`line1`, `region`, `postalCode`, ISO `countryCode`, …) instead of a provider-spelled record.

  **`@porulle/plugin-channel-connector`:**

  - every connector is wrapped with live credentials (compare-and-swap persistence; a refused grant marks the store `error`); `resolveLiveCredentials` and `service.liveStore()` serve host-side Admin API calls;
  - new `channels:connect` permission for OAuth start and disconnect; OAuth state carries the starting user; the callback lands the browser on `postConnectRedirect?connected=<id>` or `?connect_error=<code>&connect_message=…`; single use is recorded in the database only;
  - `connectStore(orgId, input, actor)` refreshes an existing row for the same shop instead of adding a second, and runs `bindConnectedStore` in the same transaction and `afterStoreConnected` after commit;
  - per-store webhook registration uses an absolute address on the new `publicUrl` option (relative addresses were refused by providers);
  - `POST /api/channels/app-webhooks/{provider}` replaces `/compliance/{provider}`: verifies, deduplicates on the delivery id, and queues `channel/apply-webhook`. Product webhooks re-read the product and converge it (creating it if new), then call `onStoreCatalogChanged`; stock webhooks read the variant's summed stock; `orders/*` match their order by the payload's own id;
  - `confineStoreReads` is renamed `confineStores` and also confines get, disconnect and reconcile-status.

  **`@porulle/adapter-woocommerce`:** maps `ChannelOrderAddress` to WooCommerce's `shipping`/`billing` spelling (`address_1`, `postcode`, …).

  Migration: pass `clientId`/`clientSecret` (and `shopOrigin` for a stand-in) to `shopifyConnector`; rename `confineStoreReads` → `confineStores`; set `publicUrl`; grant merchants `channels:connect`; write order addresses as `ChannelOrderAddress`; point Shopify's app webhooks at `/api/channels/app-webhooks/shopify`.

## 0.65.1

### Patch Changes

- [#161](https://github.com/asyncdotengineering/porulle/pull/161) [`488db7b`](https://github.com/asyncdotengineering/porulle/commit/488db7b089af397be850589fe9a60617280a93ff) Thanks [@octalpixel](https://github.com/octalpixel)! - **Breaking: package exports are rebuilt so every loader resolves them.** In 0.65.0 most packages exported their root entry under `import` only, so `require()` failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`. drizzle-kit loads schema files through `require()`, so a schema importing a plugin failed while drizzle-kit still exited 0 and generated nothing. Every export entry is now `{ "@porulle/source": src, "types": dist .d.ts, "default": dist .js }`, and `./package.json` is exported.

  - `require()` and `import()` both load every entry. The packages are ESM. `require()` of ESM needs Node ≥ 20.19 or ≥ 22.12, so `engines.node` is now `>=20.19.0`.
  - Types come from the published `dist/*.d.ts`, not from `src/*.ts`.
  - The `bun` condition is gone. Bun loads `dist` like Node does. Inside this monorepo the source entry is the namespaced `@porulle/source` condition, enabled by `customConditions` in tsconfig.
  - The release now runs `scripts/check-package-exports.mjs` between build and publish. It resolves and loads every entry through `require()` and `import()`, and runs `publint --strict` and `attw`.

## 0.65.0

### Minor Changes

- [#160](https://github.com/asyncdotengineering/porulle/pull/160) [`97dbe39`](https://github.com/asyncdotengineering/porulle/commit/97dbe39674692ea9dbf66df7645b58d727ab3da7) Thanks [@octalpixel](https://github.com/octalpixel)! - **BREAKING.** Removes dead and pass-through surface found by a deletion-test audit, and fixes the bugs that duplication was hiding. Full removal → replacement tables: `docs/migration-0.64-to-0.65.md`.

  Fixes:

  - Webhooks now deliver for `customers.*`, `pricing.*`, `promotions.*`, `inventory.update`, `fulfillment.create` and `cart.addItem`; those modules enqueued into a no-op job queue. `catalog.delete` and `pricing.update` are now emitted at all (their hooks were registered but never fired), so their webhooks and audit entries appear too.
  - `auth.twoFactor.requiredForRoles` is enforced: a member of a listed role (including a composite role such as `"owner,admin"`) without 2FA gets `403 TWO_FACTOR_REQUIRED`, and booting with required roles while two-factor is disabled throws.
  - `adapter-tax-manual` subtracts `orderDiscount` from the taxable base.
  - `import-shopify` / `import-woocommerce` import the whole catalogue (not the first 250 / 100 products) and no longer multiply zero-decimal currencies by 100.
  - Email adapters' default templates escape caller data.
  - `formatAmount`, invoices and receipts honour zero-decimal currencies.
  - Marketplace sub-order errors answer 422 / 404 instead of 500; PGlite transactions queue instead of interleaving, and a call joins only the transaction whose body it runs in.
  - The built-in drizzle jobs engine rejects unknown task slugs at enqueue, like the other engines.

  Removed:

  - `@porulle/db` (use `pgTable` from `@porulle/core/drizzle`), `@porulle/sdk/react` and `createSDK`, the CLI's `migrate`, `generate migration` and `deploy`.
  - From `@porulle/core`: `defineModule` and the module types, `createRepository`, `QueryRegistry` / `executeQuery`, the `access*` combinators, `toHttpError`, the `LocalAPI` class, `canAccessCart`, `BUILTIN_JOB_TASK_SLUGS`, `getTableNames`, `reuseOrCreateTxContext`, `ServiceRegistry`, `CommerceModuleTypes`, `HookRegistry#emit` / `#setLogger` / `#prependInTransaction`, `webhooks.enqueueDelivery`, `analytics.getDashboard` / `.meta()`, `tax.requireConfigured()`, `config.database.options`, `createHookContext`'s `kernel` argument, and `createSystemActor`'s default organization.
  - From `@porulle/core/testing`: `createRepositoryTestHarness`, `createTestPluginContext`, `beforeHook`, `afterHook`.
  - Plugin options nothing read (18 across marketplace, appointments and POS), marketplace contract pricing (its routes and the `marketplace_contract_prices` table), and POS's `createPOSPaymentAdapter`.

  Added: `createTestActor`, `renderEmail`, `escapeHtml`, `currencyExponent`, `toMinorUnits`, `formatAmount`, `prepareEnqueue`, `createPGliteTransaction`, `normalizeExecuteShape`, `CommerceTwoFactorRequiredError`.

## 0.64.0

### Minor Changes

- [#159](https://github.com/asyncdotengineering/porulle/pull/159) [`dd9c0fb`](https://github.com/asyncdotengineering/porulle/commit/dd9c0fbfb3073307d81253bcf5177f7f2f372b80) Thanks [@octalpixel](https://github.com/octalpixel)! - `auth.ipAddressHeaders`: the request headers Better Auth's rate limiter reads the client IP from (`advanced.ipAddress.ipAddressHeaders`). Unset keeps Better Auth's default (`x-forwarded-for`, one value), so nothing changes for existing hosts.

  On Cloudflare Workers set `["cf-connecting-ip"]`. An internet request to a Worker carries no `x-forwarded-for`, so under the default every caller has no IP and shares one per-path bucket: one client flooding sign-in (3 per 10 s) throttles everyone's sign-in. Cloudflare sets `cf-connecting-ip` and refuses a client-set one. Over a service binding only the calling Worker can set it, so that Worker must forward a verified client IP or nothing.

## 0.63.0

## 0.62.0

### Minor Changes

- [#157](https://github.com/asyncdotengineering/porulle/pull/157) [`821ebd4`](https://github.com/asyncdotengineering/porulle/commit/821ebd490a87ee52b85bd8ac538f3c6993219782) Thanks [@octalpixel](https://github.com/octalpixel)! - `config.media.uploadPaths` names further routes (matched by exact path) that take photos and so get `media.maxUploadSize` instead of the global 1MB body limit, e.g. a shopper's photo evidence of a damaged item. `/api/media/upload` is always included; an unlisted route, or one merely sharing a prefix, still answers 413 above 1MB.

## 0.61.0

## 0.60.0

### Minor Changes

- [#155](https://github.com/asyncdotengineering/porulle/pull/155) [`a227273`](https://github.com/asyncdotengineering/porulle/commit/a2272739c3e7f73fa0b98c9dca970f6700632381) Thanks [@octalpixel](https://github.com/octalpixel)! - `catalog.importProducts` writes each item in its own transaction under the default `reject-failed-rows` policy (when no caller transaction is supplied), instead of as savepoints of one page-wide transaction. An item's rows no longer stay uncommitted until the page's last item commits, so another store's page naming the same product slug resolves it at once instead of waiting for the rest of the page. `reject-everything`, and a caller-supplied transaction, keep one page transaction. Items of one page share a request id on their revision rows.

## 0.59.0

### Minor Changes

- [#154](https://github.com/asyncdotengineering/porulle/pull/154) [`0ec04dc`](https://github.com/asyncdotengineering/porulle/commit/0ec04dc860d7afb9e2367425c7264de2e9c066a9) Thanks [@octalpixel](https://github.com/octalpixel)! - A credential the caller presents (`Authorization` or `x-api-key`) that fails verification is now refused with 401 and a `WWW-Authenticate` challenge instead of being served as an anonymous guest; a rate-limited API key answers 429. Absent credentials, and a stale session cookie on its own, stay anonymous. Clients that relied on an expired token silently falling back to a guest must drop the credential or re-authenticate.

  The channel connector normalises in-product duplicate SKUs at its item intake (`withDistinctVariantSkus`, exported): per item the variant with the smallest externalId (string order) keeps a repeated SKU and the others become `${sku}-${externalId}`. Converge, the sync hash and reconcile now read the same variants, so a suffixed product no longer records a `variants.sku` conflict on every reconcile.

## 0.58.0

### Minor Changes

- [#153](https://github.com/asyncdotengineering/porulle/pull/153) [`a8c90a0`](https://github.com/asyncdotengineering/porulle/commit/a8c90a0ae793c7471a03c54e2abe41f30b307a4d) Thanks [@octalpixel](https://github.com/octalpixel)! - A store's inventory sync takes one catalogue page per step and writes it set-based.

  - **Core:** new `inventory.setAbsoluteMany(rows, actor, ctx?, { reason })`. It keeps `setAbsolute`'s invariants (permission, default warehouse, org, no-op on unchanged, a clamp at 0, the `version` bump, one movement per change) in a constant number of statements per call: 10 per page in the connector's sync, for 10 levels or 100. It announces each page ONCE through the new `inventory.afterAdjustMany` hook, with the changed levels grouped by product. It does not fire `inventory.afterAdjust` per level.
    - Core's audit (new `AuditService.recordMany`, one insert) and outbound webhooks (still one `inventory.update` event per changed level) both handle the bulk hook.
    - **Breaking for subscribers:** a plugin or `config.inventory.hooks` that subscribes to `inventory.afterAdjust` must also subscribe to `inventory.afterAdjustMany`, or the kernel refuses to boot, naming the subscriber. Otherwise that subscriber would silently miss every bulk sync.
  - **Connector:** new optional `ChannelConnector.fetchInventoryPage(store, cursor)`. With it, `syncInventory` makes one page fetch, one mapping read and one `setAbsoluteMany` per step, and stores the next cursor on the store. The old path re-read the store's whole inventory and every map row on every 20-level step, and on a 27k-variant store it hit a Workflow ceiling after 1,340 levels.
  - **Shopify adapter:** implements `fetchInventoryPage`, one `products.json` page per call. `fetchInventory` walks it.
  - **Known limit:** connectors without `fetchInventoryPage` (WooCommerce, manual) keep the old path.

## 0.57.1

## 0.57.0

## 0.56.0

### Minor Changes

- [#150](https://github.com/asyncdotengineering/porulle/pull/150) [`e3b8102`](https://github.com/asyncdotengineering/porulle/commit/e3b8102d85b528546ff37aca4ef8de6f8c8ef03e) Thanks [@octalpixel](https://github.com/octalpixel)! - A converge now removes the tag, category and brand links the store dropped, and versions the entity when it does.

  - New table `channel_entity_links` (connector schema) records link provenance: the category, brand and tag links each store's converge created on an entity. **Consumers must create it before upgrading** (DDL in the PR).
  - On a converge of an existing product, links on record for this store that the item no longer lists are deleted, along with their provenance. Adds and removes share one transaction and ONE `catalog.afterUpdate` carrying the union of paths.
  - A link the merchant added is never removed: it has no provenance for the store. The same holds for a link that existed before the store listed it.
  - Products imported before this release claim, on their first converge, the links the store lists at that moment. A link the store had already dropped by then was never on record and stays.
  - New in core: `removeEntityLinks(db, orgId, rows)`, the sibling of `writeEntityLinks`. It is org-scoped in the statement and returns the deleted rows, which `linkFieldPaths` names.

## 0.55.0

### Minor Changes

- [#148](https://github.com/asyncdotengineering/porulle/pull/148) [`4c140bc`](https://github.com/asyncdotengineering/porulle/commit/4c140bcdd82e8e3cc3957f629941f878b2e3a6a4) Thanks [@octalpixel](https://github.com/octalpixel)! - A change to an entity's links (category, brand, tag, media) moves `sellable_entities.updated_at` and fires `catalog.afterUpdate`, so a re-categorised or re-branded product re-indexes.

  - `addToCategory` / `removeFromCategory` / `addToBrand` / `removeFromBrand` version the entity only when a link actually changed. Re-adding an existing link moves nothing. `catalog.afterUpdate` receives the bumped row with `changedFieldPaths` of `categories` or `brand`.
  - `media.attachToEntity` versions the entity with `media.<role>`, since the hero drives the image embedding.
  - New: `catalog.notifyEntityChanged(entityId, changedFieldPaths, actor, ctx)`, which moves `updated_at` and fires `catalog.afterUpdate` for a change to related rows.
  - New: `writeEntityLinks(db, orgId, rows)` and `linkFieldPaths(written)`, the one link writer for the bulk paths. `importProducts` and the channel converge (editor and fast path) both write through it. Org scope is enforced in the statement: a row that names another organization's entity, category, brand, tag or media asset writes nothing. It returns only the links that actually changed.
  - The channel converge writes each item's links, and its version bump, in ONE transaction. It fires ONE `catalog.afterUpdate` per item carrying every changed link path (for example `["categories","media.gallery","tags"]`). A role change names both roles. An entity created by that same converge is not versioned for its links. Measured on a cold import of 5 products: 5 `afterUpdate`s (their titles, as at 0.54.0) and 397 statements, against 732 at 0.54.0.
  - An unchanged converge still reports `converged: 0` and moves no entity's `updated_at`.
  - Option types and values are not versioned here; variants carry `variants.updated_at`.

## 0.54.0

### Minor Changes

- [#147](https://github.com/asyncdotengineering/porulle/pull/147) [`01484a9`](https://github.com/asyncdotengineering/porulle/commit/01484a92d8d8be6b99350198a7eda0a5c5a392fb) Thanks [@octalpixel](https://github.com/octalpixel)! - Editing an entity's content moves `sellable_entities.updated_at`, so consumers that version a product from it see the edit.

  - `catalog.setAttributes` (title, subtitle, description, SEO fields) used to write `sellable_attributes` and fire `catalog.afterUpdate` with the entity row unchanged. A changed title was therefore invisible to anything versioning on `updated_at`, such as a search projection. The attribute write and the entity's `updated_at` bump now commit together, in the caller's transaction when there is one, and `catalog.afterUpdate` receives the bumped row.
  - Re-setting identical values writes nothing, moves nothing and fires no hook.
  - Approving a custom field bumps `updated_at` the same way.
  - Not versioned by this release: category and brand links, media attachment, option types and values, tag links. Variants carry their own `variants.updated_at`.

## 0.53.1

### Patch Changes

- [#146](https://github.com/asyncdotengineering/porulle/pull/146) [`98b8547`](https://github.com/asyncdotengineering/porulle/commit/98b8547673c3cfded32562ec1a313958562d961e) Thanks [@octalpixel](https://github.com/octalpixel)! - The customer profile Porulle creates lazily now carries the shopper's email.

  `CustomerService.getByUserId` creates a profile on first access (the customer portal's profile route, checkout). Until now it wrote only the organization and user id, so almost every new shopper's profile had no email. Email is the key channel redaction uses, so such an account couldn't be erased once its orders had been exported.

  - A new profile copies the auth user's email.
  - An existing email-less profile is filled on its next access. A non-null email is never overwritten.
  - If another profile in the organization already holds that email (`customers` is unique on organization + email), the email is left unset rather than failing the profile read.

  Existing email-less profiles that aren't accessed again need a one-off backfill; the consumer ships its own script.

## 0.53.0

## 0.52.0

## 0.51.0

### Minor Changes

- [#142](https://github.com/asyncdotengineering/porulle/pull/142) [`579a00b`](https://github.com/asyncdotengineering/porulle/commit/579a00b46dc982aa6e0e5b3a5c9e4cce325e96e7) Thanks [@octalpixel](https://github.com/octalpixel)! - Variants get an `updated_at`, so a variant-only change leaves a trace a consumer can version from.

  **Schema change:** `variants.updated_at timestamptz NOT NULL DEFAULT now()`. Existing rows take the migration time.

  Before this, a change to only a variant (its option values) moved neither the entity row nor any timestamp. A consumer versioning a product from its timestamps saw an unchanged version and dropped the change as stale.

  `updated_at` is bumped on every write to a variant or its option values, in the same transaction as the write:
  - variant insert (default), and `updateVariant`
  - option-value create and delete (single variant or whole entity)
  - the channel converge's option-value rewrite on an existing variant

  A reconcile that changes nothing leaves it untouched.

## 0.50.3

### Patch Changes

- [#141](https://github.com/asyncdotengineering/porulle/pull/141) [`54f215c`](https://github.com/asyncdotengineering/porulle/commit/54f215c3b833131c4378b54b8ab26c1b330ebef5) Thanks [@octalpixel](https://github.com/octalpixel)! - `catalog.importProducts` resolves the shared vocabulary (tags, categories, brands) in its own short transaction before the page transaction opens, not inside it.

  A tag, category or brand the page created used to stay uncommitted until the whole page committed. Every other page naming it waited on that unique index for the entire page, whether it came from another store or from the same store's next page. On the sim a tag insert waited 36.6 s behind one 89 s page.

  Now another store's page sharing a new tag completes while the first page's transaction is still open (measured on real Postgres: 5–6 ms, against more than 5 s blocked before).

  Behaviour change: a page rejected under `errorPolicy: "reject-everything"` still rolls back every item, but the vocabulary it created can remain. Vocabulary is organization-wide and reusable.

## 0.50.2

## 0.50.1

## 0.50.0

### Minor Changes

- [#138](https://github.com/asyncdotengineering/porulle/pull/138) [`269e445`](https://github.com/asyncdotengineering/porulle/commit/269e445300d6afe05039fd9d0d56eda7067f8816) Thanks [@octalpixel](https://github.com/octalpixel)! - Stop a reconcile over an unchanged catalogue from rewriting it, and let two stores in one organization sell the same handle.

  - `inventory.setAbsolute` to the quantity already on hand is a no-op: no movement row and no `inventory.afterAdjust` (the permission is still checked). One sim reconcile had re-announced 1,243 unchanged levels.
  - `channel/reconcile` counts `converged` from what it actually wrote, not from a changed sync hash, so `driftAlert` no longer fires on an unchanged catalogue. Reconcile and inventory sync compare negative remote stock as the zero it is stored as, so oversold variants are not re-levelled on every run.
  - Product slugs stay unique per organization (the storefront resolves `/:idOrSlug` org-wide). A handle another store already holds becomes `<handle>-<store domain label>`, falling back to `<handle>-<label>-<store id prefix>`. Once a slug is assigned it is kept on every later converge, so shared links don't break.
  - A duplicate SKU inside one store now fails only that item, with its error, instead of failing the page and causing a retry.
  - New: `channelCatalogItemSchema`, `channelCatalogVariantSchema`, `channelInventoryLevelSchema` (and the nested schemas) exported from `@porulle/core`. A compile-time check keeps them equal to the `ChannelCatalogItem` interfaces. Parse catalog items at a trust boundary (queue, R2, fixtures) with these rather than re-declaring a subset.

## 0.49.0

### Minor Changes

- [`bd48f59`](https://github.com/asyncdotengineering/porulle/commit/bd48f595b827e64920bb7243c2310f31d1f2b97c) Thanks [@octalpixel](https://github.com/octalpixel)! - Add the catalog import fast path: a page of new products lands in one transaction.

  `catalog.importProducts(page, { sourceStoreId, errorPolicy }, actor)` is the importer
  path the editor path never was. Measured on the PGlite query log, one 12-variant
  product cost 564 statements through `create` + `createVariant` + `setAttributes` +
  taxonomy links, because every call re-read the entity, recorded a revision and wrote
  one row per statement. The fast path reads the page's taken slugs and shared
  vocabulary once (creating what is missing with `ON CONFLICT DO NOTHING`, so two
  consumers landing pages that share a brand both succeed), writes each item multi-row
  inside its own savepoint, records one revision per item and fires one
  `catalog.afterImport` hook per page — which the audit module records as one row.
  Twenty such products cost 262 statements, 13.1 per item. `errorPolicy` is Saleor's:
  `reject-failed-rows` (the default) isolates a bad item behind its savepoint and
  reports it by ref and code; `reject-everything` rolls the page back. It creates and
  never updates; a caller that finds an item already present routes it through the
  editor path.

  The channel connector gains the page-shaped half: `fetchCatalogPage` returns one
  connector page and writes nothing; `convergeCatalogPage` sends never-mapped items
  down the fast path, skips mapped-and-unchanged items for free, and routes changed or
  orphaned items through the existing converge. Only each new item's hero image is
  fetched, streamed under `HERO_IMAGE_BYTE_CAP` (1 MiB — a larger one is reported, not
  stored, and the product still lands), and linked at entity level as `primary` plus to
  the variants it shows; `selectImportImages` returns that hero and the first photo of
  each other variant, which come back as `deferredMedia` for the host to land later.

  `@porulle/core/testing` now exports `createPGliteTestAdapter`, whose query log is the
  only statement counter that sees what core issues.

## 0.48.1

## 0.48.0

## 0.47.0

### Minor Changes

- [#135](https://github.com/asyncdotengineering/porulle/pull/135) [`71ace6a`](https://github.com/asyncdotengineering/porulle/commit/71ace6a67d7dcae1602f2bbf6d91c97435a06ec8) Thanks [@octalpixel](https://github.com/octalpixel)! - Warn when an after-hook takes longer than 100ms.

  The only instrument on hook duration was the 20 second timeout, and by the time that fires the cost is already spent. A hook does not have to reach 20 seconds to be a problem: an in-transaction hook holds a pooled Postgres transaction for its whole duration, and an after-commit hook extends the invocation that wrote, because the deferred drain is awaited rather than detached.

  `failures.ts` already records what that costs when nobody is watching — four connector suites took 578.23 s instead of 27.29 s and logged 51 `Hook "deliverWebhooks" timed out after 20000ms`, with exit 0 and 22 of 22 tests passing. The only thing that disagreed was the wall clock. A warning at the first slow call surfaces that instead of the fifty-first.

  The threshold matches Vendure's blocking-handler warning and the log names the same remedy: move non-trivial work to the job queue and let the hook enqueue it. The warning carries `hookName`, `elapsedMs`, `inTransaction` and `requestId`, and distinguishes the two costs — holding a connection against extending the invocation.

  Applies to all three execution paths: in-transaction, deferred after-commit, and the no-store fallback that reads take. Nothing else changes; a slow hook still succeeds.

## 0.46.0

### Minor Changes

- [#132](https://github.com/asyncdotengineering/porulle/pull/132) [`63d0562`](https://github.com/asyncdotengineering/porulle/commit/63d0562af8c12314509545a6c4379946b9629e6f) Thanks [@octalpixel](https://github.com/octalpixel)! - Fire `catalog.afterUpdate` when a custom-field proposal is approved.

  `CatalogService.reviewCustomField` wrote the approved row straight through the repository and ran no hooks, while `create`, `update` and `setAttributes` each resolve and run theirs. Approving a proposal therefore notified nothing: an approval REPLACES the live value, so anything downstream holding a derived copy of an entity's custom fields — a search projection, a feed, a cache — went on serving the value the approval had just displaced, with no event to tell it otherwise.

  `EntityService.notifyEntityUpdated(entityId, changedFieldPaths, actor, ctx)` is new and public. It fires `catalog.afterUpdate` for an entity whose related rows changed while the entity row did not, passing the same before/after pair `setAttributes` already passes for the same reason: every consumer of this hook keys on the entity, not on the row that moved. `changedFieldPaths` carries `customFields.<locale>.<fieldName>` so a handler can narrow.

  A rejection fires nothing. The live row is untouched and there is nothing for a consumer to re-read.

## 0.45.0

### Minor Changes

- [#131](https://github.com/asyncdotengineering/porulle/pull/131) [`1e3ea65`](https://github.com/asyncdotengineering/porulle/commit/1e3ea6566ed1cd5dac9388af5511835d42e7f466) Thanks [@octalpixel](https://github.com/octalpixel)! - Forward the Better Auth options core was dropping, and stop the next one from being dropped silently.

  `createAuth` built its `emailAndPassword` block from a fixed list of four keys, so 9 of Better Auth 1.7.1's 14 options never reached the library. A consumer could set `revokeSessionsOnPasswordReset: true`, typecheck clean, read it back as a security decision, and have nothing happen.

  Two additions to `AuthConfig`:

  - `password` — a curated block (`minLength`, `maxLength`, `disableSignUp`, `autoSignIn`, `revokeSessionsOnPasswordReset`, `resetTokenExpiresIn`, `onPasswordReset`), forwarded into `emailAndPassword`. Curated rather than pass-through because core owns that block: it injects `sendResetPassword` and `sendVerificationEmail` from `config.email`, which a wholesale override would lose.
  - `extend` — every other upstream option, typed `Omit<BetterAuthOptions, …>` over the keys core builds, and spread FIRST so a core-owned key can never be clobbered. Reaching for an owned key here is a compile error naming it, rather than a value that is accepted and ignored.

  **Behaviour change:** `revokeSessionsOnPasswordReset` now defaults to **true**, against Better Auth's own `false`. A password reset is the canonical "I think I am compromised" action and leaving other sessions live through it is the wrong default for a commerce platform. Opt out with `auth.password.revokeSessionsOnPasswordReset: false`.

  Unconfigured options are omitted rather than sent as `undefined`, so Better Auth's own defaults still apply.

## 0.44.0

### Minor Changes

- [#130](https://github.com/asyncdotengineering/porulle/pull/130) [`05b4efc`](https://github.com/asyncdotengineering/porulle/commit/05b4efc72374f5787d91c85321c90a3f43fbc436) Thanks [@octalpixel](https://github.com/octalpixel)! - Stop serving the two auth routes whose only currency is a raw session token

  `GET /api/auth/list-sessions` returned every one of the caller's live sessions
  through `parseSessionOutput`, which filters by the session output schema — and
  `token` carries no `returned: false`, so each row arrived with its **raw bearer
  token**. Its guard is `freshSessionMiddleware`, whose `freshAge` defaults to a
  day, so a session phished minutes ago was fresh enough to ask. One compromised
  session therefore yielded durable capture of all of them, and the capture
  survived the victim revoking the session they knew about. `parseAccountOutput`
  strips its tokens by name one function above; the session path never did.

  `POST /api/auth/revoke-session` takes `{ token }` as its only handle, so it was
  the consumer of what `list-sessions` leaked and has no legitimate caller once
  that path is gone.

  Both are now in Better Auth's own `disabledPaths` and answer **404**, listed
  with their reasons in the new `SUPPRESSED_AUTH_PATHS` (exported, alongside
  `SUPPRESSED_AUTH_PATH_LIST` and the `SuppressedAuthPath` type). `disabledPaths`
  is read inside the auth router's `onRequest`, before rate limiting and before
  any plugin hook, so unlike a middleware in front of `auth.handler` there is no
  mount point or consumer configuration that reaches the endpoint without passing
  it.

  **`POST /api/auth/revoke-sessions`, `POST /api/auth/revoke-other-sessions`,
  `GET /api/auth/get-session` and `POST /api/auth/sign-out` are unchanged.** They
  take no token that the caller does not already hold, and they remain the
  supported way to end a session — including one the caller must not be able to
  name. A consumer that needs per-session revocation exposes its own route taking
  an opaque session id and resolving it server-side under the caller's user id.

  The suite that holds this asserts the refusal, the absence of every live token
  from the response body, that the refused revoke deleted nothing, and — because
  a path list cannot say whether its entries name anything — that every suppressed
  path is one the built auth instance actually defines, so a library rename
  reddens the gate instead of leaving a live route behind a guard that matches
  nothing.

### Patch Changes

- [#130](https://github.com/asyncdotengineering/porulle/pull/130) [`adf43da`](https://github.com/asyncdotengineering/porulle/commit/adf43da78b7d48baf8a2074a65b759a1bee6df2f) Thanks [@octalpixel](https://github.com/octalpixel)! - Delete `activeOrganizationRole`, a session field nothing ever writes

  `createAuth` declares `user.additionalFields` and no `session.additionalFields`
  at all, and Better Auth's organization plugin contributes `activeOrganizationId`
  and `activeTeamId` — neither is a role. So the field was only ever a type: the
  `if (!role)` guard below it always held and `findMembershipRole` always ran.

  **Removed from the published type surface:** `Session["activeOrganizationRole"]`
  and the internal `enrichedSession`, which existed only to carry the field into
  `resolvePermissions`. `resolvePermissions` now takes the role directly and
  returns the same three outcomes for a falsy, known and unknown role.

  Deleting a guard that never holds cannot change behaviour, and the query-count
  suite says so rather than asserting it: a shopper still costs three statements
  (session, user, one membership miss) and an organization member still costs one
  indexed membership read. No assertion number moved.

- [#130](https://github.com/asyncdotengineering/porulle/pull/130) [`74a4a60`](https://github.com/asyncdotengineering/porulle/commit/74a4a6040cef90e420e780a3deb189857db7a15a) Thanks [@octalpixel](https://github.com/octalpixel)! - Say why the `resolveActor` query-count suite is load-bearing for a card it predates

  `1939c7c4` (delete `activeOrganizationRole`) asked for its own stubbed-adapter
  call count. It was deliberately not written, because
  `auth-resolve-actor-query-count` already proves the same property against a real
  adapter and a weaker duplicate justified only by a card naming it is the wrong
  thing to add.

  The cost of that choice is that these numbers now carry a contract nobody
  editing the file would know about: the shopper's `3` is what says the deletion
  did not change what runs, so relaxing it removes the only evidence that a
  shipped deletion was behaviour-preserving. The file now says so, and keeps the
  two measurements apart — SQL statements within one request (3) versus adapter
  calls across two (2) — because they were once read as contradicting each other.

## 0.43.0

## 0.42.0

### Minor Changes

- [#128](https://github.com/asyncdotengineering/porulle/pull/128) [`e9f1de6`](https://github.com/asyncdotengineering/porulle/commit/e9f1de6d18a35e706153c2e596799d35c00ffbc2) Thanks [@octalpixel](https://github.com/octalpixel)! - Confine fulfilment lookups and the tracking write to the caller's organization

  `updateTracking` read a fulfilment with no tenant predicate and wrote carrier,
  tracking number, status and the shipped/delivered timestamps through an update
  whose only predicate was the fulfilment id. The method took no actor, so there
  was nothing to confine it by. `createFulfillment`, on the same service and the
  same row, already asserted a permission and resolved an organization — you could
  not create a fulfilment outside your organization, but you could update any
  fulfilment's tracking from anywhere.

  `fulfillment_records` has no organization column; its non-null `orderId` is the
  only authoritative edge to `orders.organizationId`. So the predicate now binds
  the supplied id to the caller's organization through that foreign key, in the
  query, for the read and for the write. `findById` and `findByOrderId` join
  `orders`; `update` and `incrementDownloadCount` carry a correlated `EXISTS`
  inside the `UPDATE` itself rather than inheriting confinement from a preceding
  read.

  **Behaviour change for direct service callers.** `updateTracking` and
  `getByOrderId` now take an `actor` before `ctx`, and the fulfilment repository's
  `findById`, `findByOrderId`, `update`, `updateStatus`, `incrementDownloadCount`,
  `isDownloadAllowed`, `isAccessGrantActive`, `activateAccessGrant` and
  `deactivateAccessGrant` take an organization id as their first argument. A
  cross-tenant id now returns the same not-found as a missing one, so the refusal
  is not an existence oracle. Collection methods that remain unscoped are labelled
  rather than silently left.

## 0.41.0

### Minor Changes

- [#127](https://github.com/asyncdotengineering/porulle/pull/127) [`7f3dacc`](https://github.com/asyncdotengineering/porulle/commit/7f3daccf2c40ce2425ae34badff43086cec4df66) Thanks [@octalpixel](https://github.com/octalpixel)! - Close five defects found by auditing what core declares against what it does

  **`assertOwnership` refuses a credential-less caller 401 instead of 403.** It was the last guard in `auth/permissions.ts` not given `isUnauthenticatedActor`, and its no-actor branch threw a 403 whose own message read "Authentication required." An API-key actor still gets 403 — it presented a credential — and a blank-string identity still gets 403, both by construction of the predicate rather than by special-casing. Behaviour change for any caller reaching ownership checks without a session.

  **A list route's declared pagination shape now matches the one it serves.** `paginatedResponse` declared `meta: { page, limit, total? }` while `GET /api/orders` and `GET /api/catalog/entities` served `meta: { pagination: { page, limit, total, totalPages } }`. The OpenAPI document, and therefore every generated SDK type, described a `meta.total` the server never sent — a consumer reading it got `undefined` with no type error and no test failure, because every list handler sits under a `@ts-expect-error`. The schema moved to match the wire, not the reverse; `meta.pagination` was already the house shape in the customer schemas. The customer-portal orders route, whose two return paths disagreed with each other, now serves the nested shape on both.

  **`PriceResolutionContext` no longer accepts a `customerId` it discards.** The resolver's only customer-dimension matching reads `customerGroupIds`; nothing ever derived groups from the id, so a caller passing the obvious field got list price while believing otherwise. The field is removed rather than wired up because `customer_group_members` has no writer — `addToGroup`, `removeFromGroup` and `findGroupsByCustomerId` exist on the repository and are called by nothing — so resolving from it would have added a database round trip to a money path to answer a guaranteed miss. Callers now derive the parameter type from the service instead of restating it, so the removal cannot silently drift back. Group-scoped pricing through an explicit `customerGroupIds` is unchanged.

  **`sendOrderStatusEmail` is deleted.** It had never sent an email: it declared its own result shape while `changeStatus` passed the hydrated order, so `result.newStatus` was always `undefined` and the hook returned early on every call since it was written. It was unexported and its behaviour was empty, so nothing can regress. The `orders.afterStatusChange` seam and its other subscribers are untouched.

  **A store whose connector is unregistered no longer answers a silent success.** `executeCatalogPushJob` returned `Ok({ noop: true })` both for a registered connector that cannot push a catalog and for a provider not registered at all — a store pointing at nothing, which is what a removed or renamed connector leaves behind. The absent case now returns a named error in the same words the rest of the service uses. A registered-but-push-less connector stays a no-op, and a store with catalog writes deliberately disabled stays a no-op whether or not a connector is registered.

  Also: the headline checkout suite no longer passes on failure. `api-checkout.test.ts` asserted `expect([201, 422, 500]).toContain(response.status)` in four cases, so a created order, a validation failure and an internal error were all green in the suite covering the framework's most important route. Each case now asserts one status and the shape behind it.

## 0.40.1

### Patch Changes

- [#126](https://github.com/asyncdotengineering/porulle/pull/126) [`bc1ca17`](https://github.com/asyncdotengineering/porulle/commit/bc1ca17f168ef3c6bbad5eec2144cf4e5853b912) Thanks [@octalpixel](https://github.com/octalpixel)! - Give every 401 the `WWW-Authenticate` challenge RFC 9110 §15.5.2 requires

  A 401 that names no scheme is advice a generic HTTP client cannot act on. Core
  answered 401 from five places — `requirePerm` and `requireAnyPerm`, the plugin
  router's inline refusal, the customer portal's own, and a thrown
  `CommerceUnauthorizedError` shaped by `mapErrorToResponse` — and none of them
  carried a challenge.

  All five now unwind through one boundary wrapped around the auth middleware's
  body, which is where they already converged; `app.onError` applies the same
  helper for the one 401 that cannot reach it. The value is the constant
  `Bearer realm="api"` — never `Basic`, which would make a browser render a native
  credential prompt over a JSON API, and never a realm carrying the organization
  or vendor, which would disclose tenancy to an unauthenticated caller.

  A 403 deliberately carries no challenge: §15.5.4 does not ask for one, and
  offering it would tell a caller who is already authenticated to authenticate
  again. That absence is asserted, not assumed.

## 0.40.0

### Minor Changes

- [#125](https://github.com/asyncdotengineering/porulle/pull/125) [`c16c3fa`](https://github.com/asyncdotengineering/porulle/commit/c16c3fa44a4bb662a75dd28362faea9f8697eecf) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: the channel connector pushes an order to its merchant when payment lands, not when the order row is created

  **The default changed. If you use `@porulle/plugin-channel-connector` and your orders start in `pending_payment`, they are no longer pushed at creation** — they are pushed when they leave that state for anything but `cancelled`. This is a behaviour change, not only a new option: a consumer reading "added `pushOrderOn`" and nothing else would not learn that their push moved.

  Until now `buildHooks` registered an `orders.afterCreate` hook that enqueued `channel/push-order` the moment the order row existed, with no reference to payment. For any consumer with a payment step that pushed an unpaid order to a real merchant, who then picks, packs and ships it.

  `ChannelConnectorPluginOptions.pushOrderOn` selects the trigger:

  - `"payment"` (the new default) — an order created in `pending_payment` is not pushed; it is pushed on `orders.afterStatusChange` when it leaves `pending_payment` for anything but `cancelled`. An order created in `pending` is still pushed on creation, so a store with no payment step is unaffected.
  - `"create"` — the previous behaviour, for consumers who want it. Set this to keep today's timing.
  - `false` — no automatic push at all; enqueue `channel/push-order` yourself.

  The predicate is the _transition_ (`fromStatus === "pending_payment"`), not "the new status looks paid". Core commits a status with a compare-and-swap, so exactly one caller wins a given transition and the push fires exactly once by construction. Keying on the new status alone would re-push on every later move, because `exportOrder` short-circuits only on an already-`confirmed` export and pushes one still `exported` again.

  **`orders.afterStatusChange` hooks now receive the transition in `data`.** It was always `null`, because `runAfterHooks` was called with `null` as its original data while core had already built the `{ orderId, fromStatus, newStatus, reason? }` input for the _before_ hooks and then discarded it. A hook that needed to know which transition occurred could not find out; the order itself carries only the status it now has.

  `AfterHook` takes an optional second type parameter for this — `AfterHook<TResult, TData = TResult>` — so `data` and `result` may differ in shape where the committed entity is not the input. The default keeps every existing single-argument use identical, and `runAfterHooks` gained the matching parameter.

  **Known and deliberately unchanged:** core's own `sendOrderStatusEmail` reads `result.newStatus` and `result.previousStatus`, which the hydrated order does not carry, so it has never sent an email and still does not. Switching a dormant customer-facing email path on is a separate decision from moving the seam, and it is not made here.

  Also: `@porulle/adapter-shopify` now carries variant weight through `importCatalog`.

  Shopify's REST variant returns `grams`, plus `weight` with a `weight_unit`, on every variant. The adapter's internal response type declared none of them, so `importCatalog` discarded the weight and every imported product arrived weightless. Variants now map to `metadata.weightGrams`, the key `resolveWeightGrams` reads when it prices shipping.

  `grams` wins when present and positive; otherwise `weight` is converted from `g`, `kg`, `oz` or `lb`. An unrecognised `weight_unit` is refused rather than assumed to be grams — reading `"lbs"` as grams under-prices a parcel by a factor of 453. The key is **omitted** when no weight is known, never written as `0`, because `0` is indistinguishable from a genuinely weightless item. This half is additive: a consumer that ignores `variant.metadata` is unaffected.

## 0.39.0

## 0.38.0

### Minor Changes

- [#123](https://github.com/asyncdotengineering/porulle/pull/123) [`26b2da1`](https://github.com/asyncdotengineering/porulle/commit/26b2da16f4fe03a28566d91d6ca7aa4f46fea3c5) Thanks [@octalpixel](https://github.com/octalpixel)! - Import a product's images concurrently, within the Worker's connection budget, and stop loading the whole organization's media for every product.

  `applyMedia` downloaded and re-uploaded a product's images one at a time inside a loop that was itself serial — two external round trips per image, carrying the whole payload. Measured on a deployed Worker, an import cost ~9.24 s per product and the image phase was about three quarters of it, across 448 images in a 100-product catalog.

  The images of a product are independent of each other, so they now resolve with a bounded concurrency of three. The bound is not a preference: a Cloudflare Worker may hold at most six simultaneous outbound connections per invocation and one image costs two of them, so a fourth would queue behind the platform limit rather than go faster. Two images of the same product that resolve to the same asset share one upload — and, deliberately, not its tally, so `mediaImported` still counts one stored object once.

  The per-product `media_assets` lookup loaded every asset the organization owned, which is O(n²) in catalog size and grows exactly where the thousand- and five-thousand-product cases live. It is now one query narrowed to that product's own channel image identifiers, with matching expression indexes on `media_assets` for `(organization_id, metadata->>'channelImageUrlHash')` and `(organization_id, metadata->>'channelImageExternalId')`.

## 0.37.0

### Minor Changes

- [#122](https://github.com/asyncdotengineering/porulle/pull/122) [`f28bef1`](https://github.com/asyncdotengineering/porulle/commit/f28bef11a0ae73b1011aa29f7772d2c8fa6b05cd) Thanks [@octalpixel](https://github.com/octalpixel)! - A hook marked `inTransaction: true` is handed a context whose `db` IS the transaction.

  `inTransaction` bought ordering, not atomicity: the hook ran inline before the commit, but
  `context.db` was still the plugin db handle, and on a two-connection driver — Neon over HTTP, where
  every plain query is its own request — a write on that handle is not part of the transaction and
  survives its rollback. Measured on a deployed Worker: an aborted write left `entity_exists = 0` and
  `pending_for_aborted = 1`, a row that rolled back announcing itself in the outbox whose whole purpose
  is committing with the write it records.

  Plugins no longer have to remember `ctx.tx ?? ctx.db`. A marked hook that writes through the obvious
  `context.db` now lands inside the transaction. A marked hook fired for a write performed outside any
  transaction still receives the outside connection, because that is the only connection there is.
  Unmarked hooks are unchanged: after the commit, with `tx: null`, on the outside connection.

## 0.36.0

### Patch Changes

- [#119](https://github.com/asyncdotengineering/porulle/pull/119) [`1603287`](https://github.com/asyncdotengineering/porulle/commit/1603287a8a47a0ad4f5d14cc3a6e6b339cdee31d) Thanks [@octalpixel](https://github.com/octalpixel)! - Report after-hook failures to an optional observer, and fail a test that causes one.

  An after-hook must never fail the write it is announcing, so `runAfterHooks` collects failures into a `HookReport` and the after-COMMIT path cannot even do that — by the time a deferred hook runs, the service method has already returned its Result. The consequence measured on 2026-09-15: removing the after-commit boundary from the plugin db path made four channel-connector suites take 578 s instead of 27 s and log 51 `Hook "deliverWebhooks" timed out after 20000ms`, with exit 0 and every test passing.

  `runAfterHooks` now reports each failure to an observer as well as logging it. Production installs none and pays one undefined check; the vitest setup file wired in `vitest.shared.ts` installs one and turns an unallowed failure into a test failure, calling out timeouts specifically because a hook that times out is almost always deadlocked against the transaction it was fired from. A suite that fails a hook on purpose calls `allowHookFailure("<hookName>")`, exported from `@porulle/core/testing`, per test and per hook.

- [#118](https://github.com/asyncdotengineering/porulle/pull/118) [`9527725`](https://github.com/asyncdotengineering/porulle/commit/952772518cc07e2fedc8792847c3a9d22072f0e9) Thanks [@octalpixel](https://github.com/octalpixel)! - Export `isInsideTransaction` from `@porulle/core/testing`, so a suite can assert that the code under test is really inside an after-commit boundary instead of waiting for the deadlock that a missing one causes. A plugin reaches the database through the `ctx.db` handle rather than the adapter, and the boundary on that path exists only because `normalizeExecuteShape` wraps `transaction`; without it an after-hook runs inside the still-open transaction and blocks on its own connection. That failure is silent — `runAfterHooks` collects after-hook failures into a `HookReport` and never throws.

## 0.35.1

### Patch Changes

- [#117](https://github.com/asyncdotengineering/porulle/pull/117) [`93715ed`](https://github.com/asyncdotengineering/porulle/commit/93715ededae7c8fb35f1d2c81637136e8a887501) Thanks [@octalpixel](https://github.com/octalpixel)! - Let a plugin declare that a hook must run inside the writing transaction.

  0.35.0 made after-commit the default for every after-hook, which is right for
  anything with an external effect, and gave core's own outbox writers an opt-in
  through `appendInTransaction`. It gave plugins nothing. `PluginHookRegistration`
  was `{ key, handler }`, and `manifest.hooks()` is flattened into a bare
  `key -> handler[]` map before any registry exists, so a plugin had no channel to
  say otherwise and every plugin hook became after-commit.

  That silently moved a transactional outbox. A hook whose whole purpose is to
  write a row that commits or rolls back _with_ the write it records was left
  writing it after the commit instead — narrow, because the drain is awaited
  inside the same invocation, but a real weakening of an invariant the consumer
  depends on.

  `PluginHookRegistration` now takes `inTransaction?: boolean`. The manifest marks
  the handler function itself, which is the only channel that survives the
  flattening, and the kernel reads the mark back at boot and registers those
  through `appendInTransaction`.

  Set it only for an outbox writer. A webhook, a search-index write or an email
  must stay after-commit — none of them may announce a write that can still roll
  back, which is what 0.35.0 exists to prevent.

## 0.35.0

### Minor Changes

- [#116](https://github.com/asyncdotengineering/porulle/pull/116) [`217f9a6`](https://github.com/asyncdotengineering/porulle/commit/217f9a6f80630d66f50fa06a00322656bda9f61b) Thanks [@octalpixel](https://github.com/octalpixel)! - Run after-hooks after the transaction commits, not inside it.

  `runAfterHooks` fired while the writing transaction was still open. Measured by
  instrumenting the built `deliverWebhooks`: thirteen invocations, ten of them
  entering with `tx` non-null. So `catalog.afterCreate` reached
  `jobs.enqueue("webhooks/deliver", …)` **before the entity committed**, and a
  transaction that rolled back afterwards left the announcement behind.

  Whether that announcement survives depends on the adapter, which is worse than
  either answer on its own. On a single-connection test adapter the enqueue rides
  the same transaction and rolls back with the entity, so every suite looks
  correct. On an HTTP driver — Neon, and any driver where a query is its own
  request — the enqueue commits independently and outlives the rollback. The
  defect is therefore producible only on the deployed path, and no test on the
  single-connection adapter can fail on it however it is written.

  After-hooks now default to running **after commit**, with `tx` set to `null`
  because there is no transaction left to write through. Hooks that must be
  atomic with the write — the audit hooks, and any outbox writer — opt in with
  `appendInTransaction` / `prependInTransaction` and are unchanged.

  The drain lives in `createDatabaseConnection`, which is the one wrapper every
  transaction in core, the REST layer and every plugin is handed;
  `withTransaction` in `tx-context.ts` is bypassed by most callers, including
  plugins that call `db.transaction` directly. A transaction that throws discards
  its deferred hooks without running them, and nested transactions drain only at
  the outermost boundary, since an inner "commit" is not a commit.

  Collection uses `AsyncLocalStorage`, already used elsewhere in this package.

  Two consequences worth knowing before upgrading:

  - An after-commit hook resolves **after** the service method has returned, so
    its errors can no longer appear in that call's `HookReport.hookErrors`. They
    are logged instead. Awaiting the drain inside the call would put the hook back
    inside the transaction, which is the whole defect.
  - A hook that relied on reading `context.tx` now receives `null` unless it opts
    in to running in-transaction. Hooks that write through the outer `context.db`
    are unaffected.

  Also removes a large incidental cost: an after-hook blocked behind the very
  transaction that was waiting for it timed out after 20 s and was swallowed.
  `plugin-channel-connector`'s batched inventory sweep spent 460 s of a 469 s run
  in that timeout — and passed, so nothing reported it.

## 0.34.0

## 0.33.0

### Minor Changes

- [#114](https://github.com/asyncdotengineering/porulle/pull/114) [`bc4328b`](https://github.com/asyncdotengineering/porulle/commit/bc4328badd48a76be1c31df349e881a2a66359be) Thanks [@octalpixel](https://github.com/octalpixel)! - Carry an optional `dateOfBirth` on the user model.

  A storefront selling age-restricted goods needs to know how old the buyer is,
  and one selling anything else must not be made to collect it — so the field is
  optional, `input: true`, and stored as text in `YYYY-MM-DD` form. Text rather
  than a date column so the value a customer typed is the value read back: a
  timestamp would silently apply a timezone to a day that has none.

  Porulle does not decide what a valid date is or what age is old enough. An app
  does that in a `before` hook over `auth.extraAuthPlugins`, where the two
  thresholds it needs — refusing an account, and gating a feature within one —
  can be different numbers.

  The parity guard's maximal option set carries the field too, so removing the
  Drizzle column without removing the declaration fails `check:auth-schema`
  rather than failing at the first sign-up.

## 0.32.0

## 0.31.0

## 0.30.0

## 0.29.0

## 0.28.0

## 0.27.0

### Minor Changes

- [#108](https://github.com/asyncdotengineering/porulle/pull/108) [`687c7df`](https://github.com/asyncdotengineering/porulle/commit/687c7dfb546b023a9686b4af3ed446719b16b2fc) Thanks [@octalpixel](https://github.com/octalpixel)! - Scope a job's concurrency key to its task, so two tasks can share an entity id without sharing an exclusive slot.

  > **This is a breaking change shipping as a minor, deliberately.** `@porulle/*` is pre-1.0, and
  > semver reserves 0.x for exactly this: "Major version zero is for initial development. Anything
  > MAY change at any time. The public API SHOULD NOT be considered stable." The break is documented
  > below and every caller is migrated in the same cycle.

  **Breaking: a concurrency key no longer excludes across task slugs.** Two jobs of different tasks
  that carry the same `concurrencyKey` may now be claimed and run in the same cycle, and one task's
  in-flight job no longer blocks another task's job on that key.

  The two halves of this feature disagreed. `enqueue`'s `supersedes` has always deleted pending jobs
  matching `(organizationId, taskSlug, concurrencyKey)` — scoped by task, so one task could never
  supersede another's work. The claim path compared the key **alone**, in two places: the per-cycle
  exclusive slot (`oldestByKey`) and the set of keys already `processing`, the latter selected across
  every row in the table with no filter on task at all. So "concurrency key" meant per-task when
  superseding and global when claiming.

  What that cost, measured downstream on 2026-09-13: a catalog projection and a Shopify image push,
  different plugins, each keyed on the entity id it is about because that is the resource each one
  concerns. Four runnable jobs in a drain of ten returned `{ processed: 2, failed: 0 }` — the two
  pushes released back to `pending` at `attempts: 0`, never claimed, never failed, never retried.
  With one drain per tick they never ran at all, and the symptom surfaced in the Shopify feature,
  three layers from its cause, reading as a broken push. Nothing warned, because nothing was wrong
  with either task.

  _To migrate:_ if you relied on cross-task exclusion — deliberately giving two different tasks the
  same `concurrencyKey` so they could not run together — that no longer holds, and the two will now
  overlap. Serialize them explicitly instead: give the second task a `waitUntil` set by the first, or
  merge them into one task with one key. Same-task exclusion is unchanged: two jobs of one slug
  sharing a key still run one per cycle, oldest first, with the rest released back to `pending`.

## 0.26.0

### Minor Changes

- [#107](https://github.com/asyncdotengineering/porulle/pull/107) [`8fd3716`](https://github.com/asyncdotengineering/porulle/commit/8fd3716a5fb5974c4a2b55f2d9a6bfecd6855a4a) Thanks [@octalpixel](https://github.com/octalpixel)! - An unauthorized order read no longer reveals that the order exists.

  > **This is a breaking change shipping as a minor, deliberately.** `@porulle/*` is pre-1.0, and
  > semver reserves 0.x for exactly this: "Major version zero is for initial development. Anything
  > MAY change at any time. The public API SHOULD NOT be considered stable." Going to 1.0.0 would
  > declare the API stable, which is not yet true. The break is documented below and every caller in
  > this repository is migrated in the same cycle.

  **Breaking: `GET /api/orders/{idOrNumber}` answers `404 Order not found.` instead of
  `403 You do not have access to this resource.` when the caller may not read the order.**

  `OrderService.getById` looked the row up **before** authorizing it. A miss returned
  `CommerceNotFoundError`; a hit fell through to `authorizeOrderRead`, which refused with
  `CommerceForbiddenError`. Each refusal was correct on its own. Together they were an existence
  oracle — `403` meant "this order is real", `404` meant it is not.

  Entropy is what made that matter. A v4 uuid is not walked, but the same route also accepts an
  **order number**, and order numbers come out of a sequence: short, ordered, and guessable by
  construction. So an unauthenticated caller could enumerate order numbers against any store on this
  framework and read off how many orders it has taken and when — commercially sensitive for every
  adopter, and leaking before a single real order exists.

  The instinct was already in the codebase one level down. The guest-access branch of
  `authorizeOrderRead` refuses a stale cart secret with the _identical_ error as a wrong one, with a
  comment saying why: "fail with the identical error so a stale window is not an oracle telling the
  caller their secret is valid." It was right and simply did not reach far enough up — the row's
  existence had already leaked before that branch was consulted.

  Now an unauthorized read answers exactly as a missing one does. `getByNumber` delegates to
  `getById`, so both doors close at one line.

  **Who is affected.** Only callers that distinguish the two refusals. A caller that treats any
  non-2xx as "cannot show this order" needs no change. A caller that branches on `403` to prompt for
  sign-in should branch on `401` (no credential resolved) instead — `404` now means "not yours or not
  there", which is the only shape in which those two can share a door.

  **What did not change.** A caller who may legitimately see the order still reads it: the owner, a
  guest inside the cart-secret window, and any actor holding `orders:read` or `*:*`. Routes that
  assert their permission _before_ looking anything up — the note, timeline and refund sub-routes, via
  `requireOrderAccess` — were never oracles and are untouched. `getByIdempotencyKey` keeps its
  `CommerceConflictError`: its lookup is already partitioned by an actor-derived scope, so it never
  reached a row the caller could not have created.

  Pinned by `packages/core/test/order-read-refusal-is-not-an-oracle.test.ts`, which asserts the two
  responses against **each other** rather than against expected literals — pinning each separately is
  what let them drift apart, since both were individually correct and the defect lived only in the
  difference.

## 0.25.0

### Minor Changes

- [#106](https://github.com/asyncdotengineering/porulle/pull/106) [`45b8c18`](https://github.com/asyncdotengineering/porulle/commit/45b8c18fa6ab40664794c0e8c7cefb69d60ba69c) Thanks [@octalpixel](https://github.com/octalpixel)! - Address payment webhooks by provider, and let an order be created in a declared initial status.

  > **This is a breaking change shipping as a minor, deliberately.** `@porulle/*` is pre-1.0, and
  > semver reserves 0.x for exactly this: "Major version zero is for initial development. Anything
  > MAY change at any time. The public API SHOULD NOT be considered stable." Going to 1.0.0 would
  > declare the API stable, which is not yet true — further core seams are already planned. Every
  > break is documented below and every caller is migrated in the same cycle.

  **Breaking: `POST /api/payments/webhook` is now `POST /api/payments/webhook/:provider`.**

  The old route resolved `config.payments[0]` — whichever payment adapter happened to be registered
  first — verified the incoming body with it, and recorded the result in `processed_webhook_events`
  under the hardcoded literal `provider: "stripe"`. An application whose only adapter is not Stripe
  therefore had its notifications verified by its own adapter, filed under a gateway it does not use,
  and answered `200`.

  The inert `200` was not the problem. The row had been written, and `event_id` is unique, so a
  delivery to that path consumed the id the application's own webhook route was going to deduplicate
  on: a later, genuine delivery read as a duplicate and was silently skipped.

  _To migrate:_ repoint each gateway's webhook URL from `/api/payments/webhook` to
  `/api/payments/webhook/<providerId>` — `/api/payments/webhook/stripe` for the bundled Stripe
  adapter. The segment must match the adapter's `providerId`; an unregistered provider returns `404`
  and records nothing. There is deliberately no alias for the old path: an alias would preserve
  exactly the ambiguity this change removes.

  `processed_webhook_events.provider` is now taken from the resolved adapter rather than a literal.
  Rows written before this release carry `"stripe"` whatever the adapter actually was, so that
  column's historical values are not a reliable fact about which gateway delivered the event.

  The `payment_intent.succeeded` handling is now explicitly Stripe's, reached only through
  `/api/payments/webhook/stripe`. Another gateway's events are verified and recorded but do not
  transition an order; core does not interpret a vocabulary it does not own.

  **Breaking (types): `StateDefinition` gains a required `initialStates`.**

  Only code that constructs a `StateDefinition` by hand is affected — in practice, an application
  passing a custom `stateMachine` to `OrderService`. Add `initialStates` listing the states an entity
  may be _created_ in. Applications using `orders.customTransitions`, or the default machine, need no
  change.

  **Added: `CreateOrderInput.status`.**

  `orders.create` always started an order at the state machine's initial status, because the status
  was a literal in the service. An application that needs an order to exist before it is paid — any
  hosted-redirect gateway produces one — could only create it in the normal initial status and
  transition immediately, leaving a window in which an unpaid order is indistinguishable from a
  healthy one.

  `status` is optional and validated against `initialStates` — the states an order may _start_ in,
  which is deliberately not `states`: validating against `states` would let a caller create an order
  directly in `fulfilled`, past its whole lifecycle, with no transition recorded and no status-change
  hook fired. Omitting `status` is unchanged behaviour. A status the machine does not declare, and a
  status it declares but not as a starting point, are refused with distinct messages — never silently
  downgraded to the initial status.

  The order's first status-history row now records the status it was actually created in, rather than
  always claiming `pending`.

  **Added: `pending_payment` is a core order state**, with `pending_payment -> confirmed` and
  `pending_payment -> cancelled`, and it is a legal initial state. There is no `expired`: an expiry is
  a cancellation carrying a reason, and `changeStatus` already carries one.

  **Added: `CreatePaymentIntentParams` is exported**, so an adapter author outside core can name the
  argument its own `createPaymentIntent` receives.

## 0.24.1

### Patch Changes

- [#105](https://github.com/asyncdotengineering/porulle/pull/105) [`37c51fe`](https://github.com/asyncdotengineering/porulle/commit/37c51feb3dfad82fd6cf8e63dc18b07ea1b5caf5) Thanks [@octalpixel](https://github.com/octalpixel)! - Let a granted permission win before a plugin route decides the caller's class.

  0.24.0 gave the plugin-route guard the new `isUnauthenticatedActor` test while leaving its original ordering — auth first, then permission — in place. That ordering was correct for as long as the test was `!actor`, and wrong the moment the test began recognising an actor that exists but carries no identity: such a caller was refused `401` before anything read what it was allowed to do.

  **An actor can hold a permission without holding an identity.** A storefront widget posting search signals carries only a publishable key, so it resolves to the anonymous actor the store resolver builds and is authorized by that actor's permissions. Under 0.24.0 that flow answered `401` where it had answered `201`.

  The grant is now read first, which is the order `requirePerm` already used; the caller's class is decided only on a refusal, where it is the question actually being asked. Pinned by a test that fails with `expected 401 to be 200` when the grant check is disabled.

## 0.24.0

### Minor Changes

- [#103](https://github.com/asyncdotengineering/porulle/pull/103) [`6832853`](https://github.com/asyncdotengineering/porulle/commit/6832853d83b02b5ba83c8e4008e4ec36b5e210eb) Thanks [@octalpixel](https://github.com/octalpixel)! - Tell a caller with no credential to authenticate, and let a route declare it needs no identity.

  Two additive authorization seams, shipped together because both are about what an actor means on a request that has no identity.

  **A caller with no credential was told it was personally forbidden.** Once a `storeResolver` is configured, an unauthenticated request no longer arrives without an actor — the middleware sets an anonymous customer actor so the public storefront can read a catalog — and it then reached the permission guard and was refused `403 Permission 'cart:manage' is required.` RFC 9110 §15.5.4 reserves 403 for a refusal that holds whatever credentials accompany the request, and this one does not hold: signing in resolves it. The body also named a permission to a caller with no identity.

  A new `isUnauthenticatedActor` predicate separates _no credential_ from _a credential that lacks the permission_, and the refusal is now `401 UNAUTHORIZED` with no permission named. An **API key keeps its 403**, whatever its `referenceId`: it did present a credential, and telling it to authenticate is advice it cannot act on. The same rule applies in `requirePerm`, `requireAnyPerm`, the plugin router's guard, `assertPermission`, and the customer-cart read, so the three copies of it cannot drift. `CommerceUnauthorizedError` is exported and maps to 401; it deliberately does **not** extend `CommerceForbiddenError`, which would make every `toThrow(CommerceForbiddenError)` unable to tell the two apart.

  The customer portal separates them too, and that clause is load-bearing rather than cosmetic: every route under its guard reads `actor.userId` as a `string`, so an API key with no person is refused `403 The customer portal requires a signed-in user, not an API key.` rather than being let through to a null.

  **`authMiddleware` resolved an actor for every route.** Mounted `app.use("*", …)`, it issued three database statements before any handler, including for routes that read no actor at all — measured on a deployed Worker as 146 ms for `GET /api/health` with no credential against 176 ms with one, purely for an actor the route never consults.

  A route can now declare it needs none. `GET /api/health`, `/api/doc` and `/api/doc-ext` are declared by core, each verified against its handler; an app adds its own with `auth.identityFreeRoutes: ["POST /api/payments/notify"]`. Matching is exact on method and path — no globs, because a glob is how one entry silently widens to cover a route that does need an identity — and config entries are additive and cannot remove a default. **The default is to resolve:** a route that declares nothing keeps its actor, and that direction is pinned by a test rather than assumed.

  One consequence is worth knowing before declaring a route. The wrapper that opens the plugin database scope derives its organization from the resolved actor, so a route with no actor gets no scope, and plugin reads and writes on it run with no organization predicate while the handler still answers normally. Such a route must open its own scope, the way a signed webhook builds its actor from the payload it verified.

## 0.23.0

### Minor Changes

- [#102](https://github.com/asyncdotengineering/porulle/pull/102) [`cf30ee4`](https://github.com/asyncdotengineering/porulle/commit/cf30ee485b8050f393452a1bed7adf3e2bacc558) Thanks [@octalpixel](https://github.com/octalpixel)! - Price a cart line from the pricing step, and refuse the add when it has no answer.

  `cart.addItem` wrote `unitPriceSnapshot: processed.unitPriceSnapshot ?? 1000` — a literal — whenever no `cart.beforeAddItem` hook supplied a price. Nothing in the response, the logs or the schema disclosed that the number was invented, so an integrator could only learn it by comparing a cart against a catalog. One did: a deployed cart reading 1000 against a catalog priced 14500–22800.

  A new line is now priced by `services.pricing.resolve` — the same step `resolveCurrentPrices` uses in the checkout quote — so a cart and its order agree by construction rather than by an integrator remembering to install a hook. Modifiers apply, because they are part of that step and were never part of the literal.

  When no price can be resolved, the add is refused with `Cannot resolve a unit price for <entityId> (<currency>). Configure a price for it, or supply unitPriceSnapshot from a cart.beforeAddItem hook.` A value the system cannot determine is refused rather than substituted; a second literal would be the same defect wearing a different number.

  A `cart.beforeAddItem` hook that supplies `unitPriceSnapshot` still wins, so bespoke pricing keeps its seam, and merging into an existing line still leaves that line's snapshot alone.

  **This changes behaviour for callers who never configured prices**, which is why it is a minor rather than a patch: an add that used to succeed at 1000 now either carries the real price or refuses. Nineteen fixtures in this repository's own suite were adding unpriced entities and passing on the literal; each now configures a price. If you rely on a cart line for an entity with no price row, supply `unitPriceSnapshot` from a hook, or set a base price — including zero, which is a decision, where 1000 was not.

  `test/cart-add-item-pricing.test.ts` pins all three directions: a priced entity with no hook carries its price, an unpriced one is refused with the price named, and a hook still overrides.

## 0.22.0

### Minor Changes

- [#101](https://github.com/asyncdotengineering/porulle/pull/101) [`0a719cd`](https://github.com/asyncdotengineering/porulle/commit/0a719cd9cbf6836f513b642e566e82d16ea3e97c) Thanks [@octalpixel](https://github.com/octalpixel)! - Resolve an actor's organization membership with one indexed read instead of the organization plugin's endpoints.

  `resolveActor` discovered a caller's role by calling `getFullOrganization` — which loads the organization row, its invitations and its entire member list, then scans in JavaScript for a single membership — and then `getActiveMemberRole`, which looks for the same membership again. Both take `headers` and re-resolve the session from them, so each also re-read `session` and `user`, and the plugin wrote `active_organization_id` back to the session row on every request, putting a write on the hot path of every GET.

  For a shopper every one of those lookups is a guaranteed miss: a shopper is not a member of the platform organization and never will be. The member-by-organization scan also grew with the member list, so the busiest request on the platform got slower as the platform got bigger.

  Membership is now read once, directly, by `(user_id, organization_id)`. An authenticated request costs three statements where it cost around a dozen, and resolving an actor no longer writes.

  The `Actor` shape, the `resolveActor` signature and all permission semantics are unchanged, `sessionCreatedAt` included. `test/auth-resolve-actor-query-count.test.ts` pins the counts per table so a future change cannot trade one wasteful read for another and keep the total looking healthy.

## 0.21.0

### Minor Changes

- [#100](https://github.com/asyncdotengineering/porulle/pull/100) [`f6d69fb`](https://github.com/asyncdotengineering/porulle/commit/f6d69fbe64165b2e9a6bd892ba433f69273f8dee) Thanks [@octalpixel](https://github.com/octalpixel)! - Step-up re-authentication: a typed refusal and the session's authentication time on the actor.

  An app can now require that a caller authenticated _recently_, not merely that it is
  authenticated, and say so in a way a client can act on.

  - `CommerceReauthRequiredError` carries `code: "REAUTH_REQUIRED"` and maps to **401**.
    It exists because the alternatives are all lossy: returning `Err` lets each route
    translate the refusal into its own status (a customer-portal address write becomes
    422, a delete becomes 404 — "that address does not exist"), an unrecognised
    `CommerceError` code falls through to 500, and an `HTTPException(401)` has its body
    rebuilt as `UNAUTHORIZED` with the message scrubbed in production. Discriminate on
    the code, never the message.
  - `Actor.sessionCreatedAt` is the `createdAt` of the Better Auth session behind the
    actor, as an ISO string, set by `resolveActor` from the session it already fetches.
    A guard that needs the authentication time no longer has to resolve the session a
    second time, which on a serverless database is a second round trip per guarded call.

  `sessionCreatedAt` is **optional** on `Actor`, deliberately. Making it required is the
  louder design and was tried first: it produced 96 type errors across roughly fifty
  hand-built actor literals, every one of which would have written `null`. That is noise
  that proves nothing, so the field is optional and absence carries the meaning. A guard
  must read an absent value as **"cannot establish, refuse"** and never as "recent" —
  an API key, a store resolver and a hand-built test actor all legitimately have no
  session. `createSystemActor` states `sessionCreatedAt: null` explicitly rather than
  omitting it, so the one constructed identity in the package that runs privileged work
  says out loud that it proved nothing to anybody.

## 0.20.3

### Patch Changes

- [#99](https://github.com/asyncdotengineering/porulle/pull/99) [`17f743c`](https://github.com/asyncdotengineering/porulle/commit/17f743c2c4a7c08f111561748d140f84c214a60d) Thanks [@octalpixel](https://github.com/octalpixel)! - **Behaviour change, shipped as a patch because it is a defect in what the session already promised.** Sign-out now invalidates on the very next request.

  `session.cookieCache` was enabled with a five-minute `maxAge`, which made the signed `uc.session_data` cookie a second source of truth for session liveness. A revoked session therefore kept authorizing every route that resolves an actor, and kept `get-session` answering with the user, for up to five minutes after sign-out. The cache is removed: liveness is read from the session table, which is the only place a session is revoked.

  **What a consumer loses:** the cached read. Every request that resolves an actor now performs one indexed read of the session table, as does `get-session`. For scale, the cached baseline on a deployed Cloudflare Worker over Hyperdrive → Neon was `get-session` p50 134 ms / p95 157 ms (n = 20, warm), on a route whose cost is dominated by the round trip rather than by the read this adds. There is no configuration option to restore the cache; if one is added, `resolveActor` must pass `query.disableCookieCache` so authorization keeps reading the table.

## 0.20.2

### Patch Changes

- [#98](https://github.com/asyncdotengineering/porulle/pull/98) [`ad671d2`](https://github.com/asyncdotengineering/porulle/commit/ad671d223368be15e1517917527dc2aa9c0f105e) Thanks [@octalpixel](https://github.com/octalpixel)! - `catalog.list` accepts `filter.sourceStoreIds` and narrows the result to entities imported by those connected stores, in the repository query so pagination and totals stay exact; an empty list matches nothing. Lets an app confine a shared-organization catalog list to the stores an actor owns.

## 0.20.1

### Patch Changes

- [#97](https://github.com/asyncdotengineering/porulle/pull/97) [`8ba7ebf`](https://github.com/asyncdotengineering/porulle/commit/8ba7ebfe90286c9bbc07651458c596aaa004b070) Thanks [@octalpixel](https://github.com/octalpixel)! - A join-then-where chain could replace the pre-applied organization predicate with the caller's condition.
  A scoped handle now keeps its organization predicate through every fluent method.

## 0.20.0

### Minor Changes

- [#96](https://github.com/asyncdotengineering/porulle/pull/96) [`e99bf87`](https://github.com/asyncdotengineering/porulle/commit/e99bf873d09fcb00bae42845b04f23e126e1293c) Thanks [@octalpixel](https://github.com/octalpixel)! - Apps can support hosted payment redirects, declare custom route access, and use wildcard permissions consistently.

## 0.19.0

### Minor Changes

- [#95](https://github.com/asyncdotengineering/porulle/pull/95) [`d98a0cf`](https://github.com/asyncdotengineering/porulle/commit/d98a0cf04578f4c89a758a3544a5a7bc99e9444c) Thanks [@octalpixel](https://github.com/octalpixel)! - Routes can declare what they return. `RouteChain.output(schema)` fills the `data` slot of the success envelope in the generated OpenAPI document, so `openapi-typescript` emits a real type instead of `data?: unknown` for every route in the app. Routes that do not call it generate exactly what they generated before. The schema documents the response; it does not validate the handler's return.

## 0.18.0

### Minor Changes

- [#94](https://github.com/asyncdotengineering/porulle/pull/94) [`7ca0da4`](https://github.com/asyncdotengineering/porulle/commit/7ca0da4237e05f890d403397d839eccc27bb5900) Thanks [@octalpixel](https://github.com/octalpixel)! - `@porulle/jobs-cloudflare` is now production-ready for Cloudflare Workflows:

  - `TaskContext.step` gives a task handler durable, per-phase execution (`do`/`sleep`). A task that sets the new `TaskDefinition.durableSteps: true` runs in the Workflow body and the Cloudflare engine backs `ctx.step` with the Workflow's own top-level steps (named `porulle:<slug>:<name>`, each with its own retries and timeout) instead of retrying the whole handler as one unit; other tasks keep the single retried step and get a pass-through `ctx.step`, as does every task on the drizzle engine, so a handler written against `ctx.step` runs unchanged on both. Retry counts now follow Porulle's `attempts` (Cloudflare's `limit` is `attempts - 1`).
  - `TaskNonRetryableError` (new in `@porulle/core`, also exported from the new leaf entry `@porulle/core/jobs`) lets a handler or step refuse a retry outright. The Cloudflare engine rethrows it inside the step as the `NonRetryableError` class the Worker passes in through the new required `nonRetryableError` option; the drizzle runner fails the job immediately, ignoring remaining attempts.
  - `DurableObjectConcurrencyCoordinator` and the `porulleJobCoordinator(DurableObject)` Durable Object mixin give Cloudflare Workflows a real coordinator for keyed tasks: `supersedes` terminates pending same-key instances at enqueue, and `exclusive` serializes same-key instances through the Durable Object, parking a losing instance with `step.waitForEvent` until its turn.
  - `adaptWorkflowBinding(env.PORULLE_WORKFLOW)` wraps the real binding, folding Cloudflare's instance status onto `JobInstanceStatus`.
  - `CloudflareExecutionEngine.status`/`.cancel` (and the matching optional `JobsAdapter.status`/`.cancel`, implemented by the drizzle adapter) report an instance's state and terminate it.
  - `EnqueueOptions.jobId` is used verbatim as the job id — the Workflow instance id on Cloudflare, the `commerce_jobs` row id on the drizzle engine — so a caller can address the job it created ("one generation, one instance").
  - `DrizzleJobsAdapter.cancel` marks a pending row `cancelled` (a new `commerce_jobs.status` value) instead of deleting it, so `status()` reports it as `terminated`.

  Breaking for implementers of this package's interfaces (0.x): `CloudflareExecutionEngineOptions.nonRetryableError` is required; `WorkflowBinding.get`, `WorkflowStep.waitForEvent` and `CloudflareJobPayload.jobId` are now required; `CloudflareConcurrencyCoordinator.run` takes `(payload, step, handler)` instead of `(key, handler)`. Apps that only consume `CloudflareExecutionEngine` with the real bindings need to add the `nonRetryableError` option.

## 0.17.0

### Minor Changes

- [#93](https://github.com/asyncdotengineering/porulle/pull/93) [`4bc5a61`](https://github.com/asyncdotengineering/porulle/commit/4bc5a6137a01a2f221c4d1ba0c8d22d7e80b7f56) Thanks [@octalpixel](https://github.com/octalpixel)! - Write product images on Shopify catalog push.

  `pushCatalog` refused any item carrying `images` with
  `SHOPIFY_IMAGES_NOT_WRITTEN`, so media attached through `MediaService` could
  never reach the Shopify product. The adapter now creates or updates product
  images through the Admin REST API: the `primary` image is written first at
  position 1, the rest follow `sortOrder`, `alt` and `variantExternalIds` map to
  `alt` and `variant_ids`, and `video` / `document` roles fail the item with
  `SHOPIFY_IMAGE_ROLE_UNSUPPORTED`.

  `ChannelPushCatalogItemOutcome` gains `images?: ChannelPushCatalogImageOutcome[]`
  — one entry per image with `ok`, the Shopify image id as `externalId`, and the
  error when a write failed. Persist that id and send it back as
  `image.externalId` to update in place; without it the adapter matches by the
  uploaded file name against Shopify's CDN path before creating a new image.

  Callers that treated `SHOPIFY_IMAGES_NOT_WRITTEN` as the signal to fall back to
  a manual upload should read the per-image outcomes instead.

## 0.16.0

### Minor Changes

- [`983bc69`](https://github.com/asyncdotengineering/porulle/commit/983bc696af361445cf5d19b4d69b1a9f4a25fb83) Thanks [@octalpixel](https://github.com/octalpixel)! - Stop reporting a failed auth check as a rejected credential.

  `authMiddleware` wrapped `getSession` and `verifyApiKey` in bare catches and
  fell through to anonymous. A credential better-auth rejected and a check that
  could not run were both answered `401 "Authentication required."` and logged
  nowhere, so a fault in the auth stack presented as the caller's credential
  being wrong.

  A rejection (`APIError`, matched structurally so it survives two better-auth
  copies in one tree) still falls through to anonymous, unchanged. Anything else
  is logged at `error` with the stage, path, and method, then propagates as a 500.

  If a route starts returning 500 after this upgrade, it was already broken — the
  log line names the fault. See `docs/migration-0.15-to-0.16.md`.

## 0.15.0

### Minor Changes

- [`dd59c5c`](https://github.com/asyncdotengineering/porulle/commit/dd59c5cd0d456d90b0cfb0af6b744a2520dc8f57) Thanks [@octalpixel](https://github.com/octalpixel)! - Give `config.routes` a tenant-scoped database handle.

  `config.routes` receives the kernel, and `kernel.database.db` is unscoped — nothing resolves an organization and nothing warned. It is the simplest way to add an endpoint, so it was the easiest place to write a query that silently reads every tenant's rows.

  The handle passed to `config.routes` now carries both:

  ```ts
  routes: (app, kernel) => {
    app.get("/api/reviews", async (c) => {
      // Scoped: constrained to the request's organization, even with no WHERE.
      const rows = await kernel.database.scoped.select().from(reviews);
      return c.json({ data: rows });
    });
  };
  ```

  `kernel.database.db` is **unchanged** and still returns the raw handle, so no existing behaviour moves — but accessing it now emits a rate-limited warning naming `scoped`. Reach for it deliberately when you need cross-organization access, and filter by `organizationId` yourself.

  Note that raw `db.execute()` is never tenant-scoped on either handle: the scoping proxy wraps `select`, `insert`, `update` and `delete`, and cannot inject a predicate into arbitrary SQL.

## 0.14.0

### Minor Changes

- [`3f1de20`](https://github.com/asyncdotengineering/porulle/commit/3f1de204f0ebb07f634fe702ddc8a6f1d6fd7f22) Thanks [@octalpixel](https://github.com/octalpixel)! - Let `pgSearchAdapter` use the configured database instead of requiring a second connection.

  `PgSearchAdapterOptions.query` was required, so every consumer hand-wired raw SQL execution — typically by opening a second pool against the database porulle was already connected to.

  `SearchAdapter` gains an optional `init?(deps: { db })` hook, called by the search module when it wires the adapter, and `pgSearchAdapter()` now takes no required argument:

  ```ts
  search: {
    adapter: pgSearchAdapter();
  }
  ```

  A supplied `query` callback still takes precedence and is never overwritten by `init`, so pointing search at a separate database remains possible. Adapters that do not define `init` — including the meilisearch adapter — are unaffected.

- [`0583eab`](https://github.com/asyncdotengineering/porulle/commit/0583eab02f80869f3aba3fdc2ae847712cbd6959) Thanks [@octalpixel](https://github.com/octalpixel)! - Refuse to construct a server when no request could resolve an organization.

  Strict organization resolution fails closed by default. A deployment configuring neither `auth.defaultOrganizationId` nor `auth.storeResolver` previously booted cleanly and then returned 503 `ORG_RESOLUTION_FAILED` on the first actor-less request — in production, on a path an operator may not exercise until a real visitor does.

  `createServer` now refuses at construction, naming both remedies and the opt-out. An empty or whitespace-only `defaultOrganizationId` counts as absent, since that is what an unset environment variable produces.

  **Breaking:** a deployment relying on the permissive fallback will now fail to start rather than fail per-request. Set `auth.defaultOrganizationId` for single-tenant, `auth.storeResolver` for multi-tenant, or `auth.strictOrgResolution: false` (or `STRICT_ORG_RESOLUTION=false`) to keep the previous behaviour during a migration.

- [`f476b2c`](https://github.com/asyncdotengineering/porulle/commit/f476b2c2687dc4bed24de65a1ab1abdf08853066) Thanks [@octalpixel](https://github.com/octalpixel)! - Export `resolveActor`, so code outside the request pipeline can resolve a porulle `Actor` from request headers.

  Going from a better-auth session to an `Actor` — organization resolved, permissions resolved — was reachable only from inside `authMiddleware`. A server function, a script, or a job had to re-derive it by hand.

  That mapping is now `auth/actor.ts` and is exported. `authMiddleware` calls the same function, so the two paths cannot drift:

  ```ts
  import { resolveActor } from "@porulle/core";

  const actor = await resolveActor(request.headers, auth, config);
  if (!actor) return redirectToSignIn();
  ```

  Returns `null` for an absent, malformed or expired session rather than throwing — "signed out" is an ordinary answer. `AUTH_COOKIE_PREFIX` and `SESSION_COOKIE_NAME` are exported alongside it for consumers managing the cookie themselves.

  Note that resolving a _session_ needs no porulle helper: better-auth already provides `auth.api.getSession({ headers })` in-process and `createAuthClient` from `better-auth/client` for a separate frontend. The documentation now points at both.

- [`32136d4`](https://github.com/asyncdotengineering/porulle/commit/32136d49df43995e167e1198d1b768976e1eb85f) Thanks [@octalpixel](https://github.com/octalpixel)! - Give session reads their own rate-limit budget, separate from the credential endpoints.

  `GET /api/auth/get-session` previously shared the `/api/auth/*` bucket with sign-in, so an app resolving the session per navigation exhausted a 10-per-minute budget in ten screens. The call then returned 429, and a client treating any non-ok response as "no session" signed the operator out.

  Session reads now use `config.rateLimits.session`, defaulting to 120 per minute, and are skipped by the shared limiter so a single request is never counted twice. `rateLimits.auth` and `rateLimits.signInPerEmail` are unchanged — the per-email sign-in limit is the credential control and stays where it is.

  Widen or tighten it like any other limit:

  ```ts
  rateLimits: {
    session: 300;
  }
  ```

## 0.13.0

### Minor Changes

- [`98e75bb`](https://github.com/asyncdotengineering/porulle/commit/98e75bb0222d9079589d97dca74de0f0dda4e12c) Thanks [@octalpixel](https://github.com/octalpixel)! - Harden the catalog read path and make the class of defect it belonged to structurally harder to reintroduce.

  **Three changes matter more than any individual fix.**

  Route coverage is asserted at server construction. Every route in the production table must be either guarded or named in an explicit allowlist with a written justification, so an unguarded route fails startup instead of passing an isolated test. The previous guard did not cover `/api/me`.

  Organization resolution refuses rather than guessing. `resolveOrgId` previously fell back to the deprecated `org_default` constant for any request with no actor. It now throws instead. Note the precise scope: a configured `auth.defaultOrganizationId` is still consulted first and still answers, which is correct for a single-tenant deployment. Deployments that set `auth.defaultOrganizationId` therefore resolve the same organization as before; the improvement is that resolution no longer depends on exported mutable module state. Deployments that set no default now genuinely refuse actor-less resolution. Set `auth.strictOrgResolution: false` (or `STRICT_ORG_RESOLUTION=false`) to restore the previous permissive behaviour during a migration.

  Guest identity is a positive credential rather than an absence. A guest cart carries a secret that must be presented to read it, an actor with no user identity carries `null` instead of a shared placeholder, and internal service reads use explicit `getByIdForInternalUse` paths rather than impersonating the caller.

  **Breaking for consumers.**

  `Actor.userId` is now `string | null`. Any code that keys a per-person resource on it — an `operatorId`, a `requestedBy`, a `purchaserId` — must handle the absent case. Use the new `requireUserId(actor)` export, which refuses a null or blank identity rather than returning one that reads as a person. An API key that carries neither an operator nor a reference now has no user identity at all; previously it carried the empty string, which every such key shared.

  `catalog.list` and `catalog.getById` apply the storefront visibility policy: a caller without `catalog:update` sees only entities that are `active` and visible. Service-layer calls that previously omitted an actor and received drafts must now pass the actor they are acting for. `catalog.getAttributes` takes an `actor` argument and asserts `catalog:read`.

  Order creation validates line-item entities through an internal organization-scoped read, so an operator can still sell an unpublished product, while an unprivileged buyer cannot. The refusal is indistinguishable from a not-in-organization refusal, so nothing new is discoverable.

- [`4f9e5b9`](https://github.com/asyncdotengineering/porulle/commit/4f9e5b939b72849b943de6fe2d2751dac8d6caba) Thanks [@octalpixel](https://github.com/octalpixel)! - Bound a guest's order read to a window after the order is placed.

  A cart secret previously read its placed order for as long as the cart row existed. Guest access is now decided by `config.orders.guestAccessStrategy`, defaulting to `windowedGuestOrderAccess("7d")` and anchored on the order's `placed_at` — so checking out on the sixth day of a seven-day cart still leaves a full week of receipt access. Authenticated customers are unaffected: account ownership grants access and the window never applies to it.

  `windowedGuestOrderAccess`, `defaultGuestOrderAccess`, `parseAccessWindow` and the `GuestOrderAccessStrategy` type are exported for adopters who want a different policy. A malformed window throws at configuration time rather than being treated as unbounded.

  **Breaking:** a guest presenting a cart secret more than seven days after placement now receives 403 where it previously received 200. This covers `GET /api/orders/:id` and the document routes that authorize through it — invoice HTML, invoice PDF, receipt, and invoice email. Widen it if your storefront needs longer:

  ```ts
  import { windowedGuestOrderAccess } from "@porulle/core";

  orders: {
    guestAccessStrategy: windowedGuestOrderAccess("30d");
  }
  ```

- [`cf611f9`](https://github.com/asyncdotengineering/porulle/commit/cf611f9f6b21a4dd3eaee7e3cab8c9f7d2faf431) Thanks [@octalpixel](https://github.com/octalpixel)! - Replace implicit role and write-permission authorization with explicit permissions for unpublished catalog reads and assisted order customer attribution.

  Merchants whose custom roles relied on `catalog:update` or a staff-shaped role name must grant `catalog:read:unpublished` and/or `orders:create:on-behalf` explicitly. The default `manager` role receives both scopes; `customer` receives neither.

  This release also tightens `customerId` validation for on-behalf order creation. Every supplied customer ID must now identify an existing customer in the caller's organization; dangling IDs, cross-organization IDs, and older integrations that stored an auth user ID directly as `customerId` now receive a validation error. Those integrations must resolve or migrate the value to the organization's customer profile ID before creating orders.

  Self-attribution at order creation now follows `orders:read:own`. An actor that holds neither `orders:create:on-behalf` nor `orders:read:own` creates a **guest order** rather than having a customer profile minted for it — which is what previously happened to operators, silently attributing every walk-in sale to the cashier. Two consequences to check before upgrading. A custom shopper role carrying `orders:create` without `orders:read:own` — including any deployment that trims `auth.customerPermissions`, or grants unscoped `orders:read` instead — now produces guest orders where it previously self-attributed; grant `orders:read:own` to restore it. And an actor lacking `orders:create:on-behalf` that supplies a `customerId` has it ignored rather than refused, so a missing scope shows up as lost attribution rather than an error.

  This is a proxy and it is deliberately a stopgap: the honest discriminator is caller intent, which a storefront route knows and the order service cannot see. It is recorded here rather than left implicit because a change whose whole thesis is replacing implicit permission semantics should not ship a new one silently.

- [`7688ce2`](https://github.com/asyncdotengineering/porulle/commit/7688ce2eb4e1eea74a9ec0bfab90cdb74078bcc6) Thanks [@octalpixel](https://github.com/octalpixel)! - Make `actor` a required argument on `catalog.list`, `catalog.getById`, and `catalog.getBySlug`.

  **Breaking for consumers** calling these methods directly: `actor` is now required (pass `null` to mean anonymous deliberately), and `options` must be passed explicitly as `undefined` when absent.

  Previously, omitting `actor` silently treated the read as anonymous storefront-filtered. Callers must now pass the actor they are acting for, or `null` when anonymous access is intentional.

- [`bc5c825`](https://github.com/asyncdotengineering/porulle/commit/bc5c825919d3f0cbbf4849cdefb72b61c430fb0d) Thanks [@octalpixel](https://github.com/octalpixel)! - Replace custom-role grant checks with permission containment, so granting a role requires already holding every permission that role carries (including `*:*`). Invitations are deferred grants, so they now use the same containment and rank checks as immediate role changes.

  Restore the rank floor for new-role grants, so a grant must satisfy both containment and rank. `owner` becomes unreachable for every role below it: an `admin` can no longer grant `owner`, and neither can a custom role carrying `*:*`. A custom `*:*` role still _can_ grant `admin`, because it is floored at admin rank deliberately — that floor is what stops a lesser role revoking it — and granting `admin` hands out nothing the minter does not already hold. API-key actors regain grant ability based on their stamped permission list rather than their `api_key` role name, which limits them to contained custom roles at their own rank.

  **Breaking:** a custom role that could previously grant a peer custom role can no longer grant one whose permissions are not a subset of its own.

- [`d6f27f6`](https://github.com/asyncdotengineering/porulle/commit/d6f27f6b24cb0de70b77529f81d0677d0b235a5f) Thanks [@octalpixel](https://github.com/octalpixel)! - **Breaking:** `resolveOrgId` no longer consults the boot-time `auth.defaultOrganizationId` before strict resolution. An actor-less call with strict org resolution enabled now throws `OrgResolutionError` where it previously resolved to the configured default organization.

  Explicit `defaultOrgId` arguments and actor `organizationId` are unchanged. Set `auth.strictOrgResolution: false` or `STRICT_ORG_RESOLUTION=false` to restore the previous behaviour where the boot default answers actor-less calls.

  `resolveOrgIdForCommerce(actor, config)` is the sanctioned migration path for callers that hold `CommerceConfig`. Hand-built `HookContext` values should thread `commerceConfig`; without it, an orgless actor throws under strict resolution.

  Published plugin packages now use the same config-aware organization resolution, including checkout hooks and plugin routes, so upgrading core and these plugins together preserves actor-less requests on deployments that declare a default organization.

### Patch Changes

- [`6cfb51d`](https://github.com/asyncdotengineering/porulle/commit/6cfb51debf27bb2f9bac26320d95414bf3443905) Thanks [@octalpixel](https://github.com/octalpixel)! - Declare every column better-auth 1.7 writes, and make the parity guard actually derive its scope from better-auth instead of a hand-written list.

  Email/password sign-up returned 500 on a clean install against better-auth 1.7. `account.issuer` was fixed in the previous release. The next call then failed the same way on `jwks.alg`, which was still missing — better-auth validates its field map against the Drizzle schema object and throws before reaching the database, so the auth route is non-functional rather than degraded.

  `jwks` gains `alg` and `crv`. The `jwt` plugin is enabled unconditionally, so this affected every deployment. `user` gains `twoFactorEnabled`, `phoneNumber` and `phoneNumberVerified`, and the `twoFactor` table is declared; those plugins are config-gated, so the columns were latent until a merchant enabled two-factor or phone auth. Deployments using the example migrations should apply `0003_add-better-auth-1-7-columns.sql`; every statement is idempotent.

  **The guard is the real fix.** `auth-schema-guard.ts` existed to stop exactly this, and missed it twice. It passed `plugins: []` under a comment claiming it mirrored the plugins `createAuth` enables, so `getAuthTables()` never reported a single plugin-contributed table. It then walked a hand-maintained list of four model names — the four whose columns had already been repaired. It now passes the maximal plugin set and iterates every model better-auth reports, resolving Drizzle tables by their declared model name. A column added by any enabled plugin now fails the build.

- [`8c2c116`](https://github.com/asyncdotengineering/porulle/commit/8c2c1160acf87b981b3be8606918cde057fed833) Thanks [@octalpixel](https://github.com/octalpixel)! - Scope a cart's checkout claim to the attempt that holds it.

  `carts` gains a nullable `checkout_claim_token` column recording which checkout attempt claimed the cart. `CartService.claimForCheckout(cartId, claimToken, ctx?)` and `CartService.releaseCheckoutClaim(cartId, claimToken, ctx?)` both take the token, and releasing only succeeds for the holder. A shopper whose own checkout fails still gets their cart back and can retry.

  **Breaking** for direct callers of those two service methods: both signatures gain a required `claimToken` argument before the optional transaction context. The REST checkout route is unaffected — it passes the checkout id automatically.

  **Migration:** the new column is nullable and applied by `pushSchema`; no data migration is required.

- [`5ee7ae3`](https://github.com/asyncdotengineering/porulle/commit/5ee7ae3628acb29ea56738423c8cfe5e10d26182) Thanks [@octalpixel](https://github.com/octalpixel)! - Re-check an inviter's authority when a staff invitation is accepted.

  Permission containment and the role rank floor were previously evaluated only when an invitation was created. They now run again at acceptance against the inviter's current membership, so an invitation confers a role only while the member who sent it can still grant that role. Changing or revoking a member's role additionally cancels the pending invitations their new role could not issue.

  The grant arithmetic moved to `auth/role-authority.ts` so the admin staff routes and the organization endpoints resolve it identically. Two consequences: a comma-separated composite role string (`"owner,admin"`) is refused wherever a role is accepted, and owner counting reads every part of a role string, matching how the auth layer interprets it.

  **Migration:** deployments holding pending invitations should expect any whose inviter no longer holds the necessary authority to be refused and marked `canceled` on the next acceptance attempt. Re-issue them from an account that currently holds it.

- [`0948324`](https://github.com/asyncdotengineering/porulle/commit/0948324c22f1468dfeb73707f6f77d182bc58494) Thanks [@octalpixel](https://github.com/octalpixel)! - Resolve an invoice email's recipient from the order rather than the request.

  `DocumentsService.emailInvoice` now sends to the address on the order — its customer profile's email. A caller-supplied `to` is honoured only for an actor holding organization-wide `orders:read`; a self-service or guest caller may pass one only when it matches the order's own address. An order with no address of its own cannot be emailed. Rendering the invoice or receipt is unchanged.

  **Breaking:** a non-staff caller naming a different recipient now receives 403 where the request previously succeeded. Storefronts that let a shopper forward their own invoice to an arbitrary address must route that through a staff-permissioned actor. The PDF, HTML and receipt routes take no destination and are unaffected.

- [`54bf6cf`](https://github.com/asyncdotengineering/porulle/commit/54bf6cfcb5f45b46cecdd9a1568a104ae647817c) Thanks [@octalpixel](https://github.com/octalpixel)! - Make the last-owner guard atomic on the staff revoke and demote paths.

  Both handlers now read the organization's membership with `SELECT … FOR UPDATE` inside the transaction that performs the write, ordered by id so concurrent membership writes take the same lock order. Concurrent requests are serialised and the second is refused with the existing 422, so an organization cannot be left without an owner.

  No schema-level constraint backs this. "At least one row in a group" is not expressible as a check or partial-unique constraint; only a trigger could enforce it, and this schema has none. The lock is held at the single place both mutations pass through instead.

  Membership mutations are serialised per organization for the duration of the write. They are infrequent administrative operations, so the contention cost is negligible.

- [`f36de3a`](https://github.com/asyncdotengineering/porulle/commit/f36de3a4524c67eb79badeeb2a33f3502c75bf18) Thanks [@octalpixel](https://github.com/octalpixel)! - Make `/api/admin/staff` the only membership-writing surface.

  Better Auth's organization plugin exposes a parallel set of membership writers that do not run this framework's permission containment, role rank floor, or last-owner invariant, and accept role strings the admin staff routes refuse. `invite-member`, `update-member-role`, `remove-member`, `leave`, `create-role`, `update-role` and `delete-role` under `/api/auth/organization/` now return 403 pointing at `/api/admin/staff`.

  `accept-invitation` stays available and is governed by the acceptance check shipped alongside this. All other organization endpoints — reads, `set-active`, invitation reject and get — are untouched.

  The `organization({ roles })` configuration in `auth/setup.ts` is deliberately unchanged. This framework does not use Better Auth's access-control model; `admin/staff.ts` owns membership and `auth/role-authority.ts` holds the arithmetic. Supplying the plugin real `Role` objects would introduce a second permission model to keep in agreement with the first.

  **Breaking:** callers using Better Auth's organization endpoints to change membership must move to `/api/admin/staff`. Self-service `leave` is included; no REST route exposed it, and the plugin's version did not honour the last-owner invariant.

## 0.12.0

### Minor Changes

- Fix six defects reported by an adopter integrating the published packages.

  **Catalog read endpoints now require `catalog:read`.** An unauthenticated caller could read any catalog entity by id and receive the full record, including `organizationId` and including entities in `draft` with `isVisible: false` — cross-tenant disclosure of unpublished merchant data in the documented one-organization-per-merchant posture. Entity, category and brand reads are guarded, and entity-by-id lookups are organization-scoped so an authenticated caller cannot read another organization's record either. Storefronts are unaffected: an anonymous visitor resolved through `storeResolver` receives the customer permission set, which grants `catalog:read`. That coupling is now pinned by a test, since dropping `catalog:read` from the customer defaults would silently 401 every public storefront.

  **Password sign-up failed on a fresh install.** better-auth 1.7 writes an `issuer` column to `account` that porulle's schema did not declare, so its Drizzle adapter built an INSERT against a column the migration did not know about. The column and its migration are added, the better-auth dependencies are aligned to the range actually installed, and a parity guard derived from better-auth's own `getAuthTables()` — not a hand-maintained field list — now fails the build if the declared schema drifts from what better-auth writes.

  **Seven packages published an entry point that did not exist.** `@porulle/adapter-meilisearch`, `@porulle/adapter-pg-search`, `@porulle/adapter-r2`, `@porulle/adapter-s3`, `@porulle/import-flat`, `@porulle/import-shopify` and `@porulle/import-woocommerce` declared `./dist/index.js` while their build emitted `dist/src/index.js`, so importing any of them threw. Each was missing `"rootDir": "src"` in its build config.

  **The CLI binary is now `porulle`**, matching every documented command; `unifiedcommerce` remains as an alias so existing invocations keep working.

  **`@porulle/adapter-local-storage` rejoins the release train**, so `@porulle/*` can be pinned to a single version. It had been excluded and left at 0.10.7 while the family moved on — which also broke `porulle init`, since the scaffolded project pins every `@porulle/*` dependency to the CLI's own version and the starter template imports the local-storage adapter.

- Complete the outbound catalog push path: Porulle can now write catalog data back to a connected store, not only read from it.

  **Both adapters implement `pushCatalog`.** Shopify writes native product fields and metafields in a Porulle-owned namespace, adds the `write_products` scope, and resolves push capability per store from the scopes that store actually granted — a store connected before the scope existed fails closed with a non-retriable error naming the re-authorisation route rather than 403ing forever. WooCommerce writes native fields, `meta_data` under a Porulle prefix, and global `pa_*` taxonomy attributes for fields marked filterable, since only those drive layered navigation. Both resolve placement from the payload's intent plus its remote key, and neither will guess a remote key it was not given.

  Three WooCommerce write semantics are handled explicitly because getting them wrong destroys merchant data: the product `attributes` array is replaced wholesale on update, so it is read-merge-written; underscore-prefixed meta keys are rerouted by WooCommerce to first-class property setters, so the Porulle prefix is enforced structurally; and the batch endpoint reports per-item failures inside an HTTP 200, so its body is parsed rather than its status trusted. Image pushes carry the imported attachment id and merge against the current gallery instead of rebuilding it.

  **Catalog writes are triggered, previewable, and reversible by a human.** A change to a platform-owned field enqueues a push for the stores that map the entity, skipping writes that originated from channel convergence so an import cannot bounce straight back out. `POST /api/channels/stores/:id/push-catalog/preview` returns the per-field diff a push would apply, assembled by the same builder the job uses, and distinguishes a remote value that is absent from one that was never read.

  **A shared field that changes on both sides now waits for a person.** Convergence holds the field, records both values, and surfaces the conflict for review at `GET /api/channels/conflicts`; resolving it applies the chosen value without reassigning ownership, so the field stays shared and can conflict again.

## 0.11.0

### Minor Changes

- Catalog data-quality primitives, lossless channel import, and the outbound catalog contract.

  **Catalog.** Custom-field values are now updatable and carry provenance: `source`, `status` (proposed/approved/rejected), `confidence`, `evidence`, `locale`, and approval stamps, with one approved value per (entity, field, locale). A review workflow ships whole: approve/reject endpoints that displace the live value atomically and preserve evidence, an org-scoped proposal queue, and `?include=customFields` on entity reads returning approved rows. `select` fields enforce their declared options exact-match. Runtime entity field definitions layer over code config with admin REST and archive-never-delete semantics. Every catalog mutation writes a full entity revision in the same transaction, with true restore, per-entity monotonic numbering, and org-scoped retention trim. Media assets carry an origin (merchant/generated/imported) with a derivation link, and entity-media uniqueness is enforced per level.

  **Search.** `SearchFilters.attributes` and `SearchDocument.attributes` add attribute filtering and facets (AND across names, OR within one), opt-in per field via `filterable`, indexing approved values only — implemented in the in-memory engine, `adapter-pg-search` (parameterized jsonb), and `adapter-meilisearch` (union-safe filterable settings). The REST search route accepts repeatable `attr.<name>` parameters with an allowlisted grammar.

  **Channels.** `ChannelCatalogItem` widens to the full catalog shape — per-locale attributes, images, option axes, tags, brand, categories, status, and variant prices with compare-at — while staying structurally unable to express checkout state. Both connectors import the full payloads their platforms return, with currency-gated minor-unit prices. Convergence writes real catalog tables idempotently and merges metadata per key. A resumable per-store backfill (REST, durable job, and `porulle channel:backfill`) upgrades catalogs imported before this release. Per-field catalog ownership (`platform`/`store`/`shared`) with deterministic precedence governs every inbound path, holding shared conflicts persistently; connecting a store never implies catalog write access, and per-store placement mappings resolve at read time over provider defaults. The `ChannelConnector` contract gains an optional `pushCatalog` capability with intent-based payloads, per-item outcomes with prior remote values, and a platform-owned-only assembly — the write paths land in a following release.

  Consumer migrations for the schema additions are documented per feature in the repository's `docs/migration-*.md` files. PostgreSQL 15+ is now required.

## 0.10.8

### Patch Changes

- Make agent-driven checkout allocate a stable server-owned order ID before payment authorization, propagate that ID and organization scope into Stripe metadata, and reconcile signed payment events transactionally. Use Stripe's asynchronous webhook verifier for Cloudflare Workers and map webhook configuration or signature failures to actionable HTTP statuses.

## 0.10.6

### Patch Changes

- Use Worker-native transports for agentic checkout: bound fetch for Stripe, Neon HTTP for plain queries, and request-scoped Postgres.js transactions through Hyperdrive. Preserve actionable hook and checkout-stage context when edge runtimes surface opaque errors.

## 0.10.5

### Patch Changes

- Make server-side agent checkout safe and portable: accept tokenized payment methods and idempotency keys through the REST/core adapter contract, release cart checkout claims after failed payment attempts, and confirm Stripe PaymentIntents with manual capture and idempotent requests. Add an explicit Better Auth base URL for deployed runtimes and keep the reusable catalog/cart/order behavior independent of any one agent example.

## 0.10.4

### Patch Changes

- [`26a5a72`](https://github.com/asyncdotengineering/porulle/commit/26a5a722ae2e2a94d284e71f8e824ab2c985cce0) Thanks [@octalpixel](https://github.com/octalpixel)! - Fix payment capture recording `amountCaptured: 0` on a full capture. Both the
  manual capture (`POST /api/orders/{id}/capture` with no amount) and the checkout
  auto-capture step called the payment adapter without an amount and then trusted
  the value it echoed back. Adapters that return `0` for an omitted amount (the dev
  Stripe mock, and any custom adapter that doesn't default to the authorized total
  the way Stripe does) caused the order to record a `$0` capture — which then capped
  refunds at `$0`. The order module now passes the amount it intends to capture
  (the requested partial amount, else the order's `grandTotal` / checkout total) and
  records that when the adapter does not report a positive figure.

## 0.10.3

### Patch Changes

- Add an order pricing quote engine. `computeOrderPricing()` runs the same pricing
  pipeline checkout runs (resolve → promotions → shipping → tax) with no side
  effects, exposed as `POST /api/orders/quote` — so a manual/draft order can
  preview exactly what checkout will charge. Also fixes the checkout composition:
  shipping is now computed before tax (so `appliesToShipping` rates apply), and the
  runtime-rate tax path subtracts the order discount from the taxable base (was
  over-collecting tax on discounted orders).

## 0.10.2

### Patch Changes

- `POST /api/promotions/validate` now returns the authoritative discount the cart
  would receive — `{ totalDiscount, freeShipping, applied, rejectedCodes }` (the
  same computation checkout runs) — instead of only the promotion. This lets a
  storefront show the exact discount the order will get without re-deriving it
  (which drifts from checkout). New `PromotionValidationResult` response schema.

## 0.10.1

### Patch Changes

- Push merged plugin schema on zero-migration boot.

  `buildSchema(config)` (the only merge of plugin `customSchemas`) had no callers,
  `pushSchema()` pushed core-only, and nothing pushed the merged schema at boot —
  so on a zero-migration (PGlite) boot no plugin's own tables were ever created and
  every plugin's routes 500'd with "relation … does not exist". Adapters now
  advertise `autoMigrate`; `createCommerce` pushes the merged core+plugin schema at
  boot when the adapter auto-migrates and plugins declared tables (guarded, so
  plugin-less stores and migration-managed Postgres are untouched). `pushSchema`
  gains an optional `config` to push the merged schema. This makes `@porulle`
  plugins (gift cards, loyalty, …) work on the zero-infra PGlite starter.

## 0.10.0

### Minor Changes

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add Shopify and WooCommerce catalog synchronization plus paid order injection with transparent customer shipping details, remote status confirmation, and tiered failed-export handling.

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`8f8c564`](https://github.com/asyncdotengineering/porulle/commit/8f8c564deb399a86c50d27d8ca07e5334888bf30) Thanks [@octalpixel](https://github.com/octalpixel)! - Add generic one-click store onboarding: Shopify OAuth and WooCommerce `/wc-auth` endpoint flows via new engine-plugin routes (`/api/channels/oauth/{provider}/start` + `/callback`), signed single-use callback state, and connector `buildAuthUrl`/`completeAuth` methods — alongside the existing credential-paste path. Add Shopify mandatory GDPR compliance webhook ingress: `POST /api/channels/compliance/{provider}` unauthenticated route, app-secret HMAC verification (`verifyAppWebhook`), `shop_domain` store resolution, and idempotent dispatch to existing redaction methods (`customers/data_request`, `customers/redact`, `shop/redact`).

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Enforce keyed job concurrency in the built-in runner and add swappable execution engines for pg-boss, Inngest, Trigger.dev, and Cloudflare Workflows.

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add externally sourced catalog provenance, store-scoped SKU uniqueness, the core channel connector contract, and the standalone channel connector engine plugin, including mandatory pre-payment live stock validation for channel checkout lines.

### Patch Changes

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add verified channel webhooks, provider subscription registration, mirror convergence, guarded cross-boundary refund approval, and per-store catalog/inventory reconciliation with drift reporting.

- [#79](https://github.com/asyncdotengineering/porulle/pull/79) [`ff3d5e6`](https://github.com/asyncdotengineering/porulle/commit/ff3d5e6e876f090119fd025aa6b5499f0dccd9fb) Thanks [@octalpixel](https://github.com/octalpixel)! - Security hardening from the holistic review (R-03–R-07):

  - Orders discriminate a missing inventory record by a typed code (`INVENTORY_RECORD_NOT_FOUND`) instead of matching the message string — new `CommerceInventoryRecordNotFoundError`, emitted by the inventory service from a single shared message constant.
  - The stale-order-cleanup job enumerates orgs and reads each org's stale orders under an explicit `organizationId` predicate, so no query returns another tenant's order rows.
  - The scoped-db proxy re-wraps the result of an intercepted `.where()`, so a chained `.where(a).where(b)` can no longer drop the injected org predicate (Drizzle's second `.where` replaces the first).
  - Promotions usage recording (`FOR UPDATE` lock + limit read) and `webhooks.findFailedDeliveries` are scoped by `organizationId` (the latter via its parent endpoint).

## 0.9.0

### Minor Changes

- Security hardening release. Multiple breaking changes — see `docs/migration-0.1-to-0.7.md`.

  **Tenant isolation (SEC-01–SEC-21):** symmetric scoped-db `update`/`delete`, org-scoped catalog/pricing/entity lookups, catalog cross-org write guards, raw-SQL org predicates, PIN-login org binding, analytics alias safety, and more.

  **Order creation:** server-priced by default (client prices ignored unless the actor holds `orders:manage`), tenant-integrity on line entities/variants, and `is_custom_price` provenance. **BREAKING:** `POST /api/orders` and `POST /api/orders/{id}/line-items` now require `orders:manage`; customers transact via `POST /api/checkout` (server-priced).

  **Inventory / IDOR / gift cards:** `POST /api/inventory/warehouses|reserve|release` now require inventory permissions (anonymous → 401, customer → 403); checkout idempotency-key replay is bound to the requesting customer (no cross-customer order leak); gift-card repository is org-scoped; new `order_line_items.is_custom_price` column.

  **Refund money-conservation:** total payout can never exceed the captured amount across `refundLines` + `changeStatus` (gross-refund cap incl. undone refunds); orders with refunded lines cannot be fulfilled; refunds are rejected on unpaid or terminal orders. **BREAKING:** refunds require a paid order.

  Migration: existing deployments must grant `orders:manage` to staff roles / API-key scopes that create manual orders, keep customers on `/api/checkout`, and apply the schema change (`is_custom_price`).

## 0.8.0

### Minor Changes

- 5c580c4: Resolves seven admin/operator API gaps (#40–#46): `POST /orders/{id}/fulfillments` (tracking + partial shipment), pricing-modifier list/patch/delete, order line-item editing with totals recalc, cart listing + abandoned-checkout recovery (`GET /carts`, `POST /carts/{id}/recover`, cart `email` column), runtime shipping zones/rates and tax rates with org-scoped CRUD REST applied at checkout (new `shipping_zones`, `shipping_rates`, `tax_rates` tables — consumers regenerate migrations), and admin staff/RBAC REST over the Better Auth member table (`/admin/staff*`). New permission scopes: `cart:manage`, `shipping:manage`, `tax:manage`, `staff:manage`.
- ae7c329: Order operations + retail tax + layaway from the ordereka field study (#56–#58). **Core:** order notes + activity timeline (#56) — `POST/GET/DELETE /api/orders/{id}/notes` (author, pinned-first ordering) and `GET /api/orders/{id}/timeline` merging status history, notes, and refund-ledger events (both directions) newest-first; new `order_notes` table. Product tax classes (#57) — `taxClass` is a first-class column on sellable entities and variants (variant overrides entity; writable on create/update), `/api/tax/classes` CRUD behind `tax:manage` (rateBps + `isDefault` for unclassed lines), and checkout computes per-line tax by class with cart-level discounts pro-rated across lines before tax; the order now stores per-line `taxAmount` (and `discountAmount`) from checkout. When an org defines classes they take precedence over region rates/adapter; new `tax_classes` table. **`@porulle/plugin-layaway`** (#58): partial-payment plans — create a plan from items (deposit % or amount, optional initial payment) which reserves stock while active; record installments in any tender; at full payment the plan completes automatically (core order created and cross-linked, stock hold released); forfeit releases the hold and runs the `onForfeit` policy hook. Consumers regenerate migrations (`order_notes`, `tax_classes`, `layaways`, `layaway_payments`, `sellable_entities.tax_class`, `variants.tax_class`).
- 157221c: Four retail-operations gaps from the ordereka field study (#47–#50): a **settings module** (org-scoped typed groups — general/branding/policies — with GET/PATCH `/api/settings` behind `settings:manage` and a `kernel.services.settings.read()` runtime API for plugins; new `store_settings` table); a **documents module** (HTML receipt + serverless-safe dependency-free PDF invoice rendered from an order at `GET /api/orders/{id}/invoice.pdf|invoice.html|receipt.html`, plus `POST /{id}/invoice/email`, with fiscal invoice numbers allocated atomically per org and issued idempotently per order — new `invoice_sequences` + `order_documents` tables); a **canned retail reports pack** (`GET /api/analytics/reports/*`: daily-journal, tax-summary, inventory-aging, sell-through, reorder-needed, staff-sales — calendar math in the store's `settings.general.timezone` with prior-period deltas, behind `analytics:read`); and **one-call variant creation** (`POST /api/catalog/entities/{id}/variants/quick` and `/bulk` upsert option axes inline, create variants, and seed a zero-stock `inventory_levels` row so variants are sellable immediately). Consumers regenerate migrations for the three new tables.
- f40b3d1: POS-grade money movement from the ordereka field study (#51–#53). **Core (#52):** line-level refund primitives — first-class `refundedQuantity` on order line items enforced by `POST /api/orders/{id}/refunds` (per-line refundable quantity), an optional per-operator daily refund cap read from `settings.policies.refundDailyCap` (403 with the cap surfaced; `GET /api/orders/refunds/cap` reports usage), and an audited undo window (`POST .../refunds/{refundId}/undo`, `policies.refundUndoWindowMinutes`, default 15) backed by a new `order_refunds` ledger table. Plugins can now receive the Better Auth instance (`PluginContext.auth`), contribute named API-key scopes via the manifest (`apiKeyScopes`), and scope definitions accept `keyExpiration` bounds; `createPluginTestApp` wires a real auth instance + middleware. **plugin-pos:** PIN auth runtime (#51) — `PUT /pos/auth/pin` (PBKDF2 via Web Crypto, Workers-safe), `POST /pos/auth/pin-login` minting a short-lived per-shift Better Auth API key under the plugin-registered `pos` scope, and `POST /pos/auth/override` for manager-by-PIN approvals (new `pos_operator_pins` table); exchanges (#53) — `POST /pos/exchanges` runs the return refund and the replacement order in ONE database transaction, cross-links refund/original/replacement, settles even exchanges immediately and leaves uneven ones open for tender. Consumers regenerate migrations (`order_refunds`, `pos_operator_pins`, `order_line_items.refunded_quantity`).
- 230f405: Two integrator quick wins from the ordereka-fashion-pos field study: `config.routes(app, kernel, auth)` now receives the Better Auth instance (no more module-global auth-holder shims) and `requirePerm` is a public export for authorizing custom routes; orders and checkout accept an `idempotencyKey` (new `orders.idempotency_key` column + unique org-scoped index — consumers regenerate migrations) so offline POS queues and network retries replay safely instead of double-charging — a checkout replay returns the original order without re-authorizing payment.

## 0.7.0

### Minor Changes

- Resolve admin-panel API gaps ([#33](https://github.com/asyncdotengineering/porulle/issues/33)–[#38](https://github.com/asyncdotengineering/porulle/issues/38)):

  - **Pricing**: `setBasePrice` now upserts on the natural key instead of appending a duplicate row, and `?include=pricing` exposes `id` + `createdAt` so consumers can identify the authoritative price.
  - **CSRF**: the global `csrf()` guard is skipped for API-key / bearer (server-to-server) requests, and genuine origin rejections surface a distinguishable `CSRF_ORIGIN_REJECTED` code.
  - **Catalog media**: `?include=media` is now backed by a real media/entity link lookup (role, sortOrder, url) instead of always returning `[]`.
  - **Local storage adapter / starter**: the `/assets/*` `serveStatic` mount strips the `/assets` prefix so adapter-generated URLs resolve correctly.
  - **Orders**: new REST endpoints for draft/manual order creation (`POST /orders`), payment capture (`POST /orders/{id}/capture`), and refund (`POST /orders/{id}/refund`).
  - **Variants**: `/variants/generate` documents its request body and returns a `422` for a missing/invalid strategy instead of a `500`.

## 0.6.0
