import { useEffect, useState } from 'react';
import type { RaceCalc } from '../engine';
import type { Plan } from '../model';
import { clock, duration } from '../time';
import { Pill } from '../ui';
import { doneOf, driverTimes, limitsOf } from './driverTime';

const hm = (ms: number) => duration(ms / 1000, false);

/** Ticks every second while the race is on, so the driver in the car counts up */
function useTick(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return on ? now : Date.now();
}

export function DriverTimePanel({ plan, calc, tz }: { plan: Plan; calc: RaceCalc; tz: (t: number) => number }) {
  const flag = calc.active[calc.active.length - 1]?.pitIn ?? calc.raceEnd;
  const live = Date.now() >= calc.raceStart && Date.now() <= Math.max(flag, calc.raceEnd);
  const now = useTick(live);
  const [showSpells, setShowSpells] = useState(false);
  if (plan.mode !== 'team' || !calc.valid || !calc.spells.length) return null;
  const { minMs, maxMs } = limitsOf(plan);
  const rows = driverTimes(plan, calc, now);
  const names = new Map(plan.drivers.map((d) => [d.id, d]));

  return (
    <section className="panel driver-time" aria-label="Drive time">
      <div className="panel-head">
        <h2>Drive time</h2>
        <span className="muted">
          In the car, from getting in to getting out; stops count and the clock stops at zero.
          {minMs > 0 || maxMs > 0 ? ` Limits: ${minMs > 0 ? `${hm(minMs)} minimum` : ''}${minMs > 0 && maxMs > 0 ? ', ' : ''}${maxMs > 0 ? `${hm(maxMs)} maximum` : ''}.` : ''}
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Driver</th>
              <th className="num">So far</th>
              <th className="num">By the flag</th>
              {minMs > 0 && <th className="num">To minimum</th>}
              {maxMs > 0 && <th className="num">Left before maximum</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pct = maxMs > 0 ? Math.min(100, (r.doneMs / maxMs) * 100) : null;
              return (
                <tr key={r.driver.id} className={r.inCarSince != null ? 'now' : ''}>
                  <td>
                    <span className="swatch" style={{ background: r.driver.color }} aria-hidden /> {r.driver.name}
                    {r.inCarSince != null && (
                      <span className="muted small"> · in the car {duration((now - r.inCarSince) / 1000)}</span>
                    )}
                    {pct != null && (
                      <div className="dt-bar" aria-hidden>
                        <span style={{ width: `${pct}%`, background: r.driver.color }} />
                        {minMs > 0 && <i style={{ left: `${(minMs / maxMs) * 100}%` }} />}
                      </div>
                    )}
                  </td>
                  <td className="num mono">{duration(r.doneMs / 1000)}</td>
                  <td className="num mono">{hm(r.projectedMs)}</td>
                  {minMs > 0 && <td className={`num mono ${r.toMinMs > 0 ? '' : 'good'}`}>{r.toMinMs > 0 ? hm(r.toMinMs) : 'done'}</td>}
                  {maxMs > 0 && <td className={`num mono ${r.leftMs != null && r.leftMs < 0 ? 'bad' : ''}`}>{r.leftMs != null ? hm(r.leftMs) : '–'}</td>}
                  <td>
                    {r.overNow ? (
                      <Pill tone="blocked">Over the maximum</Pill>
                    ) : r.projected === 'over' ? (
                      <Pill tone="blocked">Plan goes over</Pill>
                    ) : r.projected === 'under' ? (
                      <Pill tone="warn">Plan stays under</Pill>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button className="link" onClick={() => setShowSpells((v) => !v)} aria-expanded={showSpells}>
        {showSpells ? 'Hide' : 'Show'} each spell in the car
      </button>
      {showSpells && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Driver</th>
                <th>Stints</th>
                <th>Got in</th>
                <th>Got out</th>
                <th className="num">In the car</th>
              </tr>
            </thead>
            <tbody>
              {calc.spells.map((sp, k) => {
                const d = sp.driverId ? names.get(sp.driverId) : undefined;
                const state = now >= sp.to ? 'done' : now >= sp.from ? 'now' : '';
                return (
                  <tr key={k} className={state}>
                    <td>{d?.name ?? 'Unassigned'}</td>
                    <td>{sp.stints.join(', ')}</td>
                    <td className="mono" title={sp.fromLogged ? 'Driver change seen by the helper' : 'Estimated from the plan'}>
                      {clock(sp.from, tz(sp.from), true)}
                      {!sp.fromLogged && k > 0 ? ' ~' : ''}
                    </td>
                    <td className="mono" title={sp.toLogged ? 'Driver change seen by the helper' : 'Estimated from the plan'}>
                      {clock(sp.to, tz(sp.to), true)}
                      {!sp.toLogged && k < calc.spells.length - 1 ? ' ~' : ''}
                    </td>
                    <td className="num mono">{state === 'now' ? `${duration(doneOf(sp, now) / 1000)} of ${hm(sp.ms)}` : duration(sp.ms / 1000)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">~ marks a driver change estimated from the plan. With the helper running, changes are taken from iRacing.</p>
        </div>
      )}
    </section>
  );
}
