// Accounts and shared plans, backed by Firebase (free Spark plan). Everything here is optional:
// without the VITE_FIREBASE_... settings the app stays local-only.
//
// Where things live:
// - Sign-in: Firebase Authentication (Google, or a sign-in link by email).
// - Plans: Firestore, one document per plan in "plans" (see firestore.rules for who can do what).
// - The live race feed for the Race engineer tab: Realtime Database (see database.rules.json),
//   because it is written every couple of seconds and Firestore's free plan counts writes.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
} from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentSnapshot,
  type Firestore,
} from 'firebase/firestore';
import { connectDatabaseEmulator, getDatabase, ref as dbRef, remove as dbRemove, set as dbSet, type Database } from 'firebase/database';
import type { Plan } from './model';

export type Role = 'owner' | 'editor' | 'viewer';

export interface CloudMeta {
  role: Role;
  ownerEmail: string;
  updatedAt: string;
}

export interface Member {
  email: string;
  role: 'editor' | 'viewer';
}

/** Who is signed in */
export interface Session {
  user: { id: string; email: string | null };
}

/** A plan as stored in the account */
export interface CloudRow {
  id: string;
  owner_id: string;
  owner_email: string;
  name: string;
  data: Plan;
  updated_at: string;
  updated_by: string | null;
  /** Everyone it is shared with, in the order they were added */
  member_emails: string[];
  /** Those of them who can edit */
  editors: string[];
}

const env = import.meta.env;
const config = {
  apiKey: (env.VITE_FIREBASE_API_KEY as string | undefined)?.trim(),
  projectId: (env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim(),
  appId: (env.VITE_FIREBASE_APP_ID as string | undefined)?.trim(),
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim(),
  databaseURL: (env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim().replace(/\/+$/, ''),
};

export const cloudConfigured = !!(config.apiKey && config.projectId && config.appId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let rtdb: Database | null = null;
if (cloudConfigured) {
  app = initializeApp({
    apiKey: config.apiKey,
    projectId: config.projectId,
    appId: config.appId,
    authDomain: config.authDomain || `${config.projectId}.firebaseapp.com`,
    databaseURL: config.databaseURL || undefined,
  });
  auth = getAuth(app);
  db = getFirestore(app);
  if (config.databaseURL) rtdb = getDatabase(app);
  // For trying it all on one PC: `npm run emulators`, then VITE_FIREBASE_EMULATORS=1 in .env.local
  if (env.VITE_FIREBASE_EMULATORS === '1') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    if (rtdb) connectDatabaseEmulator(rtdb, '127.0.0.1', 9000);
  }
}

/** The Realtime Database for the live race feed, when it is set up */
export const liveDb = rtdb;

export const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export const normEmail = (email: string) => email.trim().toLowerCase();

export function roleFor(row: Pick<CloudRow, 'owner_id' | 'editors'>, session: Session | null): Role {
  if (session && row.owner_id === session.user.id) return 'owner';
  const email = session?.user.email ? normEmail(session.user.email) : '';
  return row.editors.includes(email) ? 'editor' : 'viewer';
}

const PLANS = 'plans';

/** This page, so its own saves coming back through the live watch aren't taken for someone else's */
const pageId = Math.random().toString(36).slice(2, 12);

const iso = (t: unknown) => (t instanceof Timestamp ? t.toDate().toISOString() : new Date(0).toISOString());

/** A stored plan document, as the rest of the app sees it */
export function rowFrom(id: string, d: Record<string, any>): CloudRow {
  return {
    id,
    owner_id: d.ownerId,
    owner_email: d.ownerEmail ?? '',
    name: d.name ?? '',
    // Stored as text: Firestore can't hold lists of lists, and the plan is read whole anyway
    data: typeof d.dataJson === 'string' ? (JSON.parse(d.dataJson) as Plan) : (d.data as Plan),
    updated_at: iso(d.updatedAt),
    updated_by: d.updatedBy ?? null,
    member_emails: Array.isArray(d.memberEmails) ? d.memberEmails : [],
    editors: Array.isArray(d.editors) ? d.editors : [],
  };
}

const fromSnap = (s: DocumentSnapshot) => (s.exists() ? rowFrom(s.id, s.data()) : null);

const me = () => {
  const u = auth?.currentUser;
  if (!u) throw new Error('Not signed in');
  return { uid: u.uid, email: normEmail(u.email ?? '') };
};

export async function fetchPlans(session: Session): Promise<{ rows: CloudRow[]; roles: Record<string, Role> }> {
  if (!db) return { rows: [], roles: {} };
  const email = session.user.email ? normEmail(session.user.email) : '';
  const col = collection(db, PLANS);
  const [mine, shared] = await Promise.all([
    getDocs(query(col, where('ownerId', '==', session.user.id))),
    email ? getDocs(query(col, where('memberEmails', 'array-contains', email))) : Promise.resolve(null),
  ]);
  const byId = new Map<string, CloudRow>();
  for (const d of [...mine.docs, ...(shared?.docs ?? [])]) byId.set(d.id, rowFrom(d.id, d.data()));
  const rows = [...byId.values()];
  const roles: Record<string, Role> = {};
  for (const r of rows) roles[r.id] = roleFor(r, session);
  return { rows, roles };
}

/** Someone else saved the plan since this PC last saw it */
export class SaveConflict extends Error {
  constructor() {
    super('The plan changed on another PC');
  }
}

/**
 * Saves a plan. With `expectedUpdatedAt`, only saves if nobody else saved since then, and
 * throws SaveConflict otherwise, so another PC's changes are merged instead of overwritten.
 */
export async function savePlan(plan: Plan, isNew: boolean, expectedUpdatedAt?: string): Promise<CloudRow> {
  if (!db) throw new Error('Sign-in is not set up');
  const { uid, email } = me();
  const ref = doc(db, PLANS, plan.id);
  const content = { name: plan.name, dataJson: JSON.stringify(plan), updatedAt: serverTimestamp(), updatedBy: uid, updatedFrom: pageId };
  if (isNew) {
    // The rules refuse this if the id is already taken (it would be an update of someone's plan)
    await setDoc(ref, { ...content, ownerId: uid, ownerEmail: email, memberEmails: [], editors: [] }).catch((e) => {
      throw e?.code === 'permission-denied' ? new Error('A plan with this id is already in an account.') : e;
    });
  } else await runTransaction(db, async (tx) => {
    const cur = await tx.get(ref);
    if (!cur.exists()) throw new Error('The plan could not be saved: it may have been deleted or unshared.');
    if (expectedUpdatedAt && iso(cur.data().updatedAt) !== expectedUpdatedAt) throw new SaveConflict();
    tx.update(ref, content);
  }).catch((e) => {
    if (e?.code === 'permission-denied') throw new Error('The plan could not be saved: it may have been deleted or unshared.');
    throw e;
  });
  // Read it back for the time the server stamped on it
  const row = fromSnap(await getDocFromServer(ref));
  if (!row) throw new Error('The plan could not be saved: it may have been deleted or unshared.');
  // Before the store hears of it, so its live race can be listened to straight away
  if (isNew) await syncLiveAccess(row);
  return row;
}

export async function fetchPlan(id: string): Promise<CloudRow | null> {
  if (!db) return null;
  return fromSnap(await getDoc(doc(db, PLANS, id)));
}

export async function deleteCloudPlan(id: string) {
  if (!db) return;
  await deleteDoc(doc(db, PLANS, id));
  void clearLiveAccess(id);
}

export async function listMembers(planId: string): Promise<Member[]> {
  const row = await fetchPlan(planId);
  if (!row) return [];
  return row.member_emails.map((email) => ({ email, role: row.editors.includes(email) ? 'editor' : 'viewer' }));
}

// Sharing changes don't touch updatedAt, so they never count as an edit to merge.
export async function setMember(planId: string, email: string, role: Member['role']) {
  if (!db) return;
  const e = normEmail(email);
  const ref = doc(db, PLANS, planId);
  await updateDoc(ref, { memberEmails: arrayUnion(e), editors: role === 'editor' ? arrayUnion(e) : arrayRemove(e) });
  const row = await fetchPlan(planId);
  if (row) void syncLiveAccess(row);
}

export async function removeMember(planId: string, email: string) {
  if (!db) return;
  const e = normEmail(email);
  const ref = doc(db, PLANS, planId);
  await updateDoc(ref, { memberEmails: arrayRemove(e), editors: arrayRemove(e) });
  // Only the owner can update who may watch the live race; a member leaving can't (and needn't hurry)
  if (auth?.currentUser?.uid) {
    const row = await fetchPlan(planId).catch(() => null);
    if (row && row.owner_id === auth.currentUser.uid) void syncLiveAccess(row);
  }
}

/**
 * Calls back whenever a plan this user can see is changed by anyone, and with `deletedId`
 * when one is deleted or no longer shared with them.
 */
export function watchPlans(session: Session, onChange: (row: CloudRow | null, deletedId?: string) => void) {
  if (!db) return () => {};
  const col = collection(db, PLANS);
  const email = session.user.email ? normEmail(session.user.email) : '';
  const queries = [query(col, where('ownerId', '==', session.user.id))];
  if (email) queries.push(query(col, where('memberEmails', 'array-contains', email)));
  const stops = queries.map((q) => {
    let first = true;
    return onSnapshot(
      q,
      (snap) => {
        // The first answer is everything there already: refresh() has read that
        if (first) return void (first = false);
        for (const ch of snap.docChanges()) {
          if (ch.doc.metadata.hasPendingWrites) continue;
          // This page's own save: savePlan already told the store about it
          if (ch.type !== 'removed' && ch.doc.data().updatedFrom === pageId) continue;
          if (ch.type === 'removed') onChange(null, ch.doc.id);
          else onChange(rowFrom(ch.doc.id, ch.doc.data()));
        }
      },
      () => {
        /* offline or refused: the next refresh() catches up */
      },
    );
  });
  return () => stops.forEach((s) => s());
}

const toSession = (u: { uid: string; email: string | null } | null): Session | null => (u ? { user: { id: u.uid, email: u.email } } : null);

const LINK_EMAIL = 'nightstint.signin-email';
/** A link works once: don't try it twice when React runs effects twice */
let linkHandled = false;

/** Calls back with who is signed in, now and whenever it changes. Also finishes a sign-in from an email link. */
export function watchSession(cb: (s: Session | null) => void) {
  if (!auth) return () => {};
  const a = auth;
  if (!linkHandled && isSignInWithEmailLink(a, window.location.href)) {
    linkHandled = true;
    let email = '';
    try {
      email = localStorage.getItem(LINK_EMAIL) ?? '';
    } catch {
      /* blocked storage */
    }
    // Opened on another device than the one that asked for the link
    if (!email) email = window.prompt('Confirm your email address to finish signing in') ?? '';
    if (email)
      void signInWithEmailLink(a, email, window.location.href)
        .then(() => {
          try {
            localStorage.removeItem(LINK_EMAIL);
          } catch {
            /* ignore */
          }
        })
        .catch(() => {
          /* expired or used link: they can ask for another */
        })
        .finally(() => window.history.replaceState(null, '', window.location.origin + window.location.pathname));
  }
  return onAuthStateChanged(a, (u) => cb(toSession(u)));
}

export async function signInWithGoogle() {
  if (!auth) return;
  await signInWithPopup(auth, new GoogleAuthProvider());
}

export async function signInWithEmail(email: string) {
  if (!auth) return;
  await sendSignInLinkToEmail(auth, email, { url: window.location.origin + window.location.pathname, handleCodeInApp: true });
  try {
    localStorage.setItem(LINK_EMAIL, email);
  } catch {
    /* they'll be asked to type it again */
  }
}

export async function signOut() {
  if (auth) await fbSignOut(auth);
}

// ----- Who may watch a plan's live race (Realtime Database can't read Firestore's rules)

/** Realtime Database keys can't contain dots */
export const emailKey = (email: string) => normEmail(email).split('.').join(',');

const accessSent = new Map<string, string>();

/** Copies the plan's owner and members to live/<plan>/access, which database.rules.json checks */
export async function syncLiveAccess(row: CloudRow) {
  if (!rtdb || !auth?.currentUser || row.owner_id !== auth.currentUser.uid) return;
  const emails = Object.fromEntries(row.member_emails.map((e) => [emailKey(e), true]));
  const value = { owner: row.owner_id, emails };
  const sig = JSON.stringify(value);
  if (accessSent.get(row.id) === sig) return;
  try {
    await dbSet(dbRef(rtdb, `live/${row.id}/access`), value);
    accessSent.set(row.id, sig);
  } catch {
    /* the plan still works; only watching the live race needs this */
  }
}

async function clearLiveAccess(id: string) {
  if (!rtdb) return;
  accessSent.delete(id);
  await dbRemove(dbRef(rtdb, `live/${id}`)).catch(() => {});
}

/**
 * Decide which copy of a plan wins when the same plan exists locally and in the
 * cloud. Unsynced local edits win (they get uploaded); otherwise the newer cloud copy wins.
 */
export function pickCopy(local: Plan | undefined, localSyncedAt: string | undefined, dirty: boolean, remote: CloudRow): 'local' | 'remote' {
  if (!local) return 'remote';
  if (dirty) return 'local';
  if (!localSyncedAt) return 'remote';
  return Date.parse(remote.updated_at) > Date.parse(localSyncedAt) ? 'remote' : 'local';
}
