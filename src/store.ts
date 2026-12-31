import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cloudConfigured,
  deleteCloudPlan,
  fetchPlan,
  fetchPlans,
  isUuid,
  pickCopy,
  removeMember,
  SaveConflict,
  savePlan,
  signOut as cloudSignOut,
  syncLiveAccess,
  watchPlans,
  watchSession,
  type CloudMeta,
  type Session,
} from './cloud';
import { normalize } from './engine';
import { addSnapshot, emptyUndo, readSnapshots, recordEdit, redoStep, undoStep, writeSnapshots, type Snapshot, type UndoState } from './history';
import { merge3 } from './merge';
import { migrate, type Plan } from './model';
import { refreshStoredTemplates } from './samples/templates';
import { daytona24Plan, roarPlan } from './samples/vsca';

const KEY = 'enduro-planner.plans.v1';
const CURRENT = 'enduro-planner.current.v1';
// v1 was the old Supabase account. Its plans stay in this browser as plans of this device only,
// so they can be saved to the new account with "Save to my account" (and aren't dropped as "unshared").
const META = 'enduro-planner.cloud-meta.v2';
const DIRTY = 'enduro-planner.cloud-dirty.v2';

export type SyncState = 'local' | 'synced' | 'saving' | 'offline' | 'error';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    /* private window or blocked storage: keep working in memory */
  }
}

function load(): Plan[] {
  const list = read<unknown[]>(KEY, []);
  const plans = refreshStoredTemplates(Array.isArray(list) ? list.map(migrate) : []).map(normalize);
  return plans.length ? plans : [normalize(roarPlan()), normalize(daytona24Plan())];
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-local`);

export function usePlans() {
  const [plans, setPlans] = useState<Plan[]>(load);
  const [currentId, setCurrentId] = useState<string>(() => {
    try {
      return localStorage.getItem(CURRENT) ?? '';
    } catch {
      return '';
    }
  });
  const [meta, setMeta] = useState<Record<string, CloudMeta>>(() => read(META, {}));
  const [dirty, setDirty] = useState<string[]>(() => read(DIRTY, []));
  const [session, setSession] = useState<Session | null>(null);
  const [sync, setSync] = useState<{ state: SyncState; message?: string }>({ state: 'local' });

  const plan = plans.find((p) => p.id === currentId) ?? plans[0];
  // Undo for this page visit, and earlier versions kept in this browser, per plan
  const undoRef = useRef<Record<string, UndoState>>({});
  const snapsRef = useRef<Record<string, Snapshot[]>>(readSnapshots());
  const snapsDirty = useRef(false);
  const keepVersion = (before: Plan, reason = '') => {
    const list = snapsRef.current[before.id] ?? [];
    const next = addSnapshot(list, before, Date.now(), reason);
    if (next !== list) {
      snapsRef.current = { ...snapsRef.current, [before.id]: next };
      snapsDirty.current = true;
    }
  };
  /** A teammate's copy replaced ours: undo would now undo their change, so start afresh */
  const forgetUndo = (id: string) => {
    delete undoRef.current[id];
  };
  const role = meta[plan.id]?.role;
  const readOnly = role === 'viewer';

  // Refs so async callbacks see the latest state
  const plansRef = useRef(plans);
  const metaRef = useRef(meta);
  const dirtyRef = useRef(dirty);
  const sessionRef = useRef(session);
  plansRef.current = plans;
  metaRef.current = meta;
  dirtyRef.current = dirty;
  sessionRef.current = session;
  /**
   * The cloud copy each plan was last in step with, to merge from when another PC saves too.
   * Plans loaded from this browser that have no unsaved edits start in step with themselves.
   */
  const baseRef = useRef<Record<string, Plan>>({});
  for (const p of plans) if (meta[p.id] && !baseRef.current[p.id] && !dirty.includes(p.id)) baseRef.current[p.id] = p;

  useEffect(() => {
    write(KEY, plans);
    write(CURRENT, plan.id);
  }, [plans, plan.id]);
  useEffect(() => {
    if (!snapsDirty.current) return;
    snapsDirty.current = false;
    // Plans that are gone keep no versions
    const ids = new Set(plans.map((p) => p.id));
    writeSnapshots(Object.fromEntries(Object.entries(snapsRef.current).filter(([id]) => ids.has(id))));
  }, [plans]);
  useEffect(() => write(META, meta), [meta]);
  useEffect(() => write(DIRTY, dirty), [dirty]);

  // ----- Sign-in state
  useEffect(() => {
    if (!cloudConfigured) return;
    return watchSession(setSession);
  }, []);

  // ----- Upload pending edits
  const flushTimer = useRef<number>();
  const flush = useCallback(async () => {
    if (!cloudConfigured || !sessionRef.current) return;
    const ids = [...dirtyRef.current];
    if (!ids.length) return setSync({ state: 'synced' });
    setSync({ state: 'saving' });
    for (const id of ids) {
      const p = plansRef.current.find((x) => x.id === id);
      const m = metaRef.current[id];
      if (!p || !m || m.role === 'viewer') {
        setDirty((d) => d.filter((x) => x !== id));
        continue;
      }
      try {
        let toSave = p;
        let row = null;
        for (let attempt = 0; !row; attempt++) {
          try {
            row = await savePlan(toSave, false, metaRef.current[id]?.updatedAt);
          } catch (e) {
            if (!(e instanceof SaveConflict) || attempt >= 3) throw e;
            // Another PC saved first: merge its changes into ours and try again
            const theirs = await fetchPlan(id);
            if (!theirs) throw e;
            const remote = normalize(migrate({ ...theirs.data, id }));
            const mine = plansRef.current.find((x) => x.id === id) ?? toSave;
            const merged = normalize(merge3(baseRef.current[id] ?? remote, mine, remote));
            baseRef.current[id] = remote;
            metaRef.current = { ...metaRef.current, [id]: { ...metaRef.current[id], updatedAt: theirs.updated_at } };
            setMeta((all) => ({ ...all, [id]: { ...all[id], updatedAt: theirs.updated_at } }));
            setPlans((all) => all.map((x) => (x.id === id ? merged : x)));
            plansRef.current = plansRef.current.map((x) => (x.id === id ? merged : x));
            toSave = merged;
          }
        }
        baseRef.current[id] = toSave;
        metaRef.current = { ...metaRef.current, [id]: { ...metaRef.current[id], updatedAt: row.updated_at } };
        setMeta((all) => ({ ...all, [id]: { ...all[id], updatedAt: row.updated_at } }));
        // Only clear if nothing changed while the save was in flight
        if (plansRef.current.find((x) => x.id === id) === toSave) {
          dirtyRef.current = dirtyRef.current.filter((x) => x !== id);
          setDirty((d) => d.filter((x) => x !== id));
        }
      } catch (e: any) {
        const offline = typeof navigator !== 'undefined' && !navigator.onLine;
        setSync({ state: offline ? 'offline' : 'error', message: e?.message });
        return;
      }
    }
    setSync({ state: dirtyRef.current.length ? 'saving' : 'synced' });
  }, []);

  const scheduleFlush = useCallback(() => {
    window.clearTimeout(flushTimer.current);
    flushTimer.current = window.setTimeout(flush, 1000);
  }, [flush]);

  useEffect(() => {
    const retry = () => scheduleFlush();
    window.addEventListener('online', retry);
    const t = window.setInterval(() => dirtyRef.current.length && flush(), 30_000);
    return () => {
      window.removeEventListener('online', retry);
      window.clearInterval(t);
    };
  }, [flush, scheduleFlush]);

  // ----- Pull everything this account can see and merge it in
  const refresh = useCallback(async () => {
    const s = sessionRef.current;
    if (!cloudConfigured || !s) return;
    try {
      const { rows, roles } = await fetchPlans(s);
      // Keep who may watch each of my plans' live race up to date
      for (const row of rows) if (roles[row.id] === 'owner') void syncLiveAccess(row);
      const seen = new Set(rows.map((r) => r.id));
      // Work out each plan's new copy first (outside the state update, which React may run twice)
      const mergedAt: Record<string, string> = {};
      const replace = new Map<string, Plan>();
      for (const row of rows) {
        const local = plansRef.current.find((p) => p.id === row.id);
        const isDirty = dirtyRef.current.includes(row.id);
        const syncedAt = metaRef.current[row.id]?.updatedAt;
        if (local && isDirty && syncedAt && Date.parse(row.updated_at) > Date.parse(syncedAt)) {
          // Both this PC and another changed it: keep both sides' changes, and upload the result
          const remote = normalize(migrate({ ...row.data, id: row.id }));
          replace.set(row.id, normalize(merge3(baseRef.current[row.id] ?? remote, local, remote)));
          baseRef.current[row.id] = remote;
          mergedAt[row.id] = row.updated_at;
        } else if (pickCopy(local, syncedAt, isDirty, row) === 'remote') {
          const fresh = normalize(migrate({ ...row.data, id: row.id }));
          baseRef.current[row.id] = fresh;
          if (local) {
            keepVersion(local);
            forgetUndo(row.id);
          }
          replace.set(row.id, fresh);
        }
      }
      setPlans((all) => {
        let next = all.map((p) => replace.get(p.id) ?? p);
        for (const [id, p] of replace) if (!all.some((x) => x.id === id)) next.push(p);
        // Drop cached cloud plans that were deleted or unshared
        next = next.filter((p) => !metaRef.current[p.id] || seen.has(p.id) || dirtyRef.current.includes(p.id));
        return next.length ? next : [normalize(roarPlan())];
      });
      setMeta((all) => {
        const next: Record<string, CloudMeta> = {};
        for (const row of rows) {
          const prev = all[row.id];
          next[row.id] = {
            role: roles[row.id],
            ownerEmail: row.owner_email,
            updatedAt: mergedAt[row.id] ?? (dirtyRef.current.includes(row.id) && prev ? prev.updatedAt : row.updated_at),
          };
        }
        return next;
      });
      setSync({ state: 'synced' });
      scheduleFlush();
    } catch (e: any) {
      setSync({ state: navigator.onLine ? 'error' : 'offline', message: e?.message });
    }
  }, [scheduleFlush]);

  useEffect(() => {
    if (!session) {
      setSync({ state: 'local' });
      return;
    }
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const stop = watchPlans(session, (row, deletedId) => {
      if (deletedId) {
        if (metaRef.current[deletedId]) {
          setPlans((all) => {
            const rest = all.filter((p) => p.id !== deletedId);
            return rest.length ? rest : [normalize(roarPlan())];
          });
          setMeta(({ [deletedId]: _, ...rest }) => rest);
        }
        return;
      }
      if (!row) return;
      const m = metaRef.current[row.id];
      if (!m) return void refresh(); // newly shared with me
      if (Date.parse(row.updated_at) <= Date.parse(m.updatedAt)) return; // my own save echoing back
      if (dirtyRef.current.includes(row.id)) {
        // Another PC saved while this one has unsaved edits: keep both sides' changes; ours upload next
        const local = plansRef.current.find((p) => p.id === row.id);
        if (!local) return;
        const remote = normalize(migrate({ ...row.data, id: row.id }));
        const merged = normalize(merge3(baseRef.current[row.id] ?? remote, local, remote));
        baseRef.current[row.id] = remote;
        forgetUndo(row.id);
        metaRef.current = { ...metaRef.current, [row.id]: { ...m, updatedAt: row.updated_at } };
        setMeta((all) => ({ ...all, [row.id]: { ...all[row.id], updatedAt: row.updated_at } }));
        setPlans((all) => all.map((p) => (p.id === row.id ? merged : p)));
        scheduleFlush();
        return;
      }
      const fresh = normalize(migrate({ ...row.data, id: row.id }));
      const local = plansRef.current.find((p) => p.id === row.id);
      if (local) keepVersion(local);
      forgetUndo(row.id);
      baseRef.current[row.id] = fresh;
      setPlans((all) => all.map((p) => (p.id === row.id ? fresh : p)));
      setMeta((all) => ({ ...all, [row.id]: { ...all[row.id], updatedAt: row.updated_at } }));
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      stop();
    };
  }, [session, refresh, scheduleFlush]);

  // ----- Editing
  const markEdited = useCallback(
    (id: string) => {
      if (!metaRef.current[id]) return;
      setDirty((d) => (d.includes(id) ? d : [...d, id]));
      scheduleFlush();
    },
    [scheduleFlush],
  );

  /**
   * Change the current plan. Every change can be undone; `snapshot` also keeps the plan as it
   * was under Earlier versions, for changes that throw data away (say "Before clearing live times").
   */
  const update = useCallback(
    (fn: (p: Plan) => Plan, opts?: { snapshot?: string }) => {
      const id = plan.id;
      const m = metaRef.current[id];
      if (m?.role === 'viewer') return;
      setPlans((all) =>
        all.map((p) => {
          if (p.id !== id) return p;
          const next = normalize(fn(p));
          // Both calls are safe to repeat (React may run this twice): the same `p` is only recorded once
          undoRef.current[id] = recordEdit(undoRef.current[id] ?? emptyUndo(), p);
          keepVersion(p, opts?.snapshot);
          return next;
        }),
      );
      markEdited(id);
    },
    [plan.id, markEdited],
  );

  const step = useCallback(
    (dir: 'undo' | 'redo') => {
      const id = plan.id;
      if (metaRef.current[id]?.role === 'viewer') return;
      const current = plansRef.current.find((p) => p.id === id);
      const u = undoRef.current[id];
      if (!current || !u) return;
      const res = dir === 'undo' ? undoStep(u, current) : redoStep(u, current);
      if (!res) return;
      undoRef.current[id] = res.undo;
      setPlans((all) => all.map((p) => (p.id === id ? res.plan : p)));
      markEdited(id);
    },
    [plan.id, markEdited],
  );

  /** Puts back an earlier version (the plan as it is now is kept, and the restore can be undone) */
  const restore = useCallback(
    (snap: Snapshot) => update((p) => ({ ...migrate(snap.plan), id: p.id }), { snapshot: 'Before restoring an earlier version' }),
    [update],
  );

  const add = useCallback((p: Plan) => {
    const n = normalize(migrate(p));
    setPlans((all) => [...all.filter((x) => x.id !== n.id), n]);
    setCurrentId(n.id);
  }, []);

  const remove = useCallback(
    async (id: string) => {
      const m = metaRef.current[id];
      const s = sessionRef.current;
      if (m && s) {
        try {
          if (m.role === 'owner') await deleteCloudPlan(id);
          else await removeMember(id, s.user.email!.toLowerCase());
        } catch (e: any) {
          setSync({ state: 'error', message: e?.message });
          return;
        }
        setMeta(({ [id]: _, ...rest }) => rest);
        setDirty((d) => d.filter((x) => x !== id));
      }
      setPlans((all) => {
        const rest = all.filter((p) => p.id !== id);
        return rest.length ? rest : [normalize(roarPlan())];
      });
    },
    [],
  );

  /** Move a plan that only lives on this device into the signed-in account. */
  const upload = useCallback(async (id: string) => {
    const s = sessionRef.current;
    const p = plansRef.current.find((x) => x.id === id);
    if (!cloudConfigured || !s || !p) return;
    let cloudId = isUuid(p.id) ? p.id : newId();
    let moved = { ...p, id: cloudId };
    setSync({ state: 'saving' });
    try {
      let row;
      try {
        row = await savePlan(moved, true);
      } catch (e) {
        // A teammate already saved a copy of this plan (say both had it from the old account): save ours as a new plan
        if (cloudId !== p.id) throw e;
        cloudId = newId();
        moved = { ...p, id: cloudId };
        row = await savePlan(moved, true);
      }
      // The account's copy may already have come in through the live watch: keep just one
      setPlans((all) => all.filter((x) => x.id === id || x.id !== cloudId).map((x) => (x.id === id ? moved : x)));
      setCurrentId(cloudId);
      baseRef.current[cloudId] = moved;
      setMeta((all) => ({ ...all, [cloudId]: { role: 'owner', ownerEmail: row.owner_email, updatedAt: row.updated_at } }));
      setSync({ state: 'synced' });
    } catch (e: any) {
      setSync({ state: 'error', message: e?.message });
    }
  }, []);

  /** Sign out after uploading pending edits; cloud plans leave this device. */
  const signOut = useCallback(async () => {
    await flush();
    if (dirtyRef.current.length) {
      setSync({ state: 'error', message: 'Some changes have not been saved to your account yet. Reconnect and try again.' });
      return;
    }
    await cloudSignOut();
    setPlans((all) => {
      const rest = all.filter((p) => !metaRef.current[p.id]);
      return rest.length ? rest : [normalize(roarPlan())];
    });
    setMeta({});
    setDirty([]);
  }, [flush]);

  return {
    plans,
    plan,
    update,
    add,
    remove,
    select: setCurrentId,
    history: {
      canUndo: !!undoRef.current[plan.id]?.past.length,
      canRedo: !!undoRef.current[plan.id]?.future.length,
      undo: () => step('undo'),
      redo: () => step('redo'),
      versions: snapsRef.current[plan.id] ?? [],
      restore,
    },
    cloud: { session, meta, role, readOnly, sync, dirty: dirty.includes(plan.id), upload, refresh, signOut },
  };
}
