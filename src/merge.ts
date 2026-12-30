// Three-way merge of two copies of a plan that were both edited from the same starting copy.
// Two PCs edit one plan during a race (the driver's helper logs stops while the pit wall edits
// drivers or notes); instead of the last save replacing the whole plan, each side keeps what
// the other changed. Pure, no plan-specific rules beyond "lists of things with an id".

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  return false;
}

const hasIds = (v: unknown): v is { id: string }[] => Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof x.id === 'string');

/**
 * Merge `local` and `remote`, both edited from `base`. Where only one side changed something, that
 * change is kept; where both changed the same value, `local` wins. Lists of items with an `id`
 * (stints, drivers, laps...) are merged item by item, so a stint one side logged and a stint the
 * other side edited both survive. Items added on either side are kept; an item removed on one
 * side and left alone on the other is removed.
 */
export function merge3<T>(base: T, local: T, remote: T): T {
  return mergeValue(base as unknown, local as unknown, remote as unknown) as T;
}

function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (same(local, remote)) return local;
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  // Both sides changed it
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const v = mergeValue(b[k], local[k], remote[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if ((hasIds(local) || hasIds(remote)) && Array.isArray(local) && Array.isArray(remote)) {
    return mergeById(hasIds(base) ? base : [], local as { id: string }[], remote as { id: string }[]);
  }
  return local;
}

function mergeById(base: { id: string }[], local: { id: string }[], remote: { id: string }[]): unknown[] {
  const byId = (xs: { id: string }[]) => new Map(xs.map((x) => [x.id, x]));
  const b = byId(base), l = byId(local), r = byId(remote);
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
  // Keep the order of the side that reordered or changed the list's make-up; local if both did
  const localMoved = !same(ids(local), ids(base));
  const order = localMoved || same(ids(remote), ids(base)) ? [...ids(local), ...ids(remote)] : [...ids(remote), ...ids(local)];
  const out: unknown[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) continue;
    seen.add(id);
    const lb = b.get(id), li = l.get(id), ri = r.get(id);
    if (li && ri) out.push(mergeValue(lb, li, ri));
    else if (li) {
      // Not in remote: remote removed it (keep it only if local changed it since) or local added it
      if (!lb || !same(li, lb)) out.push(li);
    } else if (ri) {
      if (!lb || !same(ri, lb)) out.push(ri);
    }
  }
  return out;
}

export type { Json };
