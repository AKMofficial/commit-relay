import { describe, expect, it } from 'vitest';
import { createBodyBudget, type BodyReservation } from './body-budget.ts';

const MAX = 8_000;
const SMALL = 1_000;
const LARGE = 7_999;

function admitted(reservation: BodyReservation | null): BodyReservation {
  if (reservation === null) throw new Error('expected the body to be admitted');
  return reservation;
}

describe('createBodyBudget', () => {
  it('keeps small bodies flowing while large uploads hold their whole lane', () => {
    const budget = createBodyBudget(MAX);
    for (const client of ['a', 'b']) {
      expect(admitted(budget.admit(client, LARGE)).charge(LARGE)).toBe(true);
    }
    expect(budget.admit('c', LARGE)).toBeNull();
    expect(budget.admit('c', SMALL)).not.toBeNull();
    // Even from an address that is itself holding a large body.
    expect(budget.admit('a', SMALL)).not.toBeNull();
  });

  it('caps what one client can hold, leaving room for the others', () => {
    const budget = createBodyBudget(MAX);
    expect(admitted(budget.admit('a', LARGE)).charge(LARGE)).toBe(true);
    expect(budget.admit('a', LARGE)).toBeNull();
    expect(budget.admit('b', LARGE)).not.toBeNull();

    for (let i = 0; i < 4; i += 1) {
      expect(admitted(budget.admit('a', SMALL)).charge(SMALL)).toBe(true);
    }
    expect(budget.admit('a', SMALL)).toBeNull();
    expect(budget.admit('b', SMALL)).not.toBeNull();
  });

  it('charges bytes as they arrive, so a declared length alone holds nothing', () => {
    const budget = createBodyBudget(MAX);
    const first = admitted(budget.admit('a', LARGE));
    const second = admitted(budget.admit('a', LARGE));
    expect(budget.usedBytes()).toBe(0);
    expect(first.charge(LARGE)).toBe(true);
    expect(second.charge(LARGE)).toBe(false);
    expect(budget.usedBytes()).toBe(LARGE);
  });

  it('gives everything back on release, once, and ignores bytes that arrive later', () => {
    const budget = createBodyBudget(MAX);
    const body = admitted(budget.admit('a', LARGE));
    body.charge(500);
    body.release();
    body.release();
    expect(budget.usedBytes()).toBe(0);
    expect(body.charge(500)).toBe(true);
    expect(budget.usedBytes()).toBe(0);
  });

  it('admits an over-limit length, which the size cap answers without reading it', () => {
    expect(createBodyBudget(MAX).admit('a', MAX * 1000)).not.toBeNull();
  });
});
