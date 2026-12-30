// The race at a glance, for a phone or a second screen during the race: who is in the car,
// when they box, what the stop needs and who goes next. Big type, no editing.
import { useEffect, useState } from 'react';
import type { StintCalc } from '../engine';
import type { Live } from '../live/useLive';
import { displayName } from '../live/names';
import { clock, duration, lapTime } from '../time';
import type { ViewProps } from './Overview';

/** The stint the car is in at `now`: the first one that hasn't ended yet */
export function currentStint(active: StintCalc[], now: number): StintCalc | undefined {
  if (!active.length || now < active[0].start) return undefined;
  return active.find((s) => !s.stint.actualEnd && now < s.end) ?? active.find((s) => !s.stint.actualEnd);
}

export function RaceView({ plan, calc, tz, tzName, live }: ViewProps & { live?: Live }) {
  // Its own clock, so the countdowns tick every second
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  if (!calc.valid) return <section className="panel"><p>Finish Race setup first: {calc.problems.join(' ')}</p></section>;
  const active = calc.active;
  const t = (x: number, s = false) => clock(x, tz(x), s);
  const name = (s?: StintCalc) => (s ? (plan.mode === 'solo' ? 'You' : s.driver?.name || 'No driver yet') : '–');
  const color = (s?: StintCalc) => s?.driver?.color ?? 'var(--line)';
  const st = live?.status === 'live' ? live.state : null;

  if (now < calc.raceStart) {
    const first = active[0];
    return (
      <section className="race-view">
        <Card label="Green flag in" big={duration((calc.raceStart - now) / 1000)} sub={`${t(calc.raceStart)} ${tzName}`} />
        <Card label="Starts" big={name(first)} sub={first ? `boxes at ${t(first.pitIn)} · ${first.laps} laps` : ''} color={color(first)} />
        <NextList stints={active.slice(0, 4)} t={t} name={name} color={color} />
      </section>
    );
  }

  const cur = currentStint(active, now);
  if (!cur || now >= calc.raceEnd + 30 * 60_000) {
    return (
      <section className="race-view">
        <Card label="Race" big="Finished" sub={`${calc.totalLaps} laps · ${calc.pitStops} stops`} />
      </section>
    );
  }
  const i = active.indexOf(cur);
  const next = active[i + 1];
  // iRacing's own race clock when the helper is running, otherwise the plan's
  const left = st?.isRace && st.sessionTimeRemain != null ? st.sessionTimeRemain : Math.max(0, (calc.raceEnd - now) / 1000);
  const toBox = (cur.pitIn - now) / 1000;
  // Laps into the stint, from the helper when it is running, otherwise from the clock
  const lapsBefore = i > 0 ? active[i - 1].stint.lapsAtEnd ?? null : 0;
  const lapInStint = st && lapsBefore != null ? Math.max(0, st.lapsCompleted - lapsBefore) : cur.lapTime > 0 ? Math.floor((now - cur.start) / 1000 / cur.lapTime) : null;
  const fuelLaps = st?.fuelLevel != null && st.fuelPerLap ? st.fuelLevel / st.fuelPerLap : null;

  return (
    <section className="race-view">
      <div className="race-row">
        <Card label="Race left" big={duration(left)} sub={`flag at ${t(calc.raceEnd)} ${tzName}`} />
        <Card
          label={`Stint ${cur.index} of ${active.length}`}
          big={st?.driverName ? displayName(st.driverName, plan.drivers) : name(cur)}
          sub={lapInStint != null ? `lap ${Math.min(lapInStint + 1, cur.laps)} of ${cur.laps}` : `${cur.laps} laps`}
          color={color(cur)}
        />
      </div>
      {cur.isFinal ? (
        <Card label="To the flag" big={duration(left)} sub="no more stops" tone="final" />
      ) : (
        <div className="race-row">
          <Card
            label={toBox > 0 ? 'Box in' : 'Box now'}
            big={toBox > 0 ? duration(toBox) : 'BOX'}
            sub={`at ${t(cur.pitIn)} · end of lap ${(lapsBefore ?? 0) + cur.laps}`}
            tone={toBox <= 0 ? 'alert' : toBox < 5 * 60 ? 'soon' : undefined}
          />
          <Card
            label="At the stop"
            big={next ? `${Math.round(next.fuelToAdd)} L` : '–'}
            sub={[cur.stint.tires ? 'tyres' : 'no tyres', `${Math.round(cur.pitSec)} s stop`].join(' · ')}
          />
        </div>
      )}
      {st && (
        <div className="race-row small">
          <Card label="Last lap" big={st.lastLapTime ? lapTime(st.lastLapTime) : '–'} sub={st.avgLapTime ? `avg ${lapTime(st.avgLapTime)}` : 'plan ' + lapTime(cur.lapTime)} />
          <Card
            label="Fuel"
            big={st.fuelLevel != null ? `${st.fuelLevel.toFixed(1)} L` : '–'}
            sub={fuelLaps != null ? `${fuelLaps.toFixed(1)} laps · ${st.fuelPerLap!.toFixed(2)} L/lap` : 'shown on the driving PC'}
            tone={fuelLaps != null && !cur.isFinal && lapInStint != null && fuelLaps < cur.laps - lapInStint - 0.3 ? 'alert' : undefined}
          />
        </div>
      )}
      {next && (
        <Card
          label="Next driver"
          big={name(next)}
          sub={`in at about ${t(next.start)} · ${next.laps} laps${next.isFinal ? ' to the flag' : `, boxes ${t(next.pitIn)}`}`}
          color={color(next)}
        />
      )}
      <NextList stints={active.slice(i + 2, i + 5)} t={t} name={name} color={color} />
    </section>
  );
}

function Card({ label, big, sub, color, tone }: { label: string; big: string; sub?: string; color?: string; tone?: 'alert' | 'soon' | 'final' }) {
  return (
    <div className={`race-card${tone ? ` is-${tone}` : ''}`} style={color ? { borderLeftColor: color } : undefined}>
      <div className="race-label">{label}</div>
      <div className="race-big">{big}</div>
      {sub && <div className="race-sub">{sub}</div>}
    </div>
  );
}

function NextList({ stints, t, name, color }: { stints: StintCalc[]; t: (x: number) => string; name: (s?: StintCalc) => string; color: (s?: StintCalc) => string }) {
  if (!stints.length) return null;
  return (
    <div className="race-next">
      <div className="race-label">Later</div>
      <ul>
        {stints.map((s) => (
          <li key={s.stint.id}>
            <span className="race-dot" style={{ background: color(s) }} />
            <span className="race-next-num">{s.index}</span>
            <span className="race-next-name">{name(s)}</span>
            <span className="mono muted">
              {t(s.start)}–{s.isFinal ? 'flag' : t(s.pitIn)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
