// Moving browsers that already have plans onto the VSCA templates, once: the examples the
// app put there itself (Nürburgring 24h and the spreadsheet sample) go if nobody changed
// them, and the Roar and 24 Hours of Daytona templates are added.
import { normalize } from '../engine';
import { migrate, type Plan } from '../model';
import { samplePlan } from '../sample';
import { nurburgringPlan } from './nurburgring';
import { daytona24Plan, roarPlan } from './vsca';

const OLD_EXAMPLES: Record<string, () => Plan> = {
  'example-nurburgring-24h-2025': nurburgringPlan,
  'example-24h': samplePlan,
};

/** What makes a plan this plan, leaving out ids made up each time it is created */
function fingerprint(p: Plan): string {
  const n = normalize(migrate(JSON.parse(JSON.stringify(p))));
  return JSON.stringify({
    name: n.name,
    mode: n.mode,
    eventKind: n.eventKind,
    event: n.event,
    fuel: n.fuel,
    pit: n.pit,
    baseLapTime: n.baseLapTime,
    drivers: n.drivers,
    availability: n.availability,
    stints: n.stints.map(({ id: _id, ...rest }) => rest),
    todPeriods: n.todPeriods.map(({ id: _id, ...rest }) => rest),
    rules: n.rules,
    notes: n.notes,
    practice: n.practice.laps.length + n.practice.stops.length,
    raceControl: n.raceControl.fcy.length,
  });
}

/** An example the app added that is still exactly as it came */
export function isUntouchedExample(p: Plan): boolean {
  const make = OLD_EXAMPLES[p.id];
  return !!make && fingerprint(p) === fingerprint(make());
}

/**
 * Drops untouched old examples and, the first time (`done` false), adds the VSCA templates
 * that aren't there yet. Returns the plans to keep and whether anything changed.
 */
export function refreshTemplates(plans: Plan[], done: boolean): { plans: Plan[]; changed: boolean } {
  let out = plans.filter((p) => !isUntouchedExample(p));
  if (!done) {
    for (const make of [roarPlan, daytona24Plan]) {
      const t = make();
      if (!out.some((p) => p.id === t.id)) out = [...out, t];
    }
  }
  return { plans: out, changed: out.length !== plans.length || out.some((p, i) => p !== plans[i]) };
}

const DONE_KEY = 'nightstint.templates.vsca-2027';

/** refreshTemplates for this browser, remembering that the templates were offered once */
export function refreshStoredTemplates(plans: Plan[]): Plan[] {
  let done = false;
  try {
    done = localStorage.getItem(DONE_KEY) === '1';
  } catch {
    /* blocked storage: offer them this time */
  }
  const res = refreshTemplates(plans, done);
  try {
    localStorage.setItem(DONE_KEY, '1');
  } catch {
    /* ignore */
  }
  return res.plans;
}
