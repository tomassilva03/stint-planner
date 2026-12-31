import { describe, expect, it } from 'vitest';
import { compute, normalize } from '../engine';
import { daytona24Plan, roarPlan } from './vsca';

describe('VSCA templates', () => {
  it('Roar: 16:00 GMT green, 2h40, Tomás and Luís, VSCA limits, estimates flagged', () => {
    const p = normalize(roarPlan());
    const c = compute(p);
    expect(new Date(c.raceStart).toISOString()).toBe('2027-01-09T16:00:00.000Z');
    expect(c.raceEnd - c.raceStart).toBe(160 * 60_000);
    expect(p.drivers.map((d) => d.name)).toEqual(['Tomás Silva', 'Luís Cunha']);
    expect(p.rules.driverTime).toMatchObject({ enabled: true, minMinutes: 10, maxMinutes: 115, inCarTime: true });
    expect(p.pit.simultaneous).toBe(true);
    expect(p.notes.qualifyingDriver).toBe('');
    expect(c.league?.lineup?.qualifierUnknown).toBe(true);
    expect(c.league?.lineup?.tooMany).toBe(false);
    expect(p.estimates?.length).toBeGreaterThan(0);
    expect(c.valid).toBe(true);
  });
  it('24h: 15:00 GMT green, three drivers, 2h to 13h each', () => {
    const p = normalize(daytona24Plan());
    const c = compute(p);
    expect(new Date(c.raceStart).toISOString()).toBe('2027-01-16T15:00:00.000Z');
    expect(p.event.durationMin).toBe(1440);
    expect(p.drivers).toHaveLength(3);
    expect(p.rules.driverTime).toMatchObject({ minMinutes: 120, maxMinutes: 780 });
    expect(p.rules.lineup).toMatchObject({ minDrivers: 3, maxDrivers: 5 });
  });
});

import { refreshTemplates } from './templates';
import { samplePlan } from '../sample';
import { nurburgringPlan } from './nurburgring';
import { migrate, newPlan } from '../model';

describe('moving saved plans onto the templates', () => {
  // As a browser stored them: normalized, then through JSON
  const stored = (p: ReturnType<typeof newPlan>) => migrate(JSON.parse(JSON.stringify(normalize(p))));
  it('drops the untouched examples, keeps your own plans, adds the templates once', () => {
    const mine = { ...newPlan('team'), id: 'silverstone', name: 'Silverstone 6H F1BC' };
    const r = refreshTemplates([stored(nurburgringPlan()), stored(samplePlan()), stored(mine)], false);
    expect(r.plans.map((p) => p.id)).toEqual(['silverstone', 'vsca-2027-roar', 'vsca-2027-daytona-24']);
    // Once offered, a deleted template doesn't come back
    expect(refreshTemplates([stored(mine)], true).plans.map((p) => p.id)).toEqual(['silverstone']);
  });
  it('keeps an example someone changed', () => {
    const edited = nurburgringPlan();
    edited.stints[0] = { ...edited.stints[0], driverId: 'luis' };
    const e2 = samplePlan();
    e2.notes.general = 'our notes';
    const r = refreshTemplates([stored(edited), stored(e2)], true);
    expect(r.plans.map((p) => p.id)).toEqual(['example-nurburgring-24h-2025', 'example-24h']);
  });
});
