// The league's incident count (VSCA 9.3), which iRacing's own count doesn't show: a
// drive-through at 10x and every 5x after, and one point off for every 15 minutes in a
// row without a new incident (that clock restarts on a new incident or a removal).
// Worked out from the helper's incident points per lap, timed at the end of the lap they
// came on, and corrected from race control's messages. Pure.
import type { Plan } from '../model';

export interface IncidentHit {
  /** When the lap ended (ms) */
  at: number;
  points: number;
}

export interface IncidentCount {
  total: number;
  /** When the next point comes off if nothing happens, ms; null at 0x */
  nextRemovalAt: number | null;
  /** The total that brings the next drive-through */
  nextThreshold: number;
  /** Drive-throughs earned so far */
  driveThroughs: number;
  /** When the count was last corrected from race control, ms */
  correctedAt: number | null;
}

const MIN = 60_000;

export function countIncidents(plan: Plan, hits: IncidentHit[], raceStart: number, now: number): IncidentCount {
  const rule = plan.rules.incidents;
  const every = Math.max(1, rule.every);
  const window = Math.max(1, rule.removeEveryMin) * MIN;
  const base = plan.raceControl.incidentBase;
  const baseAt = base ? Date.parse(base.at) : NaN;
  let total = 0;
  let clock = raceStart;
  let next = rule.first;
  let driveThroughs = 0;
  let based = false;

  // Points off for each clean window up to t
  const removeTo = (t: number) => {
    while (clock + window <= t) {
      clock += window;
      if (total > 0) total--;
    }
  };
  const add = (n: number, t: number) => {
    total += n;
    clock = t;
    while (total >= next) {
      driveThroughs++;
      next += every;
    }
  };
  const applyBase = () => {
    if (based || !base || Number.isNaN(baseAt)) return;
    removeTo(baseAt);
    based = true;
    total = Math.max(0, Math.round(base.total));
    clock = baseAt;
    // Thresholds already passed stay passed (they don't reset after a drive-through)
    while (total >= next) next += every;
  };

  for (const h of [...hits].sort((a, b) => a.at - b.at)) {
    if (h.at < raceStart || h.points <= 0) continue;
    if (!based && base && h.at > baseAt) applyBase();
    if (based && h.at <= baseAt) continue;
    removeTo(h.at);
    add(h.points, h.at);
  }
  if (base && now >= baseAt) applyBase();
  removeTo(now);
  return {
    total,
    nextRemovalAt: total > 0 ? clock + window : null,
    nextThreshold: next,
    driveThroughs,
    correctedAt: based ? baseAt : null,
  };
}

/** Sets the count from race control's message, as of now */
export function correctIncidents(plan: Plan, total: number, at = new Date().toISOString()): Plan {
  return { ...plan, raceControl: { ...plan.raceControl, incidentBase: { total: Math.max(0, Math.round(total)), at } } };
}
