import { resolveOrgIdForCommerce } from "../../auth/org.js";
import { assertPermission } from "../../auth/permissions.js";
import type { Actor } from "../../auth/types.js";
import type { CommerceConfig } from "../../config/types.js";
import {
  CommerceInventoryRecordNotFoundError,
  CommerceNotFoundError,
  CommerceValidationError,
  INVENTORY_RECORD_NOT_FOUND_MESSAGE,
  toCommerceError,
} from "../../kernel/errors.js";
import { runAfterHooks } from "../../kernel/hooks/executor.js";
import { createModuleHookContext } from "../../kernel/hooks/create-context.js";
import type { HookContext } from "../../kernel/hooks/types.js";
import type { HookRegistry } from "../../kernel/hooks/registry.js";
import { Err, Ok, type Result } from "../../kernel/result.js";
import type { DatabaseAdapter } from "../../kernel/database/adapter.js";
import { createTxContext, type TxContext } from "../../kernel/database/tx-context.js";
import {
  InventoryRepository,
  type Warehouse,
  type InventoryLevel,
  type InventoryLevelInsert,
} from "./repository/index.js";

type InventoryLevelInsertRow = InventoryLevelInsert;

/** What `inventory.afterAdjustMany` announces: the page's CHANGED levels, grouped by product. */
export interface InventoryAdjustManyResult {
  organizationId: string;
  entities: Array<{ entityId: string; levels: InventoryLevel[] }>;
}

/**
 * What `inventory.afterAvailabilityChange` announces: one (entity, variant) whose AVAILABLE quantity a write changed without
 * an adjust — a reservation, its release, or a fulfillment deduction. Adjusts announce `afterAdjust` / `afterAdjustMany`.
 */
export interface InventoryAvailabilityChange {
  organizationId: string;
  entityId: string;
  variantId: string | null;
  operation: "reserve" | "release" | "fulfillment";
}

export type { InventoryAdjustInput, InventoryReserveInput, InventoryReleaseInput } from "./schemas.js";
import type { InventoryAdjustInput, InventoryReserveInput, InventoryReleaseInput } from "./schemas.js";

export interface InventoryServiceDeps {
  repository: InventoryRepository;
  hooks: HookRegistry;
  config: CommerceConfig;
  services: Record<string, unknown>;
  database: DatabaseAdapter;
}

function availabilityKey(entityId: string, variantId: string | null | undefined): string {
  return `${entityId}:${variantId ?? ""}`;
}

export class InventoryService {
  private readonly repo: InventoryRepository;

  constructor(private deps: InventoryServiceDeps) {
    this.repo = deps.repository;
  }

  private async withTransaction<T>(
    ctx: TxContext | undefined,
    fn: (tx: unknown) => Promise<T>,
  ): Promise<T> {
    if (ctx?.tx) return fn(ctx.tx);
    return this.deps.database.transaction(async (tx) => fn(tx));
  }

  private async pickWarehouse(
    actor?: Actor | null,
    ctx?: TxContext,
    orgIdOverride?: string,
  ): Promise<string> {
    const orgId =
      orgIdOverride ??
      resolveOrgIdForCommerce(actor ?? ctx?.actor ?? null, this.deps.config);
    const warehouses = await this.repo.findAllWarehouses(orgId, ctx);
    const sorted = warehouses.sort((a, b) => a.priority - b.priority);
    if (sorted.length > 0) {
      return sorted[0]!.id;
    }

    // Create default warehouse if none exists
    const defaultWarehouse = await this.repo.createWarehouse(
      {
        organizationId: orgId,
        name: "Default Warehouse",
        code: "DEFAULT",
        isActive: true,
        priority: 0,
        metadata: {},
      },
      ctx,
    );
    return defaultWarehouse.id;
  }

  /** Runs `inventory.afterAvailabilityChange` in the writer's transaction (for a hook marked in-transaction). */
  private async announceAvailabilityChange(
    change: InventoryAvailabilityChange,
    actor: Actor | null,
    tx: unknown,
  ): Promise<void> {
    const hooks = this.deps.hooks.resolve("inventory.afterAvailabilityChange");
    if (hooks.length === 0) return;
    const hookCtx: HookContext = createModuleHookContext("inventory", this.deps, actor, tx, { logScope: "inventory.availability" });
    await runAfterHooks(
      hooks as Parameters<typeof runAfterHooks>[0],
      null,
      change,
      "update",
      hookCtx,
      (hook) => this.deps.hooks.runsInTransaction(hook),
    );
  }

  async createWarehouse(
    input: Partial<Warehouse>,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<Warehouse>> {
    if (!input.name || !input.code) {
      return Err(
        new CommerceValidationError("Warehouse name and code are required."),
      );
    }

    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );

    const warehouse = await this.repo.createWarehouse(
      {
        organizationId: orgId,
        name: input.name,
        code: input.code,
        isActive: input.isActive ?? true,
        priority: input.priority ?? 0,
        metadata: input.metadata ?? {},
        ...(input.address !== undefined ? { address: input.address } : {}),
      },
      ctx,
    );

    return Ok(warehouse);
  }

  async listWarehouses(actor?: Actor | null, ctx?: TxContext): Promise<Result<Warehouse[]>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const warehouses = await this.repo.findAllWarehouses(orgId, ctx);
    return Ok(warehouses.sort((a, b) => a.priority - b.priority));
  }

  /** One pair through `getAvailableMany`. */
  async getAvailable(
    entityId: string,
    variantId?: string,
    ctx?: TxContext,
    actor?: Actor | null,
  ): Promise<Result<number>> {
    const result = await this.getAvailableMany([{ entityId, variantId: variantId ?? null }], actor, ctx);
    if (!result.ok) return result;
    return Ok(result.value.get(availabilityKey(entityId, variantId)) ?? 0);
  }

  /**
   * Available quantity for many (entity, variant) pairs in one read, keyed by
   * `${entityId}:${variantId ?? ""}`. Every requested pair has an entry; no stock rows reads as 0.
   */
  async getAvailableMany(
    items: Array<{ entityId: string; variantId?: string | null }>,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<Map<string, number>>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const pairs = items.map((i) => ({ entityId: i.entityId, variantId: i.variantId ?? null }));
    const available = new Map(pairs.map((p) => [availabilityKey(p.entityId, p.variantId), 0]));
    const rows = await this.repo.getAvailableQuantitiesByVariant(orgId, pairs, ctx);
    for (const row of rows) {
      const key = availabilityKey(row.entityId, row.variantId);
      if (available.has(key)) available.set(key, row.available);
    }
    return Ok(available);
  }

  async listLevels(
    params?: { warehouseId?: string; entityId?: string },
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<InventoryLevel[]>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    if (params?.entityId) {
      const levels = await this.repo.findLevelsByEntityId(
        orgId,
        params.entityId,
        ctx,
      );
      return Ok(levels);
    }
    if (params?.warehouseId) {
      const levels = await this.repo.findLevelsByWarehouseId(
        orgId,
        params.warehouseId,
        ctx,
      );
      return Ok(levels);
    }
    const levels = await this.repo.findAllLevels(orgId, ctx);
    return Ok(levels);
  }

  async checkMultiple(
    entityIds: string[],
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<Record<string, number>>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const data = await this.repo.getAvailableQuantities(orgId, entityIds, ctx);
    return Ok(data);
  }

  async getLevelsByEntityId(
    entityId: string,
    ctx?: TxContext,
    actor?: Actor | null,
  ): Promise<Result<InventoryLevel[]>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const levels = await this.repo.findLevelsByEntityId(orgId, entityId, ctx);
    return Ok(levels);
  }

  async reserve(
    input: InventoryReserveInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<void>> {
    if (input.quantity <= 0) {
      return Err(
        new CommerceValidationError(
          "Reservation quantity must be greater than zero.",
        ),
      );
    }

    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const warehouseId = input.warehouseId ?? (await this.pickWarehouse(actor, ctx));
    const performedBy = input.performedBy ?? actor?.userId ?? "system";
    const variantId = input.variantId ?? null;

    return this.withTransaction(ctx, async (tx) => {
      const txCtx = ctx?.tx ? ctx : createTxContext(tx, { actor: actor ?? null });
      const reserveResult = await this.repo.reserveWithLock(
        orgId,
        input.entityId,
        variantId,
        warehouseId,
        input.quantity,
        txCtx,
      );

      if (!reserveResult.ok) {
        return Err(
          reserveResult.reason === INVENTORY_RECORD_NOT_FOUND_MESSAGE
            ? new CommerceInventoryRecordNotFoundError()
            : new CommerceValidationError(reserveResult.reason),
        );
      }

      await this.repo.createMovement(
        {
          organizationId: orgId,
          entityId: input.entityId,
          warehouseId,
          type: "reservation",
          quantity: input.quantity,
          performedBy,
          referenceType: "order",
          referenceId: input.orderId,
          ...(input.variantId != null
            ? { variantId: input.variantId }
            : {}),
        },
        txCtx,
      );

      await this.announceAvailabilityChange(
        { organizationId: orgId, entityId: input.entityId, variantId, operation: "reserve" },
        actor ?? null,
        txCtx.tx,
      );
      return Ok(undefined);
    });
  }

  /**
   * Reserves stock for many items in a single transaction, resolving the
   * default warehouse once, locking rows in deterministic `(entityId, variantId)`
   * order to prevent deadlocks, and writing all reservation movements in one
   * multi-row insert.
   */
  async reserveMany(
    inputs: ReadonlyArray<InventoryReserveInput>,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<void>> {
    if (inputs.length === 0) return Ok(undefined);
    for (const item of inputs) {
      if (item.quantity <= 0) {
        return Err(
          new CommerceValidationError(
            "Reservation quantity must be greater than zero.",
          ),
        );
      }
    }

    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const needsDefaultWarehouse = inputs.some((item) => !item.warehouseId);
    const defaultWarehouseId = needsDefaultWarehouse
      ? await this.pickWarehouse(actor, ctx, orgId)
      : undefined;

    // Sort deterministically to eliminate cross-checkout lock-ordering deadlocks
    const ordered = [...inputs].sort((a, b) => {
      const entityCmp = a.entityId.localeCompare(b.entityId);
      if (entityCmp !== 0) return entityCmp;
      return (a.variantId ?? "").localeCompare(b.variantId ?? "");
    });

    let failure: Result<never> | null = null;
    try {
      await this.withTransaction(ctx, async (tx) => {
        const txCtx = ctx?.tx ? ctx : createTxContext(tx, { actor: actor ?? null });
        const movements: Array<{
          organizationId: string;
          entityId: string;
          warehouseId: string;
          type: "reservation";
          quantity: number;
          performedBy: string;
          referenceType: "order";
          referenceId: string;
          variantId?: string;
        }> = [];
        const changes: InventoryAvailabilityChange[] = [];

        for (const item of ordered) {
          const warehouseId = item.warehouseId ?? defaultWarehouseId!;
          const variantId = item.variantId ?? null;
          const performedBy = item.performedBy ?? actor?.userId ?? "system";

          const reserveResult = await this.repo.reserveWithLock(
            orgId,
            item.entityId,
            variantId,
            warehouseId,
            item.quantity,
            txCtx,
          );
          if (!reserveResult.ok) {
            failure = Err(
              reserveResult.reason === INVENTORY_RECORD_NOT_FOUND_MESSAGE
                ? new CommerceInventoryRecordNotFoundError()
                : new CommerceValidationError(reserveResult.reason),
            );
            throw new ReserveManyRollback();
          }

          movements.push({
            organizationId: orgId,
            entityId: item.entityId,
            warehouseId,
            type: "reservation",
            quantity: item.quantity,
            performedBy,
            referenceType: "order",
            referenceId: item.orderId,
            ...(item.variantId != null ? { variantId: item.variantId } : {}),
          });
          changes.push({
            organizationId: orgId,
            entityId: item.entityId,
            variantId,
            operation: "reserve",
          });
        }

        await this.repo.createMovements(movements, txCtx);
        for (const change of changes) {
          await this.announceAvailabilityChange(change, actor ?? null, txCtx.tx);
        }
      });
    } catch (err) {
      if (err instanceof ReserveManyRollback && failure !== null) {
        return failure;
      }
      throw err;
    }

    return Ok(undefined);
  }

  async release(
    input: InventoryReleaseInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<void>> {
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );
    const warehouseId = input.warehouseId ?? (await this.pickWarehouse(actor, ctx));
    const performedBy = input.performedBy ?? actor?.userId ?? "system";
    const variantId = input.variantId ?? null;

    const doRelease = async (txCtx: TxContext): Promise<Result<void>> => {
      const releaseResult = await this.repo.releaseWithLock(
        orgId,
        input.entityId,
        variantId,
        warehouseId,
        input.quantity,
        txCtx,
      );

      if (!releaseResult.ok) {
        return Err(
          releaseResult.reason === INVENTORY_RECORD_NOT_FOUND_MESSAGE
            ? new CommerceInventoryRecordNotFoundError()
            : new CommerceValidationError(releaseResult.reason),
        );
      }

      await this.repo.createMovement(
        {
          organizationId: orgId,
          entityId: input.entityId,
          warehouseId,
          type: "release",
          quantity: input.quantity,
          performedBy,
          referenceType: "order",
          referenceId: input.orderId,
          ...(input.variantId != null
            ? { variantId: input.variantId }
            : {}),
        },
        txCtx,
      );

      await this.announceAvailabilityChange(
        { organizationId: orgId, entityId: input.entityId, variantId, operation: "release" },
        actor ?? null,
        txCtx.tx,
      );
      return Ok(undefined);
    };

    return this.withTransaction(ctx, async (tx) => {
      const txCtx = ctx?.tx ? ctx : createTxContext(tx, { actor: actor ?? null });
      return doRelease(txCtx);
    });
  }

  /**
   * Adjust inventory with optional add/remove/set modes, returning before /
   * after / delta and the movement id. `mode` omitted ⇒ signed-delta (legacy)
   * behavior using `adjustment`. `remove` clamps at 0; `set` writes an absolute
   * value. The lock, compute, write, and movement all happen in one transaction
   * so concurrent adjustments can't lose updates.
   */
  async adjustDetailed(
    input: InventoryAdjustInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<
    Result<{
      level: InventoryLevel;
      before: number;
      after: number;
      delta: number;
      movementId: string;
    }>
  > {
    try {
      assertPermission(actor ?? null, "inventory:adjust");
    } catch (error) {
      return Err(toCommerceError(error));
    }

    // Cross-field validation: mode form needs `amount`; legacy form needs `adjustment`.
    if (input.mode) {
      if (input.amount === undefined) {
        return Err(new CommerceValidationError("`amount` is required when `mode` is set."));
      }
    } else if (input.adjustment === undefined) {
      return Err(new CommerceValidationError("`adjustment` is required when `mode` is omitted."));
    }

    const warehouseId = input.warehouseId ?? (await this.pickWarehouse(actor, ctx));
    const variantId = input.variantId ?? null;
    const performedBy = input.performedBy ?? actor?.userId ?? "system";

    const doAdjust = async (txCtx: TxContext) => {
      const orgId = resolveOrgIdForCommerce(actor ?? txCtx.actor ?? null, this.deps.config);

      // Lock the level first so `before` and the write are atomic.
      const existing = await this.repo.findLevelForUpdate(
        orgId,
        input.entityId,
        variantId,
        warehouseId,
        txCtx,
      );
      const before = existing?.quantityOnHand ?? 0;

      const amount = input.amount ?? 0;
      let effectiveAdjustment: number;
      switch (input.mode) {
        case "add":
          effectiveAdjustment = amount;
          break;
        case "remove":
          effectiveAdjustment = -amount;
          break;
        case "set":
          effectiveAdjustment = amount - before;
          break;
        default:
          effectiveAdjustment = input.adjustment ?? 0;
          break;
      }

      let level: InventoryLevel;
      if (existing) {
        // Row-locked atomic SQL increment (GREATEST(0, qoh + delta)).
        const lockResult = await this.repo.adjustWithLock(
          orgId,
          input.entityId,
          variantId,
          warehouseId,
          effectiveAdjustment,
          txCtx,
        );
        level = lockResult.ok ? lockResult.level : existing;
      } else {
        // No existing level — create is safe; unique index on
        // (entityId, variantId, warehouseId) prevents duplicate inserts.
        level = await this.repo.createLevel(
          {
            organizationId: orgId,
            entityId: input.entityId,
            warehouseId,
            quantityOnHand: Math.max(0, effectiveAdjustment),
            quantityReserved: 0,
            quantityIncoming: 0,
            ...(input.variantId !== undefined ? { variantId: input.variantId } : {}),
          },
          txCtx,
        );
      }

      const after = level.quantityOnHand;
      const delta = after - before;

      const movement = await this.repo.createMovement(
        {
          organizationId: orgId,
          entityId: input.entityId,
          warehouseId,
          type: "adjustment",
          quantity: delta,
          reason: input.reason,
          performedBy,
          ...(input.variantId !== undefined ? { variantId: input.variantId } : {}),
          ...(input.referenceType !== undefined ? { referenceType: input.referenceType } : {}),
          ...(input.referenceId !== undefined ? { referenceId: input.referenceId } : {}),
        },
        txCtx,
      );

      const hookCtx: HookContext = createModuleHookContext("inventory", this.deps, actor ?? null, txCtx.tx, { logScope: "inventory.adjust" });

      const afterHooks = this.deps.hooks.resolve("inventory.afterAdjust");
      await runAfterHooks(
        afterHooks as Parameters<typeof runAfterHooks>[0],
        null,
        level,
        "update",
        hookCtx,
        (hook) => this.deps.hooks.runsInTransaction(hook),
      );

      return Ok({ level, before, after, delta, movementId: movement.id });
    };

    return this.withTransaction(ctx, async (tx) => {
      const txCtx = ctx?.tx ? ctx : createTxContext(tx, { actor: actor ?? null });
      return doAdjust(txCtx);
    });
  }

  /**
   * Back-compat wrapper: adjust inventory and return just the level. Existing
   * callers and the signed-delta `adjustment` form are unchanged.
   */
  async adjust(
    input: InventoryAdjustInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<InventoryLevel>> {
    const result = await this.adjustDetailed(input, actor, ctx);
    return result.ok ? Ok(result.value.level) : result;
  }

  /**
   * Set inventory to an absolute quantity (not a delta).
   *
   * Used by external store webhooks where the source system reports
   * the current stock level (e.g., Shopify sends `{ available: 6 }`).
   * Computes the delta internally so audit movements stay correct.
   */
  async setAbsolute(
    input: {
      entityId: string;
      quantity: number;
      warehouseId?: string;
      variantId?: string;
      reason?: string;
    },
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<InventoryLevel>> {
    const warehouseId = input.warehouseId ?? (await this.pickWarehouse(actor, ctx));
    const orgId = resolveOrgIdForCommerce(
      actor ?? ctx?.actor ?? null,
      this.deps.config,
    );

    const existingLevel = await this.repo.findLevelByKey(
      orgId,
      input.entityId,
      warehouseId,
      input.variantId,
      ctx,
    );

    // Already at the quantity: nothing to record. A zero-delta adjust would still write a movement
    // and fire `inventory.afterAdjust`, and a periodic reconcile then re-announces every level it
    // walked — 1,243 of them on one sim reconcile, each one a downstream re-projection.
    // The permission still gates it, so a caller without `inventory:adjust` is refused either way.
    if (existingLevel && existingLevel.quantityOnHand === input.quantity) {
      try {
        assertPermission(actor ?? null, "inventory:adjust");
      } catch (error) {
        return Err(toCommerceError(error));
      }
      return Ok(existingLevel);
    }

    const currentOnHand = existingLevel?.quantityOnHand ?? 0;
    const delta = input.quantity - currentOnHand;

    // Delegate to adjust() so hooks, movements, and permission checks are consistent
    return this.adjust(
      {
        entityId: input.entityId,
        warehouseId,
        adjustment: delta,
        reason: input.reason ?? "External store absolute inventory sync",
        ...(input.variantId !== undefined ? { variantId: input.variantId } : {}),
      },
      actor,
      ctx,
    );
  }

  /**
   * `setAbsolute` for a whole page of levels, set-based — the inventory sync's write.
   *
   * setAbsolute per level is a permission check, a row lock, a clamped write, a movement row and an
   * `inventory.afterAdjust` each: a 27k-variant store synced at ~20 levels per Workflow step and
   * every changed variant re-marked its product. This keeps the same invariants in a CONSTANT
   * number of statements per call:
   *  - `inventory:adjust` is asserted once for the page (refused → nothing is written);
   *  - the default warehouse (`pickWarehouse`) and the actor's org, once;
   *  - an unchanged level writes nothing and is not announced; a missing level is created;
   *  - quantities clamp at 0 (as `GREATEST(0, …)` does) and `version` is bumped;
   *  - one `adjustment` movement per changed level, carrying its delta.
   * It announces the page ONCE through `inventory.afterAdjustMany`, grouped by product — NOT
   * `inventory.afterAdjust` per level. Core's audit and webhook subscribers handle the bulk hook,
   * so every change is still audited and delivered; a plugin that subscribes to `afterAdjust` must
   * also subscribe to `afterAdjustMany` (the kernel refuses to boot otherwise).
   */
  async setAbsoluteMany(
    rows: ReadonlyArray<{ entityId: string; variantId?: string | undefined; quantity: number }>,
    actor?: Actor | null,
    ctx?: TxContext,
    options: { reason?: string } = {},
  ): Promise<Result<InventoryAdjustManyResult>> {
    try {
      assertPermission(actor ?? null, "inventory:adjust");
    } catch (error) {
      return Err(toCommerceError(error));
    }
    const orgId = resolveOrgIdForCommerce(actor ?? ctx?.actor ?? null, this.deps.config);
    if (rows.length === 0) return Ok({ organizationId: orgId, entities: [] });
    const warehouseId = await this.pickWarehouse(actor, ctx);
    const reason = options.reason ?? "External store absolute inventory sync";
    const performedBy = actor?.userId ?? "system";
    const keyOf = (entityId: string, variantId: string | null) => `${entityId}\u0000${variantId ?? ""}`;

    const write = async (txCtx: TxContext): Promise<InventoryAdjustManyResult> => {
      const entityIds = [...new Set(rows.map((row) => row.entityId))];
      const existing = new Map((await this.repo.findLevelsForUpdate(orgId, warehouseId, entityIds, txCtx))
        .map((level) => [keyOf(level.entityId, level.variantId), level]));
      const updates: Array<{ id: string; quantity: number; before: number }> = [];
      const inserts: InventoryLevelInsertRow[] = [];
      const seen = new Set<string>();
      for (const row of rows) {
        const key = keyOf(row.entityId, row.variantId ?? null);
        if (seen.has(key)) continue;
        seen.add(key);
        const quantity = Math.max(0, row.quantity);
        const level = existing.get(key);
        if (level === undefined) {
          inserts.push({
            organizationId: orgId, entityId: row.entityId, warehouseId, quantityOnHand: quantity,
            quantityReserved: 0, quantityIncoming: 0, ...(row.variantId !== undefined ? { variantId: row.variantId } : {}),
          });
        } else if (level.quantityOnHand !== quantity) {
          updates.push({ id: level.id, quantity, before: level.quantityOnHand });
        }
      }
      if (updates.length === 0 && inserts.length === 0) return { organizationId: orgId, entities: [] };

      const beforeById = new Map(updates.map((update) => [update.id, update.before]));
      const updated = await this.repo.setLevelQuantities(orgId, updates, txCtx);
      const created = await this.repo.createLevels(inserts, txCtx);
      const changed = [...updated, ...created];
      await this.repo.createMovements(changed.map((level) => ({
        organizationId: orgId,
        entityId: level.entityId,
        warehouseId,
        type: "adjustment" as const,
        quantity: level.quantityOnHand - (beforeById.get(level.id) ?? 0),
        reason,
        performedBy,
        ...(level.variantId !== null ? { variantId: level.variantId } : {}),
      })), txCtx);

      const byEntity = new Map<string, InventoryLevel[]>();
      for (const level of changed) byEntity.set(level.entityId, [...(byEntity.get(level.entityId) ?? []), level]);
      const result: InventoryAdjustManyResult = {
        organizationId: orgId,
        entities: [...byEntity].map(([entityId, levels]) => ({ entityId, levels })),
      };
      const hookCtx: HookContext = createModuleHookContext("inventory", this.deps, actor ?? null, txCtx.tx, { logScope: "inventory.adjustMany" });
      await runAfterHooks(
        this.deps.hooks.resolve("inventory.afterAdjustMany") as Parameters<typeof runAfterHooks>[0],
        null,
        result,
        "update",
        hookCtx,
        (hook) => this.deps.hooks.runsInTransaction(hook),
      );
      return result;
    };

    try {
      return Ok(await this.withTransaction(ctx, async (tx) => write(ctx?.tx ? ctx : createTxContext(tx, { actor: actor ?? null }))));
    } catch (error) {
      return Err(toCommerceError(error));
    }
  }

  /**
   * Deduct inventory on fulfillment (system-level, no permission check).
   *
   * Decrements quantityOnHand for fulfilled items. This is a system
   * operation triggered by order status → fulfilled, not a manual
   * stock adjustment. Creates a "fulfillment" type movement for audit.
   *
   * Net effect when paired with release():
   *   Before: on_hand=100, reserved=5, available=95
   *   After deduct+release: on_hand=95, reserved=0, available=95
   *
   * Stock imported from a connected store is NOT deducted: its count mirrors the store's available,
   * which the store already lowered when it accepted the order and does not lower again when it
   * ships. Deducting here took a second unit off the mirror for every sale (found on a real Shopify
   * store). The caller still releases the reservation.
   */
  async deductForFulfillment(
    input: {
      entityId: string;
      variantId?: string;
      warehouseId?: string;
      quantity: number;
      orderId: string;
      orgId?: string;
    },
    ctx?: TxContext,
  ): Promise<Result<void>> {
    const orgId =
      input.orgId ??
      resolveOrgIdForCommerce(ctx?.actor ?? null, this.deps.config);
    const warehouseId =
      input.warehouseId ?? (await this.pickWarehouse(null, ctx, orgId));
    const variantId = input.variantId ?? null;

    if (await this.repo.isStockOwnedByStore(orgId, input.entityId, ctx)) return Ok(undefined);

    const level = await this.repo.findLevelByKey(
      orgId,
      input.entityId,
      warehouseId,
      variantId != null ? variantId : undefined,
      ctx,
    );

    if (!level) {
      // No inventory record — nothing to deduct
      return Ok(undefined);
    }

    const newOnHand = Math.max(0, level.quantityOnHand - input.quantity);
    await this.repo.updateLevel(
      orgId,
      level.id,
      { quantityOnHand: newOnHand },
      ctx,
    );

    await this.repo.createMovement(
      {
        organizationId: orgId,
        entityId: input.entityId,
        warehouseId,
        type: "fulfillment",
        quantity: -input.quantity,
        performedBy: "system",
        referenceType: "order",
        referenceId: input.orderId,
        ...(variantId != null ? { variantId } : {}),
      },
      ctx,
    );

    await this.announceAvailabilityChange(
      { organizationId: orgId, entityId: input.entityId, variantId, operation: "fulfillment" },
      ctx?.actor ?? null,
      ctx?.tx ?? null,
    );
    return Ok(undefined);
  }

  async setUnitCost(
    entityId: string,
    warehouseId: string,
    unitCost: number,
    variantId?: string,
    ctx?: TxContext,
  ): Promise<Result<InventoryLevel>> {
    const orgId = resolveOrgIdForCommerce(
      ctx?.actor ?? null,
      this.deps.config,
    );
    const level = await this.repo.findLevelByKey(
      orgId,
      entityId,
      warehouseId,
      variantId,
      ctx,
    );
    if (!level) {
      return Err(
        new CommerceNotFoundError(
          `Inventory level not found for entity ${entityId} at warehouse ${warehouseId}.`,
        ),
      );
    }
    const updated = await this.repo.updateLevel(
      orgId,
      level.id,
      { unitCost },
      ctx,
    );
    return Ok(updated!);
  }
}

class ReserveManyRollback extends Error {
  constructor() {
    super("reserveMany rollback");
    this.name = "ReserveManyRollback";
  }
}
