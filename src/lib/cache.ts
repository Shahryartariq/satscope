import "server-only";
import { getCache } from "@vercel/functions";

/**
 * Vercel Runtime Cache shared by all function instances in a region
 * (an in-memory cache locally). Identical lookups running at the same
 * moment share one upstream request.
 */
const cache = getCache({ namespace: "satscope-v1" });
const inflight = new Map<string, Promise<unknown>>();

/**
 * `accept` can turn down a cached value that no longer fits the caller (for
 * example, Ordinals data that predates coins the address has now), forcing a
 * fresh load that replaces it.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
  accept?: (value: T) => boolean,
): Promise<T> {
  try {
    const hit = (await cache.get(key)) as { v: T } | null;
    if (hit && typeof hit === "object" && "v" in hit && (!accept || accept(hit.v))) return hit.v;
  } catch {
    // A cache outage should never take the site down.
  }
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) {
    const v = await running;
    // Someone else asked first, perhaps without knowing what this caller knows: start over if it doesn't fit.
    return !accept || accept(v) ? v : cached(key, ttlSeconds, load, accept);
  }
  const p = (async () => {
    try {
      const v = await load();
      cache.set(key, { v }, { ttl: ttlSeconds, name: key.split(":")[0] }).catch(() => {});
      return v;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}
