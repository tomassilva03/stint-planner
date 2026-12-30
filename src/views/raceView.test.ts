import { describe, expect, it } from 'vitest';
import { compute, normalize } from '../engine';
import { nurburgringPlan } from '../samples/nurburgring';
import { currentStint } from './RaceView';

describe('race view', () => {
  const c = compute(normalize(nurburgringPlan()));
  it('has no current stint before the green flag', () => {
    expect(currentStint(c.active, c.raceStart - 1000)).toBeUndefined();
  });
  it('follows the clock through the planned stints', () => {
    const s = c.active[2];
    expect(currentStint(c.active.map((x) => ({ ...x, stint: { ...x.stint, actualEnd: undefined } })), s.start + 1000)?.index).toBe(3);
  });
  it('stays on the first unfinished stint when a logged one ran past its time', () => {
    // Stints with an actual end are done, whatever the clock says
    const firstOpen = c.active.find((x) => !x.stint.actualEnd)!;
    expect(currentStint(c.active, c.raceStart + 1000)?.index).toBe(firstOpen.index);
  });
});
