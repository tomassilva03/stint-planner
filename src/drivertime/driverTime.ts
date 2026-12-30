// Time each driver has spent in the car, so far and by the end of the plan, against the
// league's minimum and maximum. Built on the engine's in-car spells (VSCA 7.2.1).
import type { RaceCalc, Spell } from '../engine';
import type { Driver, Plan } from '../model';

export interface DriverTime {
  driver: Driver;
  /** In the car up to now */
  doneMs: number;
  /** In the car by the end of the race, if the rest of the plan runs as planned */
  projectedMs: number;
  /** When the current spell started, if this driver is in the car now */
  inCarSince: number | null;
  /** Still needed to reach the minimum (0 when reached or no minimum) */
  toMinMs: number;
  /** Time left before the maximum, from what is already done (null when no maximum) */
  leftMs: number | null;
  /** By the end of the plan: under the minimum, over the maximum, or fine */
  projected: 'under' | 'over' | 'ok';
  /** Already over the maximum */
  overNow: boolean;
}

export interface DriverTimeLimits {
  minMs: number;
  maxMs: number;
}

const MIN = 60_000;

export function limitsOf(plan: Plan): DriverTimeLimits {
  const r = plan.rules.driverTime;
  const on = plan.eventKind === 'league' && r.enabled;
  return { minMs: on ? r.minMinutes * MIN : 0, maxMs: on ? r.maxMinutes * MIN : 0 };
}

/** The part of a spell before `now` */
export const doneOf = (sp: Spell, now: number) => Math.max(0, Math.min(sp.to, now) - sp.from);

export function driverTimes(plan: Plan, calc: RaceCalc, now: number): DriverTime[] {
  const { minMs, maxMs } = limitsOf(plan);
  const named = plan.mode === 'solo' ? plan.drivers.slice(0, 1) : plan.drivers.filter((d) => d.name.trim());
  return named.map((driver) => {
    const mine = calc.spells.filter((sp) => plan.mode === 'solo' || sp.driverId === driver.id);
    const doneMs = mine.reduce((n, sp) => n + doneOf(sp, now), 0);
    const projectedMs = mine.reduce((n, sp) => n + sp.ms, 0);
    const current = mine.find((sp) => sp.from <= now && now < sp.to);
    return {
      driver,
      doneMs,
      projectedMs,
      inCarSince: current ? current.from : null,
      toMinMs: minMs > 0 ? Math.max(0, minMs - doneMs) : 0,
      leftMs: maxMs > 0 ? maxMs - doneMs : null,
      projected: minMs > 0 && projectedMs < minMs ? 'under' : maxMs > 0 && projectedMs > maxMs ? 'over' : 'ok',
      overNow: maxMs > 0 && doneMs > maxMs,
    };
  });
}
