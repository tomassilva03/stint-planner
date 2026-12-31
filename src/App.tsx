import { useEffect, useMemo, useRef, useState } from 'react';
import { baseLapTime, compute } from './engine';
import { migrate, newPlan, uid, type Plan } from './model';
import { samplePlan } from './sample';
import { demoPlan } from './samples/demo';
import { nurburgringPlan } from './samples/nurburgring';
import type { Snapshot } from './history';
import { usePlans } from './store';
import { offsetLabel } from './time';
import { BrandMark, Check, Chevron, Field, Select } from './ui';
import { AccountMenu, CloudBar } from './views/Account';
import { Availability } from './views/Availability';
import { Drivers } from './views/Drivers';
import { Notes } from './views/Notes';
import { Overview } from './views/Overview';
import { Setup } from './views/Setup';
import { RaceView } from './views/RaceView';
import { Stints } from './views/Stints';
import { useLive } from './live/useLive';
import { Engineer } from './engineer/Engineer';
import { useEngineer } from './engineer/feed';
import { pitCall } from './engineer/pitCall';
import { liveRaceState } from './strategy/RaceStatePanel';
import { Practice } from './practice/Practice';
import { recordLaps } from './practice/practice';
import { PitWatcher } from './practice/pits';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'setup', label: 'Race setup' },
  { id: 'drivers', label: 'Drivers', team: true },
  { id: 'availability', label: 'Availability', team: true },
  { id: 'practice', label: 'Practice' },
  { id: 'stints', label: 'Stints' },
  { id: 'race', label: 'Race view' },
  { id: 'notes', label: 'Notes' },
  { id: 'engineer', label: 'Race engineer' },
];

const THEMES = ['auto', 'dark', 'light'] as const;

function ThemeIcon({ theme }: { theme: string }) {
  if (theme === 'dark') return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.6A8.5 8.5 0 1 1 9.4 3.5a7 7 0 0 0 11.1 11.1Z" fill="currentColor" /></svg>;
  if (theme === 'light')
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="4" fill="currentColor" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" />
    </svg>
  );
}

function readPref(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export default function App() {
  const { plans, plan, update, add, remove, select, cloud, history } = usePlans();
  const [versionsOpen, setVersionsOpen] = useState(false);
  // Ctrl+Z / Cmd+Z undoes the last change to the plan; Shift (or Ctrl+Y) redoes. Text fields keep their own undo.
  const historyRef = useRef(history);
  historyRef.current = history;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) historyRef.current.undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') historyRef.current.redo();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const [tab, setTab] = useState(() => readPref('enduro-planner.tab', 'overview'));
  const [zone, setZone] = useState(() => readPref('enduro-planner.zone', 'utc'));
  const [theme, setTheme] = useState(() => readPref('enduro-planner.theme', 'auto'));
  const [now, setNow] = useState(Date.now());
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [menu]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => writePref('enduro-planner.tab', tab), [tab]);
  useEffect(() => writePref('enduro-planner.zone', zone), [zone]);
  useEffect(() => {
    writePref('enduro-planner.theme', theme);
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const calc = useMemo(() => compute(plan), [plan]);
  const live = useLive(plan, update, cloud.readOnly);
  // The pit call for the Race engineer tab, worked out here when this PC runs the helper
  const race = liveRaceState(live, plan, calc);
  const call = race ? pitCall(plan, calc, race) : null;
  // Practice laps from the helper are saved to the plan while recording is on
  useEffect(() => {
    if (!plan.practice.recording || cloud.readOnly) return;
    if (recordLaps(plan, live.events, live.state)) update((p) => recordLaps(p, live.events, live.state) ?? p);
  }, [plan, live.events, live.state, cloud.readOnly, update]);
  // Practice pit stops are timed from the live readings
  const pits = useRef(new PitWatcher());
  const recordingRef = useRef(false);
  recordingRef.current = plan.practice.recording && !cloud.readOnly;
  useEffect(() => {
    if (!live.state) return;
    const stop = pits.current.push(live.state, Date.now());
    if (stop && recordingRef.current) update((p) => ({ ...p, practice: { ...p.practice, stops: [...p.practice.stops, stop] } }));
  }, [live.state, update]);
  const engineer = useEngineer(plan.id, live, cloud.session, !!cloud.meta[plan.id], call);
  const team = plan.mode === 'team';
  const visibleTabs = TABS.filter((t) => !t.team || team);
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : 'overview';

  const zoneDriver = zone.startsWith('driver:') ? plan.drivers.find((d) => `driver:${d.id}` === zone) : undefined;
  const effectiveZone = zone.startsWith('driver:') && !zoneDriver ? 'utc' : zone;
  const tz = (t: number) =>
    effectiveZone === 'device' ? -new Date(t).getTimezoneOffset() : zoneDriver ? zoneDriver.utcOffset * 60 : 0;
  const tzName = effectiveZone === 'device' ? 'your local time' : zoneDriver ? `${zoneDriver.name}'s time (${offsetLabel(zoneDriver.utcOffset * 60)})` : 'GMT';

  const setMode = (mode: Plan['mode']) =>
    update((p) => {
      if (p.mode === mode) return p;
      if (mode === 'solo') return { ...p, mode, baseLapTime: baseLapTime(p) };
      const drivers = p.drivers.map((d, i) => (i === 0 && !d.lapTime ? { ...d, lapTime: p.baseLapTime } : d));
      return { ...p, mode, drivers };
    });

  const exportJson = () => {
    const json = JSON.stringify(plan, null, 2);
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${plan.name.replace(/[^\w-]+/g, '_') || 'race-plan'}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      /* downloads blocked */
    }
    navigator.clipboard?.writeText(json).then(
      () => setNotice('Plan saved as a file and copied to the clipboard.'),
      () => setNotice('Plan saved as a file.'),
    );
    setMenu(false);
  };

  const importJson = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      add({ ...migrate(data), id: uid() });
      setNotice(`Imported “${data.name ?? 'plan'}”.`);
    } catch {
      setNotice('That file is not a race plan exported from this app.');
    }
    setMenu(false);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <span>Nightstint</span>
        </div>
        <div className="plan-picker" ref={menuRef}>
          <button className="plan-button" aria-haspopup="menu" aria-expanded={menu} onClick={() => (setMenu(!menu), setConfirmDelete(false))}>
            <span className="plan-button-name">{plan.name}</span>
            <Chevron />
          </button>
          {menu && (
            <div className="menu plan-menu" role="menu">
              <div className="menu-label">Your plans</div>
              {plans.map((p) => (
                <button key={p.id} role="menuitemradio" aria-checked={p.id === plan.id} className="menu-option" onClick={() => (select(p.id), setMenu(false))}>
                  <span>{p.name}</span>
                  {p.id === plan.id && <Check />}
                </button>
              ))}
              <hr />
              <button role="menuitem" onClick={() => (add(newPlan('team')), setMenu(false))}>
                New team race
              </button>
              <button role="menuitem" onClick={() => (add(newPlan('solo')), setMenu(false))}>
                New solo race
              </button>
              <button role="menuitem" onClick={() => (add({ ...structuredClone(plan), id: uid(), name: `${plan.name} (copy)` }), setMenu(false))}>
                Duplicate this plan
              </button>
              <button role="menuitem" onClick={() => (add(nurburgringPlan()), setMenu(false))}>
                Example: Nürburgring 24h (real team plan)
              </button>
              <button role="menuitem" onClick={() => (add(samplePlan()), setMenu(false))}>
                Example: 24h team race (spreadsheet sample)
              </button>
              <button role="menuitem" onClick={() => (add(demoPlan()), live.startDemo(30), setMenu(false))}>
                Demo race: play a made-up race here, no iRacing needed
              </button>
              <hr />
              <button role="menuitem" onClick={() => (setVersionsOpen(true), setMenu(false))}>
                Earlier versions of this plan…
              </button>
              <button role="menuitem" onClick={exportJson}>
                Export plan (.json)
              </button>
              <button role="menuitem" onClick={() => fileRef.current?.click()}>
                Import plan…
              </button>
              <hr />
              {confirmDelete ? (
                <button role="menuitem" className="danger" onClick={() => (remove(plan.id), setMenu(false), setConfirmDelete(false))}>
                  {cloud.meta[plan.id] && cloud.role !== 'owner' ? `Yes, leave “${plan.name}”` : `Yes, delete “${plan.name}”`}
                </button>
              ) : (
                <button role="menuitem" className="danger" onClick={() => setConfirmDelete(true)}>
                  {cloud.meta[plan.id] && cloud.role !== 'owner' ? 'Leave this shared plan' : 'Delete this plan'}
                </button>
              )}
            </div>
          )}
          <input
            ref={fileRef}
            id="import-file"
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importJson(f);
              e.target.value = '';
            }}
          />
        </div>
        <AccountMenu cloud={cloud} />
        <button
          className="btn theme-btn"
          title={theme === 'dark' ? 'Dark theme' : theme === 'light' ? 'Light theme' : 'Theme follows your system'}
          onClick={() => setTheme(THEMES[(THEMES.indexOf(theme as (typeof THEMES)[number]) + 1) % THEMES.length])}
        >
          <ThemeIcon theme={theme} />
          <span className="sr-only">Theme: {theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : 'follow system'}</span>
        </button>
        <div className="zone">
          <label htmlFor="zone-select">Times in</label>
          <Select
            id="zone-select"
            value={effectiveZone}
            onChange={setZone}
            options={[
              { value: 'utc', label: 'GMT' },
              { value: 'device', label: 'My local time' },
              ...(team
                ? plan.drivers.filter((d) => d.name.trim()).map((d) => ({ value: `driver:${d.id}`, label: `${d.name} (${offsetLabel(d.utcOffset * 60)})` }))
                : []),
            ]}
          />
        </div>
      </header>

      <div className="plan-head">
        <div className="plan-title">
          <Field id="plan-name" ariaLabel="Plan name" className="title-input" value={plan.name} onCommit={(v) => v.trim() && update((p) => ({ ...p, name: v.trim() }))} />
          <p className="muted">
            {[plan.event.track, plan.event.car].filter(Boolean).join(' · ') || 'Set the track and car in Race setup'}
          </p>
          <CloudBar plan={plan} cloud={cloud} />
        </div>
        <div className="toggles">
          {!cloud.readOnly && (
            <div className="history-btns">
              <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.canUndo} onClick={history.undo}>
                ↶
              </button>
              <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!history.canRedo} onClick={history.redo}>
                ↷
              </button>
            </div>
          )}
          <div className="seg" role="radiogroup" aria-label="Driver setup">
            {(['solo', 'team'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={plan.mode === m} className={plan.mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                {m === 'solo' ? 'Solo' : 'Team'}
              </button>
            ))}
          </div>
          <div className="seg" role="radiogroup" aria-label="Event type">
            <button role="radio" aria-checked={plan.eventKind === 'special'} className={plan.eventKind === 'special' ? 'on' : ''} onClick={() => update((p) => ({ ...p, eventKind: 'special' }))}>
              Special event
            </button>
            <button role="radio" aria-checked={plan.eventKind === 'league'} className={plan.eventKind === 'league' ? 'on' : ''} onClick={() => update((p) => ({ ...p, eventKind: 'league' }))}>
              League
            </button>
          </div>
        </div>
      </div>

      <nav className="tabs" aria-label="Sections">
        {visibleTabs.map((t) => (
          <button key={t.id} className={activeTab === t.id ? 'on' : ''} aria-current={activeTab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {cloud.readOnly && (
        <p className="readonly-note" role="status">
          You can view this plan but not change it. Ask {cloud.meta[plan.id]?.ownerEmail} for edit access.
        </p>
      )}
      <main className={cloud.readOnly ? 'readonly' : ''}>
        {(() => {
          const props = { plan, calc, update, tz, tzName, now, go: setTab };
          switch (activeTab) {
            case 'setup':
              return <Setup {...props} />;
            case 'drivers':
              return <Drivers {...props} />;
            case 'availability':
              return <Availability {...props} />;
            case 'stints':
              return <Stints {...props} live={live} readOnly={cloud.readOnly} />;
            case 'race':
              return <RaceView {...props} live={live} />;
            case 'practice':
              return <Practice plan={plan} update={update} live={live} readOnly={cloud.readOnly} />;
            case 'notes':
              return <Notes {...props} />;
            case 'engineer':
              return <Engineer plan={plan} calc={calc} tz={tz} update={update} readOnly={cloud.readOnly} live={live} engineer={engineer} signedIn={!!cloud.session} />;
            default:
              return <Overview {...props} />;
          }
        })()}
      </main>
      {versionsOpen && (
        <Versions
          versions={history.versions}
          readOnly={cloud.readOnly}
          onRestore={(v) => (history.restore(v), setVersionsOpen(false), setNotice('Earlier version restored. Undo puts the plan back as it was.'))}
          onClose={() => setVersionsOpen(false)}
        />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      <footer className="foot muted">Plans are saved in this browser. Export a plan to back it up or share it with your team.</footer>
    </div>
  );
}

function Versions({ versions, readOnly, onRestore, onClose }: { versions: Snapshot[]; readOnly: boolean; onRestore: (v: Snapshot) => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="versions-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="versions" role="dialog" aria-modal="true" aria-labelledby="versions-title">
        <h2 id="versions-title">Earlier versions</h2>
        <p className="muted">
          This browser keeps the plan as it was every 10 minutes while you edit, and before anything that throws data away. Restoring keeps the plan as it is now, so you can undo it.
        </p>
        {versions.length ? (
          <ul>
            {versions.map((v) => (
              <li key={v.at}>
                <span>
                  {when(v.at)}
                  <span className="local">
                    {v.reason || 'While editing'} · {v.plan.stints.filter((s) => s.actualEnd).length} stints logged
                  </span>
                </span>
                {!readOnly && (
                  <button className="btn small" onClick={() => onRestore(v)}>
                    Restore
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>No earlier versions yet. They appear once you change this plan.</p>
        )}
        <div className="versions-foot">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
