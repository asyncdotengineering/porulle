# @porulle/plugin-channel-connector

## 0.93.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.93.0

## 0.92.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.92.0

## 0.91.1

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.91.1

## 0.91.0

### Minor Changes

- Close structural OOM, full-table scan, and unbounded in-memory failure modes under 128 MiB Cloudflare Workers isolates:

  - Zero-buffering `streamingBodyLimit` middleware (lazy byte counter with `highWaterMark: 0`, rejects unauthenticated requests with 0 body bytes read and supports `:param` templates in `uploadPaths`), streaming multipart + raw binary `POST /api/media/upload`, and streaming `r2StorageAdapter` (`FixedLengthStream` + 5 MiB R2 multipart upload + bounded `list()`). ([#216](https://github.com/asyncdotengineering/porulle/issues/216))
  - SQL pushdown for `pgSearchAdapter` facets/totals + batched 50-doc indexing, `SearchService.suggest` without full-catalog loads, and SQL-paged `CatalogRepository.findEntitiesPaged`, `OrderRepository.findPaged`/`getCustomerTotals`, and `CartRepository.listPaged`. ([#217](https://github.com/asyncdotengineering/porulle/issues/217))
  - Chunked 10-item `importProducts` transactions with per-chunk revision flushes, batched checkout validation & single-tx `InventoryService.reserveMany`, timer-free bounded LRU `BoundedRateLimitStore` across all 6 built-in rate limiters, and size-guarded response cloning in `auditMiddleware` and server error formatting. ([#218](https://github.com/asyncdotengineering/porulle/issues/218))
  - Sharded KV queue (`SHARD_SIZE = 128`, ~2.5 KiB/key) + `porulleJobCoordinatorSql` SQLite DO option, `withDatabaseScope` automatic `pg.Pool` teardown, memoized `withTiming` proxy, webhook response body cancellation, and bounded customer reorder concurrency. ([#219](https://github.com/asyncdotengineering/porulle/issues/219))

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.91.0

## 0.90.0

### Patch Changes

- Updated dependencies [[`953d2e0`](https://github.com/asyncdotengineering/porulle/commit/953d2e06b8c5c786723234b1db6c48c3a164f8ad)]:
  - @porulle/core@0.90.0

## 0.89.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.89.0

## 0.88.0

### Minor Changes

- [#212](https://github.com/asyncdotengineering/porulle/pull/212) [`547a1e0`](https://github.com/asyncdotengineering/porulle/commit/547a1e00dd796646317890d8930c311f587df944) Thanks [@octalpixel](https://github.com/octalpixel)! - One identity per connection, so work queued for one connection never acts on the next.

  - Every connect or reconnect writes a fresh random `grantId` into the stored credentials (any provider); a credential renewal keeps it. A delivery to the provider-wide address carries its `signer` and the store's `grantId` into the `channel/apply-webhook` job as `origin`. When the job runs, the connector's `acceptsAppWebhook` is asked again with that signer, and `app/uninstalled` and the disconnecting half of `shop/redact` apply only while the store's current `grantId` equals the carried one; otherwise the job succeeds with `{ processed: false, reason: "superseded" }`. Contact redaction in `shop/redact` and `customers/redact` still runs. `disconnectStoreSystem(orgId, id, options)` now takes `{ redactDomain?, ifGrant? }` and answers `SUPERSEDED` when the connection it was asked to end is no longer the store's.
  - The `onShopRedacted` and `onAppWebhookUnclaimed` options are replaced by one `onShopEnded({ db, provider, shopDomain, topic, signer })`, called for a current `app/uninstalled` or `shop/redact` whether or not a store accepted it, so a host removes what the signing app issued and nothing else.
  - Receipt of an app-level delivery: everything between recording the delivery id and queueing the job is one unit; any failure forgets the id and answers a stable 503 without the error's text.
  - `connectStore` and `completeConnect` take the store profile the caller already read and hand it to `afterStoreConnected`. A failure after the credentials are committed is reported as `AFTER_CONNECT_FAILED` with a plain sentence (a refusal the host threw on purpose keeps its own words) and leaves the store in `error` saying to connect again; no query text, parameters or provider text is returned or logged.
  - A successful renewal that lands for the same grant clears an `error` that a refusal of that grant had set (never any other `error`), and a renewal that lost to a disconnect answers `STORE_DISCONNECTED` and is not used.
  - A repeated `customers/redact` or `shop/redact` keeps the earliest deferred `requestedAt` for a store. An order whose contact was erased for a store is never rebuilt for it (`CONTACT_ERASED`), and a manual store's slice keeps shared contact only until the order is final, in both erasure predicates.
  - `refreshLineStock` re-reads the store's status once after a failed read, so a store that stopped taking orders during the read is reported as unavailable.
  - Shopify: an `app/uninstalled` body that names a shop other than the signed header's is refused.

- [#209](https://github.com/asyncdotengineering/porulle/pull/209) [`c3474ab`](https://github.com/asyncdotengineering/porulle/commit/c3474abd434a64c2281def0ee893d7ffb17240be) Thanks [@octalpixel](https://github.com/octalpixel)! - A grant records the app that issued it, and refusals are compared with the grant that was refused.

  - `ShopifyCredentials.clientId` is written by every grant and kept on renewal.
  - `ChannelConnector.acceptsAppWebhook` lets a connector say whether a verified delivery's signer is the store's own app; `decodeWebhookNeedsCredentials` lets a delivery decode after the credentials are gone (an uninstall, the redaction that follows it).
  - A compliance delivery whose signed shop differs from its header is refused.
  - A refused renewal marks a store `error` only while it still holds the refused credentials.
  - `onAppWebhookUnclaimed`, `storeApp`; unexpected errors return a stable sentence without query parameters.

- [#213](https://github.com/asyncdotengineering/porulle/pull/213) [`1bb4eea`](https://github.com/asyncdotengineering/porulle/commit/1bb4eeac823315249d8703de816fee5561f0749c) Thanks [@octalpixel](https://github.com/octalpixel)! - A privacy request still erases past orders after the shop moves to another app, a shop's disconnect and its host cleanup commit together, and an uninstall applied late no longer removes what is newer than it.

  - `handleWebhook` applies the compliance requests (`customers/redact`, `shop/redact`, `customers/data_request`) of a delivery the connector no longer accepts, when the connector decodes it from its own body (`decodeWebhookNeedsCredentials` is `false`), so deciding it makes no call to the shop. Disconnecting the store, redacting its domain and `onShopEnded` stay with the connection the delivery was accepted for. Every other delivery is still answered `not_accepted`.
  - `disconnectStoreSystem` takes `alongside`, which runs in the disconnect's own transaction. `connection.revoked` and `shop/redact` run `onShopEnded` there, so a failed cleanup undoes the disconnect and the retry does both. The provider's `unregisterWebhooks` call stays outside the transaction.
  - `AppDeliveryOrigin` carries `receivedAt`, the delivery's arrival time on the database's clock, through the queued job (an ISO string; optional for jobs queued before). `OnShopEnded` receives it, so a host can remove only what was written at or before it.
  - `redactOrdersContact` runs in one transaction that locks the order rows and writes the store's erased marker before it clears exports and returns, and `exportOrder` writes contact under the same order lock, so an export cannot put contact back during an erasure. The lock is not held across the store call.

- [#208](https://github.com/asyncdotengineering/porulle/pull/208) [`09bb06e`](https://github.com/asyncdotengineering/porulle/commit/09bb06e87bdb8e69c821d380c946a964739e2ceb) Thanks [@octalpixel](https://github.com/octalpixel)! - Erase every copy of a shopper's contact on redacted orders, match compliance payloads in SQL, defer open-order redaction until delivery completes, and surface `customers/data_request` through a host hook.

  - `ChannelConnectorService.redactOrdersContact(orgId, orderIds, { storeId, reason })` is the single entry point used by `customers/redact`, `shop/redact`, and host-initiated account erasure. It clears `channel_order_exports.customer_data`, `channel_returns.note`, and the contact fields `orders.metadata` carries (`customer`, `shippingAddress`, `guestCustomer`, `guestShippingAddress`), stamps `contactRedactedAt` (no PII), keeps the order, lines, money, status and non-contact metadata intact, and invokes `options.onOrdersRedacted` on the same `db`/transaction handle so the host clears platform-owned copies.
  - `customers/redact` and `customers/data_request` match the store's exports in SQL on both Shopify order ids (`orders_to_redact` / `orders_requested` = `channel_order_exports.remote_order_id`) and customer email without reading the store's other exports into memory.
  - On `customers/redact`, orders already in a final state (`fulfilled`, `delivered`, `cancelled`, `refunded`) are redacted immediately; open orders still needed for delivery are stamped with `orders.metadata.redactAfterDelivery` and erased by an `orders.afterStatusChange` hook when they reach a final state (no cron).
  - `shop/redact` redacts all of the store's orders immediately, disconnects the store with domain and credentials cleared, and invokes `options.onShopRedacted` with the original `storeDomain` so the host can remove store-scoped credentials.
  - `customers/data_request` invokes `options.onCustomerDataRequest` with reference-only metadata (`storeId`, `shopDomain`, `requestId`, `remoteCustomerId`, `orderIds`, `remoteOrderIds`, `requestedAt`, and 30-day `dueAt`) without copying shopper contact or writing PII into job output or logs.

- [#206](https://github.com/asyncdotengineering/porulle/pull/206) [`766ba88`](https://github.com/asyncdotengineering/porulle/commit/766ba8853140dfb941b37fe90b9f7e62b5f09665) Thanks [@octalpixel](https://github.com/octalpixel)! - `ChannelConnectorService.refreshLineStock(orgId, lines, { timeoutMs })` brings a bag's stock up to what its stores say now, for a host that prices a checkout against its own mirror.

  - Lines are grouped by the store their product was imported from; lines of a hand-made product are ignored. Only those lines' mappings are read, never the store's whole map.
  - One `fetchInventory` per store, all stores at once, each under `timeoutMs`. A level that differs from the stored quantity is written through the inventory service the way an `inventory_levels/update` webhook writes it (system actor, negative clamped to 0), so the same after-hooks and search outbox run.
  - A store that is not connected, has no connector, errors, times out, or leaves a variant out of its answer writes nothing for what it did not confirm and is returned in `unconfirmed`. The method never throws for a store's failure and never refuses a sale: the caller's own stock check does that, on the numbers written.
  - `validateLineStock` shares the line grouping and mapping lookup, and now reads only the bag's mappings instead of the whole store's.

- [#210](https://github.com/asyncdotengineering/porulle/pull/210) [`9ebe3dd`](https://github.com/asyncdotengineering/porulle/commit/9ebe3dd9037627209cfd6b5fa2c6584e962885c1) Thanks [@octalpixel](https://github.com/octalpixel)! - Webhook deliveries are minimized before they are queued, erasure matches exactly, and a bag's unavailable stores are named.

  - `ChannelConnector.minimizeWebhookPayload` keeps only what decoding reads; Shopify implements it.
  - Compliance requests match the orders Shopify names (and their email), else the email; never the union. Deferred redactions are kept per store.
  - `refreshLineStock` answers `unavailableStores`, reports unmapped lines, drops a late answer and writes several levels with `setAbsoluteMany`.
  - `channel/apply-webhook` parses its input.

### Patch Changes

- Updated dependencies [[`c3474ab`](https://github.com/asyncdotengineering/porulle/commit/c3474abd434a64c2281def0ee893d7ffb17240be), [`9ebe3dd`](https://github.com/asyncdotengineering/porulle/commit/9ebe3dd9037627209cfd6b5fa2c6584e962885c1)]:
  - @porulle/core@0.88.0

## 0.87.0

### Minor Changes

- [#203](https://github.com/asyncdotengineering/porulle/pull/203) [`f8d082e`](https://github.com/asyncdotengineering/porulle/commit/f8d082e7d0e1c14ec84739822dc9b34474b5ddec) Thanks [@octalpixel](https://github.com/octalpixel)! - Every write that changes a product's prices, variants, options or SKU now announces itself in the writer's transaction.

  - Pricing hooks run in the writer's transaction for a hook marked `inTransaction`. `setBasePrice`, `createModifier` and `updateModifier` used to run every hook after commit with `tx: null`, so a derived copy of a price could be read stale after the new row was stored.
  - `pricing.afterDelete` (new) runs after `deleteModifier` with the deleted modifier, in the caller's transaction for a hook marked `inTransaction`. It is audited (`price` / `deleted`) and delivered to webhooks subscribed to `pricing.delete`. A deleted modifier announced nothing before.
  - `catalog.afterUpdate` now fires (once per call, in the caller's transaction) from `createOptionType`, `createOptionValue`, `createVariant`, `generateVariants`, `quickCreateVariant` and `bulkCreateVariants` when they write, and from `restoreEntityRevision`, which rewrites the slug and metadata.
  - The channel connector calls `notifyEntityChanged` after it relabels or reorders option types and values, rewrites a variant's option values (inside that write's transaction) and applies an upstream SKU or barcode (inside that write's transaction).

### Patch Changes

- Updated dependencies [[`273273e`](https://github.com/asyncdotengineering/porulle/commit/273273e172a485ac94428e240b71d3ffe49fed72), [`f8d082e`](https://github.com/asyncdotengineering/porulle/commit/f8d082e7d0e1c14ec84739822dc9b34474b5ddec), [`7c3d376`](https://github.com/asyncdotengineering/porulle/commit/7c3d376d60597c72339fc746c91062169ae8e712)]:
  - @porulle/core@0.87.0

## 0.86.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.86.0

## 0.85.0

### Patch Changes

- Updated dependencies [[`cc84aed`](https://github.com/asyncdotengineering/porulle/commit/cc84aed32233bfd41f0e608801b7be50187a89d4)]:
  - @porulle/core@0.85.0

## 0.84.2

### Patch Changes

- Updated dependencies [[`8c2872a`](https://github.com/asyncdotengineering/porulle/commit/8c2872af3dcbba391cfc659534212a587aefec73)]:
  - @porulle/core@0.84.2

## 0.84.1

### Patch Changes

- Updated dependencies [[`b204f7e`](https://github.com/asyncdotengineering/porulle/commit/b204f7ece8a6105df2d779ef0f043e1547b7a2d3)]:
  - @porulle/core@0.84.1

## 0.84.0

### Patch Changes

- Updated dependencies [[`80b8c1a`](https://github.com/asyncdotengineering/porulle/commit/80b8c1a80385119a3dd3c41203bc0ab4faba21bc)]:
  - @porulle/core@0.84.0

## 0.83.0

### Patch Changes

- Updated dependencies [[`ee99129`](https://github.com/asyncdotengineering/porulle/commit/ee99129d60d33e9832977d0818f3d0d2621541af)]:
  - @porulle/core@0.83.0

## 0.82.1

### Patch Changes

- [#195](https://github.com/asyncdotengineering/porulle/pull/195) [`d23a2c5`](https://github.com/asyncdotengineering/porulle/commit/d23a2c58c0fa436cdd8ea181b06e0cb1cecff544) Thanks [@octalpixel](https://github.com/octalpixel)! - An order cancelled while it is being sent to a store no longer stays at the store. The push used to check that the order was open only when the job started, and a shopper's cancel that landed while the push was in flight found no store order to cancel, so the store kept, and could ship, an order the shopper had been refunded for. Now the claim on the export and the write that records the store's order both carry the "order not cancelled or refunded" check in the same statement; the cancel marks an export still being sent as `failed` before it cancels at the store; and a push that finds the order closed when it comes back cancels the store order it just made (export `abandoned`). A store whose connector cannot cancel, or refuses, leaves the export `failed` (definitive) with the store order named, on the failed-exports list for an operator. A push that claims and records entirely between the cancel's store step and its commit is taken back by a new `orders.afterStatusChange` hook once the cancel has committed; a store order cancelled at the store now leaves its export `abandoned`, which is how a second run knows to skip it, and an export can move from `confirmed` to `failed` when the store cannot cancel. An operator retry of a closed order's export is refused.

- Updated dependencies []:
  - @porulle/core@0.82.1

## 0.82.0

### Minor Changes

- [#194](https://github.com/asyncdotengineering/porulle/pull/194) [`d10b4b4`](https://github.com/asyncdotengineering/porulle/commit/d10b4b4884695012247708295cac73852a17c211) Thanks [@octalpixel](https://github.com/octalpixel)! - Order and channel state machines hold their invariants under retries and concurrency.

  - A partly refunded order can be fulfilled. `orders.changeStatus` refuses `fulfilled` only when every line is fully refunded.
  - `approveReturn` claims a held return before paying, so two approvals pay once and a decline cannot land on a return being paid. A retry finds the refund by its reason, so a crash after the claim still pays the shopper.
  - `channel/push-order` retries a transient failure, up to five attempts with exponential backoff. `exportOrder` still returns the failure as a value.

### Patch Changes

- Updated dependencies [[`d10b4b4`](https://github.com/asyncdotengineering/porulle/commit/d10b4b4884695012247708295cac73852a17c211)]:
  - @porulle/core@0.82.0

## 0.81.0

### Patch Changes

- Updated dependencies [[`fc4b42c`](https://github.com/asyncdotengineering/porulle/commit/fc4b42c84be1970064962f186cb6a13546b01295)]:
  - @porulle/core@0.81.0

## 0.80.0

### Patch Changes

- Updated dependencies [[`96c8cfa`](https://github.com/asyncdotengineering/porulle/commit/96c8cfa88f62f394601b6a7c410b288dc54d707c)]:
  - @porulle/core@0.80.0

## 0.79.1

### Patch Changes

- [`75d3422`](https://github.com/asyncdotengineering/porulle/commit/75d342228b8777126732e504a0d8d0480d48349a) Thanks [@octalpixel](https://github.com/octalpixel)! - Raise `HERO_IMAGE_BYTE_CAP` from 1 MiB to 4 MiB. At 1 MiB the import refused ordinary product photographs — 16 of 100 heroes in one live Shopify catalogue and 11 of 100 in another, all between 1 and 2 MiB — and a product imported without a photo is left out of every agent feed and of vision enrichment. The cap still refuses a stray 30 MB TIFF.

- Updated dependencies []:
  - @porulle/core@0.79.1

## 0.79.0

### Minor Changes

- [#190](https://github.com/asyncdotengineering/porulle/pull/190) [`228cf3e`](https://github.com/asyncdotengineering/porulle/commit/228cf3ec4828149232fa208f21ea720821cee871) Thanks [@octalpixel](https://github.com/octalpixel)! - Import a bounded gallery. `selectImportImages` now returns `gallery` beside `hero` and `perVariant`: the store's further photos in its order, as entity-level `gallery` images, up to six images per product in all. The page fast path defers them with the variant photos in `deferredMedia` (the host lands them) and the editor path links the same set, so both paths still converge on one image set. Agent feeds publish these as additional images and enrichment can read them; only the hero is embedded, so a gallery photo costs an upload and no model call.

  Hosts that land `deferredMedia` must link an image with no `variantExternalIds` at entity level rather than skip it.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.79.0

## 0.78.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.78.0

## 0.77.1

### Patch Changes

- [#188](https://github.com/asyncdotengineering/porulle/pull/188) [`36a81c4`](https://github.com/asyncdotengineering/porulle/commit/36a81c4756b8f3a9b2c379756dec95a47a28a5cc) Thanks [@octalpixel](https://github.com/octalpixel)! - An order export is confirmed when the store's status read after the push answers `fulfilled`, not only `confirmed`. WooCommerce completes virtual and downloadable orders on arrival, so their exports stayed `exported` forever although the store had received the order.

- Updated dependencies []:
  - @porulle/core@0.77.1

## 0.77.0

### Minor Changes

- [#187](https://github.com/asyncdotengineering/porulle/pull/187) [`8997db5`](https://github.com/asyncdotengineering/porulle/commit/8997db50ccc1114c8ca92cd2ba900d15240fa401) Thanks [@octalpixel](https://github.com/octalpixel)! - A refund is priced from what was actually paid back, in its parts.

  - `orders.refundLines` takes `shippingAmount` (delivery paid back, at most the delivery not yet refunded) and `adjustmentAmount` (money with no line behind it), alongside or instead of lines; the total is bounded by what is left of the order. `order_refunds` records both, so delivery and goodwill are never refunded twice. **Schema:** `order_refunds` gains `shipping_amount` and `adjustment_amount` (integer, not null, default 0); `channel_refund_requests` gains both, and `channel_returns` gains `shipping_amount`.
  - `refund.created` carries `shippingAmount`. The connector prices a store refund as its lines (never above what the shopper paid for them, now including each line's share of an order discount), plus delivery, plus goodwill only when the refund names no lines; a refund worth 0 creates nothing. It approves on its own only an exact match of whole lines and delivery.
  - Shopify: `amount` is the sum of the refund's successful transactions and `shippingAmount` comes from `refund_shipping_lines`, so a partial refund is paid as partial. WooCommerce: `shippingAmount` from the refund's shipping lines, and `recordRefund` books delivery on the order's shipping line.
  - A platform-held return can be approved with `{ refundShipping: true }`; `listReturns` answers the order number, the items by title, and the delivery still refundable. `listRefundRequests` answers the order number.
  - An order slice pushed to a store carries each line's discount, so the store's own refund of a line matches what the shopper paid.

### Patch Changes

- Updated dependencies [[`8997db5`](https://github.com/asyncdotengineering/porulle/commit/8997db50ccc1114c8ca92cd2ba900d15240fa401)]:
  - @porulle/core@0.77.0

## 0.76.0

### Minor Changes

- [#186](https://github.com/asyncdotengineering/porulle/pull/186) [`aeef73d`](https://github.com/asyncdotengineering/porulle/commit/aeef73daa24094b36153a71728cdff6b6a6b7312) Thanks [@octalpixel](https://github.com/octalpixel)! - Returns for stores with none of their own. A connector may implement `recordRefund` (book at the store a refund the marketplace already paid, moving no money there). For a store whose connector has `recordRefund` and no `requestReturn`, a shopper's return is held on the platform (`remote_return_id` prefixed `platform:`), listed at `GET /channels/returns`, and approved or declined by its merchant (`POST /channels/returns/{id}/approve|decline`, `channels:connect`, confined to the merchant's stores). Approving pays the shopper back for the returned lines, books the refund at the store with the stock put back, and keeps it as an executed refund request under the store's own refund id, so the store's webhook for it pays nobody twice. WooCommerce implements `recordRefund`.

### Patch Changes

- Updated dependencies [[`aeef73d`](https://github.com/asyncdotengineering/porulle/commit/aeef73daa24094b36153a71728cdff6b6a6b7312)]:
  - @porulle/core@0.76.0

## 0.75.0

### Minor Changes

- [#185](https://github.com/asyncdotengineering/porulle/pull/185) [`8716ab8`](https://github.com/asyncdotengineering/porulle/commit/8716ab81c62c14186808e6abc3bd319bf64df0d4) Thanks [@octalpixel](https://github.com/octalpixel)! - A store refund for part of a line pays back exactly that part. `refund.created` carries the store's refunded `amount` when the store says it; the connector records the lesser of that and the platform's own price for the lines, keeps the refunded lines on the request (`channel_refund_requests.lines`), auto-approves only a whole-line refund, and `orders.refundLines` takes an `amount` to pay back less than the lines' value. WooCommerce reports its refund amount.

### Patch Changes

- Updated dependencies [[`8716ab8`](https://github.com/asyncdotengineering/porulle/commit/8716ab81c62c14186808e6abc3bd319bf64df0d4)]:
  - @porulle/core@0.75.0

## 0.74.5

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.74.5

## 0.74.4

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.74.4

## 0.74.3

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.74.3

## 0.74.2

### Patch Changes

- [#181](https://github.com/asyncdotengineering/porulle/pull/181) [`162c4ad`](https://github.com/asyncdotengineering/porulle/commit/162c4ad92de86515f838fa9ff51b8c7cc275c3be) Thanks [@octalpixel](https://github.com/octalpixel)! - Fixes found by driving a WooCommerce store end to end.

  - **core:** the CSRF guard no longer refuses a request that carries no cookie (outside `/api/auth/*`). A forged request needs an ambient credential to ride; a store webhook has none, and WooCommerce's subscription ping (a cookieless, Origin-less form POST) was refused 403 — so WooCommerce never created a subscription and no store could connect. Login CSRF on the auth routes is still refused.
  - **plugin:** "retry export" ran nothing: it moved the export to `exported` and never called the store. It now queues the push again (the connector finds an order it already created before creating one). Stock for a product whose only variant shares its id (a WooCommerce simple product) lands on the variant, in webhook updates and in reconcile's levelling, as it already did in the paged sync. A store marked `error` by a refused credential now carries the reason the merchant reads.
  - **adapter-woocommerce:** a firewall page while creating an order is retriable, never a definitive refusal that would cancel the shopper's order; an http store address is refused with "must be https" in every mode.

- Updated dependencies [[`162c4ad`](https://github.com/asyncdotengineering/porulle/commit/162c4ad92de86515f838fa9ff51b8c7cc275c3be)]:
  - @porulle/core@0.74.2

## 0.74.1

### Patch Changes

- [#180](https://github.com/asyncdotengineering/porulle/pull/180) [`b00ab8d`](https://github.com/asyncdotengineering/porulle/commit/b00ab8d6b7fef07fe69b3a46b5723a3f9dd950d0) Thanks [@octalpixel](https://github.com/octalpixel)! - A store is probed at OAuth start, and refused there with the connector's reason. `ChannelConnector.probeStore` (optional) checks what the merchant typed before they are sent anywhere; the WooCommerce adapter answers "must be https", "not a public website", "a firewall is blocking us", "turn on pretty permalinks" or "not WooCommerce" instead of sending the merchant to a broken page on their own site. The WooCommerce adapter takes an http callback only for a store on this machine (`allowPrivateHosts`), as WooCommerce itself refuses one.

- Updated dependencies [[`b00ab8d`](https://github.com/asyncdotengineering/porulle/commit/b00ab8d6b7fef07fe69b3a46b5723a3f9dd950d0)]:
  - @porulle/core@0.74.1

## 0.74.0

### Minor Changes

- [#179](https://github.com/asyncdotengineering/porulle/pull/179) [`5234288`](https://github.com/asyncdotengineering/porulle/commit/52342881291d7998c5f23b8c43d0e521836bc3b3) Thanks [@octalpixel](https://github.com/octalpixel)! - Real WooCommerce stores, and store webhooks decoded by their connector.

  - **Core channels contract.** A connector now decodes its own deliveries into provider-neutral `ChannelEvent`s (`decodeWebhook`), declares the topics it subscribes a store to (`webhookTopics`), can remove its subscriptions (`unregisterWebhooks`), check and repair them (`webhookHealth`), and answer an order's current state as events (`orderEvents`). `verifyWebhook` may answer `Ok(null)` for a delivery to acknowledge without acting on (a subscription ping). `completeAuth` receives the `state` it was started with. New code `CHANNEL_TOTAL_MISMATCH`; store status `connecting`.
  - **Channel plugin.** `handleWebhook` acts on `ChannelEvent`s only — no Shopify topic or payload field reaches it — and reports a delivery its connector does not map as `processed: false`. The per-store webhook route answers 200 for anything verified and applies it as a `channel/apply-webhook` job, deduplicated per store. A WooCommerce key callback is saved and answered at once and finished by `channel/complete-connect`; the browser's return lands on the store, and a merchant's "deny" on a message saying so. Disconnect removes the store's subscriptions. New: `POST /stores/{id}/health` (on a merchant's visit, at most every 10 minutes), `refreshStaleRemoteOrders` + `channel/refresh-order` for read points, store columns `status_reason`, `health`, `last_event_at`, export column `remote_checked_at`. A product change read fresh now reports skipped and conflicting fields in the store's reconcile report (it reported only warnings). The payload-converge webhook path, which no real connector reached, is removed.
  - **Shopify adapter.** Decodes its own webhooks (`decodeWebhook`); a stock delivery's inventory item is resolved to its variant and summed stock by `inventoryItem { variant }`.
  - **WooCommerce adapter, rewritten against WooCommerce 11.1.2.** https-only store URLs (sub-directory installs kept, private hosts refused), Basic-header auth with query-string fallback learned once and persisted, firewall pages and revoked keys classified, every answer parsed. Imports simple products as one priced variant with sale/compare-at prices, permalinks and variation images; skips grouped and external products; reads stock per variation including untracked products. Orders go in at exactly the shopper's total (zero-rate lines, discount allocated, delivery as a shipping line), are found by our meta key before any create (no duplicates on retry), are refused when the store lacks the stock, and are cancelled again if the store oversold or totalled them differently. Store cancels, fulfilments with tracking (native fulfilments, Shipment Tracking, meta, or status only) and refunds decode to events; a cancel at the store restocks.

### Patch Changes

- Updated dependencies [[`5234288`](https://github.com/asyncdotengineering/porulle/commit/52342881291d7998c5f23b8c43d0e521836bc3b3)]:
  - @porulle/core@0.74.0

## 0.73.3

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.73.3

## 0.73.2

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.73.2

## 0.73.1

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.73.1

## 0.73.0

### Minor Changes

- [#175](https://github.com/asyncdotengineering/porulle/pull/175) [`740dd11`](https://github.com/asyncdotengineering/porulle/commit/740dd11e8552eb346380a6fe4b5f008ebfa6e891) Thanks [@octalpixel](https://github.com/octalpixel)! - Returns. Connectors gain an optional `requestReturn` (Shopify: the order's fulfilment lines are matched by variant and `returnRequest` asks the store to take them back, with the shopper's reason as the customer note). The channel connector's `requestReturn(orgId, orderId, { lines, reason, note })` names each line by the store's own variant id, refuses a line the store has no record of before asking anything, and records the return in `channel_returns`; `returns/approve|decline|close|cancel|reopen` move it. The refund arrives on `refunds/create` as before.

### Patch Changes

- Updated dependencies [[`740dd11`](https://github.com/asyncdotengineering/porulle/commit/740dd11e8552eb346380a6fe4b5f008ebfa6e891)]:
  - @porulle/core@0.73.0

## 0.72.0

### Minor Changes

- [`df5b5f7`](https://github.com/asyncdotengineering/porulle/commit/df5b5f78a831a0622c5acf955bd794ce07ceb280) Thanks [@octalpixel](https://github.com/octalpixel)! - Send a discounted order's discount to the store. `ChannelOrderSlice.discount` carries the code the shopper used (`DISCOUNT` when none was typed) and the amount, when the slice is the whole order, and the slice total has it taken off. Shopify receives it as `discountCode.itemFixedDiscountCode`, so the store's total equals what the shopper paid.

### Patch Changes

- Updated dependencies [[`df5b5f7`](https://github.com/asyncdotengineering/porulle/commit/df5b5f78a831a0622c5acf955bd794ce07ceb280)]:
  - @porulle/core@0.72.0

## 0.71.0

### Minor Changes

- [#173](https://github.com/asyncdotengineering/porulle/pull/173) [`7b19139`](https://github.com/asyncdotengineering/porulle/commit/7b191394ea3a81759e29311c644b0293df0b3d2d) Thanks [@octalpixel](https://github.com/octalpixel)! - A store refusing an order for stock now cancels the platform order. Connectors answer `CHANNEL_OUT_OF_STOCK` for that refusal (Shopify: `orderCreate`'s `INVENTORY_CLAIM_FAILED`); the channel connector fails the export for good and cancels the order, so the host's cancel path refunds the shopper. Any other refusal still waits for an operator.

### Patch Changes

- Updated dependencies [[`7b19139`](https://github.com/asyncdotengineering/porulle/commit/7b191394ea3a81759e29311c644b0293df0b3d2d)]:
  - @porulle/core@0.71.0

## 0.70.2

### Patch Changes

- [#172](https://github.com/asyncdotengineering/porulle/pull/172) [`69bf4f6`](https://github.com/asyncdotengineering/porulle/commit/69bf4f6ddf99b518a57142479e22eeabfee9d8c0) Thanks [@octalpixel](https://github.com/octalpixel)! - A channel refund whose execution fails no longer sticks as `approved`. An operator approval that fails returns the request to `requested` so it can be approved again, and an automatic refund that fails waits for an operator instead; both write a refund event naming the failure.

- Updated dependencies []:
  - @porulle/core@0.70.2

## 0.70.1

### Patch Changes

- [#171](https://github.com/asyncdotengineering/porulle/pull/171) [`3c48c68`](https://github.com/asyncdotengineering/porulle/commit/3c48c6899c2b11e4344bf940204bff5e0fd3e5ed) Thanks [@octalpixel](https://github.com/octalpixel)! - Read Shopify's refund webhook as Shopify sends it: the refunded lines are `refund_line_items`, each naming its order line (and that line's variant) under `line_item`. Every real Shopify refund used to map no line and wait for an operator with an amount of 0. `refunds/create` is also registered for providers that subscribe per store.

- Updated dependencies []:
  - @porulle/core@0.70.1

## 0.70.0

### Minor Changes

- [#170](https://github.com/asyncdotengineering/porulle/pull/170) [`ef6f8ad`](https://github.com/asyncdotengineering/porulle/commit/ef6f8ad10509f931b01292db5c69a73125afbb22) Thanks [@octalpixel](https://github.com/octalpixel)! - Record a store's shipments as tracking. `orders/fulfilled` and the newly handled `orders/partially_fulfilled` turn each store fulfilment in the order body into one core fulfilment record (carrier, tracking number and link, the lines it shipped), keyed on the store's fulfilment id so a replay records nothing twice, and before the order moves so what the move announces can read it. A partial shipment leaves the order `partially_fulfilled`; a cancelled store fulfilment is not a parcel.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.70.0

## 0.69.0

### Minor Changes

- [#169](https://github.com/asyncdotengineering/porulle/pull/169) [`6d42ee6`](https://github.com/asyncdotengineering/porulle/commit/6d42ee6bb797f034839f9f63f45664573b4a155d) Thanks [@octalpixel](https://github.com/octalpixel)! - Cancel channel orders in both directions. Connectors gain an optional `cancelOrder` (Shopify: `orderCancel`, restocking, refunding nothing at the store, notifying no one), and a store refusal answers `CHANNEL_CANCEL_REFUSED`. The channel connector cancels at the store before the platform cancels, so a store that has shipped blocks the cancel; a store's `orders/cancelled` cancels the platform order without cancelling back; an order cancelled before its push ran is never pushed.

### Patch Changes

- Updated dependencies [[`6d42ee6`](https://github.com/asyncdotengineering/porulle/commit/6d42ee6bb797f034839f9f63f45664573b4a155d)]:
  - @porulle/core@0.69.0

## 0.68.4

### Patch Changes

- [#168](https://github.com/asyncdotengineering/porulle/pull/168) [`51e3a25`](https://github.com/asyncdotengineering/porulle/commit/51e3a2585bd5a17d32c6b2638111fe85030b2c35) Thanks [@octalpixel](https://github.com/octalpixel)! - Send the order's delivery charge to the merchant's store. `ChannelOrderSlice` gains an optional `shipping`, filled when the slice is the whole order and the charge is above zero, and `grandTotal` now includes it. The Shopify adapter sends it as a `shippingLines` entry, so the order total matches the payment. Found on a real store: the shopper paid Rs 24,900 + Rs 350 delivery, and the merchant's order read Rs 24,900 with no shipping line. An order split across stores still carries no shipping, because one charge cannot be divided honestly.

- Updated dependencies [[`51e3a25`](https://github.com/asyncdotengineering/porulle/commit/51e3a2585bd5a17d32c6b2638111fe85030b2c35)]:
  - @porulle/core@0.68.4

## 0.68.3

### Patch Changes

- Updated dependencies [[`8e81888`](https://github.com/asyncdotengineering/porulle/commit/8e8188840dd4da549b8917919554bddb24fa9e75)]:
  - @porulle/core@0.68.3

## 0.68.2

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.68.2

## 0.68.1

### Patch Changes

- Updated dependencies [[`73ea076`](https://github.com/asyncdotengineering/porulle/commit/73ea0768eec7d525f245eb44ce95d8a8b499fc50)]:
  - @porulle/core@0.68.1

## 0.68.0

### Minor Changes

- [#164](https://github.com/asyncdotengineering/porulle/pull/164) [`abb4c23`](https://github.com/asyncdotengineering/porulle/commit/abb4c23d151df9fe6f050ce91292b1829deeacc0) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: recover from a credential the provider retires early; refuse an owned shop before OAuth; level stock on a first reconcile.

  - `@porulle/core` exports `CHANNEL_CREDENTIALS_REJECTED`, and `liveCredentials(store, { force })` may be asked to refresh regardless of the stated expiry.
  - `@porulle/adapter-shopify` answers a 401/403 from the Admin API with `CHANNEL_CREDENTIALS_REJECTED` (was `SHOPIFY_UNAUTHORIZED`) and refreshes on `force`.
  - `@porulle/plugin-channel-connector` retries a call rejected that way ONCE on credentials refreshed by force; a second rejection is the answer, and a refused refresh marks the store for reconnection. `ConnectClaims` receives the canonical `storeDomain`, and OAuth start resolves claims AFTER normalising the shop and BEFORE redirecting — a provider such as Shopify retires a shop's other grants as soon as a new one is issued, so a refusal must happen before the merchant reaches the consent screen.
  - Fix: `reconcile` levelled stock against the mappings it read before converging, so a reconcile that imported products for the first time left them with no inventory level. It now levels against the mappings after convergence.
  - Fix: the editor convergence path (every reconcile) created and updated variants without their `metadata`, so a reconciled variant lost the provider facts the import fast path keeps — Shopify's inventory item id (what a stock webhook resolves its variant by) and the weight shipping prices by. Variant metadata now merges per key on every path; an unchanged variant writes nothing. An unchanged reconcile keeps its statement budget: mappings are re-read for stock levelling only when convergence wrote something.

### Patch Changes

- Updated dependencies [[`abb4c23`](https://github.com/asyncdotengineering/porulle/commit/abb4c23d151df9fe6f050ce91292b1829deeacc0)]:
  - @porulle/core@0.68.0

## 0.67.0

### Minor Changes

- [#163](https://github.com/asyncdotengineering/porulle/pull/163) [`ba3bc3a`](https://github.com/asyncdotengineering/porulle/commit/ba3bc3a99873693be34f9fcf7787df7d3b3dfe28) Thanks [@octalpixel](https://github.com/octalpixel)! - Breaking: connect claims, and services for the after-connect hook.

  - New `connectClaims(context)` option: resolved from the request that STARTS a connection (OAuth start or `POST /api/channels/stores`) — e.g. which of the user's vendors the store is for — and signed into the OAuth state. `StoreConnectActor.claims` carries it to `bindConnectedStore`, so the OAuth callback, which has no session or headers, binds the store to exactly what was chosen at the start. A claims refusal lands the browser on `postConnectRedirect?connect_error=CONNECT_REFUSED`.
  - `afterStoreConnected` receives `services` (the kernel services, including `jobs`) so a consumer can start the first import.

  Migration: `StoreConnectActor` gains a required `claims`; `OAuthStatePayload` gains `claims`.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.67.0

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

### Patch Changes

- Updated dependencies [[`9f3af48`](https://github.com/asyncdotengineering/porulle/commit/9f3af484b356975ae32fcfe62043bf456a851e4a)]:
  - @porulle/core@0.66.0

## 0.65.1

### Patch Changes

- [#161](https://github.com/asyncdotengineering/porulle/pull/161) [`488db7b`](https://github.com/asyncdotengineering/porulle/commit/488db7b089af397be850589fe9a60617280a93ff) Thanks [@octalpixel](https://github.com/octalpixel)! - **Breaking: package exports are rebuilt so every loader resolves them.** In 0.65.0 most packages exported their root entry under `import` only, so `require()` failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`. drizzle-kit loads schema files through `require()`, so a schema importing a plugin failed while drizzle-kit still exited 0 and generated nothing. Every export entry is now `{ "@porulle/source": src, "types": dist .d.ts, "default": dist .js }`, and `./package.json` is exported.

  - `require()` and `import()` both load every entry. The packages are ESM. `require()` of ESM needs Node ≥ 20.19 or ≥ 22.12, so `engines.node` is now `>=20.19.0`.
  - Types come from the published `dist/*.d.ts`, not from `src/*.ts`.
  - The `bun` condition is gone. Bun loads `dist` like Node does. Inside this monorepo the source entry is the namespaced `@porulle/source` condition, enabled by `customConditions` in tsconfig.
  - The release now runs `scripts/check-package-exports.mjs` between build and publish. It resolves and loads every entry through `require()` and `import()`, and runs `publint --strict` and `attw`.

- Updated dependencies [[`488db7b`](https://github.com/asyncdotengineering/porulle/commit/488db7b089af397be850589fe9a60617280a93ff)]:
  - @porulle/core@0.65.1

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

### Patch Changes

- Updated dependencies [[`97dbe39`](https://github.com/asyncdotengineering/porulle/commit/97dbe39674692ea9dbf66df7645b58d727ab3da7)]:
  - @porulle/core@0.65.0

## 0.64.0

### Patch Changes

- Updated dependencies [[`dd9c0fb`](https://github.com/asyncdotengineering/porulle/commit/dd9c0fbfb3073307d81253bcf5177f7f2f372b80)]:
  - @porulle/core@0.64.0

## 0.63.0

### Minor Changes

- [#158](https://github.com/asyncdotengineering/porulle/pull/158) [`b79c0f7`](https://github.com/asyncdotengineering/porulle/commit/b79c0f7dae3da2bc6718345520cdea18fc4b4a2f) Thanks [@octalpixel](https://github.com/octalpixel)! - A Shopify `inventory_levels/update` webhook now sets the stock of the variant it concerns. The webhook names an inventory item, whose id differs from the variant id the channel map is keyed by, so every Shopify stock webhook used to find no mapping and be dropped. The Shopify adapter records each variant's `inventoryItemId` in its metadata on import, and the connector resolves the webhook's inventory item to that variant, falling back to the variant-id lookup for providers that send one.

  Note: adding `inventoryItemId` changes the content of every Shopify-imported variant, so the first reconcile after upgrading re-converges each Shopify product once.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.63.0

## 0.62.0

### Patch Changes

- Updated dependencies [[`821ebd4`](https://github.com/asyncdotengineering/porulle/commit/821ebd490a87ee52b85bd8ac538f3c6993219782)]:
  - @porulle/core@0.62.0

## 0.61.0

### Minor Changes

- [#156](https://github.com/asyncdotengineering/porulle/pull/156) [`98dbd61`](https://github.com/asyncdotengineering/porulle/commit/98dbd619a60ab24019850fa6f7d378bfa3af6d3d) Thanks [@octalpixel](https://github.com/octalpixel)! - `buildOrderSlice` sends the store the address on the ORDER (typed at checkout, or the saved address the shopper picked, or the guest's), and uses the customer's saved default shipping address only as a fallback when the order carries none. It used to prefer the saved default, so an order was shipped to the default even when the shopper chose another address.

  The mock connector's `pushOrder` derives its remote order id from the order (`mock-order-<orderId>`) instead of counting pushes in memory, which restarted at 1 in every Worker isolate and gave different orders the same remote id.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.61.0

## 0.60.0

### Patch Changes

- Updated dependencies [[`a227273`](https://github.com/asyncdotengineering/porulle/commit/a2272739c3e7f73fa0b98c9dca970f6700632381)]:
  - @porulle/core@0.60.0

## 0.59.0

### Minor Changes

- [#154](https://github.com/asyncdotengineering/porulle/pull/154) [`0ec04dc`](https://github.com/asyncdotengineering/porulle/commit/0ec04dc860d7afb9e2367425c7264de2e9c066a9) Thanks [@octalpixel](https://github.com/octalpixel)! - A credential the caller presents (`Authorization` or `x-api-key`) that fails verification is now refused with 401 and a `WWW-Authenticate` challenge instead of being served as an anonymous guest; a rate-limited API key answers 429. Absent credentials, and a stale session cookie on its own, stay anonymous. Clients that relied on an expired token silently falling back to a guest must drop the credential or re-authenticate.

  The channel connector normalises in-product duplicate SKUs at its item intake (`withDistinctVariantSkus`, exported): per item the variant with the smallest externalId (string order) keeps a repeated SKU and the others become `${sku}-${externalId}`. Converge, the sync hash and reconcile now read the same variants, so a suffixed product no longer records a `variants.sku` conflict on every reconcile.

### Patch Changes

- Updated dependencies [[`0ec04dc`](https://github.com/asyncdotengineering/porulle/commit/0ec04dc860d7afb9e2367425c7264de2e9c066a9)]:
  - @porulle/core@0.59.0

## 0.58.0

### Minor Changes

- [#153](https://github.com/asyncdotengineering/porulle/pull/153) [`a8c90a0`](https://github.com/asyncdotengineering/porulle/commit/a8c90a0ae793c7471a03c54e2abe41f30b307a4d) Thanks [@octalpixel](https://github.com/octalpixel)! - A store's inventory sync takes one catalogue page per step and writes it set-based.

  - **Core:** new `inventory.setAbsoluteMany(rows, actor, ctx?, { reason })`. It keeps `setAbsolute`'s invariants (permission, default warehouse, org, no-op on unchanged, a clamp at 0, the `version` bump, one movement per change) in a constant number of statements per call: 10 per page in the connector's sync, for 10 levels or 100. It announces each page ONCE through the new `inventory.afterAdjustMany` hook, with the changed levels grouped by product. It does not fire `inventory.afterAdjust` per level.
    - Core's audit (new `AuditService.recordMany`, one insert) and outbound webhooks (still one `inventory.update` event per changed level) both handle the bulk hook.
    - **Breaking for subscribers:** a plugin or `config.inventory.hooks` that subscribes to `inventory.afterAdjust` must also subscribe to `inventory.afterAdjustMany`, or the kernel refuses to boot, naming the subscriber. Otherwise that subscriber would silently miss every bulk sync.
  - **Connector:** new optional `ChannelConnector.fetchInventoryPage(store, cursor)`. With it, `syncInventory` makes one page fetch, one mapping read and one `setAbsoluteMany` per step, and stores the next cursor on the store. The old path re-read the store's whole inventory and every map row on every 20-level step, and on a 27k-variant store it hit a Workflow ceiling after 1,340 levels.
  - **Shopify adapter:** implements `fetchInventoryPage`, one `products.json` page per call. `fetchInventory` walks it.
  - **Known limit:** connectors without `fetchInventoryPage` (WooCommerce, manual) keep the old path.

### Patch Changes

- Updated dependencies [[`a8c90a0`](https://github.com/asyncdotengineering/porulle/commit/a8c90a0ae793c7471a03c54e2abe41f30b307a4d)]:
  - @porulle/core@0.58.0

## 0.57.1

### Patch Changes

- [#152](https://github.com/asyncdotengineering/porulle/pull/152) [`f2189b2`](https://github.com/asyncdotengineering/porulle/commit/f2189b27ad8072d4e78dcc23c0b14b720e4f186a) Thanks [@octalpixel](https://github.com/octalpixel)! - The editor converge now attaches the same images as the page fast path: the hero plus the first photo of each other variant (`selectImportImages`, one selection for both paths).

  It used to attach every image the item listed. So the first converge of a product that changed upstream, a price say, uploaded and linked its whole gallery, photos the import ruling deliberately leaves out, at the cost of an upload, an embed and an entity bump per photo. Links that already exist are left as they are.

- Updated dependencies []:
  - @porulle/core@0.57.1

## 0.57.0

### Minor Changes

- [#151](https://github.com/asyncdotengineering/porulle/pull/151) [`b60fc7a`](https://github.com/asyncdotengineering/porulle/commit/b60fc7affd26715c58681edfd7b3def5315eff75) Thanks [@octalpixel](https://github.com/octalpixel)! - The fast path and reconcile now compute ONE sync hash over the item's content, so a product the fast path imported no longer looks changed to the next reconcile.

  - `channelSyncHash(value)` (exported) hashes canonical JSON: keys sorted recursively, `undefined` dropped, array order kept. The hash was `sha256(JSON.stringify(item))`, which is sensitive to key order. A host that rebuilds landed items in its own key order, as a page consumer re-reading R2 does, therefore produced a different hash for the same product, and every reconcile re-converged every freshly imported product.
  - **Migration:** maps written before this release carry the old hash. Each looks changed exactly once. That converge is content-identical, so it writes no entity or variant, fires no `catalog.afterUpdate`, and only brings the map's hash current. After that it's a plain no-op.
  - The link-provenance claim runs no query for a batch whose items list no category, brand or tag. Otherwise it costs one select per converge call, never one per product. This restores the bounded-import cost row that 0.56.0 had pushed past its allowance.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.57.0

## 0.56.0

### Minor Changes

- [#150](https://github.com/asyncdotengineering/porulle/pull/150) [`e3b8102`](https://github.com/asyncdotengineering/porulle/commit/e3b8102d85b528546ff37aca4ef8de6f8c8ef03e) Thanks [@octalpixel](https://github.com/octalpixel)! - A converge now removes the tag, category and brand links the store dropped, and versions the entity when it does.

  - New table `channel_entity_links` (connector schema) records link provenance: the category, brand and tag links each store's converge created on an entity. **Consumers must create it before upgrading** (DDL in the PR).
  - On a converge of an existing product, links on record for this store that the item no longer lists are deleted, along with their provenance. Adds and removes share one transaction and ONE `catalog.afterUpdate` carrying the union of paths.
  - A link the merchant added is never removed: it has no provenance for the store. The same holds for a link that existed before the store listed it.
  - Products imported before this release claim, on their first converge, the links the store lists at that moment. A link the store had already dropped by then was never on record and stays.
  - New in core: `removeEntityLinks(db, orgId, rows)`, the sibling of `writeEntityLinks`. It is org-scoped in the statement and returns the deleted rows, which `linkFieldPaths` names.

### Patch Changes

- Updated dependencies [[`e3b8102`](https://github.com/asyncdotengineering/porulle/commit/e3b8102d85b528546ff37aca4ef8de6f8c8ef03e)]:
  - @porulle/core@0.56.0

## 0.55.0

### Minor Changes

- [#149](https://github.com/asyncdotengineering/porulle/pull/149) [`bc2d5e9`](https://github.com/asyncdotengineering/porulle/commit/bc2d5e904c42907150b9566d82312b73c8c3d6bd) Thanks [@octalpixel](https://github.com/octalpixel)! - `reconcile()` no longer archives a store's whole catalogue on an empty or truncated fetch.

  - New: `planAbsentArchives(mappedExternalIds, presentExternalIds)` returns `{ archive }` or `{ refused }`, alongside `ABSENT_ARCHIVE_FLOOR` (5) and `ABSENT_ARCHIVE_FRACTION` (0.2). It is the one deletion policy for mapped products a fetch no longer lists, and the app's import finalize barrier can import the same rule. It refuses an empty fetch over mapped products, and more absent products than `max(5, floor(20% of mapped))`.
  - `reconcile()` plans before it archives anything. On a refusal it archives nothing, sets `driftAlert`, and reports the reason in the new `ReconcileReport.refused`. Before this change, an empty fetch over 12 mapped products archived all 12 with `driftAlert: false`.

- [#148](https://github.com/asyncdotengineering/porulle/pull/148) [`4c140bc`](https://github.com/asyncdotengineering/porulle/commit/4c140bcdd82e8e3cc3957f629941f878b2e3a6a4) Thanks [@octalpixel](https://github.com/octalpixel)! - A change to an entity's links (category, brand, tag, media) moves `sellable_entities.updated_at` and fires `catalog.afterUpdate`, so a re-categorised or re-branded product re-indexes.

  - `addToCategory` / `removeFromCategory` / `addToBrand` / `removeFromBrand` version the entity only when a link actually changed. Re-adding an existing link moves nothing. `catalog.afterUpdate` receives the bumped row with `changedFieldPaths` of `categories` or `brand`.
  - `media.attachToEntity` versions the entity with `media.<role>`, since the hero drives the image embedding.
  - New: `catalog.notifyEntityChanged(entityId, changedFieldPaths, actor, ctx)`, which moves `updated_at` and fires `catalog.afterUpdate` for a change to related rows.
  - New: `writeEntityLinks(db, orgId, rows)` and `linkFieldPaths(written)`, the one link writer for the bulk paths. `importProducts` and the channel converge (editor and fast path) both write through it. Org scope is enforced in the statement: a row that names another organization's entity, category, brand, tag or media asset writes nothing. It returns only the links that actually changed.
  - The channel converge writes each item's links, and its version bump, in ONE transaction. It fires ONE `catalog.afterUpdate` per item carrying every changed link path (for example `["categories","media.gallery","tags"]`). A role change names both roles. An entity created by that same converge is not versioned for its links. Measured on a cold import of 5 products: 5 `afterUpdate`s (their titles, as at 0.54.0) and 397 statements, against 732 at 0.54.0.
  - An unchanged converge still reports `converged: 0` and moves no entity's `updated_at`.
  - Option types and values are not versioned here; variants carry `variants.updated_at`.

### Patch Changes

- Updated dependencies [[`4c140bc`](https://github.com/asyncdotengineering/porulle/commit/4c140bcdd82e8e3cc3957f629941f878b2e3a6a4)]:
  - @porulle/core@0.55.0

## 0.54.0

### Patch Changes

- Updated dependencies [[`01484a9`](https://github.com/asyncdotengineering/porulle/commit/01484a92d8d8be6b99350198a7eda0a5c5a392fb)]:
  - @porulle/core@0.54.0

## 0.53.1

### Patch Changes

- Updated dependencies [[`98b8547`](https://github.com/asyncdotengineering/porulle/commit/98b8547673c3cfded32562ec1a313958562d961e)]:
  - @porulle/core@0.53.1

## 0.53.0

### Minor Changes

- [#145](https://github.com/asyncdotengineering/porulle/pull/145) [`0bc072f`](https://github.com/asyncdotengineering/porulle/commit/0bc072f3819eda1f903f4a9cce625518ce7e2a6c) Thanks [@octalpixel](https://github.com/octalpixel)! - **Breaking:** connecting a store no longer starts an import, and the legacy `channel/import-catalog` task is removed.

  - `connectStore` (the `POST /api/channels/stores` route and the OAuth callback) used to enqueue `channel/import-catalog`. That was a sequential 20-products-per-invocation walk that then chained `channel/sync-inventory`, and it ran beside any host's own import. Connect now registers webhooks and returns the store; the host starts the import from its operator route.
  - Removed: the `channel/import-catalog` task and the `CHANNEL_IMPORT_MAX_ITEMS_PER_INVOCATION` export. `ChannelConnectorService.importCatalog`, the library call, is unchanged.
  - **Migration for hosts that relied on connect to import:** enqueue your own import after connect (and level inventory after it, e.g. `channel/sync-inventory`). Any code that enqueued `channel/import-catalog` must move to the host's import path; a job with that slug now fails as an unknown task.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.53.0

## 0.52.0

### Minor Changes

- [#143](https://github.com/asyncdotengineering/porulle/pull/143) [`a05e691`](https://github.com/asyncdotengineering/porulle/commit/a05e69145c7a293b2ec20cfc5bed7146c971f336) Thanks [@octalpixel](https://github.com/octalpixel)! - Converge applies upstream SKU and barcode changes to variants a store already maps. Until now they were dropped silently, and the local variant kept its old SKU for good.

  - A written SKU or barcode bumps `variants.updated_at` and counts toward `converged`. A platform-owned or held `variants.sku` / `variants.barcode` stays local.
  - **Swaps:** SKU is unique per source store. The changes for a whole converge batch are applied in one transaction that first releases every changing SKU, then sets the new values. Variants exchanging SKUs, within one product or across products in the same batch, therefore land together.
  - **Clashes are loud but not fatal.** An upstream SKU another variant of the store still holds keeps the local SKU. Converge records an open `variants.sku` conflict naming the holding variant and still converges every other field of the product. This covers a genuine duplicate, and a swap split across two import pages.
  - The next reconcile sees the whole catalogue in one batch. It lands a split swap and closes its conflicts automatically.
  - A permanent duplicate stays quiet. Later reconciles over the same state write nothing, move no `updated_at`, reuse the one open conflict (no new conflict or event rows), and report `converged: 0` for it.

  **Precondition:** this release writes `variants.updated_at`, which 0.51.0 added **without a migration file**. The column must exist in the database (`db:push`, verified with `\d variants`) before a Worker bundling 0.52.0 is deployed.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.52.0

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

### Patch Changes

- Updated dependencies [[`579a00b`](https://github.com/asyncdotengineering/porulle/commit/579a00b46dc982aa6e0e5b3a5c9e4cce325e96e7)]:
  - @porulle/core@0.51.0

## 0.50.3

### Patch Changes

- Updated dependencies [[`54f215c`](https://github.com/asyncdotengineering/porulle/commit/54f215c3b833131c4378b54b8ab26c1b330ebef5)]:
  - @porulle/core@0.50.3

## 0.50.2

### Patch Changes

- [#140](https://github.com/asyncdotengineering/porulle/pull/140) [`e680f37`](https://github.com/asyncdotengineering/porulle/commit/e680f37bd41896f7a3d6a56a61ac63be1cd3404d) Thanks [@octalpixel](https://github.com/octalpixel)! - Two stores converging the same category or brand at once both link to it, and no reconcile reads as clean after dropping an item.

  - Creating a category or brand that another writer created first now adopts that row instead of failing. Previously the conflict was thrown or returned, and either failed the whole reconcile ("Category with slug belt already exists") or left one product with no category and no brand link while the reconcile reported success.
  - A taxonomy failure is now that item's failure, and `channel/reconcile`'s report carries `failures` (each item with its error), so a reconcile that dropped an item is never reported as a clean one.
  - `channel/reconcile-sweep` enqueues only stores whose provider has a registered connector. A `manual` store no longer gets a reconcile that can only fail.

- Updated dependencies []:
  - @porulle/core@0.50.2

## 0.50.1

### Patch Changes

- [#139](https://github.com/asyncdotengineering/porulle/pull/139) [`6cee26c`](https://github.com/asyncdotengineering/porulle/commit/6cee26cf719a9f4af46d0e5025b61a1891fa8b7e) Thanks [@octalpixel](https://github.com/octalpixel)! - `channel/reconcile` counts a product as `converged` when an upstream change to only its price, tags, categories or brand is written. 0.50.0 counted `converged` from what was written, but price and taxonomy writes never raised a change flag, so those changes reported `converged: 0`.

  - Converge now reads a product's base prices once and writes only those that differ. An unchanged price no longer re-writes its row or fires `pricing.afterCreate` on every sync.
  - Category and brand links that already exist are not re-written; a link that is added counts as a change.

- Updated dependencies []:
  - @porulle/core@0.50.1

## 0.50.0

### Minor Changes

- [#138](https://github.com/asyncdotengineering/porulle/pull/138) [`269e445`](https://github.com/asyncdotengineering/porulle/commit/269e445300d6afe05039fd9d0d56eda7067f8816) Thanks [@octalpixel](https://github.com/octalpixel)! - Stop a reconcile over an unchanged catalogue from rewriting it, and let two stores in one organization sell the same handle.

  - `inventory.setAbsolute` to the quantity already on hand is a no-op: no movement row and no `inventory.afterAdjust` (the permission is still checked). One sim reconcile had re-announced 1,243 unchanged levels.
  - `channel/reconcile` counts `converged` from what it actually wrote, not from a changed sync hash, so `driftAlert` no longer fires on an unchanged catalogue. Reconcile and inventory sync compare negative remote stock as the zero it is stored as, so oversold variants are not re-levelled on every run.
  - Product slugs stay unique per organization (the storefront resolves `/:idOrSlug` org-wide). A handle another store already holds becomes `<handle>-<store domain label>`, falling back to `<handle>-<label>-<store id prefix>`. Once a slug is assigned it is kept on every later converge, so shared links don't break.
  - A duplicate SKU inside one store now fails only that item, with its error, instead of failing the page and causing a retry.
  - New: `channelCatalogItemSchema`, `channelCatalogVariantSchema`, `channelInventoryLevelSchema` (and the nested schemas) exported from `@porulle/core`. A compile-time check keeps them equal to the `ChannelCatalogItem` interfaces. Parse catalog items at a trust boundary (queue, R2, fixtures) with these rather than re-declaring a subset.

### Patch Changes

- Updated dependencies [[`269e445`](https://github.com/asyncdotengineering/porulle/commit/269e445300d6afe05039fd9d0d56eda7067f8816)]:
  - @porulle/core@0.50.0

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

### Patch Changes

- [`850382f`](https://github.com/asyncdotengineering/porulle/commit/850382f61970a6e31ecd0bb5a594fb84b46bf971) Thanks [@octalpixel](https://github.com/octalpixel)! - Stop the catalog import re-reading and re-writing what has not changed.

  Measured on a deployed Worker: ~379 I/O operations per product with at most one in
  flight at a time outside media. Three sources, all removable without changing what
  the import produces:

  - `applyTaxonomy` read the organization's whole categories, brands and tags tables
    once per PRODUCT. They are now read once per converge run and shared.
  - `upsertOptionAxes` read back every option type and option value it had just
    created, and issued an UPDATE for each one whether or not `displayName` or
    `sortOrder` had moved. The row is constructed from what was sent, and the update
    is conditional.
  - `upsertVariants` read `variant_option_values` once per variant, and wrote the
    variant's `syncHash` on every pass regardless of whether the variant changed.
    The read is one query for the whole entity; the write is conditional.

  A repeat sync of an unchanged product drops from 41 to 23 service-issued statements
  on the new `import-statement-budget` test's fixture, a ratio of 0.80 to 0.52.

- Updated dependencies [[`bd48f59`](https://github.com/asyncdotengineering/porulle/commit/bd48f595b827e64920bb7243c2310f31d1f2b97c)]:
  - @porulle/core@0.49.0

## 0.48.1

### Patch Changes

- [#137](https://github.com/asyncdotengineering/porulle/pull/137) [`fb7fce8`](https://github.com/asyncdotengineering/porulle/commit/fb7fce87f657318d23955a50c457c139a45109cb) Thanks [@octalpixel](https://github.com/octalpixel)! - Forward `entityIds` and `failures` from a bounded catalog batch into the step's return value.

  `convergeCatalogItems` has reported the entity ids a batch committed since 0.48.0, and the bounded
  `importCatalog` overload declares them — but `channel/import-catalog`'s own `runBatch` dropped both
  fields on the way out, so nothing downstream of the durable step could see them. `walkBatches` keeps
  only `last`, which makes the resolved value of each `step.do` the only per-batch seam a host
  application has: a host that wants to emit one message per converged page, instead of one enqueue
  per product, had nowhere to read the page from.

  `entityIds` is forwarded unconditionally, matching the service's own return. Omitting it when empty
  would make "this batch committed nothing" and "this build does not report entities" the same
  `undefined` at the seam, and a caller that collapses those enqueues nothing and reports success.

- Updated dependencies []:
  - @porulle/core@0.48.1

## 0.48.0

### Minor Changes

- [#136](https://github.com/asyncdotengineering/porulle/pull/136) [`c6b9827`](https://github.com/asyncdotengineering/porulle/commit/c6b9827b5619b22626d496d8f42409c6380a4e0d) Thanks [@octalpixel](https://github.com/octalpixel)! - Report the entity ids a catalog batch committed

  `convergeCatalogItems` reported how much it imported and what failed, but not _which_ entities it committed. A caller that wanted to act on the page it had just converged had no way to name it, so the only shape available was one enqueue per product — which is what put 1,303 nested Workflow instance creations behind a single sweep.

  `CatalogConvergenceStats` and the bounded import's outcome now carry `entityIds`: committed only, in input order, failures excluded, de-duplicated. `BatchOutcome` carries it alongside `failures`, and both stay JSON because they cross a durable step boundary.

  `entityIds` is returned **unconditionally**, while every sibling field on that outcome is conditional-on-non-empty. The asymmetry is deliberate: a caller must be able to tell "this batch committed nothing" from "this build does not report entities". Collapsing those two makes a caller enqueue nothing and report success.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.48.0

## 0.47.0

### Patch Changes

- Updated dependencies [[`71ace6a`](https://github.com/asyncdotengineering/porulle/commit/71ace6a67d7dcae1602f2bbf6d91c97435a06ec8)]:
  - @porulle/core@0.47.0

## 0.46.0

### Minor Changes

- [#132](https://github.com/asyncdotengineering/porulle/pull/132) [`63d0562`](https://github.com/asyncdotengineering/porulle/commit/63d0562af8c12314509545a6c4379946b9629e6f) Thanks [@octalpixel](https://github.com/octalpixel)! - Isolate converge failures to the item that caused them.

  `convergeCatalogItems` returned `PluginErr` on the first item that failed. In `importCatalog` that return happens BEFORE the `connected_stores.catalogCursor` write, while every item already converged in the batch stays committed. The retry re-fetched the same page, re-converged the same prefix and failed on the same item again, so one malformed product halted the rest of a merchant's catalog at whatever position it sat in, permanently — no retry advanced past it.

  The four in-loop aborts and any unforeseen throw now record the item and continue. `consumed` was already incremented before the body, so a failed item still advances the offset and the walk moves on. Saleor calls this choice REJECT_FAILED_ROWS as against REJECT_EVERYTHING; this is the former.

  `CatalogConvergenceStats` gains a required `failures: CatalogConvergenceFailure[]`, and `importCatalog` returns `failures` on both paths when non-empty. Surfacing it is the point: recording a failure without returning it would turn a loud halt into a silent drop, which is worse than the behaviour it replaces. `CatalogConvergenceFailure { externalId, error }` is exported from the package entry and keys on the merchant's id, because a failed create leaves no entity to name.

  A dry run reports `failures: []`; it converges nothing, so it can fail nothing.

### Patch Changes

- Updated dependencies [[`63d0562`](https://github.com/asyncdotengineering/porulle/commit/63d0562af8c12314509545a6c4379946b9629e6f)]:
  - @porulle/core@0.46.0

## 0.45.0

### Patch Changes

- Updated dependencies [[`1e3ea65`](https://github.com/asyncdotengineering/porulle/commit/1e3ea6566ed1cd5dac9388af5511835d42e7f466)]:
  - @porulle/core@0.45.0

## 0.44.0

### Patch Changes

- Updated dependencies [[`adf43da`](https://github.com/asyncdotengineering/porulle/commit/adf43da78b7d48baf8a2074a65b759a1bee6df2f), [`74a4a60`](https://github.com/asyncdotengineering/porulle/commit/74a4a6040cef90e420e780a3deb189857db7a15a), [`05b4efc`](https://github.com/asyncdotengineering/porulle/commit/05b4efc72374f5787d91c85321c90a3f43fbc436)]:
  - @porulle/core@0.44.0

## 0.43.0

### Minor Changes

- [#129](https://github.com/asyncdotengineering/porulle/pull/129) [`d91e1bb`](https://github.com/asyncdotengineering/porulle/commit/d91e1bb7be0f69698e6fd6a6aacee2886891680b) Thanks [@octalpixel](https://github.com/octalpixel)! - Let a consumer confine which connected stores a read returns.

  `listStores` filtered on `organizationId` alone, so every caller saw every store in the
  organization. That is right for a single-tenant deployment and wrong for a marketplace, where one
  organization holds many sellers.

  `ChannelConnectorPluginOptions.confineStoreReads` takes a request context and returns the store ids
  the caller may read: `null` to decline to confine, which is the default and leaves existing
  behaviour untouched, or an array, where `[]` means none. The ids are applied in the WHERE clause
  rather than filtered out of the result, so no other caller of `listStores` is left unconfined and a
  change to the returned shape cannot silently break the confinement.

  It takes ids rather than a tenant on purpose: `vendor`, `seller` and `team` are models a consumer
  owns, and this package is generic commerce. The consumer resolves the meaning and hands back the
  answer.

  No status predicate was added or removed — `listStores` has never had one, and disconnected stores
  keep being returned.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.43.0

## 0.42.0

### Patch Changes

- Updated dependencies [[`e9f1de6`](https://github.com/asyncdotengineering/porulle/commit/e9f1de6d18a35e706153c2e596799d35c00ffbc2)]:
  - @porulle/core@0.42.0

## 0.41.0

### Minor Changes

- [#127](https://github.com/asyncdotengineering/porulle/pull/127) [`7f3dacc`](https://github.com/asyncdotengineering/porulle/commit/7f3daccf2c40ce2425ae34badff43086cec4df66) Thanks [@octalpixel](https://github.com/octalpixel)! - Close five defects found by auditing what core declares against what it does

  **`assertOwnership` refuses a credential-less caller 401 instead of 403.** It was the last guard in `auth/permissions.ts` not given `isUnauthenticatedActor`, and its no-actor branch threw a 403 whose own message read "Authentication required." An API-key actor still gets 403 — it presented a credential — and a blank-string identity still gets 403, both by construction of the predicate rather than by special-casing. Behaviour change for any caller reaching ownership checks without a session.

  **A list route's declared pagination shape now matches the one it serves.** `paginatedResponse` declared `meta: { page, limit, total? }` while `GET /api/orders` and `GET /api/catalog/entities` served `meta: { pagination: { page, limit, total, totalPages } }`. The OpenAPI document, and therefore every generated SDK type, described a `meta.total` the server never sent — a consumer reading it got `undefined` with no type error and no test failure, because every list handler sits under a `@ts-expect-error`. The schema moved to match the wire, not the reverse; `meta.pagination` was already the house shape in the customer schemas. The customer-portal orders route, whose two return paths disagreed with each other, now serves the nested shape on both.

  **`PriceResolutionContext` no longer accepts a `customerId` it discards.** The resolver's only customer-dimension matching reads `customerGroupIds`; nothing ever derived groups from the id, so a caller passing the obvious field got list price while believing otherwise. The field is removed rather than wired up because `customer_group_members` has no writer — `addToGroup`, `removeFromGroup` and `findGroupsByCustomerId` exist on the repository and are called by nothing — so resolving from it would have added a database round trip to a money path to answer a guaranteed miss. Callers now derive the parameter type from the service instead of restating it, so the removal cannot silently drift back. Group-scoped pricing through an explicit `customerGroupIds` is unchanged.

  **`sendOrderStatusEmail` is deleted.** It had never sent an email: it declared its own result shape while `changeStatus` passed the hydrated order, so `result.newStatus` was always `undefined` and the hook returned early on every call since it was written. It was unexported and its behaviour was empty, so nothing can regress. The `orders.afterStatusChange` seam and its other subscribers are untouched.

  **A store whose connector is unregistered no longer answers a silent success.** `executeCatalogPushJob` returned `Ok({ noop: true })` both for a registered connector that cannot push a catalog and for a provider not registered at all — a store pointing at nothing, which is what a removed or renamed connector leaves behind. The absent case now returns a named error in the same words the rest of the service uses. A registered-but-push-less connector stays a no-op, and a store with catalog writes deliberately disabled stays a no-op whether or not a connector is registered.

  Also: the headline checkout suite no longer passes on failure. `api-checkout.test.ts` asserted `expect([201, 422, 500]).toContain(response.status)` in four cases, so a created order, a validation failure and an internal error were all green in the suite covering the framework's most important route. Each case now asserts one status and the shape behind it.

### Patch Changes

- Updated dependencies [[`7f3dacc`](https://github.com/asyncdotengineering/porulle/commit/7f3daccf2c40ce2425ae34badff43086cec4df66)]:
  - @porulle/core@0.41.0

## 0.40.1

### Patch Changes

- Updated dependencies [[`bc1ca17`](https://github.com/asyncdotengineering/porulle/commit/bc1ca17f168ef3c6bbad5eec2144cf4e5853b912)]:
  - @porulle/core@0.40.1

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

### Patch Changes

- Updated dependencies [[`c16c3fa`](https://github.com/asyncdotengineering/porulle/commit/c16c3fa44a4bb662a75dd28362faea9f8697eecf)]:
  - @porulle/core@0.40.0

## 0.39.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.39.0

## 0.38.0

### Minor Changes

- [#123](https://github.com/asyncdotengineering/porulle/pull/123) [`26b2da1`](https://github.com/asyncdotengineering/porulle/commit/26b2da16f4fe03a28566d91d6ca7aa4f46fea3c5) Thanks [@octalpixel](https://github.com/octalpixel)! - Import a product's images concurrently, within the Worker's connection budget, and stop loading the whole organization's media for every product.

  `applyMedia` downloaded and re-uploaded a product's images one at a time inside a loop that was itself serial — two external round trips per image, carrying the whole payload. Measured on a deployed Worker, an import cost ~9.24 s per product and the image phase was about three quarters of it, across 448 images in a 100-product catalog.

  The images of a product are independent of each other, so they now resolve with a bounded concurrency of three. The bound is not a preference: a Cloudflare Worker may hold at most six simultaneous outbound connections per invocation and one image costs two of them, so a fourth would queue behind the platform limit rather than go faster. Two images of the same product that resolve to the same asset share one upload — and, deliberately, not its tally, so `mediaImported` still counts one stored object once.

  The per-product `media_assets` lookup loaded every asset the organization owned, which is O(n²) in catalog size and grows exactly where the thousand- and five-thousand-product cases live. It is now one query narrowed to that product's own channel image identifiers, with matching expression indexes on `media_assets` for `(organization_id, metadata->>'channelImageUrlHash')` and `(organization_id, metadata->>'channelImageExternalId')`.

### Patch Changes

- Updated dependencies [[`26b2da1`](https://github.com/asyncdotengineering/porulle/commit/26b2da16f4fe03a28566d91d6ca7aa4f46fea3c5)]:
  - @porulle/core@0.38.0

## 0.37.0

### Minor Changes

- [#122](https://github.com/asyncdotengineering/porulle/pull/122) [`f28bef1`](https://github.com/asyncdotengineering/porulle/commit/f28bef11a0ae73b1011aa29f7772d2c8fa6b05cd) Thanks [@octalpixel](https://github.com/octalpixel)! - `channel_catalog_conflicts.entity_id` and `channel_catalog_pushes.entity_id` cascade on delete.

  Both name a `sellable_entities.id` and neither was tied to it, so deleting an entity left rows
  behind — and each sits under a unique index that the dangling row then holds against that entity
  being recreated: `channel_catalog_conflicts_open_unique` on `(store_id, entity_id, field_path)
WHERE state = 'open'`, and `channel_catalog_pushes_store_entity_unique` on `(store_id, entity_id)`.
  That is the same defect that made an interrupted import unrecoverable through `channel_entity_map`,
  fixed in 0.28.0, sitting in two tables nobody had yet deleted an entity out of.

  Consumers that manage their own migrations need the two `ALTER TABLE ... ADD CONSTRAINT ... ON
DELETE cascade` statements; the constraint names follow drizzle's convention,
  `channel_catalog_conflicts_entity_id_sellable_entities_id_fk` and
  `channel_catalog_pushes_entity_id_sellable_entities_id_fk`.

### Patch Changes

- Updated dependencies [[`f28bef1`](https://github.com/asyncdotengineering/porulle/commit/f28bef11a0ae73b1011aa29f7772d2c8fa6b05cd)]:
  - @porulle/core@0.37.0

## 0.36.0

### Patch Changes

- Updated dependencies [[`1603287`](https://github.com/asyncdotengineering/porulle/commit/1603287a8a47a0ad4f5d14cc3a6e6b339cdee31d), [`9527725`](https://github.com/asyncdotengineering/porulle/commit/952772518cc07e2fedc8792847c3a9d22072f0e9)]:
  - @porulle/core@0.36.0

## 0.35.1

### Patch Changes

- Updated dependencies [[`93715ed`](https://github.com/asyncdotengineering/porulle/commit/93715ededae7c8fb35f1d2c81637136e8a887501)]:
  - @porulle/core@0.35.1

## 0.35.0

### Patch Changes

- Updated dependencies [[`217f9a6`](https://github.com/asyncdotengineering/porulle/commit/217f9a6f80630d66f50fa06a00322656bda9f61b)]:
  - @porulle/core@0.35.0

## 0.34.0

### Minor Changes

- [#115](https://github.com/asyncdotengineering/porulle/pull/115) [`75e635f`](https://github.com/asyncdotengineering/porulle/commit/75e635fbba971358b3934de8a4d5964e96a6a349) Thanks [@octalpixel](https://github.com/octalpixel)! - Walk a batched sweep's batches inside one job instance instead of chaining a successor per batch.

  `channel/import-catalog` and `channel/sync-inventory` each created their own
  successor by enqueueing from inside the running instance. On Cloudflare that
  spends one of a request chain's **32 Worker invocations** per batch, and they
  never come back, so a chain of any length dies part-way through with
  `Subrequest depth limit exceeded` — at the coordinator call, before the handler
  runs, which is why the cursor survives and the catalog merely looks incomplete.

  Both tasks are now `durableSteps` handlers that walk their batches to
  exhaustion as successive top-level steps of one instance. A step spends no
  chain depth, so the walk is flat however many batches it takes. The per-batch
  bound, the cursor format and the resume behaviour are unchanged — only the
  wrapper moved.

  Each step's name carries its batch index. The engine keys a step by name and
  replays a repeat, so a loop that reuses one name finishes instantly and writes
  a single batch.

  The import still hands off to inventory exactly once when the catalog is whole:
  one enqueue of a _different_ task, costing a single level rather than one per
  page.

  `CHANNEL_MAX_BATCHES_PER_SWEEP` turns a cursor that stops advancing into a
  refusal that names the store, rather than a loop that runs until the step
  budget is gone.

  **Consumers on Cloudflare should size `limits.subrequests` for a whole
  catalog.** The subrequest limit is counted per Workflow _instance_, not per
  step, and chaining used to refresh it each time; one instance now carries the
  whole sweep.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.34.0

## 0.33.0

### Patch Changes

- Updated dependencies [[`bc4328b`](https://github.com/asyncdotengineering/porulle/commit/bc4328badd48a76be1c31df349e881a2a66359be)]:
  - @porulle/core@0.33.0

## 0.32.0

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.32.0

## 0.31.0

### Minor Changes

- [#112](https://github.com/asyncdotengineering/porulle/pull/112) [`d05152a`](https://github.com/asyncdotengineering/porulle/commit/d05152a635b1d25f59610c6da62615722b52526f) Thanks [@octalpixel](https://github.com/octalpixel)! - Finish a store's inventory sync, and stop creating a Workflow instance per enqueue

  Three changes, one finding: work that scaled with inventory LEVELS where it should have scaled
  with PRODUCTS.

  Measured on a deployed Worker on 2026-09-14, one operator sweep of a 100-product store:
  `channel/sync-inventory` was killed by `WorkflowTimeoutError: Execution timed out after 600000ms`
  having written **232 of ~1,299 levels**, leaving **23 of 104 products** with any stock at all. The
  600,000 ms is Cloudflare's documented default `WorkflowStepConfig.timeout` of ten minutes, per
  attempt — nothing in this repository sets it. Raising it is not the fix: a 1,000-product merchant is
  roughly 13,000 levels, which at the measured 2.6 s each is about nine hours in a single attempt that
  discards everything if it fails.

  **`syncInventory` is bounded and resumable**, the way `importCatalog` already was. It processes at
  most `CHANNEL_INVENTORY_MAX_ITEMS_PER_INVOCATION` levels from a resume position persisted on
  `connected_stores.inventory_cursor`, returns `{ synced, exhausted }`, and the task enqueues its own
  continuation until the store is drained. The bound counts levels **walked**, never work done: a sync
  where nothing has changed does no work at all, and a bound on work would not bound it. Because the
  cursor now holds a position, the last-sync time moved to `connected_stores.lastSyncAt`; a cursor
  written by an earlier release is read as "start from the beginning".

  **A superseding enqueue coalesces before a Workflow instance exists.** Previously every enqueue
  created an instance and the supersede terminated the one before it, so N enqueues on one key meant N
  instances, N coordinator round trips and N−1 terminations to run one job — **1,303 instances to run
  at most 104 jobs** in the sweep above. An enqueue whose key already has a pending, not-yet-started
  instance with an identical input now reuses it. A differing input still terminates and replaces, so
  supersede stays latest-wins; an instance that has already started is never coalesced into, because
  it has read its input.

  **The concurrency gate no longer holds network I/O.** `release` looped `workflow.get` and
  `sendEvent` inside `blockConcurrencyWhile`, and `acquire`'s stale-holder check made a binding call
  under it too — so `porulle-turn:acquire` was observed held for 33 seconds and the Durable Object was
  reset with "A call to blockConcurrencyWhile() waited for too long". `release` now computes the next
  holder inside the gate and wakes outside it, and `acquire` reads state inside, asks about staleness
  outside, then re-enters and decides against the state as it is then. That re-read is what keeps two
  concurrent acquirers finding a dead holder from both being granted.

  Coordinator state written by an earlier release is read without a migration: `pendingHashes` is
  backfilled on read, so an object does not crash on its own history.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.31.0

## 0.30.0

### Minor Changes

- [#111](https://github.com/asyncdotengineering/porulle/pull/111) [`7a9c0a8`](https://github.com/asyncdotengineering/porulle/commit/7a9c0a8adb9484825787d35b053e6cd3f8add486) Thanks [@octalpixel](https://github.com/octalpixel)! - An import sweep now levels inventory for the store it just finished importing.

  `channel/import-catalog` chains itself while the catalog is not exhausted and, when it is,
  returned — and nothing after it wrote `inventory_levels`. The only writers are `reconcile` and
  `syncInventory`, and `reconcile` was reachable only through the hourly `channel/reconcile-sweep`
  cron. A deployment that removes its crons therefore loses a data-plane write silently: every
  product imported afterwards arrives with no inventory row, rolls up as out of stock, and is
  published that way, with every suite still green.

  Measured on the deployment that hit it: 104 entities, 1303 variants, 273 inventory rows, and only
  25 of 104 entities carrying any inventory row at all — all-or-nothing per product, because the 25
  are what the sweep wrote before it stopped running.

  The exhausted branch now enqueues `channel/sync-inventory` for the same store, inside the same
  continuation chain, so "import this store" remains one operator action and leaves a catalog someone
  can buy from. A batch that is still mid-catalog does not reach for inventory; levels are set once,
  after the catalog is whole.

  Worth naming because it is the reusable lesson rather than the fix: the chain was rewritten in
  [#110](https://github.com/asyncdotengineering/porulle/issues/110) ("Finish a catalog in one import sweep instead of thirty products of it") _after_ the sweep
  that carried inventory was already dead. A chain gets rewritten and the thing that used to run
  beside it is in nobody's head.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.30.0

## 0.29.0

### Minor Changes

- Finish a catalog in one import sweep instead of roughly thirty products of it.

  `channel/import-catalog` imported about thirty products and then died: on a
  Cloudflare Worker every query on the job path is its own HTTPS subrequest —
  roughly 320 per imported product — so an unbounded import exhausts the
  per-invocation subrequest cap and fails on whichever query comes next.

  `importCatalog` now takes `options: { maxItems }` and reports `exhausted`. It is
  overloaded, so the unbounded signature is unchanged and carries no `exhausted`,
  and every existing caller is untouched. The resume position is carried in
  `connectedStores.catalogCursor` as `{ pageCursor, offset }`, because a connector
  may return a whole catalog in one page and a cursor that can only name a page
  cannot resume inside one; a legacy bare cursor still parses. Resumption skips in
  memory before anything is converged, so a batch's cost does not grow with the
  catalog behind it. The task enqueues its own continuation until the catalog is
  exhausted, and a bounded invocation succeeds rather than erroring, so a real
  failure stays distinguishable from normal progress.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.29.0

## 0.28.0

### Minor Changes

- [#109](https://github.com/asyncdotengineering/porulle/pull/109) [`94eaa29`](https://github.com/asyncdotengineering/porulle/commit/94eaa29d73a136c4118d2c89c968d3595646b548) Thanks [@octalpixel](https://github.com/octalpixel)! - Tie `channel_entity_map`'s identity to the entity it names.

  `channel_entity_map` was the importer's only record of identity and nothing connected it to the
  `sellable_entities` row it pointed at, which made an interrupted catalog import unrecoverable:

  - `entity_id` now carries a foreign key to `sellable_entities` with `ON DELETE CASCADE`. Deleting an
    entity previously left its `kind='variant'` map rows dangling, and because those rows hold the
    unique `(store_id, kind, external_id)` slot, the product could never be imported again — so the
    obvious operator repair made the situation permanently worse.
  - A new entity and its `kind='entity'` map row are now written in one transaction, through
    `catalog.create`'s transaction context. The map row is inserted with a sentinel `sync_hash` that
    no real hash can equal, so an import interrupted mid-item re-converges on the next run instead of
    being skipped as unchanged.
  - The identity check reads the map row and the entity together and resolves divergence in both
    directions: a mapping whose entity is gone is cleared rather than skipped for ever, and an entity
    on this store with the item's slug and no mapping is adopted rather than colliding. Previously
    that collision returned an error from `convergeCatalogItems`, aborting the entire import run
    rather than one item.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.28.0

## 0.27.0

### Patch Changes

- Updated dependencies [[`687c7df`](https://github.com/asyncdotengineering/porulle/commit/687c7dfb546b023a9686b4af3ed446719b16b2fc)]:
  - @porulle/core@0.27.0

## 0.26.0

### Patch Changes

- Updated dependencies [[`8fd3716`](https://github.com/asyncdotengineering/porulle/commit/8fd3716a5fb5974c4a2b55f2d9a6bfecd6855a4a)]:
  - @porulle/core@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies [[`45b8c18`](https://github.com/asyncdotengineering/porulle/commit/45b8c18fa6ab40664794c0e8c7cefb69d60ba69c)]:
  - @porulle/core@0.25.0

## 0.24.1

### Patch Changes

- Updated dependencies [[`37c51fe`](https://github.com/asyncdotengineering/porulle/commit/37c51feb3dfad82fd6cf8e63dc18b07ea1b5caf5)]:
  - @porulle/core@0.24.1

## 0.24.0

### Patch Changes

- Updated dependencies [[`6832853`](https://github.com/asyncdotengineering/porulle/commit/6832853d83b02b5ba83c8e4008e4ec36b5e210eb)]:
  - @porulle/core@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [[`cf30ee4`](https://github.com/asyncdotengineering/porulle/commit/cf30ee485b8050f393452a1bed7adf3e2bacc558)]:
  - @porulle/core@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [[`0a719cd`](https://github.com/asyncdotengineering/porulle/commit/0a719cd9cbf6836f513b642e566e82d16ea3e97c)]:
  - @porulle/core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [[`f6d69fb`](https://github.com/asyncdotengineering/porulle/commit/f6d69fbe64165b2e9a6bd892ba433f69273f8dee)]:
  - @porulle/core@0.21.0

## 0.20.3

### Patch Changes

- Updated dependencies [[`17f743c`](https://github.com/asyncdotengineering/porulle/commit/17f743c2c4a7c08f111561748d140f84c214a60d)]:
  - @porulle/core@0.20.3

## 0.20.2

### Patch Changes

- Updated dependencies [[`ad671d2`](https://github.com/asyncdotengineering/porulle/commit/ad671d223368be15e1517917527dc2aa9c0f105e)]:
  - @porulle/core@0.20.2

## 0.20.1

### Patch Changes

- Updated dependencies [[`8ba7ebf`](https://github.com/asyncdotengineering/porulle/commit/8ba7ebfe90286c9bbc07651458c596aaa004b070)]:
  - @porulle/core@0.20.1

## 0.20.0

### Patch Changes

- Updated dependencies [[`e99bf87`](https://github.com/asyncdotengineering/porulle/commit/e99bf873d09fcb00bae42845b04f23e126e1293c)]:
  - @porulle/core@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [[`d98a0cf`](https://github.com/asyncdotengineering/porulle/commit/d98a0cf04578f4c89a758a3544a5a7bc99e9444c)]:
  - @porulle/core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [[`7ca0da4`](https://github.com/asyncdotengineering/porulle/commit/7ca0da4237e05f890d403397d839eccc27bb5900)]:
  - @porulle/core@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [[`4bc5a61`](https://github.com/asyncdotengineering/porulle/commit/4bc5a6137a01a2f221c4d1ba0c8d22d7e80b7f56)]:
  - @porulle/core@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`983bc69`](https://github.com/asyncdotengineering/porulle/commit/983bc696af361445cf5d19b4d69b1a9f4a25fb83)]:
  - @porulle/core@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [[`dd59c5c`](https://github.com/asyncdotengineering/porulle/commit/dd59c5cd0d456d90b0cfb0af6b744a2520dc8f57)]:
  - @porulle/core@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [[`3f1de20`](https://github.com/asyncdotengineering/porulle/commit/3f1de204f0ebb07f634fe702ddc8a6f1d6fd7f22), [`0583eab`](https://github.com/asyncdotengineering/porulle/commit/0583eab02f80869f3aba3fdc2ae847712cbd6959), [`f476b2c`](https://github.com/asyncdotengineering/porulle/commit/f476b2c2687dc4bed24de65a1ab1abdf08853066), [`32136d4`](https://github.com/asyncdotengineering/porulle/commit/32136d49df43995e167e1198d1b768976e1eb85f)]:
  - @porulle/core@0.14.0

## 0.13.0

### Patch Changes

- [`d6f27f6`](https://github.com/asyncdotengineering/porulle/commit/d6f27f6b24cb0de70b77529f81d0677d0b235a5f) Thanks [@octalpixel](https://github.com/octalpixel)! - **Breaking:** `resolveOrgId` no longer consults the boot-time `auth.defaultOrganizationId` before strict resolution. An actor-less call with strict org resolution enabled now throws `OrgResolutionError` where it previously resolved to the configured default organization.

  Explicit `defaultOrgId` arguments and actor `organizationId` are unchanged. Set `auth.strictOrgResolution: false` or `STRICT_ORG_RESOLUTION=false` to restore the previous behaviour where the boot default answers actor-less calls.

  `resolveOrgIdForCommerce(actor, config)` is the sanctioned migration path for callers that hold `CommerceConfig`. Hand-built `HookContext` values should thread `commerceConfig`; without it, an orgless actor throws under strict resolution.

  Published plugin packages now use the same config-aware organization resolution, including checkout hooks and plugin routes, so upgrading core and these plugins together preserves actor-less requests on deployments that declare a default organization.

- Updated dependencies [[`6cfb51d`](https://github.com/asyncdotengineering/porulle/commit/6cfb51debf27bb2f9bac26320d95414bf3443905), [`98e75bb`](https://github.com/asyncdotengineering/porulle/commit/98e75bb0222d9079589d97dca74de0f0dda4e12c), [`8c2c116`](https://github.com/asyncdotengineering/porulle/commit/8c2c1160acf87b981b3be8606918cde057fed833), [`4f9e5b9`](https://github.com/asyncdotengineering/porulle/commit/4f9e5b939b72849b943de6fe2d2751dac8d6caba), [`5ee7ae3`](https://github.com/asyncdotengineering/porulle/commit/5ee7ae3628acb29ea56738423c8cfe5e10d26182), [`0948324`](https://github.com/asyncdotengineering/porulle/commit/0948324c22f1468dfeb73707f6f77d182bc58494), [`54bf6cf`](https://github.com/asyncdotengineering/porulle/commit/54bf6cfcb5f45b46cecdd9a1568a104ae647817c), [`f36de3a`](https://github.com/asyncdotengineering/porulle/commit/f36de3a4524c67eb79badeeb2a33f3502c75bf18), [`cf611f9`](https://github.com/asyncdotengineering/porulle/commit/cf611f9f6b21a4dd3eaee7e3cab8c9f7d2faf431), [`7688ce2`](https://github.com/asyncdotengineering/porulle/commit/7688ce2eb4e1eea74a9ec0bfab90cdb74078bcc6), [`bc5c825`](https://github.com/asyncdotengineering/porulle/commit/bc5c825919d3f0cbbf4849cdefb72b61c430fb0d), [`d6f27f6`](https://github.com/asyncdotengineering/porulle/commit/d6f27f6b24cb0de70b77529f81d0677d0b235a5f)]:
  - @porulle/core@0.13.0

## 0.12.0

### Minor Changes

- Complete the outbound catalog push path: Porulle can now write catalog data back to a connected store, not only read from it.

  **Both adapters implement `pushCatalog`.** Shopify writes native product fields and metafields in a Porulle-owned namespace, adds the `write_products` scope, and resolves push capability per store from the scopes that store actually granted — a store connected before the scope existed fails closed with a non-retriable error naming the re-authorisation route rather than 403ing forever. WooCommerce writes native fields, `meta_data` under a Porulle prefix, and global `pa_*` taxonomy attributes for fields marked filterable, since only those drive layered navigation. Both resolve placement from the payload's intent plus its remote key, and neither will guess a remote key it was not given.

  Three WooCommerce write semantics are handled explicitly because getting them wrong destroys merchant data: the product `attributes` array is replaced wholesale on update, so it is read-merge-written; underscore-prefixed meta keys are rerouted by WooCommerce to first-class property setters, so the Porulle prefix is enforced structurally; and the batch endpoint reports per-item failures inside an HTTP 200, so its body is parsed rather than its status trusted. Image pushes carry the imported attachment id and merge against the current gallery instead of rebuilding it.

  **Catalog writes are triggered, previewable, and reversible by a human.** A change to a platform-owned field enqueues a push for the stores that map the entity, skipping writes that originated from channel convergence so an import cannot bounce straight back out. `POST /api/channels/stores/:id/push-catalog/preview` returns the per-field diff a push would apply, assembled by the same builder the job uses, and distinguishes a remote value that is absent from one that was never read.

  **A shared field that changes on both sides now waits for a person.** Convergence holds the field, records both values, and surfaces the conflict for review at `GET /api/channels/conflicts`; resolving it applies the chosen value without reassigning ownership, so the field stays shared and can conflict again.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.12.0

## 0.11.0

### Minor Changes

- Catalog data-quality primitives, lossless channel import, and the outbound catalog contract.

  **Catalog.** Custom-field values are now updatable and carry provenance: `source`, `status` (proposed/approved/rejected), `confidence`, `evidence`, `locale`, and approval stamps, with one approved value per (entity, field, locale). A review workflow ships whole: approve/reject endpoints that displace the live value atomically and preserve evidence, an org-scoped proposal queue, and `?include=customFields` on entity reads returning approved rows. `select` fields enforce their declared options exact-match. Runtime entity field definitions layer over code config with admin REST and archive-never-delete semantics. Every catalog mutation writes a full entity revision in the same transaction, with true restore, per-entity monotonic numbering, and org-scoped retention trim. Media assets carry an origin (merchant/generated/imported) with a derivation link, and entity-media uniqueness is enforced per level.

  **Search.** `SearchFilters.attributes` and `SearchDocument.attributes` add attribute filtering and facets (AND across names, OR within one), opt-in per field via `filterable`, indexing approved values only — implemented in the in-memory engine, `adapter-pg-search` (parameterized jsonb), and `adapter-meilisearch` (union-safe filterable settings). The REST search route accepts repeatable `attr.<name>` parameters with an allowlisted grammar.

  **Channels.** `ChannelCatalogItem` widens to the full catalog shape — per-locale attributes, images, option axes, tags, brand, categories, status, and variant prices with compare-at — while staying structurally unable to express checkout state. Both connectors import the full payloads their platforms return, with currency-gated minor-unit prices. Convergence writes real catalog tables idempotently and merges metadata per key. A resumable per-store backfill (REST, durable job, and `porulle channel:backfill`) upgrades catalogs imported before this release. Per-field catalog ownership (`platform`/`store`/`shared`) with deterministic precedence governs every inbound path, holding shared conflicts persistently; connecting a store never implies catalog write access, and per-store placement mappings resolve at read time over provider defaults. The `ChannelConnector` contract gains an optional `pushCatalog` capability with intent-based payloads, per-item outcomes with prior remote values, and a platform-owned-only assembly — the write paths land in a following release.

  Consumer migrations for the schema additions are documented per feature in the repository's `docs/migration-*.md` files. PostgreSQL 15+ is now required.

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.11.0

## 0.10.8

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.8

## 0.10.6

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.6

## 0.10.5

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.5

## 0.10.4

### Patch Changes

- Updated dependencies [[`26a5a72`](https://github.com/asyncdotengineering/porulle/commit/26a5a722ae2e2a94d284e71f8e824ab2c985cce0)]:
  - @porulle/core@0.10.4

## 0.10.3

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.3

## 0.10.2

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.2

## 0.10.1

### Patch Changes

- Updated dependencies []:
  - @porulle/core@0.10.1

## 0.10.0

### Minor Changes

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add verified channel webhooks, provider subscription registration, mirror convergence, guarded cross-boundary refund approval, and per-store catalog/inventory reconciliation with drift reporting.

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add Shopify and WooCommerce catalog synchronization plus paid order injection with transparent customer shipping details, remote status confirmation, and tiered failed-export handling.

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`8f8c564`](https://github.com/asyncdotengineering/porulle/commit/8f8c564deb399a86c50d27d8ca07e5334888bf30) Thanks [@octalpixel](https://github.com/octalpixel)! - Add generic one-click store onboarding: Shopify OAuth and WooCommerce `/wc-auth` endpoint flows via new engine-plugin routes (`/api/channels/oauth/{provider}/start` + `/callback`), signed single-use callback state, and connector `buildAuthUrl`/`completeAuth` methods — alongside the existing credential-paste path. Add Shopify mandatory GDPR compliance webhook ingress: `POST /api/channels/compliance/{provider}` unauthenticated route, app-secret HMAC verification (`verifyAppWebhook`), `shop_domain` store resolution, and idempotent dispatch to existing redaction methods (`customers/data_request`, `customers/redact`, `shop/redact`).

- [#77](https://github.com/asyncdotengineering/porulle/pull/77) [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce) Thanks [@octalpixel](https://github.com/octalpixel)! - Add externally sourced catalog provenance, store-scoped SKU uniqueness, the core channel connector contract, and the standalone channel connector engine plugin, including mandatory pre-payment live stock validation for channel checkout lines.

### Patch Changes

- [#78](https://github.com/asyncdotengineering/porulle/pull/78) [`bcd6751`](https://github.com/asyncdotengineering/porulle/commit/bcd6751050133d3546d303f4f9a6b95ad716530a) Thanks [@octalpixel](https://github.com/octalpixel)! - Fan out Shopify compliance redaction across every connected store that shares a `shop_domain`. `customers/redact` / `shop/redact` / `customers/data_request` now resolve all matching stores (via `getStoresByDomain`) and apply to each, so PII is erased on every copy rather than only the first match.

- Updated dependencies [[`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce), [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce), [`8f8c564`](https://github.com/asyncdotengineering/porulle/commit/8f8c564deb399a86c50d27d8ca07e5334888bf30), [`ff3d5e6`](https://github.com/asyncdotengineering/porulle/commit/ff3d5e6e876f090119fd025aa6b5499f0dccd9fb), [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce), [`22e0be4`](https://github.com/asyncdotengineering/porulle/commit/22e0be4eca991f78aed7f458306a399c9dc7c8ce)]:
  - @porulle/core@0.10.0
