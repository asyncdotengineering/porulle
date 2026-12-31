const streamLengthHints = new WeakMap<ReadableStream, number>();

/**
 * Attach a known exact byte length to a `ReadableStream` so storage adapters
 * (such as Cloudflare R2 via `FixedLengthStream`) can stream directly without
 * buffering or falling back to multi-part chunking.
 */
export function tagStreamLength<T extends ReadableStream>(stream: T, byteLength: number): T {
  if (Number.isSafeInteger(byteLength) && byteLength > 0) {
    streamLengthHints.set(stream, byteLength);
  }
  return stream;
}

export function getStreamLength(stream: ReadableStream): number | undefined {
  return streamLengthHints.get(stream);
}
