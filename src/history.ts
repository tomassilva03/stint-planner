// Undo/redo and earlier versions of a plan, so one wrong click mid-race can always be taken back.
// Undo lives in memory for this page visit; earlier versions are kept in this browser.
import type { Plan } from './model';

/** Most undo steps kept per plan */
export const UNDO_LIMIT = 100;
/** Earlier versions kept per plan in this browser */
export const SNAPSHOT_LIMIT = 15;
/** A new earlier version is kept at most this often while editing (one before a big change is always kept) */
export const SNAPSHOT_EVERY_MS = 10 * 60_000;

export interface UndoState {
  past: Plan[];
  future: Plan[];
}

export const emptyUndo = (): UndoState => ({ past: [], future: [] });

/** Remember the plan as it was before an edit; a new edit drops anything that was undone */
export function recordEdit(u: UndoState, before: Plan): UndoState {
  if (u.past[u.past.length - 1] === before) return u;
  return { past: [...u.past, before].slice(-UNDO_LIMIT), future: [] };
}

/** Step back: returns the plan to show and the new undo state, or null when there is nothing to undo */
export function undoStep(u: UndoState, current: Plan): { plan: Plan; undo: UndoState } | null {
  const plan = u.past[u.past.length - 1];
  if (!plan) return null;
  return { plan, undo: { past: u.past.slice(0, -1), future: [current, ...u.future].slice(0, UNDO_LIMIT) } };
}

export function redoStep(u: UndoState, current: Plan): { plan: Plan; undo: UndoState } | null {
  const plan = u.future[0];
  if (!plan) return null;
  return { plan, undo: { past: [...u.past, current].slice(-UNDO_LIMIT), future: u.future.slice(1) } };
}

export interface Snapshot {
  /** When it was kept (ms) */
  at: number;
  /** Why: "Before clearing live times", or empty for one kept while editing */
  reason: string;
  plan: Plan;
}

/**
 * Adds an earlier version to a plan's list (newest first). Without a reason it is only kept
 * when the newest one is older than SNAPSHOT_EVERY_MS. Returns the same list when nothing is added.
 */
export function addSnapshot(list: Snapshot[], plan: Plan, now: number, reason = ''): Snapshot[] {
  const newest = list[0];
  if (!reason && newest && now - newest.at < SNAPSHOT_EVERY_MS) return list;
  if (newest && newest.plan === plan) return list;
  return [{ at: now, reason, plan }, ...list].slice(0, SNAPSHOT_LIMIT);
}

const KEY = 'enduro-planner.history.v1';

export function readSnapshots(): Record<string, Snapshot[]> {
  try {
    const raw = localStorage.getItem(KEY);
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

/** Saves the versions, dropping the oldest ones if the browser's storage is full */
export function writeSnapshots(all: Record<string, Snapshot[]>) {
  let data = all;
  for (let tries = 0; tries < 20; tries++) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      return;
    } catch {
      // Storage full: drop the oldest version of the plan with the most
      const [id, list] = Object.entries(data).sort((a, b) => b[1].length - a[1].length)[0] ?? [];
      if (!id || !list?.length) return;
      data = { ...data, [id]: list.slice(0, -1) };
    }
  }
}
