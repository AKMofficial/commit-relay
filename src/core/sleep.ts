/** The only pacing primitive: a duration, never a deadline. */

export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
