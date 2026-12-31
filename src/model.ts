// Data model for an endurance race plan.
// One shape covers iRacing special events and league races: league-only
// rules (safety cars, tyre set limits, driver time limits) live under
// `rules` and are all disabled for a special event.

export type Mode = 'solo' | 'team';
export type EventKind = 'special' | 'league';
export type StintType = 'standard' | 'save';
export type Avail = 'open' | 'tentative' | 'blocked';

export interface Driver {
  id: string;
  name: string;
  color: string;
  /** Hours from UTC, e.g. -7, 2, 9.5 */
  utcOffset: number;
  iRating: number;
  /** Typical green-flag lap time in seconds */
  lapTime: number;
  /** Most stints this driver wants to do back to back */
  maxConsecutive: number;
}

export interface TodPeriod {
  id: string;
  label: string;
  /** In-sim time of day this period starts, "HH:MM" */
  start: string;
  /** Lap time multiplier, 1.01 = 1% slower */
  factor: number;
}

export interface Stint {
  id: string;
  driverId: string | null;
  type: StintType;
  /** Change tyres at the stop that ends this stint */
  tires: boolean;
  /** Seconds added to every lap of this stint (traffic, damage, caution) */
  paceModSec: number;
  /** Live: when the car actually left the pits at the end of this stint (UTC ISO) */
  actualEnd?: string;
  /** Live: laps actually completed in this stint */
  actualLaps?: number;
  /** Live: id of the iRacing pit exit that filled actualEnd, so it is never applied twice */
  liveId?: string;
  /** Live: pit road entry to exit at the stop that ended this stint, seconds, from the helper */
  actualStopSec?: number;
  /** Live: when the next driver took over at the stop after this stint (UTC ISO), from the helper */
  swapAt?: string;
  /** Live: the car's total race laps when this stint ended */
  lapsAtEnd?: number;
  note?: string;
  /** Unscheduled time lost during this stint, seconds: repairs, a long stop, a penalty */
  lostSec?: number;
  /** Laps of this stint run behind the safety car (planned or logged) */
  scLaps?: number;
  /** The stop at the end of this stint happens under the safety car */
  pitUnderSc?: boolean;
}

export interface LeagueRules {
  safetyCar: {
    enabled: boolean;
    /** How many safety car periods to expect, used by "spread expected safety cars" */
    expectedCount: number;
    /** Laps behind the safety car per period */
    avgLaps: number;
    /** Lap time behind the safety car vs a green lap, 1.6 = 60% slower */
    lapTimeFactor: number;
    /** Fuel per lap behind the safety car vs a green lap */
    fuelFactor: number;
    /** Time lost for a stop made under the safety car (the field is slow) */
    pitSec: number;
  };
  tyreSets: { enabled: boolean; setsAvailable: number; includesStartSet: boolean };
  driverTime: {
    enabled: boolean;
    minMinutes: number;
    maxMinutes: number;
    maxStintMinutes: number;
    /**
     * Count time in the car, as VSCA does: pit stops included (a driver change goes to
     * the incoming driver) and nothing after the race clock reaches zero. Off: laps only.
     */
    inCarTime?: boolean;
  };
  /** Line-up rules: how many drivers, and the qualifier starts the race */
  lineup: { enabled: boolean; minDrivers: number; maxDrivers: number; qualifierStarts: boolean };
  minPitStops: { enabled: boolean; count: number };
  /**
   * The league's own incident count (VSCA 9.3): a drive-through at `first` points and every
   * `every` points after; one point comes off per `removeEveryMin` minutes without a new one.
   */
  incidents: { enabled: boolean; first: number; every: number; removeEveryMin: number };
}

/** A full course yellow called by the league's race control (not iRacing's caution) */
export interface FcyPeriod {
  id: string;
  /** When race control called it (UTC ISO) */
  start: string;
  /** Short FCY: the pits stay closed throughout */
  short?: boolean;
  /** When race control opened the pits */
  pitsOpenAt?: string;
  /** When the pit window closed; closed for the rest of this FCY */
  pitsClosedAt?: string;
  /** Back to green */
  end?: string;
}

/** What the league's race control does during the race, marked by hand on the Race engineer tab */
export interface RaceControl {
  fcy: FcyPeriod[];
  /** The incident total from race control's latest message, to count on from */
  incidentBase?: { total: number; at: string };
}

export interface ChecklistItem {
  id: string;
  group: 'incoming' | 'outgoing';
  text: string;
}

/** One lap recorded from the iRacing helper during practice */
export interface PracticeLap {
  /** The helper's lap event id plus its time, so a lap is never recorded twice */
  id: string;
  /** When the lap ended (UTC ISO) */
  at: string;
  /** The car's laps completed at the end of this lap */
  lap: number;
  lapTime: number | null;
  fuelUsed: number | null;
  /** No pit visit and no caution during the lap: false for in and out laps */
  green: boolean;
  /** Who was driving, as iRacing names them */
  driver: string;
  track: string;
  car: string;
  /** Incident points picked up during the lap; missing when the helper didn't report them */
  incidents?: number | null;
  /** Left out of the averages by hand */
  excluded?: boolean;
}

/** One pit stop made during practice, timed from the helper's pit road and fuel readings */
export interface PracticeStop {
  id: string;
  /** When the car left pit road (UTC ISO) */
  at: string;
  /** The car's laps completed when it entered pit road */
  lap: number;
  /** Pit road entry to exit, seconds */
  pitRoadSec: number;
  /** Litres added, 0 when no fuel was taken or the fuel level isn't known */
  fuelAdded: number;
  /** Seconds the fuel level was rising */
  fillSec: number;
  /** Tyres were changed, ticked by hand */
  tires: boolean;
  driver: string;
  excluded?: boolean;
}

export interface Practice {
  /** Laps from the helper are added to this plan while on */
  recording: boolean;
  laps: PracticeLap[];
  stops: PracticeStop[];
}

export interface Plan {
  schema: 1;
  id: string;
  name: string;
  mode: Mode;
  eventKind: EventKind;
  event: {
    /** Session start (practice/qualifying begins) in UTC ISO */
    sessionStart: string;
    /** Minutes from session start to the green flag */
    greenFlagOffsetMin: number;
    durationMin: number;
    /** In-sim time of day at the green flag, "HH:MM" */
    simStart: string;
    track: string;
    car: string;
    /**
     * Live: when the race clock reaches zero (UTC ISO), from iRacing's time remaining. Moves the
     * race window to the real one when the start runs late. Cleared when the times are edited.
     */
    liveEndAt?: string;
  };
  fuel: {
    tankL: number;
    perLapL: number;
    /** Fuel-saving stints: lap time and fuel use multipliers */
    saveLapFactor: number;
    saveFuelFactor: number;
    /** Laps of fuel kept in the tank at every stop as a safety margin (0 = run to the last full lap) */
    reserveLaps?: number;
  };
  pit: {
    /** Pit lane loss plus refuel, seconds. Worked out from the two fields below when both are set. */
    stopSec: number;
    tireSec: number;
    tiresByDefault: boolean;
    /** Time lost driving through pit lane without stopping to work, seconds (0 = not set) */
    laneLossSec?: number;
    /** Refuelling speed, litres per second (0 = not set) */
    fillRate?: number;
    /**
     * Fuel and tyres are done at the same time (iRacing IMSA branding). tireSec is then
     * how long the tyre change takes, and only the part longer than the refuel costs time.
     */
    simultaneous?: boolean;
  };
  /** Used in solo mode, and in team mode when no driver lap times are set */
  baseLapTime: number;
  todPeriods: TodPeriod[];
  /**
   * What a period's start means: the in-sim time of day ("sim", the default) or the time
   * since the green flag ("race", "4:00" = four hours in). Race time suits a race whose sim
   * clock runs faster than real time, and plans copied from a sheet that counts race hours.
   */
  todBasis?: 'sim' | 'race';
  drivers: Driver[];
  /** driverId -> slot start (UTC ISO) -> status */
  availability: Record<string, Record<string, Avail>>;
  slotMin: number;
  stints: Stint[];
  rules: LeagueRules;
  notes: {
    qualifyingDriver: string;
    registeringDrivers: string;
    goals: string;
    retirement: string;
    comms: string;
    setupLink: string;
    practice: string;
    general: string;
  };
  checklist: ChecklistItem[];
  practice: Practice;
  raceControl: RaceControl;

  /** Live: helper stops marked "not a stint end" (a penalty or a repair), never filled in again */
  ignoredLiveIds?: string[];
  /** Figures in this plan that are guesses (from a template), listed until someone confirms them */
  estimates?: string[];
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export const DRIVER_COLORS = ['#3b6fd8', '#d9480f', '#2b8a3e', '#ae3ec9', '#e8a317', '#0c8599', '#c2255c', '#5c7cfa', '#868e96', '#74b816'];

export const defaultRules = (): LeagueRules => ({
  safetyCar: { enabled: false, expectedCount: 3, avgLaps: 4, lapTimeFactor: 1.6, fuelFactor: 0.45, pitSec: 30 },
  tyreSets: { enabled: false, setsAvailable: 8, includesStartSet: true },
  driverTime: { enabled: false, minMinutes: 0, maxMinutes: 0, maxStintMinutes: 0, inCarTime: false },
  lineup: { enabled: false, minDrivers: 0, maxDrivers: 0, qualifierStarts: false },
  minPitStops: { enabled: false, count: 0 },
  incidents: { enabled: false, first: 10, every: 5, removeEveryMin: 15 },
});

export const defaultChecklist = (): ChecklistItem[] => [
  { id: uid(), group: 'incoming', text: 'Run a test session before your first stint: FFB, audio, spotter and apps all working.' },
  { id: uid(), group: 'incoming', text: 'Confirm tyres and fuel are set correctly with the outgoing driver.' },
  { id: uid(), group: 'incoming', text: 'Confirm in-car settings (brake bias, diffs, TC/ABS) with the outgoing driver.' },
  { id: uid(), group: 'incoming', text: 'Know who relieves you and when. If you don’t, raise it before you get in the car.' },
  { id: uid(), group: 'outgoing', text: 'Confirm tyres and fuel are set correctly with the incoming driver.' },
  { id: uid(), group: 'outgoing', text: 'Check in-car settings together with the incoming driver.' },
  { id: uid(), group: 'outgoing', text: 'Stay in the car until the incoming driver takes over.' },
  { id: uid(), group: 'outgoing', text: 'Log the actual end time and laps for your stint. End time is when the car rejoins the track.' },
];

export const defaultTod = (): TodPeriod[] => [
  { id: uid(), label: 'Night', start: '00:00', factor: 0.99 },
  { id: uid(), label: 'Morning', start: '04:00', factor: 1 },
  { id: uid(), label: 'Afternoon', start: '11:00', factor: 1.01 },
  { id: uid(), label: 'Evening', start: '18:00', factor: 0.99 },
];

export function newDriver(index: number, name = `Driver ${index + 1}`): Driver {
  return {
    id: uid(),
    name,
    color: DRIVER_COLORS[index % DRIVER_COLORS.length],
    utcOffset: 0,
    iRating: 0,
    lapTime: 0,
    maxConsecutive: 2,
  };
}

export function newPlan(mode: Mode = 'team'): Plan {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7);
  start.setUTCHours(12, 0, 0, 0);
  const drivers = mode === 'solo' ? [newDriver(0, 'Me')] : [newDriver(0), newDriver(1)];
  return {
    schema: 1,
    id: uid(),
    name: mode === 'solo' ? 'New solo race' : 'New team race',
    mode,
    eventKind: 'special',
    event: { sessionStart: start.toISOString(), greenFlagOffsetMin: 40, durationMin: 6 * 60, simStart: '12:00', track: '', car: '' },
    fuel: { tankL: 100, perLapL: 3, saveLapFactor: 1.01, saveFuelFactor: 0.99, reserveLaps: 0.5 },
    pit: { stopSec: 60, tireSec: 25, tiresByDefault: true },
    baseLapTime: 100,
    todPeriods: defaultTod(),
    drivers,
    availability: {},
    slotMin: 30,
    stints: [],
    rules: defaultRules(),
    notes: { qualifyingDriver: '', registeringDrivers: '', goals: '', retirement: '', comms: '', setupLink: '', practice: '', general: '' },
    checklist: defaultChecklist(),
    practice: { recording: false, laps: [], stops: [] },
    raceControl: { fcy: [] },
  };
}

/** The stop time from pit lane loss and refuel rate, when both are known: lane loss plus a full tank */
export function stopSecFrom(pit: Plan['pit'], tankL: number): number | null {
  return pit.laneLossSec && pit.laneLossSec > 0 && pit.fillRate && pit.fillRate > 0 ? Math.round(pit.laneLossSec + tankL / pit.fillRate) : null;
}

/** Sets the plan's pit lane loss and refuel rate (either may be left as is) and the stop time they give */
export function setPitTimes(plan: Plan, patch: { laneLossSec?: number; fillRate?: number; tireSec?: number }): Plan {
  const pit = { ...plan.pit, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null)) };
  const stopSec = stopSecFrom(pit, plan.fuel.tankL);
  return { ...plan, pit: stopSec != null ? { ...pit, stopSec } : pit };
}

/**
 * Seconds a tyre change adds to a stop. Normally the tyre time itself; with fuel and tyres
 * done together, only the part of the tyre change that outlasts the refuel.
 */
export function tyreExtraSec(plan: Pick<Plan, 'pit'>): number {
  const { pit } = plan;
  if (!pit.simultaneous) return pit.tireSec;
  const refuel = pit.laneLossSec && pit.laneLossSec > 0 ? Math.max(0, pit.stopSec - pit.laneLossSec) : pit.stopSec;
  return Math.max(0, pit.tireSec - refuel);
}

/** VSCA 2027 regulations, sections 7.1.1 and 7.2.2: drivers and drive time by race length */
export const VSCA_LIMITS = [
  { durationMin: 160, minDrivers: 2, maxDrivers: 2, minMinutes: 10, maxMinutes: 115 },
  { durationMin: 360, minDrivers: 2, maxDrivers: 3, minMinutes: 30, maxMinutes: 240 },
  { durationMin: 600, minDrivers: 2, maxDrivers: 3, minMinutes: 45, maxMinutes: 360 },
  { durationMin: 720, minDrivers: 2, maxDrivers: 4, minMinutes: 60, maxMinutes: 420 },
  { durationMin: 1440, minDrivers: 3, maxDrivers: 5, minMinutes: 120, maxMinutes: 780 },
];

/** The VSCA limits for the race length closest to this plan's */
export function vscaLimitsFor(durationMin: number) {
  return VSCA_LIMITS.reduce((a, b) => (Math.abs(b.durationMin - durationMin) < Math.abs(a.durationMin - durationMin) ? b : a));
}

/**
 * Set the plan up for a VSCA race: league rules, fuel and tyres together (IMSA branding),
 * no tyre set limit, in-car drive time with the limits for this race length, the
 * qualifier starts, and VSCA's incident count. Safety car settings are left alone.
 */
export function applyVsca(plan: Plan): Plan {
  const v = vscaLimitsFor(plan.event.durationMin);
  return {
    ...plan,
    eventKind: 'league',
    mode: 'team',
    pit: { ...plan.pit, simultaneous: true },
    rules: {
      ...plan.rules,
      tyreSets: { ...plan.rules.tyreSets, enabled: false },
      driverTime: { enabled: true, minMinutes: v.minMinutes, maxMinutes: v.maxMinutes, maxStintMinutes: 0, inCarTime: true },
      lineup: { enabled: true, minDrivers: v.minDrivers, maxDrivers: v.maxDrivers, qualifierStarts: true },
      incidents: { enabled: true, first: 10, every: 5, removeEveryMin: 15 },
    },
  };
}

/** Fill any fields missing from older or hand-edited saves. */
export function migrate(raw: any): Plan {
  const base = newPlan(raw?.mode === 'solo' ? 'solo' : 'team');
  return {
    ...base,
    ...raw,
    event: { ...base.event, ...raw?.event },
    // Plans from before the reserve existed keep running to the last full lap
    fuel: { ...base.fuel, reserveLaps: 0, ...raw?.fuel },
    pit: { ...base.pit, ...raw?.pit },
    rules: {
      safetyCar: { ...base.rules.safetyCar, ...raw?.rules?.safetyCar },
      tyreSets: { ...base.rules.tyreSets, ...raw?.rules?.tyreSets },
      driverTime: { ...base.rules.driverTime, ...raw?.rules?.driverTime },
      lineup: { ...base.rules.lineup, ...raw?.rules?.lineup },
      minPitStops: { ...base.rules.minPitStops, ...raw?.rules?.minPitStops },
      incidents: { ...base.rules.incidents, ...raw?.rules?.incidents },
    },
    notes: { ...base.notes, ...raw?.notes },
    todPeriods: raw?.todPeriods ?? base.todPeriods,
    drivers: raw?.drivers ?? base.drivers,
    availability: raw?.availability ?? {},
    stints: raw?.stints ?? [],
    checklist: raw?.checklist ?? base.checklist,
    practice: { ...base.practice, ...raw?.practice, laps: raw?.practice?.laps ?? [], stops: raw?.practice?.stops ?? [] },
    raceControl: { ...base.raceControl, ...raw?.raceControl, fcy: raw?.raceControl?.fcy ?? [] },
    schema: 1,
  };
}
