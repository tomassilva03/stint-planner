import { describe, expect, it } from 'vitest';
import { normalize } from './engine';
import { merge3 } from './merge';
import { nurburgringPlan } from './samples/nurburgring';

const base = () => normalize(nurburgringPlan());

describe('merging two edited copies of a plan', () => {
  it('keeps a stop the helper logged on one PC and a driver change made on the other', () => {
    const b = base();
    const i = b.stints.findIndex((s) => !s.actualEnd);
    const helper = structuredClone(b);
    helper.stints[i] = { ...helper.stints[i], actualEnd: '2025-06-07T20:00:00.000Z', actualLaps: 7, liveId: 'pitExit-2-77', lapsAtEnd: 77 };
    const wall = structuredClone(b);
    wall.stints[i + 1] = { ...wall.stints[i + 1], driverId: wall.drivers[0].id };
    wall.notes = { ...wall.notes, general: 'Box for tyres next time' };
    for (const [local, remote] of [[helper, wall], [wall, helper]]) {
      const m = merge3(b, local, remote);
      expect(m.stints[i].liveId).toBe('pitExit-2-77');
      expect(m.stints[i].actualLaps).toBe(7);
      expect(m.stints[i + 1].driverId).toBe(wall.drivers[0].id);
      expect(m.notes.general).toBe('Box for tyres next time');
    }
  });

  it('lets local win when both sides changed the same value', () => {
    const b = base();
    const local = { ...b, fuel: { ...b.fuel, perLapL: 3.1 } };
    const remote = { ...b, fuel: { ...b.fuel, perLapL: 3.2, tankL: 90 } };
    const m = merge3(b, local, remote);
    expect(m.fuel.perLapL).toBe(3.1);
    expect(m.fuel.tankL).toBe(90);
  });

  it('keeps a clear made on one side when the other side did not touch those fields', () => {
    const b = base();
    const cleared = structuredClone(b);
    cleared.stints.forEach((s) => delete s.actualEnd);
    const other = structuredClone(b);
    other.name = 'Renamed';
    const m = merge3(b, other, cleared);
    expect(m.stints.every((s) => !s.actualEnd)).toBe(true);
    expect(m.name).toBe('Renamed');
  });

  it('keeps stints and practice laps added on either side and drops ones removed on one side', () => {
    const b = base();
    const lap = (id: string) => ({ id, at: '2025-06-07T12:00:00Z', lap: 1, lapTime: 500, fuelUsed: 13, green: true, driver: 'x', track: 't', car: 'c' });
    b.practice.laps = [lap('a'), lap('b')];
    const local = structuredClone(b);
    local.practice.laps = [...local.practice.laps, lap('c')];
    const remote = structuredClone(b);
    remote.practice.laps = [lap('b'), lap('d')];
    const m = merge3(b, local, remote);
    expect(m.practice.laps.map((l) => l.id)).toEqual(['b', 'c', 'd']);
  });

  it('returns local untouched when remote is the base', () => {
    const b = base();
    const local = { ...b, name: 'x' };
    expect(merge3(b, local, structuredClone(b))).toBe(local);
  });
});
