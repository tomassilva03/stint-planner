// Applies race events from the iRacing helper to a plan.
import { compute, plannedRaceWindow, raceWindow } from '../engine';
import type { Plan } from '../model';
import type { LiveEvent, LiveState } from './protocol';

const HOUR = 3600_000;

/** Whether a moment falls in this plan's race (up to an hour after the planned end), when stops fill stints */
export function inRaceWindow(plan: Plan, at: number): boolean {
  const { raceStart, raceEnd } = raceWindow(plan);
  return at > raceStart && at < raceEnd + HOUR;
}

/**
 * A pit exit after a real stop ends the first unfinished stint: it fills the actual
 * end and, when the lap count can be worked out, the actual laps.
 * Returns null when the event doesn't belong to this plan or was already applied.
 */
export function applyPitExit(plan: Plan, ev: LiveEvent): Plan | null {
  if (ev.kind !== 'pitExit' || !ev.stopped) return null;
  if (plan.stints.some((s) => s.liveId === ev.id) || plan.ignoredLiveIds?.includes(ev.id)) return null;
  const at = Date.parse(ev.at);
  // Only during this plan's race, so an open plan for another event is never touched
  if (!inRaceWindow(plan, at)) return null;
  // The stint after the last one with an actual end
  let i = 0;
  plan.stints.forEach((s, k) => s.actualEnd && (i = k + 1));
  if (i >= plan.stints.length) return null;
  // The final stint ends at the flag, never at a stop
  const calc = compute(plan).stints[i];
  if (!calc || calc.isFinal || calc.isSurplus) return null;

  return fillEnd(plan, i, ev, at);
}

/**
 * Taking the chequered flag ends the first unfinished stint, normally the last one:
 * it fills the actual end and laps the same way a stop does.
 */
export function applyFinish(plan: Plan, ev: LiveEvent): Plan | null {
  if (ev.kind !== 'finish') return null;
  if (plan.stints.some((s) => s.liveId === ev.id)) return null;
  const at = Date.parse(ev.at);
  if (!inRaceWindow(plan, at)) return null;
  let i = 0;
  plan.stints.forEach((s, k) => s.actualEnd && (i = k + 1));
  if (i >= plan.stints.length) return null;
  return fillEnd(plan, i, ev, at);
}

/** Fills stint i's actual end and laps from a stop or the finish */
function fillEnd(plan: Plan, i: number, ev: LiveEvent, at: number): Plan {
  const prev = plan.stints[i - 1];
  const before = i === 0 ? 0 : prev.lapsAtEnd ?? sumLaps(plan, i);
  const next = structuredClone(plan);
  const st = next.stints[i];
  st.actualEnd = new Date(at).toISOString();
  st.liveId = ev.id;
  st.lapsAtEnd = ev.lapsCompleted;
  if (ev.kind === 'pitExit' && ev.stopSec != null && ev.stopSec > 0) st.actualStopSec = ev.stopSec;
  if (before != null && ev.lapsCompleted >= before) st.actualLaps = ev.lapsCompleted - before;
  return next;
}

/** Total laps of the first n stints, if every one of them has its actual laps logged */
function sumLaps(plan: Plan, n: number): number | undefined {
  let total = 0;
  for (const s of plan.stints.slice(0, n)) {
    if (s.actualLaps == null) return undefined;
    total += s.actualLaps;
  }
  return total;
}

/** The track name the helper's demo race reports, and the demo plan uses */
export const DEMO_TRACK = 'Demo Raceway';

/**
 * The demo race starts whenever it's picked in the tray, so the demo plan takes its
 * green flag from the demo's first lap. Only before any stint has an actual end.
 */
export function alignDemoStart(plan: Plan, ev: LiveEvent): Plan | null {
  if (ev.kind !== 'lap' || ev.lapsCompleted !== 1 || !ev.lapTime) return null;
  if (plan.event.track !== DEMO_TRACK || plan.stints.some((s) => s.actualEnd)) return null;
  const green = Date.parse(ev.at) - ev.lapTime * 1000;
  if (Math.abs(green - raceWindow(plan).raceStart) < 1000) return null;
  const sessionStart = new Date(green - plan.event.greenFlagOffsetMin * 60_000).toISOString();
  return { ...plan, event: { ...plan.event, sessionStart } };
}

/**
 * A driver change in the race marks when the next driver took over: it goes on the first
 * unfinished stint (the one the coming pit exit will end), for the drive time count.
 */
export function applyDriverChange(plan: Plan, ev: LiveEvent): Plan | null {
  if (ev.kind !== 'driverChange') return null;
  const at = Date.parse(ev.at);
  if (!inRaceWindow(plan, at)) return null;
  let i = 0;
  plan.stints.forEach((s, k) => s.actualEnd && (i = k + 1));
  if (i >= plan.stints.length) return null;
  const iso = new Date(at).toISOString();
  if (plan.stints[i].swapAt === iso) return null;
  const next = structuredClone(plan);
  next.stints[i].swapAt = iso;
  return next;
}

/** Applies one race event; null when it changes nothing */
export function applyEvent(plan: Plan, ev: LiveEvent): Plan | null {
  return alignDemoStart(plan, ev) ?? applyPitExit(plan, ev) ?? applyFinish(plan, ev) ?? applyDriverChange(plan, ev);
}

/** Applies every event in order; returns the plan unchanged (same object) when nothing applies. */
export function applyEvents(plan: Plan, events: LiveEvent[]): Plan {
  let p = plan;
  for (const ev of events) p = applyEvent(p, ev) ?? p;
  return p;
}

/** Only a race clock within this much of the planned end is taken as this plan's race */
const CLOCK_WINDOW_MS = 45 * 60_000;
/** Smaller differences are left alone, so two PCs whose clocks differ a little don't keep rewriting it */
const CLOCK_STEP_MS = 5_000;

/**
 * Sets the plan's race end from iRacing's time remaining, so a start that runs late (or early)
 * moves the final stint, the splash and every "expected end" with it. Only while this plan's race
 * clock is running, and never for the demo plan (it sets its own start).
 */
export function syncRaceClock(plan: Plan, state: LiveState | null, now: number): Plan | null {
  if (!state?.connected || !state.isRace || state.sessionTimeRemain == null) return null;
  if (plan.event.track === DEMO_TRACK) return null;
  // iRacing counts the race clock down from the green flag; before it (and after) it says something else
  const full = plan.event.durationMin * 60;
  if (state.sessionTimeRemain <= 0 || state.sessionTimeRemain > full + 60) return null;
  // Before the first lap, iRacing also counts down the grid; only a nearly full clock is the race's
  if (state.lapsCompleted < 1 && state.sessionTimeRemain < full - 300) return null;
  const end = now + state.sessionTimeRemain * 1000;
  const planned = plannedRaceWindow(plan);
  if (Math.abs(end - planned.raceEnd) > CLOCK_WINDOW_MS) return null;
  // Once the clock has run out, the session's time remaining is the cool-down, not the race
  const current = raceWindow(plan);
  if (now >= current.raceEnd || now < planned.raceStart - CLOCK_WINDOW_MS) return null;
  if (Math.abs(end - current.raceEnd) < CLOCK_STEP_MS) return null;
  return { ...plan, event: { ...plan.event, liveEndAt: new Date(Math.round(end / 1000) * 1000).toISOString() } };
}

/** Whether stint i is the latest one the helper ended at a stop, so it can be marked "not a stint end" */
export function canUnend(plan: Plan, i: number): boolean {
  const s = plan.stints[i];
  if (!s?.liveId || !s.liveId.startsWith('pitExit-')) return false;
  return !plan.stints.slice(i + 1).some((x) => x.actualEnd);
}

/**
 * The stop that ended stint i wasn't a planned stop (a stop-and-go penalty, a repair): the stint
 * carries on. Its end and laps are cleared, the time the stop cost is added to its lost time,
 * and that stop is never filled in again. The next real stop ends the stint as usual.
 */
export function notAStintEnd(plan: Plan, i: number, stopSec: number | null): Plan | null {
  if (!canUnend(plan, i)) return null;
  const next = structuredClone(plan);
  const st = next.stints[i];
  const id = st.liveId!;
  const lap = st.lapsAtEnd;
  for (const k of ['actualEnd', 'actualLaps', 'liveId', 'lapsAtEnd', 'actualStopSec', 'swapAt']) delete (st as unknown as Record<string, unknown>)[k];
  if (stopSec && stopSec > 0) st.lostSec = Math.round(((st.lostSec ?? 0) + stopSec) * 10) / 10;
  const note = `Unplanned stop${lap != null ? ` on lap ${lap}` : ''}${stopSec ? ` (${Math.round(stopSec)} s)` : ''}`;
  st.note = st.note ? `${st.note}; ${note}` : note;
  next.ignoredLiveIds = [...(next.ignoredLiveIds ?? []), id];
  return next;
}
