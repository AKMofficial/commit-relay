import { afterEach, beforeEach, vi } from 'vitest';

import { resetThrottle } from '../src/obs/log.ts';

/** Fake timers stay off: pacing is an injected `deps.sleep`, and
 *  `workerd` freezes the observable clock outside I/O anyway. */
beforeEach(() => {
  vi.useRealTimers();
  // The auth-failure collapse keeps module-level state; clear it so one
  // suite's terminal 401 cannot suppress the next suite's.
  resetThrottle();
});

afterEach(() => {
  vi.useRealTimers();
});
