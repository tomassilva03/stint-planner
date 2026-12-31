import { describe, expect, it } from 'vitest';
import { compute, normalize } from '../engine';
import { applyEvents } from '../live/apply';
import type { LiveEvent } from '../live/protocol';
import { applyVsca, newPlan, tyreExtraSec, type Plan } from '../model';
import { driverTimes } from './driverTime';

/** A Roar-like race: 2h40, two drivers, 33 laps of 100 s per tank (55 min stints) */
function roar(): Plan {
  let p = newPlan('team');
  p.event.durationMin = 160;
  p.event.sessionStart = '2027-01-09T16:00:00.000Z';
  p.event.greenFlagOffsetMin = 0;
  p.todPeriods = [];
  p.baseLapTime = 100;
  p.fuel = { ...p.fuel, tankL: 99, perLapL: 3 };
  p.pit = { stopSec: 60, tireSec: 20, tiresByDefault: false, laneLossSec: 30 };
  p.drivers[0] = { ...p.drivers[0], id: 'tomas', name: 'Tomás' };
  p.drivers[1] = { ...p.drivers[1], id: 'miguel', name: 'Miguel' };
  p = applyVsca(p);
  p = normalize(p);
  const order = ['tomas', 'miguel', 'miguel'];
  p.stints = p.stints.map((s, i) => ({ ...s, driverId: order[i] ?? 'miguel' }));
  return p;
}

const MIN = 60_000;

describe('fuel and tyres at the same time', () => {
  it('a tyre change shorter than the refuel costs nothing', () => {
    const p = roar();
    expect(tyreExtraSec(p)).toBe(0); // refuel 30 s, tyres 20 s
    p.pit.tireSec = 45;
    expect(tyreExtraSec(p)).toBe(15);
    p.pit.simultaneous = false;
    expect(tyreExtraSec(p)).toBe(45);
  });
  it('ticking tyres leaves the stop length alone when they fit in the refuel', () => {
    const p = roar();
    const before = compute(p).active[0].pitSec;
    p.stints[0].tires = true;
    expect(compute(p).active[0].pitSec).toBe(before);
  });
});

describe('VSCA preset', () => {
  it('uses the 2h40 limits and the 24h limits', () => {
    const p = roar();
    expect(p.eventKind).toBe('league');
    expect(p.rules.driverTime).toMatchObject({ enabled: true, minMinutes: 10, maxMinutes: 115, inCarTime: true });
    expect(p.rules.lineup).toMatchObject({ enabled: true, minDrivers: 2, maxDrivers: 2, qualifierStarts: true });
    const day = applyVsca({ ...newPlan('team'), event: { ...newPlan('team').event, durationMin: 1440 } });
    expect(day.rules.driverTime).toMatchObject({ minMinutes: 120, maxMinutes: 780 });
    expect(day.rules.lineup).toMatchObject({ minDrivers: 3, maxDrivers: 5 });
  });
  it('flags a starter who did not qualify', () => {
    const p = roar();
    p.notes.qualifyingDriver = 'Miguel';
    expect(compute(p).league?.lineup?.qualifierMismatch).toBe(true);
    p.notes.qualifyingDriver = 'Tomás';
    expect(compute(p).league?.lineup?.qualifierMismatch).toBe(false);
    p.notes.qualifyingDriver = '';
    expect(compute(p).league?.lineup?.qualifierUnknown).toBe(true);
  });
  it('flags too many drivers', () => {
    const p = roar();
    p.drivers.push({ ...p.drivers[0], id: 'luis', name: 'Luís' });
    expect(compute(p).league?.lineup?.tooMany).toBe(true);
  });
});

describe('time in the car', () => {
  it('counts the stop for whoever is in the car and stops at the race clock', () => {
    const p = roar();
    const c = compute(p);
    const [a, b] = c.spells;
    expect(c.spells).toHaveLength(2);
    // Tomás gets out once the car reaches the box: pit entry plus half the 30 s lane loss
    expect(a.to - c.active[0].pitIn).toBe(15_000);
    // Miguel stays in through his own stop, up to the race clock at zero
    expect(b.from).toBe(a.to);
    expect(b.to).toBe(c.raceEnd);
    expect(a.ms + b.ms).toBe(c.raceEnd - c.raceStart);
    const by = (id: string) => c.drivers.find((d) => d.driver.id === id)!;
    expect(by('miguel').driveMs).toBe(b.ms);
    expect(by('miguel').timeIssue).toBe(null);
  });
  it('flags a driver over 1h55', () => {
    const p0 = roar();
    p0.fuel.tankL = 60; // shorter stints: Tomás 1 stint, Miguel the rest
    const p = normalize(p0);
    p.stints = p.stints.map((s, i) => ({ ...s, driverId: i === 0 ? 'tomas' : 'miguel' }));
    const c = compute(p);
    const m = c.drivers.find((d) => d.driver.id === 'miguel')!;
    expect(m.driveMs).toBeGreaterThan(115 * MIN);
    expect(m.timeIssue).toBe('over');
  });
  it('uses the driver change and stop length from the helper', () => {
    const p = roar();
    const c0 = compute(p);
    const swap = c0.active[0].pitIn + 40_000;
    const exitAt = c0.active[0].pitIn + 75_000;
    const ev = (e: Partial<LiveEvent>) => ({ id: `x-${e.kind}`, lapsCompleted: 33, ...e }) as LiveEvent;
    const live = applyEvents(p, [
      ev({ kind: 'driverChange', at: new Date(swap).toISOString(), driverName: 'Miguel' } as Partial<LiveEvent>),
      ev({ kind: 'pitExit', at: new Date(exitAt).toISOString(), stopSec: 70, stopped: true } as Partial<LiveEvent>),
    ]);
    expect(live.stints[0].swapAt).toBe(new Date(swap).toISOString());
    expect(live.stints[0].actualStopSec).toBe(70);
    const c = compute(live);
    expect(c.spells[0].to).toBe(swap);
    expect(c.spells[0].toLogged).toBe(true);
    expect(c.active[0].drivenTo).toBe(exitAt - 70_000);
  });
  it('splits done and still to come during the race', () => {
    const p = roar();
    const c = compute(p);
    const now = c.raceStart + 30 * MIN;
    const [t, m] = driverTimes(p, c, now);
    expect(t.doneMs).toBe(30 * MIN);
    expect(t.inCarSince).toBe(c.raceStart);
    expect(t.toMinMs).toBe(0);
    expect(t.leftMs).toBe(85 * MIN);
    expect(m.doneMs).toBe(0);
    expect(m.toMinMs).toBe(10 * MIN);
    expect(m.projectedMs).toBe(c.spells[1].ms);
  });
});
