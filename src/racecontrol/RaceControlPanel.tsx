import { useEffect, useState } from 'react';
import type { Plan } from '../model';
import { duration } from '../time';
import { NumberField } from '../ui';
import { cancelFcy, closePits, currentFcy, endFcy, fcyPits, openPits, startFcy } from './fcy';
import { correctIncidents, countIncidents, type IncidentHit } from './incidents';

const PITS_TEXT = {
  waiting: 'Pits closed until race control opens them',
  open: 'Pits open: a stop now is cheap',
  closed: 'Pits closed until green',
} as const;

/**
 * The league's race control, marked by hand: full course yellows (iRacing stays green
 * during them) and the league's incident count. Kept in the plan so teammates see it.
 */
export function RaceControlPanel({
  plan,
  update,
  readOnly,
  hits,
  raceStart,
}: {
  plan: Plan;
  update: (fn: (p: Plan) => Plan) => void;
  readOnly: boolean;
  hits: IncidentHit[];
  raceStart: number;
}) {
  const [now, setNow] = useState(Date.now());
  const [fixing, setFixing] = useState(false);
  const [fix, setFix] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (plan.eventKind !== 'league') return null;
  const fcy = currentFcy(plan);
  const pits = fcy ? fcyPits(fcy) : null;
  const inc = plan.rules.incidents.enabled ? countIncidents(plan, hits, raceStart, now) : null;
  const toNext = inc ? inc.nextThreshold - inc.total : 0;

  return (
    <section className={`panel race-control${fcy ? ' is-fcy' : ''}`} aria-label="Race control">
      <div className="rc-row">
        <strong>{fcy ? (fcy.short ? 'Short full course yellow' : 'Full course yellow') : 'Green'}</strong>
        {fcy && <span className="muted">{duration((now - Date.parse(fcy.start)) / 1000)}</span>}
        {pits && <span className={`rc-pits is-${pits}`}>{PITS_TEXT[pits]}</span>}
        {!readOnly && (
          <span className="rc-actions">
            {!fcy && (
              <>
                <button className="btn small" onClick={() => update((p) => startFcy(p, false))}>
                  FCY
                </button>
                <button className="btn small" onClick={() => update((p) => startFcy(p, true))}>
                  Short FCY
                </button>
              </>
            )}
            {pits === 'waiting' && (
              <button className="btn small primary" onClick={() => update((p) => openPits(p))}>
                Pits open
              </button>
            )}
            {pits === 'open' && (
              <button className="btn small" onClick={() => update((p) => closePits(p))}>
                Pits closed
              </button>
            )}
            {fcy && (
              <>
                <button className="btn small" onClick={() => update((p) => endFcy(p))}>
                  Green
                </button>
                <button className="link" onClick={() => update(cancelFcy)}>
                  Undo
                </button>
              </>
            )}
          </span>
        )}
      </div>
      {!fcy && <p className="hint">iRacing stays green during the league's full course yellows, so mark them here: the pit call keeps the car out while the pits are closed, and laps under yellow stay out of the pace and fuel figures.</p>}
      {inc && (
        <div className="rc-row rc-inc">
          <strong className={toNext <= 2 ? 'bad' : ''}>{inc.total}x</strong>
          <span>
            {toNext}x to drive-through {inc.driveThroughs > 0 ? `${inc.driveThroughs + 1}` : ''} at {inc.nextThreshold}x
          </span>
          <span className="muted">{inc.nextRemovalAt != null ? `−1x in ${duration(Math.max(0, inc.nextRemovalAt - now) / 1000)} if clean` : 'clean'}</span>
          {inc.driveThroughs > 0 && <span className="bad">{inc.driveThroughs} drive-through{inc.driveThroughs > 1 ? 's' : ''} so far</span>}
          {!readOnly &&
            (fixing ? (
              <span className="rc-actions">
                <NumberField id="rc-inc" ariaLabel="Incident total from race control" className="input short" value={fix} min={0} onCommit={setFix} />
                <button
                  className="btn small"
                  onClick={() => {
                    update((p) => correctIncidents(p, fix));
                    setFixing(false);
                  }}
                >
                  Set
                </button>
                <button className="link" onClick={() => setFixing(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button
                className="link"
                onClick={() => {
                  setFix(inc.total);
                  setFixing(true);
                }}
              >
                Correct from race control's message
              </button>
            ))}
        </div>
      )}
      {inc && (
        <p className="hint">
          League count, not iRacing's: incidents from the helper, 1x off per {plan.rules.incidents.removeEveryMin} clean minutes
          {inc.correctedAt ? `, counted on from race control's ${inc.correctedAt ? new Date(inc.correctedAt).toISOString().slice(11, 16) : ''} GMT message` : ''}.
        </p>
      )}
    </section>
  );
}
