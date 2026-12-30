// Picks the race events back up when the helper restarts mid-race (a crash, a reboot, an
// update), so a page that connects afterwards still gets the whole race: laps for the pace
// and fuel averages, and every stop. Events come from the race log the helper already writes.
import type { LiveEvent, Sample } from '../../src/live/protocol.ts';

/** Events older than this at restart are another race, not this one */
export const RESTORE_WITHIN_MS = 20 * 60_000;

const sessionOf = (e: LiveEvent) => Number(e.id.split('-')[1]);

/**
 * The events of the last race session in the log lines (oldest first), if its last event is
 * recent. Lines that aren't events are skipped. A drop in laps means a new race started.
 */
export function lastRace(lines: string[], now: number): LiveEvent[] {
  const events: LiveEvent[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as LiveEvent;
      if (e && typeof e.id === 'string' && typeof e.at === 'string' && typeof e.lapsCompleted === 'number') events.push(e);
    } catch {
      /* a half-written last line */
    }
  }
  if (!events.length) return [];
  const last = events[events.length - 1];
  if (now - Date.parse(last.at) > RESTORE_WITHIN_MS) return [];
  // Walk back while it is the same session and the laps don't go up (going back in time)
  let i = events.length - 1;
  while (i > 0 && sessionOf(events[i - 1]) === sessionOf(last) && events[i - 1].lapsCompleted <= events[i].lapsCompleted) i--;
  const race = events.slice(i);
  // The same event can be in the log twice if the helper was restarted before; keep the first
  const seen = new Set<string>();
  return race.filter((e) => !seen.has(e.id) && (seen.add(e.id), true));
}

/** Whether the first reading after a restart is the same race the restored events came from */
export function sameRace(events: LiveEvent[], s: Sample): boolean {
  if (!events.length || s.sessionType !== 'Race') return false;
  const last = events[events.length - 1];
  return sessionOf(last) === s.sessionNum && s.lapsCompleted >= last.lapsCompleted;
}
