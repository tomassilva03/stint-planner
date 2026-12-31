import { describe, expect, it } from 'vitest';
import { compute } from '../engine';
import { pitCall } from '../engineer/pitCall';
import type { LiveEvent } from '../live/protocol';
import { applyVsca, newPlan, type Plan } from '../model';
import { estimateRace } from '../strategy/estimator';
import { samplePlan } from '../sample';
import { closePits, currentFcy, endFcy, fcyPits, markFcyLaps, openPits, startFcy } from './fcy';
import { correctIncidents, countIncidents } from './incidents';

const MIN = 60_000;
const T0 = Date.parse('2027-01-16T15:00:00Z');
const iso = (min: number) => new Date(T0 + min * MIN).toISOString();

function vsca(): Plan {
  return applyVsca({ ...newPlan('team'), eventKind: 'league' });
}

describe('full course yellows', () => {
  it('walks through called, pits open, pits closed, green', () => {
    let p = startFcy(vsca(), false, iso(10));
    expect(fcyPits(currentFcy(p)!)).toBe('waiting');
    p = openPits(p, iso(12));
    expect(fcyPits(currentFcy(p)!)).toBe('open');
    p = closePits(p, iso(14));
    expect(fcyPits(currentFcy(p)!)).toBe('closed');
    p = endFcy(p, iso(20));
    expect(currentFcy(p)).toBe(null);
    expect(fcyPits(startFcy(p, true, iso(30)).raceControl.fcy[1])).toBe('closed');
  });
  it('takes laps under the FCY out of the green laps', () => {
    const p = endFcy(startFcy(vsca(), false, iso(10)), iso(20));
    const lap = (endMin: number): LiveEvent => ({ kind: 'lap', id: `l${endMin}`, at: iso(endMin), lapsCompleted: endMin, lapTime: 100, fuelUsed: 3, green: true });
    const out = markFcyLaps(p, [lap(9), lap(10.5), lap(15), lap(21), lap(25)]);
    expect(out.map((e) => (e.kind === 'lap' ? e.green : null))).toEqual([true, false, false, false, true]);
  });
  it('never calls the car in while the pits are closed', () => {
    let plan = samplePlan();
    plan.stints.forEach((s) => ((s.actualEnd = undefined), (s.actualLaps = undefined)));
    const calc = compute(plan);
    const start = calc.raceStart;
    // 31 laps into a 32-lap tank: the plan wants a stop now
    const events: LiveEvent[] = Array.from({ length: 31 }, (_, i) => ({
      kind: 'lap',
      id: `lap-${i + 1}`,
      at: new Date(start + (i + 1) * 100_000).toISOString(),
      lapsCompleted: i + 1,
      lapTime: 100,
      fuelUsed: plan.fuel.perLapL,
      green: true,
    }));
    const now = start + 31 * 100_000;
    const state = { connected: true, isRace: true, track: '', car: '', driverName: '', lapsCompleted: 31, lastLapTime: 100, avgLapTime: 100, fuelLevel: plan.fuel.tankL - 31 * plan.fuel.perLapL, fuelPerLap: plan.fuel.perLapL, onPitRoad: false, caution: false, sessionTimeRemain: (calc.raceEnd - now) / 1000 };
    plan = { ...plan, eventKind: 'league' };
    const green = pitCall(plan, calc, estimateRace(plan, calc, events, state)!);
    const shut = startFcy(plan, false, new Date(now - 30_000).toISOString());
    const call = pitCall(shut, calc, estimateRace(shut, calc, events, state)!);
    expect(call.fcy).toBe('waiting');
    expect(call.boxThisLap).toBe(false);
    expect(call.call).toMatch(/Pits closed/);
    const open = openPits(shut, new Date(now).toISOString());
    const r = estimateRace(open, calc, events, state)!;
    expect(r.caution).toBe(true);
    expect(pitCall(open, calc, r).reasons[0]).toMatch(/Pits open/);
    expect(green.fcy).toBe(null);
  });
});

describe('VSCA incident count', () => {
  const hit = (min: number, points: number) => ({ at: T0 + min * MIN, points });
  it('takes 1x off per 15 clean minutes, restarting on a new incident', () => {
    const p = vsca();
    // 4x at 5 min, 2x at 12 min: the clock restarts at 12, so the first removal is at 27
    expect(countIncidents(p, [hit(5, 4), hit(12, 2)], T0, T0 + 26 * MIN).total).toBe(6);
    const c = countIncidents(p, [hit(5, 4), hit(12, 2)], T0, T0 + 27 * MIN);
    expect(c.total).toBe(5);
    expect(c.nextRemovalAt).toBe(T0 + 42 * MIN);
    expect(countIncidents(p, [hit(5, 4), hit(12, 2)], T0, T0 + 200 * MIN).total).toBe(0);
  });
  it('gives a drive-through at 10x and every 5x after, without resetting', () => {
    const p = vsca();
    const c = countIncidents(p, [hit(1, 4), hit(2, 4), hit(3, 4)], T0, T0 + 4 * MIN);
    expect(c.total).toBe(12);
    expect(c.driveThroughs).toBe(1);
    expect(c.nextThreshold).toBe(15);
    // Back under 10 after clean driving, then up again: the next one is still at 15
    const later = countIncidents(p, [hit(1, 4), hit(2, 4), hit(3, 4), hit(70, 2)], T0, T0 + 71 * MIN);
    expect(later.total).toBe(10);
    expect(later.driveThroughs).toBe(1);
    expect(later.nextThreshold).toBe(15);
  });
  it('counts on from race control’s message', () => {
    const p = correctIncidents(vsca(), 3, iso(30));
    const c = countIncidents(p, [hit(5, 4), hit(12, 2), hit(35, 1)], T0, T0 + 36 * MIN);
    expect(c.total).toBe(4);
    expect(c.correctedAt).toBe(T0 + 30 * MIN);
    expect(c.nextRemovalAt).toBe(T0 + 50 * MIN);
  });
});
