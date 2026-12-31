import type {
  CloudflareConcurrencyCoordinator,
  CloudflareJobPayload,
  WorkflowBinding,
  WorkflowStep,
} from "./index.js";
import { hashJobInput } from "./index.js";

const STALE_INSTANCE_STATUSES = new Set(["complete", "errored", "terminated"]);
const TURN_EVENT_TYPE = "porulle-turn";
const FIRST_TURN_WAIT_MS = 60_000;
const MAX_TURN_WAIT_MS = 3_600_000;
const SHARD_SIZE = 128;
const COORDINATOR_STEP = {
  retries: { limit: 3, delay: 1_000, backoff: "exponential" as const },
};

/** Each wait round costs two Workflow steps against the instance's step budget,
 * so the timeout doubles per round from one minute up to one hour: a waiter
 * still recovers from a holder that died without releasing, and a day-long
 * queue costs tens of steps rather than thousands. */
function turnWaitMs(round: number): number {
  return Math.min(FIRST_TURN_WAIT_MS * 2 ** round, MAX_TURN_WAIT_MS);
}

function coordinatorKey(payload: CloudflareJobPayload): string {
  return `${payload.organizationId}:${payload.taskSlug}:${payload.concurrencyKey}`;
}

export interface CoordinatorStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete?(key: string | string[]): Promise<unknown>;
}

/**
 * Legacy single-key state shape (<= 0.90.0) and sharded head state shape (>= 0.91.0).
 *
 * Sharding splits pending queues across bounded 128-entry KV pages (`:p:<page>`)
 * so each KV value stays ~5 KiB (25x below Cloudflare's hard 128 KiB DO KV value
 * limit) and both enqueue and release are O(1) instead of O(P^2).
 */
interface CoordinatorHeadState {
  /** Legacy inline pending list from <= 0.90.0; drained & cleared on first write. */
  pending?: string[];
  running: string | null;
  /** Hash of `payload.input` for pending superseding instances — only written when `supersedes: true`. */
  pendingHashes?: Record<string, string>;
  /** Sharded format markers (v2). */
  sharded?: true;
  headPage?: number;
  tailPage?: number;
}

/**
 * Pure per-key lock state machine behind `PorulleJobCoordinator`, kept free of
 * any `cloudflare:workers` dependency so it is directly unit-testable in Node
 * with an in-memory `CoordinatorStorage` and a fake `isStale` check.
 */
export class JobCoordinatorLogic {
  constructor(private readonly storage: CoordinatorStorage) {}

  private storageKey(key: string): string {
    return `porulle-job-coordinator:${key}`;
  }

  private shardKey(key: string, page: number): string {
    return `porulle-job-coordinator:${key}:p:${page}`;
  }

  private async getHead(key: string): Promise<CoordinatorHeadState> {
    const existing = await this.storage.get<CoordinatorHeadState>(this.storageKey(key));
    if (!existing) {
      return {
        running: null,
        pendingHashes: {},
        sharded: true,
        headPage: 0,
        tailPage: 0,
      };
    }
    return {
      ...existing,
      pendingHashes: existing.pendingHashes ?? {},
    };
  }

  private async putHead(key: string, state: CoordinatorHeadState): Promise<void> {
    await this.storage.put(this.storageKey(key), state);
  }

  private async getShard(key: string, page: number): Promise<string[]> {
    return (await this.storage.get<string[]>(this.shardKey(key, page))) ?? [];
  }

  private async putShard(key: string, page: number, items: string[]): Promise<void> {
    await this.storage.put(this.shardKey(key, page), items);
  }

  private async deleteShards(key: string, fromPage: number, toPage: number): Promise<void> {
    if (toPage < fromPage) return;
    const keys: string[] = [];
    for (let p = fromPage; p <= toPage; p += 1) keys.push(this.shardKey(key, p));
    if (this.storage.delete) {
      await this.storage.delete(keys);
    } else {
      for (const k of keys) await this.storage.put(k, []);
    }
  }

  /** Migrates a legacy inline `pending: string[]` head row into bounded shards if present. */
  private async ensureSharded(
    key: string,
    head: CoordinatorHeadState,
  ): Promise<Required<Pick<CoordinatorHeadState, "running" | "pendingHashes" | "sharded" | "headPage" | "tailPage">>> {
    if (head.sharded) {
      return {
        running: head.running,
        pendingHashes: head.pendingHashes ?? {},
        sharded: true,
        headPage: head.headPage ?? 0,
        tailPage: head.tailPage ?? 0,
      };
    }
    const legacyPending = head.pending ?? [];
    let tailPage = 0;
    for (let i = 0; i < legacyPending.length; i += SHARD_SIZE) {
      await this.putShard(key, tailPage, legacyPending.slice(i, i + SHARD_SIZE));
      if (i + SHARD_SIZE < legacyPending.length) tailPage += 1;
    }
    const migrated = {
      running: head.running,
      pendingHashes: head.pendingHashes ?? {},
      sharded: true as const,
      headPage: 0,
      tailPage,
    };
    await this.putHead(key, migrated);
    return migrated;
  }

  private async readAllPending(
    key: string,
    head: CoordinatorHeadState,
  ): Promise<string[]> {
    if (!head.sharded) return head.pending ?? [];
    const from = head.headPage ?? 0;
    const to = head.tailPage ?? 0;
    const all: string[] = [];
    for (let p = from; p <= to; p += 1) {
      const shard = await this.getShard(key, p);
      if (shard.length > 0) all.push(...shard);
    }
    return all;
  }

  private async containsPending(
    key: string,
    head: CoordinatorHeadState,
    instanceId: string,
  ): Promise<boolean> {
    if (!head.sharded) return (head.pending ?? []).includes(instanceId);
    const from = head.headPage ?? 0;
    const to = head.tailPage ?? 0;
    // Fast path: check tail shard first (most duplicate checks target recent enqueues)
    for (let p = to; p >= from; p -= 1) {
      const shard = await this.getShard(key, p);
      if (shard.includes(instanceId)) return true;
    }
    return false;
  }

  private async removePending(
    key: string,
    head: Required<Pick<CoordinatorHeadState, "running" | "pendingHashes" | "sharded" | "headPage" | "tailPage">>,
    instanceId: string,
  ): Promise<void> {
    for (let p = head.headPage; p <= head.tailPage; p += 1) {
      const shard = await this.getShard(key, p);
      const idx = shard.indexOf(instanceId);
      if (idx === -1) continue;
      const next = [...shard.slice(0, idx), ...shard.slice(idx + 1)];
      await this.putShard(key, p, next);
      return;
    }
  }

  /** First enqueue phase: storage only. */
  async enqueueRead(
    key: string,
    supersedes: boolean,
    instanceId: string,
    inputHash?: string,
  ): Promise<{ terminated: string[] } | { coalesceCandidate: string }> {
    const head = await this.getHead(key);
    if (supersedes && inputHash !== undefined) {
      const hashes = head.pendingHashes ?? {};
      for (const [pendingId, hash] of Object.entries(hashes)) {
        if (hash === inputHash) {
          if (await this.containsPending(key, head, pendingId)) {
            return { coalesceCandidate: pendingId };
          }
        }
      }
    }
    return this.commitEnqueue(key, supersedes, instanceId, inputHash, head);
  }

  /** Re-enter after the candidate was confirmed LIVE outside the gate. */
  async enqueueAfterLiveCandidate(
    key: string,
    candidate: string,
    supersedes: boolean,
    instanceId: string,
    inputHash?: string,
  ): Promise<{ terminated: string[]; coalescedInto?: string }> {
    const head = await this.getHead(key);
    if (
      supersedes &&
      inputHash !== undefined &&
      (head.pendingHashes ?? {})[candidate] === inputHash &&
      (await this.containsPending(key, head, candidate))
    ) {
      return { terminated: [], coalescedInto: candidate };
    }
    return this.commitEnqueue(key, supersedes, instanceId, inputHash, head);
  }

  /** Re-enter after the candidate was found STALE outside the gate. */
  async enqueueAfterStaleCandidate(
    key: string,
    supersedes: boolean,
    instanceId: string,
    inputHash?: string,
  ): Promise<{ terminated: string[] }> {
    const head = await this.getHead(key);
    return this.commitEnqueue(key, supersedes, instanceId, inputHash, head);
  }

  private async commitEnqueue(
    key: string,
    supersedes: boolean,
    instanceId: string,
    inputHash: string | undefined,
    rawHead: CoordinatorHeadState,
  ): Promise<{ terminated: string[] }> {
    const head = await this.ensureSharded(key, rawHead);

    if (supersedes) {
      const allPending = await this.readAllPending(key, head);
      const terminated = allPending.filter((id) => id !== instanceId);
      await this.deleteShards(key, head.headPage, head.tailPage);
      await this.putShard(key, 0, [instanceId]);
      const pendingHashes: Record<string, string> = {};
      if (inputHash !== undefined) pendingHashes[instanceId] = inputHash;
      await this.putHead(key, {
        running: head.running,
        pendingHashes,
        sharded: true,
        headPage: 0,
        tailPage: 0,
      });
      return { terminated };
    }

    // Non-superseding exclusive enqueue: O(1) tail-shard append, never stores unused pendingHashes.
    let tailPage = head.tailPage;
    let tail = await this.getShard(key, tailPage);
    if (tail.includes(instanceId)) {
      return { terminated: [] };
    }
    if (tail.length >= SHARD_SIZE) {
      tailPage += 1;
      tail = [instanceId];
    } else {
      tail = [...tail, instanceId];
    }
    await this.putShard(key, tailPage, tail);
    if (tailPage !== head.tailPage || !rawHead.sharded) {
      await this.putHead(key, {
        running: head.running,
        pendingHashes: head.pendingHashes,
        sharded: true,
        headPage: head.headPage,
        tailPage,
      });
    }
    return { terminated: [] };
  }

  /** First gate phase: storage only. */
  async acquireRead(
    key: string,
    instanceId: string,
  ): Promise<"granted" | { needsStaleCheck: string }> {
    const head = await this.getHead(key);
    if (head.running === instanceId) return "granted";
    if (head.running === null) {
      await this.grantKey(key, instanceId, head);
      return "granted";
    }
    return { needsStaleCheck: head.running };
  }

  /** Re-enter after a live holder was confirmed outside the gate. */
  async acquireWhenHolderLive(
    key: string,
    instanceId: string,
  ): Promise<"granted" | "pending"> {
    const head = await this.getHead(key);
    if (head.running === instanceId) return "granted";
    if (head.running === null) {
      await this.grantKey(key, instanceId, head);
      return "granted";
    }
    return this.enqueuePending(key, instanceId, head);
  }

  /** Re-enter after the holder was stale outside the gate. */
  async acquireAfterStale(
    key: string,
    instanceId: string,
    checkedHolderId: string,
  ): Promise<"granted" | "pending"> {
    const head = await this.getHead(key);
    if (head.running === instanceId) return "granted";
    if (head.running === checkedHolderId) {
      await this.grantKey(key, instanceId, head);
      return "granted";
    }
    return this.acquireWhenHolderLive(key, instanceId);
  }

  private async grantKey(
    key: string,
    instanceId: string,
    rawHead: CoordinatorHeadState,
  ): Promise<void> {
    const head = await this.ensureSharded(key, rawHead);
    await this.removePending(key, head, instanceId);
    const pendingHashes = { ...head.pendingHashes };
    delete pendingHashes[instanceId];
    await this.putHead(key, {
      running: instanceId,
      pendingHashes,
      sharded: true,
      headPage: head.headPage,
      tailPage: head.tailPage,
    });
  }

  private async enqueuePending(
    key: string,
    instanceId: string,
    rawHead: CoordinatorHeadState,
  ): Promise<"pending"> {
    const head = await this.ensureSharded(key, rawHead);
    if (await this.containsPending(key, head, instanceId)) return "pending";
    let tailPage = head.tailPage;
    let tail = await this.getShard(key, tailPage);
    if (tail.length >= SHARD_SIZE) {
      tailPage += 1;
      tail = [instanceId];
    } else {
      tail = [...tail, instanceId];
    }
    await this.putShard(key, tailPage, tail);
    if (tailPage !== head.tailPage || !rawHead.sharded) {
      await this.putHead(key, {
        running: head.running,
        pendingHashes: head.pendingHashes,
        sharded: true,
        headPage: head.headPage,
        tailPage,
      });
    }
    return "pending";
  }

  /** Releases the lock if `instanceId` holds it and hands it to the next
   * pending instance in O(1) amortized time by popping from the head shard. */
  async release(key: string, instanceId: string): Promise<{ next: string | null }> {
    const rawHead = await this.getHead(key);
    if (rawHead.running !== instanceId) return { next: null };
    const head = await this.ensureSharded(key, rawHead);

    let headPage = head.headPage;
    let nextId: string | null = null;

    while (headPage <= head.tailPage) {
      const shard = await this.getShard(key, headPage);
      if (shard.length === 0) {
        if (headPage < head.tailPage) {
          await this.deleteShards(key, headPage, headPage);
          headPage += 1;
          continue;
        }
        break;
      }
      const [first, ...rest] = shard;
      nextId = first ?? null;
      if (rest.length === 0 && headPage < head.tailPage) {
        await this.deleteShards(key, headPage, headPage);
        headPage += 1;
      } else {
        await this.putShard(key, headPage, rest);
      }
      break;
    }

    const pendingHashes = { ...head.pendingHashes };
    if (nextId) delete pendingHashes[nextId];

    // Reset page indices to 0 once fully drained so page numbers stay small.
    const drained = nextId === null;
    if (drained && head.tailPage > 0) {
      await this.deleteShards(key, headPage, head.tailPage);
    }
    await this.putHead(key, {
      running: nextId,
      pendingHashes: drained ? {} : pendingHashes,
      sharded: true,
      headPage: drained ? 0 : headPage,
      tailPage: drained ? 0 : head.tailPage,
    });
    return { next: nextId };
  }
}

/** What the Durable Object needs from the Workflow binding — satisfied by
 * Cloudflare's raw binding and by an adapted `WorkflowBinding` alike. */
export interface CoordinatorWorkflowBinding {
  get(id: string): Promise<{
    status(): Promise<{ status: string }>;
    sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
  }>;
}

export interface PorulleJobCoordinatorEnv {
  PORULLE_WORKFLOW: CoordinatorWorkflowBinding;
}

/** The subset of the real `DurableObjectState` this coordinator touches. */
export interface DurableObjectStateLike {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    delete?(key: string | string[]): Promise<unknown>;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

/** Subset of `DurableObjectState` for SQLite-backed Durable Objects (`new_sqlite_classes`). */
export interface SqlDurableObjectStateLike {
  storage: {
    sql: {
      exec<T extends Record<string, unknown> = Record<string, unknown>>(
        query: string,
        ...bindings: unknown[]
      ): Iterable<T>;
    };
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

type DurableObjectConstructor = abstract new (...args: any[]) => object;

/**
 * Builds the KV-sharded coordinator Durable Object on the app's own
 * `DurableObject` base class (zero Wrangler migration required for existing
 * deployments).
 */
export function porulleJobCoordinator<TBase extends DurableObjectConstructor>(
  Base: TBase,
) {
  abstract class PorulleJobCoordinator extends Base {
    readonly #logic: JobCoordinatorLogic;
    readonly #workflow: CoordinatorWorkflowBinding;
    readonly #state: DurableObjectStateLike;

    constructor(...args: any[]) {
      super(...args);
      const [ctx, env] = args as [DurableObjectStateLike, PorulleJobCoordinatorEnv];
      this.#state = ctx;
      this.#workflow = env.PORULLE_WORKFLOW;
      this.#logic = new JobCoordinatorLogic({
        get<T>(key: string) {
          return ctx.storage.get<T>(key);
        },
        put<T>(key: string, value: T) {
          return ctx.storage.put(key, value);
        },
        ...(ctx.storage.delete
          ? {
              delete(key: string | string[]) {
                return ctx.storage.delete!(key);
              },
            }
          : {}),
      });
    }

    async #isStale(instanceId: string): Promise<boolean> {
      try {
        const handle = await this.#workflow.get(instanceId);
        const { status } = await handle.status();
        return STALE_INSTANCE_STATUSES.has(status);
      } catch {
        return true;
      }
    }

    async enqueue(
      key: string,
      supersedes: boolean,
      instanceId: string,
      inputHash?: string,
    ): Promise<{ terminated: string[]; coalescedInto?: string }> {
      const first = await this.#state.blockConcurrencyWhile(() =>
        this.#logic.enqueueRead(key, supersedes, instanceId, inputHash),
      );
      if (!("coalesceCandidate" in first)) return first;
      const stale = await this.#isStale(first.coalesceCandidate);
      return this.#state.blockConcurrencyWhile(() =>
        stale
          ? this.#logic.enqueueAfterStaleCandidate(key, supersedes, instanceId, inputHash)
          : this.#logic.enqueueAfterLiveCandidate(
              key,
              first.coalesceCandidate,
              supersedes,
              instanceId,
              inputHash,
            ),
      );
    }

    async acquire(key: string, instanceId: string): Promise<"granted" | "pending"> {
      const first = await this.#state.blockConcurrencyWhile(() =>
        this.#logic.acquireRead(key, instanceId),
      );
      if (first === "granted") return "granted";
      const stale = await this.#isStale(first.needsStaleCheck);
      return this.#state.blockConcurrencyWhile(() =>
        stale
          ? this.#logic.acquireAfterStale(key, instanceId, first.needsStaleCheck)
          : this.#logic.acquireWhenHolderLive(key, instanceId),
      );
    }

    release(key: string, instanceId: string): Promise<void> {
      return this.#releaseAndWake(key, instanceId);
    }

    async #releaseAndWake(key: string, holder: string): Promise<void> {
      const { next } = await this.#state.blockConcurrencyWhile(() =>
        this.#logic.release(key, holder),
      );
      if (!next) return;
      const woken = await this.#workflow
        .get(next)
        .then((handle) => handle.sendEvent({ type: TURN_EVENT_TYPE }))
        .then(() => true, () => false);
      if (woken) return;
      return this.#releaseAndWake(key, next);
    }
  }
  return PorulleJobCoordinator;
}

/**
 * SQLite-backed coordinator Durable Object for greenfield `new_sqlite_classes`
 * migrations. Provides O(1) indexed queue operations with up to 10 GB storage
 * and zero KV value size ceiling.
 */
export function porulleJobCoordinatorSql<TBase extends DurableObjectConstructor>(
  Base: TBase,
) {
  abstract class PorulleJobCoordinatorSql extends Base {
    readonly #workflow: CoordinatorWorkflowBinding;
    readonly #state: SqlDurableObjectStateLike;
    #schemaReady = false;

    constructor(...args: any[]) {
      super(...args);
      const [ctx, env] = args as [SqlDurableObjectStateLike, PorulleJobCoordinatorEnv];
      this.#state = ctx;
      this.#workflow = env.PORULLE_WORKFLOW;
    }

    #ensureSchema(): void {
      if (this.#schemaReady) return;
      this.#state.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS porulle_coord_lock (
          k TEXT PRIMARY KEY,
          running TEXT
        );
        CREATE TABLE IF NOT EXISTS porulle_coord_pending (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          k TEXT NOT NULL,
          instance_id TEXT NOT NULL,
          input_hash TEXT,
          UNIQUE(k, instance_id)
        );
        CREATE INDEX IF NOT EXISTS idx_porulle_coord_pending_k_seq ON porulle_coord_pending(k, seq);
        CREATE INDEX IF NOT EXISTS idx_porulle_coord_pending_k_hash ON porulle_coord_pending(k, input_hash) WHERE input_hash IS NOT NULL;
      `);
      this.#schemaReady = true;
    }

    async #isStale(instanceId: string): Promise<boolean> {
      try {
        const handle = await this.#workflow.get(instanceId);
        const { status } = await handle.status();
        return STALE_INSTANCE_STATUSES.has(status);
      } catch {
        return true;
      }
    }

    #commitEnqueue(
      key: string,
      supersedes: boolean,
      instanceId: string,
      inputHash: string | undefined,
    ): { terminated: string[] } {
      this.#ensureSchema();
      const sql = this.#state.storage.sql;
      let terminated: string[] = [];
      if (supersedes) {
        terminated = [
          ...sql.exec<{ instance_id: string }>(
            "SELECT instance_id FROM porulle_coord_pending WHERE k = ? AND instance_id != ?",
            key,
            instanceId,
          ),
        ].map((r) => r.instance_id);
        sql.exec("DELETE FROM porulle_coord_pending WHERE k = ?", key);
      }
      sql.exec(
        "INSERT OR IGNORE INTO porulle_coord_pending (k, instance_id, input_hash) VALUES (?, ?, ?)",
        key,
        instanceId,
        supersedes ? (inputHash ?? null) : null,
      );
      return { terminated };
    }

    async enqueue(
      key: string,
      supersedes: boolean,
      instanceId: string,
      inputHash?: string,
    ): Promise<{ terminated: string[]; coalescedInto?: string }> {
      const first = await this.#state.blockConcurrencyWhile(async () => {
        this.#ensureSchema();
        if (supersedes && inputHash !== undefined) {
          const hit = [
            ...this.#state.storage.sql.exec<{ instance_id: string }>(
              "SELECT instance_id FROM porulle_coord_pending WHERE k = ? AND input_hash = ? LIMIT 1",
              key,
              inputHash,
            ),
          ][0];
          if (hit) return { coalesceCandidate: hit.instance_id };
        }
        return this.#commitEnqueue(key, supersedes, instanceId, inputHash);
      });
      if (!("coalesceCandidate" in first)) return first;
      const stale = await this.#isStale(first.coalesceCandidate);
      return this.#state.blockConcurrencyWhile(async () => {
        if (!stale && supersedes && inputHash !== undefined) {
          const stillThere = [
            ...this.#state.storage.sql.exec<{ instance_id: string }>(
              "SELECT instance_id FROM porulle_coord_pending WHERE k = ? AND instance_id = ? AND input_hash = ? LIMIT 1",
              key,
              first.coalesceCandidate,
              inputHash,
            ),
          ][0];
          if (stillThere) return { terminated: [], coalescedInto: stillThere.instance_id };
        }
        return this.#commitEnqueue(key, supersedes, instanceId, inputHash);
      });
    }

    async acquire(key: string, instanceId: string): Promise<"granted" | "pending"> {
      const grant = () => {
        this.#state.storage.sql.exec(
          "INSERT OR REPLACE INTO porulle_coord_lock (k, running) VALUES (?, ?)",
          key,
          instanceId,
        );
        this.#state.storage.sql.exec(
          "DELETE FROM porulle_coord_pending WHERE k = ? AND instance_id = ?",
          key,
          instanceId,
        );
      };
      const first = await this.#state.blockConcurrencyWhile(async () => {
        this.#ensureSchema();
        const row = [
          ...this.#state.storage.sql.exec<{ running: string | null }>(
            "SELECT running FROM porulle_coord_lock WHERE k = ?",
            key,
          ),
        ][0];
        if (!row || row.running === null || row.running === instanceId) {
          grant();
          return "granted" as const;
        }
        return { needsStaleCheck: row.running };
      });
      if (first === "granted") return "granted";
      const stale = await this.#isStale(first.needsStaleCheck);
      return this.#state.blockConcurrencyWhile(async () => {
        const row = [
          ...this.#state.storage.sql.exec<{ running: string | null }>(
            "SELECT running FROM porulle_coord_lock WHERE k = ?",
            key,
          ),
        ][0];
        if (!row || row.running === null || row.running === instanceId || (stale && row.running === first.needsStaleCheck)) {
          grant();
          return "granted" as const;
        }
        this.#state.storage.sql.exec(
          "INSERT OR IGNORE INTO porulle_coord_pending (k, instance_id, input_hash) VALUES (?, ?, NULL)",
          key,
          instanceId,
        );
        return "pending" as const;
      });
    }

    release(key: string, instanceId: string): Promise<void> {
      return this.#releaseAndWake(key, instanceId);
    }

    async #releaseAndWake(key: string, holder: string): Promise<void> {
      const next = await this.#state.blockConcurrencyWhile(async () => {
        this.#ensureSchema();
        const sql = this.#state.storage.sql;
        const row = [
          ...sql.exec<{ running: string | null }>(
            "SELECT running FROM porulle_coord_lock WHERE k = ?",
            key,
          ),
        ][0];
        if (!row || row.running !== holder) return null;
        const nextRow = [
          ...sql.exec<{ seq: number; instance_id: string }>(
            "SELECT seq, instance_id FROM porulle_coord_pending WHERE k = ? ORDER BY seq ASC LIMIT 1",
            key,
          ),
        ][0];
        if (nextRow) {
          sql.exec("DELETE FROM porulle_coord_pending WHERE seq = ?", nextRow.seq);
          sql.exec("UPDATE porulle_coord_lock SET running = ? WHERE k = ?", nextRow.instance_id, key);
          return nextRow.instance_id;
        }
        sql.exec("UPDATE porulle_coord_lock SET running = NULL WHERE k = ?", key);
        return null;
      });
      if (!next) return;
      const woken = await this.#workflow
        .get(next)
        .then((handle) => handle.sendEvent({ type: TURN_EVENT_TYPE }))
        .then(() => true, () => false);
      if (woken) return;
      return this.#releaseAndWake(key, next);
    }
  }
  return PorulleJobCoordinatorSql;
}

/** The RPC surface `DurableObjectConcurrencyCoordinator` calls on a
 * `PorulleJobCoordinator` stub — the subset of `DurableObjectStub<PorulleJobCoordinator>`
 * this package needs, so callers can inject a fake in tests without the Workers runtime. */
export interface CoordinatorStub {
  enqueue(
    key: string,
    supersedes: boolean,
    instanceId: string,
    inputHash?: string,
  ): Promise<{ terminated: string[]; coalescedInto?: string }>;
  acquire(key: string, instanceId: string): Promise<"granted" | "pending">;
  release(key: string, instanceId: string): Promise<void>;
}

export interface DurableObjectConcurrencyCoordinatorOptions {
  /** Resolves the Durable Object for a coordination key
   * (`organizationId:taskSlug:concurrencyKey`); return one object per key so
   * keys never queue behind each other. */
  stub: (key: string) => CoordinatorStub;
  workflow: WorkflowBinding;
}

export class DurableObjectConcurrencyCoordinator
  implements CloudflareConcurrencyCoordinator
{
  constructor(private readonly options: DurableObjectConcurrencyCoordinatorOptions) {}

  async enqueue(
    payload: CloudflareJobPayload,
    create: () => Promise<{ id: string }>,
  ): Promise<{ id: string }> {
    if (!payload.concurrencyKey) return create();
    const key = coordinatorKey(payload);
    const inputHash = hashJobInput(payload.input);
    const { terminated, coalescedInto } = await this.options
      .stub(key)
      .enqueue(key, payload.supersedes, payload.jobId, inputHash);
    if (coalescedInto) return { id: coalescedInto };
    await Promise.all(
      terminated.map((id) =>
        this.options.workflow
          .get(id)
          .then((handle) => handle.terminate())
          .catch(() => undefined),
      ),
    );
    return create();
  }

  async run<T>(
    payload: CloudflareJobPayload,
    step: WorkflowStep,
    handler: () => Promise<T>,
  ): Promise<T> {
    if (!payload.concurrencyKey) return handler();
    const key = coordinatorKey(payload);
    const stub = this.options.stub(key);
    for (let round = 0; ; round += 1) {
      const turn = await step.do(
        `porulle-turn:acquire:${round}`,
        COORDINATOR_STEP,
        () => stub.acquire(key, payload.jobId),
      );
      if (turn === "granted") break;
      await step
        .waitForEvent(`porulle-turn:wait:${round}`, {
          type: TURN_EVENT_TYPE,
          timeout: turnWaitMs(round),
        })
        .catch(() => undefined);
    }
    try {
      return await handler();
    } finally {
      await step
        .do("porulle-turn:release", COORDINATOR_STEP, () =>
          stub.release(key, payload.jobId),
        )
        .catch(() => undefined);
    }
  }
}
