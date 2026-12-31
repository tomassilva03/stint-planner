// The league's full course yellows (VSCA 12). iRacing stays green during them, so the
// helper can't see them: the pit wall marks them by hand on the Race engineer tab and
// they are kept in the plan, so every teammate sees the same state. Pure.
import type { FcyPeriod, Plan } from '../model';
import type { LiveEvent } from '../live/protocol';

/** waiting: called, pits not open yet. open: race control opened the pits. closed: closed until green */
export type FcyPits = 'waiting' | 'open' | 'closed';

export const fcyPits = (f: FcyPeriod): FcyPits => (f.short || f.pitsClosedAt ? 'closed' : f.pitsOpenAt ? 'open' : 'waiting');

/** The FCY in force now, if any */
export function currentFcy(plan: Plan): FcyPeriod | null {
  const last = plan.raceControl.fcy[plan.raceControl.fcy.length - 1];
  return last && !last.end ? last : null;
}

const span = (f: FcyPeriod) => [Date.parse(f.start), f.end ? Date.parse(f.end) : Infinity] as const;

/** Whether any FCY overlaps the time from `from` to `to` (ms) */
export function overlapsFcy(plan: Plan, from: number, to: number): boolean {
  return plan.raceControl.fcy.some((f) => {
    const [a, b] = span(f);
    return a < to && b > from;
  });
}

/** Lap events with the laps run (even partly) under an FCY marked as not green */
export function markFcyLaps(plan: Plan, events: LiveEvent[]): LiveEvent[] {
  if (!plan.raceControl.fcy.length) return events;
  return events.map((e) => {
    if (e.kind !== 'lap' || !e.green) return e;
    const end = Date.parse(e.at);
    const start = end - (e.lapTime && e.lapTime > 0 ? e.lapTime * 1000 : 0);
    return overlapsFcy(plan, start, end) ? { ...e, green: false } : e;
  });
}

const now = () => new Date().toISOString();

/** Race control calls an FCY (a short one keeps the pits closed) */
export function startFcy(plan: Plan, short: boolean, at = now()): Plan {
  if (currentFcy(plan)) return plan;
  const f: FcyPeriod = { id: Math.random().toString(36).slice(2, 10), start: at, ...(short ? { short: true } : {}) };
  return { ...plan, raceControl: { ...plan.raceControl, fcy: [...plan.raceControl.fcy, f] } };
}

function patchCurrent(plan: Plan, patch: Partial<FcyPeriod>): Plan {
  const cur = currentFcy(plan);
  if (!cur) return plan;
  return { ...plan, raceControl: { ...plan.raceControl, fcy: plan.raceControl.fcy.map((f) => (f.id === cur.id ? { ...f, ...patch } : f)) } };
}

export const openPits = (plan: Plan, at = now()) => patchCurrent(plan, { pitsOpenAt: at });
export const closePits = (plan: Plan, at = now()) => patchCurrent(plan, { pitsClosedAt: at });
export const endFcy = (plan: Plan, at = now()) => patchCurrent(plan, { end: at });
/** Called by mistake: drop the current FCY */
export function cancelFcy(plan: Plan): Plan {
  const cur = currentFcy(plan);
  return cur ? { ...plan, raceControl: { ...plan.raceControl, fcy: plan.raceControl.fcy.filter((f) => f.id !== cur.id) } } : plan;
}
