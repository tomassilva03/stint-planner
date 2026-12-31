// What the Race engineer tab shows, and how it reaches teammates who aren't driving.
// The page on the PC running the helper turns the helper's data into a small feed and
// writes it to live/<plan id>/feeds/<page> in the Realtime Database (see database.rules.json);
// every page open on the same cloud plan listens there. The local helper wins unless a
// teammate's feed knows the fuel and this PC's doesn't (it's on the pit wall, not driving).
import { useEffect, useRef, useState } from 'react';
import { onChildAdded, onChildChanged, onDisconnect, ref, remove, serverTimestamp, set, type DatabaseReference } from 'firebase/database';
import { liveDb, type Session } from '../cloud';
import type { FieldSnapshot } from '../live/field';
import type { LiveEvent, LiveState } from '../live/protocol';
import type { Live } from '../live/useLive';
import type { PitCall } from './pitCall';

export interface LapRecord {
  lap: number;
  time: number | null;
  fuel: number | null;
  green: boolean;
}

/** Our car's race so far, worked out from the helper's events */
export interface TeamSummary {
  /** Stops in the box (drive-throughs not counted) */
  stops: number;
  /** Laps completed when the car last left the pits */
  lastStopLap: number | null;
  /** Seconds from pit entry to pit exit, last stop */
  lastStopSec: number | null;
  /** Latest laps, newest last */
  laps: LapRecord[];
  /** Laps that brought incident points, for the league's incident count */
  incidents?: { at: number; points: number }[];
}

export interface EngineerFeed {
  v: 1;
  /** Which page sent it, so two PCs sharing at once don't flicker */
  from: string;
  /** Wall clock when it was sent, ms */
  sentAt: number;
  source: 'iracing' | 'demo' | null;
  state: LiveState | null;
  field: FieldSnapshot | null;
  team: TeamSummary;
  /** Box this lap or not, and the fuel numbers behind it, when the race is this plan's race */
  call?: PitCall | null;
  /** The track's shape: sent now and then rather than every second */
  outline?: { track: string; points: number[] };
}

const RECENT_LAPS = 8;
/** How often the feed is shared (the map moves the cars smoothly in between) */
const SEND_MS = 2000;
/** The track shape rides along every this many feeds */
const OUTLINE_EVERY = 5;
/** A feed older than this is no longer live */
export const STALE_MS = 15_000;

export function summarise(events: LiveEvent[]): TeamSummary {
  const stops = events.filter((e) => e.kind === 'pitExit' && e.stopped);
  const last = stops[stops.length - 1];
  const laps: LapRecord[] = [];
  const incidents: { at: number; points: number }[] = [];
  for (const e of events)
    if (e.kind === 'lap') {
      laps.push({ lap: e.lapsCompleted, time: e.lapTime, fuel: e.fuelUsed, green: e.green });
      if (e.incidents) incidents.push({ at: Date.parse(e.at), points: e.incidents });
    }
  return {
    stops: stops.length,
    lastStopLap: last?.lapsCompleted ?? null,
    lastStopSec: last?.kind === 'pitExit' ? last.stopSec : null,
    laps: laps.slice(-RECENT_LAPS),
    incidents,
  };
}

export const feedFromLive = (live: Live, from: string, now: number, call: PitCall | null = null): EngineerFeed => ({
  v: 1,
  call,
  from,
  sentAt: now,
  source: live.source,
  state: live.state,
  field: live.field,
  team: summarise(live.events),
  outline: live.outline ?? undefined,
});

/** Of the feeds heard recently, the one to show: the driving PC's (it knows the fuel), else the newest */
export function pickFeed(feeds: EngineerFeed[], now: number): EngineerFeed | null {
  const fresh = feeds.filter((f) => now - f.sentAt < STALE_MS);
  if (!fresh.length) return null;
  const score = (f: EngineerFeed) => (f.state?.fuelLevel != null ? 1 : 0) * 1e15 + f.sentAt;
  return fresh.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/**
 * What the tab shows: this PC's helper, unless it can't read the fuel (this PC isn't
 * driving) and a teammate's recent feed can, so the pit wall sees the driver's fuel.
 */
export function chooseFeed(local: EngineerFeed | null, remote: EngineerFeed[], now: number): { feed: EngineerFeed | null; origin: Engineer['origin'] } {
  const best = pickFeed(remote, now);
  if (local && (local.state?.fuelLevel != null || best?.state?.fuelLevel == null)) return { feed: local, origin: 'local' };
  return best ? { feed: best, origin: 'remote' } : { feed: null, origin: null };
}

export type ShareStatus =
  /** Accounts aren't set up on this site, or nobody is signed in */
  | 'signed-out'
  /** This plan only lives in this browser */
  | 'local-plan'
  | 'connecting'
  | 'on'
  /** The live database refused (rules not published, or no access) */
  | 'error';

export interface Engineer {
  feed: EngineerFeed | null;
  /** Where the feed comes from: the helper on this PC, or a teammate's PC */
  origin: 'local' | 'remote' | null;
  share: ShareStatus;
  /** Sharing this PC's helper data with the team right now */
  sending: boolean;
  /** The last track shape seen for the feed's track */
  outline: { track: string; points: number[] } | null;
}

const pageId = Math.random().toString(36).slice(2, 10);
const OUTLINES = 'nightstint.track-outlines';

function savedOutline(track: string): number[] | null {
  try {
    return (JSON.parse(localStorage.getItem(OUTLINES) ?? '{}') as Record<string, number[]>)[track] ?? null;
  } catch {
    return null;
  }
}
function saveOutline(track: string, points: number[]) {
  try {
    const all = JSON.parse(localStorage.getItem(OUTLINES) ?? '{}') as Record<string, number[]>;
    if (JSON.stringify(all[track]) === JSON.stringify(points)) return;
    all[track] = points;
    localStorage.setItem(OUTLINES, JSON.stringify(all));
  } catch {
    /* private mode: draw it again next time */
  }
}

/**
 * Whether this page should share its helper's data. Only one PC needs to, which keeps the
 * free plan's download allowance for a 24-hour race: the driver's PC (it knows the fuel), or
 * when nobody's helper knows the fuel, the one with the lowest page id among those sharing.
 */
export function shouldSend(local: EngineerFeed, remote: EngineerFeed[], now: number): boolean {
  if (local.state?.fuelLevel != null) return true;
  const fresh = remote.filter((f) => now - f.sentAt < STALE_MS);
  if (fresh.some((f) => f.state?.fuelLevel != null)) return false;
  return !fresh.some((f) => f.from < local.from);
}

/**
 * The Race engineer feed for a plan. `inCloud` is whether the plan is saved to the
 * signed-in account (owned or shared), which is what gives it a place in the live database.
 */
export function useEngineer(planId: string, live: Live, session: Session | null, inCloud: boolean, call: PitCall | null): Engineer {
  const [remote, setRemote] = useState<EngineerFeed[]>([]);
  const [share, setShare] = useState<ShareStatus>('signed-out');
  const [now, setNow] = useState(Date.now());
  const [outline, setOutline] = useState<Engineer['outline']>(null);
  const mineRef = useRef<DatabaseReference | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const callRef = useRef(call);
  callRef.current = call;
  const remoteRef = useRef(remote);
  remoteRef.current = remote;
  const localLive = live.status === 'live';

  // Listen to the plan's feeds while signed in on a cloud plan
  useEffect(() => {
    setRemote([]);
    if (!liveDb || !session) return setShare('signed-out');
    if (!inCloud) return setShare('local-plan');
    setShare('on');
    const feeds = ref(liveDb, `live/${planId}/feeds`);
    mineRef.current = ref(liveDb, `live/${planId}/feeds/${pageId}`);
    const heard = (snap: { key: string | null; val(): unknown }) => {
      if (snap.key === pageId) return;
      let f: EngineerFeed;
      try {
        f = JSON.parse((snap.val() as { json?: string } | null)?.json ?? '') as EngineerFeed;
      } catch {
        return;
      }
      if (f?.v !== 1 || !f.from) return;
      // Clocks differ between PCs: time it by when it arrived here
      const got = { ...f, sentAt: Date.now() };
      setRemote((all) => [...all.filter((x) => x.from !== f.from && Date.now() - x.sentAt < STALE_MS), got]);
    };
    // Only the feed that changed comes down each time, not every feed under the plan.
    // If refused (say the access list is still being written), try again in a moment.
    let stops: (() => void)[] = [];
    let retry: number | undefined;
    let gone = false;
    const listen = () => {
      const refused = () => {
        // Both listeners report the same refusal: act once
        if (gone || !stops.length) return;
        setShare('error');
        stops.forEach((s) => s());
        stops = [];
        retry = window.setTimeout(() => {
          if (gone) return;
          setShare('on');
          listen();
        }, 5000);
      };
      stops = [onChildAdded(feeds, heard, refused), onChildChanged(feeds, heard, refused)];
    };
    listen();
    return () => {
      gone = true;
      window.clearTimeout(retry);
      stops.forEach((s) => s());
      const mine = mineRef.current;
      mineRef.current = null;
      if (mine) void remove(mine).catch(() => {});
    };
  }, [planId, session?.user.id, inCloud]);

  // Share this PC's helper data every couple of seconds
  useEffect(() => {
    if (!localLive || share !== 'on') return;
    let n = 0;
    // Where this page's feed is being written, if it is sharing right now
    let writing: DatabaseReference | null = null;
    const stop = () => {
      if (writing) void remove(writing).catch(() => {});
      writing = null;
    };
    const t = setInterval(() => {
      const l = liveRef.current;
      const mine = mineRef.current;
      if (l.status !== 'live' || !mine) return stop();
      const f = feedFromLive(l, pageId, Date.now(), callRef.current);
      if (!shouldSend(f, remoteRef.current, Date.now())) return stop();
      if (writing !== mine) {
        // The plan changed (say it was just saved to the account): move the feed
        stop();
        writing = mine;
        // A closed page takes its feed with it
        void onDisconnect(mine).remove().catch(() => {});
      }
      if (n++ % OUTLINE_EVERY !== 0) delete f.outline;
      set(mine, { json: JSON.stringify(f), at: serverTimestamp() }).catch(() => setShare('error'));
    }, SEND_MS);
    return () => {
      clearInterval(t);
      stop();
    };
  }, [localLive, share]);

  // Notice when a teammate's feed goes quiet
  useEffect(() => {
    if (!remote.length) return;
    const t = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(t);
  }, [remote.length]);

  const localFeed = localLive ? feedFromLive(live, pageId, Date.now(), call) : null;
  const { feed, origin } = chooseFeed(localFeed, remote, now);

  // Remember track shapes, so a teammate who joins mid-race sees the map at once
  const track = feed?.field?.track ?? feed?.state?.track ?? '';
  const sent = feed?.outline;
  useEffect(() => {
    if (sent && sent.points.length) {
      saveOutline(sent.track, sent.points);
      setOutline(sent);
    } else if (track && outline?.track !== track) {
      const points = savedOutline(track);
      setOutline(points ? { track, points } : null);
    }
  }, [track, sent?.track, sent?.points]); // eslint-disable-line react-hooks/exhaustive-deps

  return { feed, origin, share, sending: !!localFeed && share === 'on' && shouldSend(localFeed, remote, Date.now()), outline: outline && outline.track === track ? outline : null };
}
