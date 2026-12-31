import { resolveOrgIdForCommerce } from "../../auth/org.js";
import { assertPermission } from "../../auth/permissions.js";
import type { Actor } from "../../auth/types.js";
import type { CommerceConfig } from "../../config/types.js";
import type { StorageAdapter, StoredFile } from "./adapter.js";
import { tagStreamLength } from "./stream-length.js";
import { BodyLimitExceededError } from "../../runtime/streaming-body-limit.js";
import { Err, Ok, type Result } from "../../kernel/result.js";
import {
  CommerceConflictError,
  CommerceNotFoundError,
  CommerceValidationError,
  toCommerceError,
} from "../../kernel/errors.js";
import type { MediaRepository, MediaAsset } from "./repository/index.js";
import type { CatalogRepository } from "../catalog/repository/index.js";
import type { TxContext } from "../../kernel/database/tx-context.js";
import { createTxContext } from "../../kernel/database/tx-context.js";
import type { DatabaseAdapter } from "../../kernel/database/adapter.js";
import type { MediaAssetOrigin } from "./schema.js";
import { isUniqueViolation } from "../../kernel/database/unique-violation.js";

export interface UploadMediaInput {
  filename: string;
  contentType: string;
  data: ArrayBuffer | ReadableStream<Uint8Array>;
  sizeBytes?: number;
  maxBytes?: number;
  alt?: string;
  metadata?: Record<string, unknown>;
  origin?: MediaAssetOrigin;
}

export interface AttachMediaInput {
  entityId: string;
  mediaAssetId: string;
  role: "primary" | "gallery" | "thumbnail" | "video" | "document";
  variantId?: string;
  sortOrder?: number;
}

export interface AttachedMedia {
  mediaAssetId: string;
  role: string;
  sortOrder: number;
  variantId: string | null;
  url: string;
  alt: string | null;
  contentType: string;
}

interface MediaServiceDeps {
  repository: MediaRepository;
  catalogRepository: CatalogRepository;
  storage: StorageAdapter;
  config: CommerceConfig;
  database?: DatabaseAdapter;
  services?: Record<string, unknown>;
}

const DEFAULT_ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
];

export function assertMediaWritable(asset: Pick<MediaAsset, "origin">, actor: Actor | null): void {
  if (asset.origin === "merchant") assertPermission(actor, "media:write");
}


function isSvgOrXml(buffer: Uint8Array): boolean {
  const prefix = new TextDecoder()
    .decode(buffer.slice(0, 256))
    .trimStart()
    .toLowerCase();
  return prefix.startsWith("<?xml") || prefix.startsWith("<svg");
}

export function detectMimeFromBuffer(buffer: Uint8Array): string | null {
  if (buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return "image/png";

  if (buffer.length >= 3 &&
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  ) return "image/jpeg";

  if (buffer.length >= 6 &&
    buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) && buffer[5] === 0x61
  ) return "image/gif";

  if (buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) return "image/webp";

  if (buffer.length >= 4 &&
    buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46
  ) return "application/pdf";

  return null;
}

async function readStreamHead(
  stream: ReadableStream<Uint8Array>,
  headLimit: number,
): Promise<{
  head: Uint8Array;
  rest: ReadableStream<Uint8Array>;
  byteCount: () => number;
}> {
  const reader = stream.getReader();
  const initialChunks: Uint8Array[] = [];
  let headBytes = 0;
  let eof = false;

  while (headBytes < headLimit) {
    const step = await reader.read();
    if (step.done) {
      eof = true;
      break;
    }
    if (step.value && step.value.byteLength > 0) {
      initialChunks.push(step.value);
      headBytes += step.value.byteLength;
    }
  }

  const head = new Uint8Array(Math.min(headBytes, headLimit));
  let copied = 0;
  for (const chunk of initialChunks) {
    if (copied >= head.length) break;
    const take = Math.min(chunk.byteLength, head.length - copied);
    head.set(chunk.subarray(0, take), copied);
    copied += take;
  }

  let totalEmitted = 0;
  let chunkIndex = 0;
  const rest = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (chunkIndex < initialChunks.length) {
        const chunk = initialChunks[chunkIndex]!;
        initialChunks[chunkIndex] = undefined as unknown as Uint8Array;
        chunkIndex += 1;
        totalEmitted += chunk.byteLength;
        controller.enqueue(chunk);
        return;
      }
      if (eof) {
        controller.close();
        return;
      }
      const step = await reader.read();
      if (step.done) {
        eof = true;
        controller.close();
        return;
      }
      if (step.value && step.value.byteLength > 0) {
        totalEmitted += step.value.byteLength;
        controller.enqueue(step.value);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
    },
  });

  return { head, rest, byteCount: () => totalEmitted };
}

export class MediaService {
  private readonly repo: MediaRepository;
  private readonly catalogRepo: CatalogRepository;

  constructor(private deps: MediaServiceDeps) {
    this.repo = deps.repository;
    this.catalogRepo = deps.catalogRepository;
  }

  private async withTransaction<T>(
    actor: Actor | null,
    ctx: TxContext | undefined,
    fn: (txCtx: TxContext) => Promise<T>,
  ): Promise<T> {
    if (ctx?.tx != null) return fn(ctx);
    if (this.deps.database == null) throw new Error("Database is required for media mutations.");
    return this.deps.database.transaction(async (tx) => fn(createTxContext(tx, { actor })));
  }

  async upload(
    input: UploadMediaInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<{ id: string; url: string }>> {
    if (!input.filename || !input.contentType) {
      return Err(
        new CommerceValidationError("filename and contentType are required."),
      );
    }

    const orgId = resolveOrgIdForCommerce(actor ?? ctx?.actor ?? null, this.deps.config);
    const allowSvg = this.deps.config.media?.allowSvg === true;
    const allowedMimeTypes = this.deps.config.media?.allowedMimeTypes ?? DEFAULT_ALLOWED_MIME_TYPES;

    const validateHead = (head: Uint8Array): Result<string> => {
      if (isSvgOrXml(head) && !allowSvg) {
        return Err(new CommerceValidationError("SVG uploads are disabled."));
      }
      const detectedMime = detectMimeFromBuffer(head);
      if (detectedMime && input.contentType !== detectedMime) {
        return Err(
          new CommerceValidationError(
            `Content type mismatch — declared ${input.contentType}, detected ${detectedMime}.`,
          ),
        );
      }
      const effectiveMime = detectedMime ?? input.contentType;
      if (!allowedMimeTypes.includes(effectiveMime)) {
        return Err(
          new CommerceValidationError(`Unsupported content type: ${effectiveMime}.`),
        );
      }
      return Ok(effectiveMime);
    };

    const id = crypto.randomUUID();
    const key = `${new Date().getFullYear()}/${id}-${input.filename}`;

    let effectiveMime: string;
    let payload: ArrayBuffer | ReadableStream<Uint8Array>;
    let countedSize: (() => number) | undefined;
    let knownSize: number | undefined;

    if (input.data instanceof ArrayBuffer) {
      if (input.maxBytes !== undefined && input.data.byteLength > input.maxBytes) {
        return Err(
          new BodyLimitExceededError(
            "FILE_TOO_LARGE",
            input.maxBytes,
            `Upload exceeds the ${input.maxBytes}-byte limit.`,
          ) as unknown as ReturnType<typeof toCommerceError>,
        );
      }
      const checked = validateHead(new Uint8Array(input.data, 0, Math.min(256, input.data.byteLength)));
      if (!checked.ok) return checked;
      effectiveMime = checked.value;
      payload = input.data;
      knownSize = input.data.byteLength;
    } else {
      if (input.maxBytes !== undefined && input.sizeBytes !== undefined && input.sizeBytes > input.maxBytes) {
        await input.data.cancel().catch(() => undefined);
        return Err(
          new BodyLimitExceededError(
            "FILE_TOO_LARGE",
            input.maxBytes,
            `Upload exceeds the ${input.maxBytes}-byte limit.`,
          ) as unknown as ReturnType<typeof toCommerceError>,
        );
      }
      let headRead: Awaited<ReturnType<typeof readStreamHead>>;
      try {
        headRead = await readStreamHead(input.data, 256);
      } catch (err) {
        if (err instanceof BodyLimitExceededError) {
          return Err(err as unknown as ReturnType<typeof toCommerceError>);
        }
        throw err;
      }
      const checked = validateHead(headRead.head);
      if (!checked.ok) {
        await headRead.rest.cancel().catch(() => undefined);
        return checked;
      }
      effectiveMime = checked.value;
      let streamToUpload = headRead.rest;
      if (input.maxBytes !== undefined) {
        const limit = input.maxBytes;
        const innerReader = streamToUpload.getReader();
        let seen = 0;
        streamToUpload = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const step = await innerReader.read();
            if (step.done) {
              controller.close();
              return;
            }
            seen += step.value.byteLength;
            if (seen > limit) {
              await innerReader.cancel().catch(() => undefined);
              controller.error(
                new BodyLimitExceededError(
                  "FILE_TOO_LARGE",
                  limit,
                  `Upload exceeds the ${limit}-byte limit.`,
                ),
              );
              return;
            }
            controller.enqueue(step.value);
          },
          async cancel(reason) {
            await innerReader.cancel(reason).catch(() => undefined);
          },
        });
      }
      if (input.sizeBytes !== undefined && input.sizeBytes > 0) {
        tagStreamLength(streamToUpload, input.sizeBytes);
      }
      payload = streamToUpload;
      countedSize = headRead.byteCount;
      knownSize = input.sizeBytes;
    }

    const uploaded = await this.deps.storage.upload(
      key,
      payload,
      effectiveMime,
    );
    if (!uploaded.ok) {
      if (
        uploaded.error.message.includes("Upload exceeds the") ||
        uploaded.error.code === "FILE_TOO_LARGE"
      ) {
        return Err({
          code: "FILE_TOO_LARGE",
          message: uploaded.error.message,
        });
      }
      return uploaded as Result<never>;
    }

    const finalSize = uploaded.value.size ?? countedSize?.() ?? knownSize ?? 0;

    try {
      await this.repo.createAsset(
        {
          organizationId: orgId,
          id,
          storageKey: key,
          filename: input.filename,
          contentType: effectiveMime,
          size: finalSize,
          metadata: input.metadata ?? {},
          origin: input.origin ?? "merchant",
          uploadedAt: new Date(),
          ...(input.alt !== undefined ? { alt: input.alt } : {}),
        },
        ctx,
      );
    } catch (err) {
      await this.deps.storage.delete(key).catch(() => undefined);
      throw err;
    }

    const url = await this.deps.storage.getUrl(key);
    if (!url.ok) return url as Result<never>;

    return Ok({ id, url: url.value });
  }

  // VAPT r2 (codex) finding: getUrl/getSignedUrl/delete loaded media by
  // global id with no actor/org filter even though the repo accepts orgId.
  // A tenant who knew or guessed a media UUID could read or delete another
  // tenant's assets — same class as the prior catalog CRITICAL-2 fix.
  // All three now resolve the actor's org and pass it to findAssetById,
  // and delete additionally requires the actor to pass cross-tenant
  // ownership (any actor without *:* must be in the asset's org).
  async getUrl(
    id: string,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<string>> {
    const orgId = resolveOrgIdForCommerce(actor ?? null, this.deps.config);
    const asset = await this.repo.findAssetById(id, ctx, orgId);
    if (!asset) return Err(new CommerceNotFoundError("Media asset not found."));
    return this.deps.storage.getUrl(asset.storageKey);
  }

  async getSignedUrl(
    id: string,
    expiresIn = 60 * 15,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<string>> {
    const orgId = resolveOrgIdForCommerce(actor ?? null, this.deps.config);
    const asset = await this.repo.findAssetById(id, ctx, orgId);
    if (!asset) return Err(new CommerceNotFoundError("Media asset not found."));
    return this.deps.storage.getSignedUrl(asset.storageKey, expiresIn);
  }

  async delete(
    id: string,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<void>> {
    const orgId = resolveOrgIdForCommerce(actor ?? null, this.deps.config);
    const asset = await this.repo.findAssetById(id, ctx, orgId);
    if (!asset) return Err(new CommerceNotFoundError("Media asset not found."));

    try {
      assertMediaWritable(asset, actor ?? ctx?.actor ?? null);
    } catch (error) {
      return Err(toCommerceError(error));
    }

    const deleted = await this.deps.storage.delete(asset.storageKey);
    if (!deleted.ok) return deleted;

    await this.repo.removeAllMediaByAssetId(id, ctx);
    await this.repo.deleteAsset(id, ctx);
    return Ok(undefined);
  }

  async list(prefix = ""): Promise<Result<StoredFile[]>> {
    const listed = await this.deps.storage.list(prefix);
    if (!listed.ok) return listed;
    return Ok(listed.value);
  }

  async attachToEntity(
    input: AttachMediaInput,
    actor?: Actor | null,
    ctx?: TxContext,
  ): Promise<Result<void>> {
    try {
      return await this.withTransaction(actor ?? ctx?.actor ?? null, ctx, async (txCtx) => {
        const orgId = resolveOrgIdForCommerce(actor ?? txCtx.actor, this.deps.config);
        const entity = await this.catalogRepo.findEntityById(input.entityId, txCtx, orgId);
        if (!entity) return Err(new CommerceNotFoundError("Entity not found."));

        const asset = await this.repo.findAssetById(input.mediaAssetId, txCtx, orgId);
        if (!asset) return Err(new CommerceNotFoundError("Media asset not found."));

        const existing = await this.repo.findEntityMedia(input.entityId, input.variantId, txCtx);
        if (existing.some((link) => link.mediaAssetId === input.mediaAssetId)) {
          return Err(new CommerceConflictError("Media asset is already attached at this level."));
        }

        await this.repo.createEntityMedia(
          {
            entityId: input.entityId,
            mediaAssetId: input.mediaAssetId,
            role: input.role,
            sortOrder: input.sortOrder ?? 0,
            ...(input.variantId !== undefined
              ? { variantId: input.variantId }
              : {}),
          },
          txCtx,
        );

        const catalog = this.deps.services?.catalog;
        if (catalog == null || typeof catalog !== "object") {
          throw new Error("Catalog service is required for media revision capture.");
        }
        const catalogService = catalog as {
          notifyEntityChanged: (entityId: string, changedFieldPaths: readonly string[], actor: Actor | null, ctx?: TxContext) => Promise<void>;
          recordEntityRevision: (
            entityId: string,
            actor: Actor | null,
            reason?: "create" | "update" | "import" | "enrichment" | "push" | "restore",
            ctx?: TxContext,
          ) => Promise<Result<unknown>>;
        };
        // A new attachment versions the entity: the hero drives the image embedding, so a consumer
        // that versions on `updated_at` must see it.
        await catalogService.notifyEntityChanged(input.entityId, [`media.${input.role}`], actor ?? txCtx.actor, txCtx);
        const revision = await catalogService.recordEntityRevision(input.entityId, actor ?? txCtx.actor, "update", txCtx);
        if (!revision.ok) throw revision.error;
        return Ok(undefined);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return Err(new CommerceConflictError("Media asset is already attached at this level."));
      }
      return Err(toCommerceError(error));
    }
  }

  /**
   * Media attached to an entity, resolved to public URLs and ordered by
   * sortOrder. Powers catalog `?include=media` hydration. Returns entity-level
   * links only unless a specific variantId is requested.
   */
  async listEntityMedia(
    entityId: string,
    opts?: { variantId?: string; orgId?: string },
    ctx?: TxContext,
  ): Promise<Result<AttachedMedia[]>> {
    const links = await this.repo.findEntityMedia(entityId, opts?.variantId, ctx);
    const out: AttachedMedia[] = [];
    for (const link of links) {
      const asset = await this.repo.findAssetById(link.mediaAssetId, ctx, opts?.orgId);
      if (!asset) continue;
      const urlResult = await this.deps.storage.getUrl(asset.storageKey);
      out.push({
        mediaAssetId: link.mediaAssetId,
        role: link.role,
        sortOrder: link.sortOrder,
        variantId: link.variantId ?? null,
        url: urlResult.ok ? urlResult.value : "",
        alt: asset.alt ?? null,
        contentType: asset.contentType,
      });
    }
    out.sort((a, b) => a.sortOrder - b.sortOrder);
    return Ok(out);
  }
}
