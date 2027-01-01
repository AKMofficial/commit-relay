import { describe, expect, it } from 'vitest';
import { readCapped } from './bytes.ts';

function streamOf(chunks: Iterable<Uint8Array>): ReadableStream<Uint8Array> {
  const source = chunks[Symbol.iterator]();
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = source.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
  });
}

describe('readCapped', () => {
  it('returns the exact bytes of a body sent one byte at a time', async () => {
    const body = Uint8Array.from({ length: 5_000 }, (_, i) => i % 251);
    const out = await readCapped(streamOf([...body].map((b) => Uint8Array.of(b))), 10_000);
    expect(out).toEqual(body);
  });

  it('copies each chunk, so a chunk cannot be retained or changed afterwards', async () => {
    // One reused backing buffer: correct output proves the bytes were copied on read.
    const shared = new Uint8Array(4);
    function* reuse(): Generator<Uint8Array> {
      for (let i = 1; i <= 3; i += 1) {
        shared.fill(i);
        yield shared;
      }
    }
    // A zero high-water mark pulls only on read, so no chunk is overwritten early.
    const chunks = reuse();
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const next = chunks.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        },
      },
      { highWaterMark: 0 },
    );
    expect(await readCapped(stream, 100)).toEqual(Uint8Array.of(1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3));
  });

  it('accepts a body of exactly the limit and refuses one byte more', async () => {
    const chunk = new Uint8Array(50).fill(7);
    expect((await readCapped(streamOf([chunk, chunk]), 100))?.byteLength).toBe(100);
    expect(await readCapped(streamOf([chunk, chunk, Uint8Array.of(1)]), 100)).toBeNull();
  });

  it('returns an empty body for a missing or empty stream', async () => {
    expect(await readCapped(null, 10)).toEqual(new Uint8Array(0));
    expect(await readCapped(streamOf([]), 10)).toEqual(new Uint8Array(0));
  });
});
