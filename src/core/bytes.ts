export const UTF8_ENCODER = new TextEncoder();

/** UTF-8 bytes. Not Buffer.byteLength, Buffer does not exist on Workers. */
export function byteLength(s: string): number {
  return UTF8_ENCODER.encode(s).length;
}

/** The bytes Basecamp actually receives: the JSON envelope, not the bare HTML. */
export function contentBytes(html: string): number {
  return byteLength(JSON.stringify({ content: html }));
}

/** Cancels the moment the byte budget is crossed. `null` means budget exceeded. */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (body === null) return new Uint8Array(0);

  const reader = body.getReader();
  // One growing buffer, never a list of chunks: a body sent a byte at a time would
  // otherwise cost one object per byte, far more memory than its size.
  let buffer = new Uint8Array(0);
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      const offset = total;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      if (total > buffer.byteLength) {
        const grown = new Uint8Array(Math.min(maxBytes, Math.max(total, buffer.byteLength * 2)));
        grown.set(buffer.subarray(0, offset));
        buffer = grown;
      }
      buffer.set(value, offset);
    }
  } finally {
    reader.releaseLock();
  }

  return buffer.byteLength === total ? buffer : buffer.slice(0, total);
}

/** The ceiling every glob subject and every ref name is checked against.
 *  Lives beside byteLength so the ref classifier does not have to reach into
 *  src/config/ for a byte bound. */
export const MAX_SUBJECT_BYTES = 512;

export function subjectTooLong(subject: string): boolean {
  if (subject.length > MAX_SUBJECT_BYTES) return true;
  return byteLength(subject) > MAX_SUBJECT_BYTES;
}
