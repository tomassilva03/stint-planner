// iRacing's race clock from a real recorded session (a 10-minute race at Silverstone):
// the time remaining counts down from the green flag and points at the same end throughout.
import { describe, expect, it } from 'vitest';
import { compute, raceWindow } from '../engine';
import { newPlan, type Plan } from '../model';
import { syncRaceClock, DEMO_TRACK } from './apply';
import { Detector } from './detector';
import raw from './fixtures/silverstone-race.jsonl?raw';
import type { Sample } from './protocol';

const rows = raw
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { at: number; s: Sample });

/** When the recorded race clock reached zero */
const REAL_END = 1791407738_100;

function planFor(lateBySec: number): Plan {
  const p = newPlan('solo');
  p.baseLapTime = 66;
  p.fuel = { ...p.fuel, tankL: 60, perLapL: 2.5, reserveLaps: 0 } as Plan['fuel'];
  // Planned so the real start is `lateBySec` after the planned green flag
  const plannedGreen = REAL_END - 600_000 - lateBySec * 1000;
  p.event = { ...p.event, sessionStart: new Date(plannedGreen - 10 * 60_000).toISOString(), greenFlagOffsetMin: 10, durationMin: 10, track: 'Silverstone' };
  return p;
}

function play(plan: Plan): Plan {
  const d = new Detector();
  let p = plan;
  for (const r of rows) {
    d.push(r.s, r.at);
    p = syncRaceClock(p, d.state(), r.at) ?? p;
  }
  return p;
}

describe('race clock from iRacing', () => {
  it('moves the race end to the real one when the start was 2 minutes late', () => {
    const p = play(planFor(120));
    expect(Math.abs(raceWindow(p).raceEnd - REAL_END)).toBeLessThan(1000);
    // The final stint now ends at the real flag
    const c = compute(p);
    expect(Math.abs(c.raceEnd - REAL_END)).toBeLessThan(1000);
  });

  it('leaves the plan alone when the race ran to the planned time', () => {
    const p = planFor(2);
    expect(play(p).event.liveEndAt).toBeUndefined();
  });

  it('ignores the cool-down after the flag, another day’s race and the demo plan', () => {
    const late = play(planFor(120));
    // The recording carries on past the flag with a new time remaining: the end stays put
    expect(Math.abs(Date.parse(late.event.liveEndAt!) - REAL_END)).toBeLessThan(1000);
    const otherDay = planFor(120);
    otherDay.event.sessionStart = new Date(Date.parse(otherDay.event.sessionStart) + 86400_000).toISOString();
    expect(play(otherDay).event.liveEndAt).toBeUndefined();
    const demo = planFor(120);
    demo.event.track = DEMO_TRACK;
    expect(play(demo).event.liveEndAt).toBeUndefined();
  });
});
