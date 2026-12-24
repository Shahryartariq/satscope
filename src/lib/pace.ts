/**
 * Spaces out calls so that no more than `limit` start within `windowMs`.
 * Waits in line for its turn; gives up straight away when the line is so long
 * that the wait would pass `maxWaitMs`. Counts live per function instance.
 */
export function createPacer(limit: number, windowMs: number, maxWaitMs: number) {
  /** Start times of the latest calls, including ones still waiting for theirs. */
  let starts: number[] = [];
  return {
    /** Resolves true when the call may start, or false when the line is too long. */
    async turn(now = Date.now()): Promise<boolean> {
      const nth = starts.at(-limit);
      const at = nth === undefined ? now : Math.max(now, nth + windowMs);
      if (at - now > maxWaitMs) return false;
      starts = [...starts.slice(1 - limit), at];
      if (at > now) await new Promise((r) => setTimeout(r, at - now));
      return true;
    },
    reset() {
      starts = [];
    },
  };
}
