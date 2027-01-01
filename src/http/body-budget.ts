/** Bounds the request-body bytes one process holds at once. Node only: a Workers
 *  isolate has its own memory ceiling, a capped Node heap does not shed by itself.
 *
 *  Two things keep slow or oversized uploads from refusing genuine deliveries:
 *  - small bodies, which nearly every webhook is, draw on a lane that large ones
 *    cannot touch;
 *  - one client can hold only part of either lane. */

/** At or under this a body uses the small lane. */
const SMALL_BODY_BYTES = 1_048_576;

interface Lane {
  used: number;
  readonly capacity: number;
  readonly perClient: number;
  /** An entry exists only while that client holds bytes, so the map is bounded too. */
  readonly byClient: Map<string, number>;
}

export interface BodyReservation {
  /** False once the lane or the client's share of it is spent. */
  charge(bytes: number): boolean;
  /** Returns everything charged. Later charges are ignored, so a chunk that
   *  arrives after the response cannot leak out of the budget. */
  release(): void;
}

export interface BodyBudget {
  /** Null when a body of this declared size does not fit right now. Nothing is
   *  held until bytes arrive, so a declared length alone costs the others nothing. */
  admit(client: string, declaredBytes: number): BodyReservation | null;
  usedBytes(): number;
}

/** Three times the per-request cap in total: one for small bodies, two for large. */
export function createBodyBudget(maxBodyBytes: number): BodyBudget {
  // The quarter keeps the lanes distinct when an operator sets a very small cap.
  const smallLimit = Math.min(SMALL_BODY_BYTES, Math.floor(maxBodyBytes / 4));
  const small: Lane = {
    used: 0,
    capacity: maxBodyBytes,
    perClient: Math.floor(maxBodyBytes / 2),
    byClient: new Map(),
  };
  const large: Lane = {
    used: 0,
    capacity: maxBodyBytes * 2,
    perClient: maxBodyBytes,
    byClient: new Map(),
  };

  const fits = (lane: Lane, client: string, bytes: number): boolean =>
    lane.used + bytes <= lane.capacity
    && (lane.byClient.get(client) ?? 0) + bytes <= lane.perClient;

  return {
    admit(client, declaredBytes) {
      // Over the cap the body is refused by its declared length and never read, so
      // it is measured as one full body here and left for the 413 further in.
      const cost = Math.min(declaredBytes, maxBodyBytes);
      const lane = cost <= smallLimit ? small : large;
      if (!fits(lane, client, cost)) return null;

      let held = 0;
      let released = false;
      return {
        charge(bytes) {
          if (released) return true;
          if (!fits(lane, client, bytes)) return false;
          held += bytes;
          lane.used += bytes;
          lane.byClient.set(client, (lane.byClient.get(client) ?? 0) + bytes);
          return true;
        },
        release() {
          if (released) return;
          released = true;
          lane.used -= held;
          const rest = (lane.byClient.get(client) ?? 0) - held;
          if (rest > 0) lane.byClient.set(client, rest);
          else lane.byClient.delete(client);
        },
      };
    },
    usedBytes: () => small.used + large.used,
  };
}
