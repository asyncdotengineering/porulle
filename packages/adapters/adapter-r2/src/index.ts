import { Err, Ok, getStreamLength, tagStreamLength, type Result, type StorageAdapter } from "@porulle/core";

export { getStreamLength, tagStreamLength };

const R2_MIN_PART_SIZE = 5 * 1024 * 1024;
const DEFAULT_LIST_LIMIT = 1000;

export interface R2ObjectEntry {
  key: string;
  size: number;
  httpMetadata?: {
    contentType?: string;
  };
}

export interface R2UploadedPartLike {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUploadLike {
  uploadPart(
    partNumber: number,
    value: ArrayBuffer | ArrayBufferView | ReadableStream,
  ): Promise<R2UploadedPartLike>;
  complete(uploadedParts: R2UploadedPartLike[]): Promise<unknown>;
  abort(): Promise<void>;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: {
      httpMetadata?: {
        contentType?: string;
      };
    },
  ): Promise<unknown>;
  createMultipartUpload?(
    key: string,
    options?: {
      httpMetadata?: {
        contentType?: string;
      };
    },
  ): Promise<R2MultipartUploadLike>;
  get(key: string): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    body?: ReadableStream | null;
    httpMetadata?: {
      contentType?: string;
    };
  } | null>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    objects: R2ObjectEntry[];
    truncated?: boolean;
    cursor?: string;
  }>;
}

export interface R2StorageAdapterOptions {
  bucket: R2BucketLike;
  bucketName: string;
  publicBaseUrl?: string;
  signedUrl?: (key: string, expiresIn: number) => Promise<string>;
  listLimit?: number;
}

function urlFor(options: R2StorageAdapterOptions, key: string): string {
  if (options.publicBaseUrl) {
    return `${options.publicBaseUrl.replace(/\/$/, "")}/${key}`;
  }
  return `r2://${options.bucketName}/${key}`;
}

function concatBytes(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1 && chunks[0] !== undefined && chunks[0].byteLength === totalLength) {
    return chunks[0];
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

type FixedLengthStreamCtor = new (expectedLength: number) => {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
};

async function uploadKnownLengthStream(
  bucket: R2BucketLike,
  key: string,
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  expectedLength: number,
  FixedLen: FixedLengthStreamCtor,
): Promise<number> {
  const fixed = new FixedLen(expectedLength);
  const writer = fixed.writable.getWriter();
  const putPromise = bucket.put(key, fixed.readable, { httpMetadata: { contentType } });
  const reader = stream.getReader();
  let total = 0;
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (chunk.byteLength === 0) continue;
      total += chunk.byteLength;
      if (total > expectedLength) {
        throw new Error(`Stream exceeded expected length (${expectedLength})`);
      }
      await writer.write(chunk);
    }
    if (total !== expectedLength) {
      throw new Error(`Stream length mismatch: got ${total}, expected ${expectedLength}`);
    }
    await writer.close();
    await putPromise;
    return total;
  } catch (error) {
    await writer.abort(error).catch(() => undefined);
    await putPromise.catch(() => undefined);
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

async function uploadChunkedStream(
  bucket: R2BucketLike,
  key: string,
  stream: ReadableStream<Uint8Array>,
  contentType: string,
): Promise<number> {
  const reader = stream.getReader();
  const multipartState: { upload: R2MultipartUploadLike | null } = { upload: null };
  const parts: R2UploadedPartLike[] = [];
  let partNumber = 1;
  const pending: Uint8Array[] = [];
  let pendingBytes = 0;
  let total = 0;

  const flushExactPart = async (): Promise<void> => {
    if (!bucket.createMultipartUpload) return;
    if (multipartState.upload === null) {
      multipartState.upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
    }
    const partBuf = new Uint8Array(R2_MIN_PART_SIZE);
    let filled = 0;
    while (filled < R2_MIN_PART_SIZE && pending.length > 0) {
      const head = pending[0]!;
      const need = R2_MIN_PART_SIZE - filled;
      if (head.byteLength <= need) {
        partBuf.set(head, filled);
        filled += head.byteLength;
        pending.shift();
      } else {
        partBuf.set(head.subarray(0, need), filled);
        filled += need;
        pending[0] = head.subarray(need);
      }
    }
    pendingBytes -= R2_MIN_PART_SIZE;
    parts.push(await multipartState.upload.uploadPart(partNumber, partBuf));
    partNumber += 1;
  };

  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (chunk.byteLength === 0) continue;
      total += chunk.byteLength;
      pending.push(chunk);
      pendingBytes += chunk.byteLength;
      if (bucket.createMultipartUpload) {
        while (pendingBytes > R2_MIN_PART_SIZE) {
          await flushExactPart();
        }
      }
    }

    if (multipartState.upload === null) {
      const assembled = concatBytes(pending, pendingBytes);
      await bucket.put(key, assembled, { httpMetadata: { contentType } });
      return total;
    }

    if (pendingBytes > 0) {
      const tail = concatBytes(pending, pendingBytes);
      parts.push(await multipartState.upload.uploadPart(partNumber, tail));
    }
    await multipartState.upload.complete(parts);
    return total;
  } catch (error) {
    if (multipartState.upload !== null) {
      await multipartState.upload.abort().catch(() => undefined);
    }
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

export function r2StorageAdapter(options: R2StorageAdapterOptions): StorageAdapter {
  const listLimit = options.listLimit ?? DEFAULT_LIST_LIMIT;

  return {
    providerId: "r2",

    async upload(key, data, contentType): Promise<Result<{ key: string; url: string; contentType: string; size?: number }>> {
      try {
        let size: number;
        if (data instanceof ArrayBuffer) {
          await options.bucket.put(key, data, {
            httpMetadata: {
              contentType,
            },
          });
          size = data.byteLength;
        } else {
          const hintedLength = getStreamLength(data);
          const FixedLen = (globalThis as { FixedLengthStream?: FixedLengthStreamCtor }).FixedLengthStream;
          size =
            hintedLength !== undefined && typeof FixedLen === "function"
              ? await uploadKnownLengthStream(
                  options.bucket,
                  key,
                  data as ReadableStream<Uint8Array>,
                  contentType,
                  hintedLength,
                  FixedLen,
                )
              : await uploadChunkedStream(
                  options.bucket,
                  key,
                  data as ReadableStream<Uint8Array>,
                  contentType,
                );
        }

        return Ok({
          key,
          url: urlFor(options, key),
          contentType,
          size,
        });
      } catch (error) {
        return Err({
          code: "R2_UPLOAD_FAILED",
          message: error instanceof Error ? error.message : "Failed to upload object to R2.",
        });
      }
    },

    async getUrl(key): Promise<Result<string>> {
      return Ok(urlFor(options, key));
    },

    async getSignedUrl(key, expiresIn): Promise<Result<string>> {
      try {
        if (options.signedUrl) {
          const url = await options.signedUrl(key, expiresIn);
          return Ok(url);
        }

        const base = urlFor(options, key);
        return Ok(`${base}?expiresIn=${expiresIn}`);
      } catch (error) {
        return Err({
          code: "R2_SIGNED_URL_FAILED",
          message: error instanceof Error ? error.message : "Failed to create R2 signed URL.",
        });
      }
    },

    async delete(key): Promise<Result<void>> {
      try {
        await options.bucket.delete(key);
        return Ok(undefined);
      } catch (error) {
        return Err({
          code: "R2_DELETE_FAILED",
          message: error instanceof Error ? error.message : "Failed to delete R2 object.",
        });
      }
    },

    async list(prefix): Promise<Result<Array<{ key: string; url: string; contentType: string; size?: number }>>> {
      try {
        const listed = await options.bucket.list({ prefix, limit: listLimit });
        return Ok(
          listed.objects.map((item) => ({
            key: item.key,
            url: urlFor(options, item.key),
            contentType: item.httpMetadata?.contentType ?? "application/octet-stream",
            size: item.size,
          })),
        );
      } catch (error) {
        return Err({
          code: "R2_LIST_FAILED",
          message: error instanceof Error ? error.message : "Failed to list R2 objects.",
        });
      }
    },
  };
}
