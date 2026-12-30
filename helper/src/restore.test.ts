import { describe, expect, it } from 'vitest';
import { Detector } from '../../src/live/detector';
import type { LiveEvent, Sample } from '../../src/live/protocol';
import { lastRace, sameRace } from './restore';

const T0 = Date.parse('2027-01-09T16:00:00Z');
const lap = (session: number, n: number, minutes: number): LiveEvent => ({
  kind: 'lap', id: `lap-${session}-${n}`, at: new Date(T0 + minutes * 60_000).toISOString(), lapsCompleted: n, lapTime: 105, fuelUsed: 2.9, green: true,
});
const lines = (evs: LiveEvent[]) => evs.map((e) => JSON.stringify(e));
const sample = (session: number, laps: number, type = 'Race'): Sample => ({
  sessionTime: 0, sessionNum: session, sessionType: type, sessionTimeRemain: 3600, lapsCompleted: laps, lastLapTime: 105, onPitRoad: false, inPitStall: false, fuelLevel: 50, flags: 0, driverName: 'A', track: 'Daytona', car: 'Ferrari',
});

describe('helper restarting mid-race', () => {
  it('picks up the last race from the log when it is recent', () => {
    const old = [lap(2, 1, -300), lap(2, 2, -298)]; // an earlier race the same day, same session number
    const race = [lap(2, 1, 0), lap(2, 2, 2), lap(2, 3, 4)];
    const got = lastRace([...lines(old), 'not json', ...lines(race), '{"half'], T0 + 10 * 60_000);
    expect(got.map((e) => e.id)).toEqual(race.map((e) => e.id));
    expect(sameRace(got, sample(2, 5))).toBe(true);
  });

  it('starts afresh when the log is old, or the sim is in another session', () => {
    const race = [lap(2, 1, 0), lap(2, 2, 2)];
    expect(lastRace(lines(race), T0 + 60 * 60_000)).toEqual([]);
    const got = lastRace(lines(race), T0 + 5 * 60_000);
    expect(sameRace(got, sample(3, 5))).toBe(false);
    expect(sameRace(got, sample(2, 0))).toBe(false); // laps went back: a new race
    expect(sameRace(got, sample(2, 5, 'Practice'))).toBe(false);
  });

  it('refills the pace and fuel averages and keeps the events for a page that connects', () => {
    const d = new Detector();
    d.resume([lap(2, 1, 0), lap(2, 2, 2)]);
    d.push(sample(2, 2), T0 + 5 * 60_000);
    expect(d.history).toHaveLength(2);
    expect(d.state().avgLapTime).toBeCloseTo(105);
    expect(d.state().fuelPerLap).toBeCloseTo(2.9);
  });
});
