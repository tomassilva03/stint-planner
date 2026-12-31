// Who can open and change a plan in Firestore (firestore.rules), against the emulator.
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { arrayRemove, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;

const OWNER = { uid: 'tomas', email: 'tomas@example.com' };
const EDITOR = { uid: 'luis', email: 'luis.cunha@example.com' };
const VIEWER = { uid: 'miguel', email: 'miguel@example.com' };
const STRANGER = { uid: 'x', email: 'stranger@example.com' };

const as = (u: { uid: string; email: string }, verified = true) => env.authenticatedContext(u.uid, { email: u.email, email_verified: verified }).firestore();

const content = (uid: string) => ({ name: 'Daytona 24', dataJson: '{"id":"p1"}', updatedAt: serverTimestamp(), updatedBy: uid, updatedFrom: 'page1' });
const newPlan = (u = OWNER) => ({ ...content(u.uid), ownerId: u.uid, ownerEmail: u.email, memberEmails: [], editors: [] });

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-nightstint', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(() => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  // A plan owned by Tomás, shared with Luís (edit) and Miguel (view)
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'plans/p1'), {
      ...newPlan(),
      updatedAt: new Date('2026-12-30T00:00:00Z'),
      memberEmails: [EDITOR.email, VIEWER.email],
      editors: [EDITOR.email],
    });
  });
});

describe('opening plans', () => {
  it('owner and people it is shared with can open it; nobody else can', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER), 'plans/p1')));
    await assertSucceeds(getDoc(doc(as(EDITOR), 'plans/p1')));
    await assertSucceeds(getDoc(doc(as(VIEWER), 'plans/p1')));
    await assertFails(getDoc(doc(as(STRANGER), 'plans/p1')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'plans/p1')));
  });
  it('an unverified address does not count as invited', async () => {
    await assertFails(getDoc(doc(as(VIEWER, false), 'plans/p1')));
  });
  it('the app’s two list queries are allowed, and a wider one is not', async () => {
    await assertSucceeds(getDocs(query(collection(as(OWNER), 'plans'), where('ownerId', '==', OWNER.uid))));
    await assertSucceeds(getDocs(query(collection(as(VIEWER), 'plans'), where('memberEmails', 'array-contains', VIEWER.email))));
    await assertFails(getDocs(collection(as(STRANGER), 'plans')));
    await assertFails(getDocs(query(collection(as(STRANGER), 'plans'), where('memberEmails', 'array-contains', VIEWER.email))));
  });
});

describe('creating plans', () => {
  it('anyone signed in can create their own plan', async () => {
    await assertSucceeds(setDoc(doc(as(STRANGER), 'plans/p2'), newPlan(STRANGER)));
  });
  it('but not in someone else’s name, pre-shared, or with a made-up time', async () => {
    await assertFails(setDoc(doc(as(STRANGER), 'plans/p2'), newPlan(OWNER)));
    await assertFails(setDoc(doc(as(STRANGER), 'plans/p2'), { ...newPlan(STRANGER), memberEmails: ['a@b.c'] }));
    await assertFails(setDoc(doc(as(STRANGER), 'plans/p2'), { ...newPlan(STRANGER), updatedAt: new Date() }));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'plans/p2'), newPlan(STRANGER)));
  });
  it('nobody can take over an existing plan by creating it again', async () => {
    await assertFails(setDoc(doc(as(STRANGER), 'plans/p1'), newPlan(STRANGER)));
  });
});

describe('saving plans', () => {
  it('owner and editors save; viewers and strangers cannot', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'plans/p1'), content(OWNER.uid)));
    await assertSucceeds(updateDoc(doc(as(EDITOR), 'plans/p1'), content(EDITOR.uid)));
    await assertFails(updateDoc(doc(as(VIEWER), 'plans/p1'), content(VIEWER.uid)));
    await assertFails(updateDoc(doc(as(STRANGER), 'plans/p1'), content(STRANGER.uid)));
  });
  it('a save must carry the server’s time and the saver', async () => {
    await assertFails(updateDoc(doc(as(EDITOR), 'plans/p1'), { ...content(EDITOR.uid), updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as(EDITOR), 'plans/p1'), { ...content(EDITOR.uid), updatedBy: OWNER.uid }));
  });
  it('editors cannot change the owner or who it is shared with', async () => {
    await assertFails(updateDoc(doc(as(EDITOR), 'plans/p1'), { ...content(EDITOR.uid), ownerId: EDITOR.uid }));
    await assertFails(updateDoc(doc(as(EDITOR), 'plans/p1'), { memberEmails: arrayUnion(STRANGER.email) }));
    await assertFails(updateDoc(doc(as(EDITOR), 'plans/p1'), { editors: arrayUnion(VIEWER.email) }));
  });
  it('even the owner cannot hand the plan to someone else', async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'plans/p1'), { ...content(OWNER.uid), ownerId: STRANGER.uid }));
  });
});

describe('sharing', () => {
  it('the owner shares, changes access and unshares', async () => {
    const d = doc(as(OWNER), 'plans/p1');
    await assertSucceeds(updateDoc(d, { memberEmails: arrayUnion(STRANGER.email), editors: arrayRemove(STRANGER.email) }));
    await assertSucceeds(updateDoc(d, { memberEmails: arrayUnion(VIEWER.email), editors: arrayUnion(VIEWER.email) }));
    await assertSucceeds(updateDoc(d, { memberEmails: arrayRemove(EDITOR.email), editors: arrayRemove(EDITOR.email) }));
  });
  it("an editor can't be someone the plan isn't shared with", async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'plans/p1'), { editors: arrayUnion(STRANGER.email) }));
  });
  it('a member can leave, but not remove anyone else', async () => {
    await assertFails(updateDoc(doc(as(VIEWER), 'plans/p1'), { memberEmails: arrayRemove(EDITOR.email), editors: arrayRemove(EDITOR.email) }));
    await assertSucceeds(updateDoc(doc(as(VIEWER), 'plans/p1'), { memberEmails: arrayRemove(VIEWER.email), editors: arrayRemove(VIEWER.email) }));
    await assertFails(getDoc(doc(as(VIEWER), 'plans/p1')));
  });
  it('only the owner deletes', async () => {
    await assertFails(deleteDoc(doc(as(EDITOR), 'plans/p1')));
    await assertSucceeds(deleteDoc(doc(as(OWNER), 'plans/p1')));
  });
});
