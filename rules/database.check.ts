// Who can watch and share a plan's live race in the Realtime Database (database.rules.json).
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { get, ref, remove, serverTimestamp, set } from 'firebase/database';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;

const OWNER = { uid: 'tomas', email: 'tomas@example.com' };
const MEMBER = { uid: 'luis', email: 'Luis.Cunha@example.com' };
const STRANGER = { uid: 'x', email: 'stranger@example.com' };

const as = (u: { uid: string; email: string }, verified = true) => env.authenticatedContext(u.uid, { email: u.email, email_verified: verified }).database();
const feed = () => ({ json: '{"v":1}', at: serverTimestamp() });

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-nightstint', database: { rules: readFileSync('database.rules.json', 'utf8') } });
});
afterAll(() => env?.cleanup());
beforeEach(async () => {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), 'live/p1/access'), { owner: OWNER.uid, emails: { 'luis,cunha@example,com': true } });
  });
});

describe('live race', () => {
  it('owner and invited people share and watch; strangers cannot', async () => {
    await assertSucceeds(set(ref(as(OWNER), 'live/p1/feeds/a'), feed()));
    await assertSucceeds(set(ref(as(MEMBER), 'live/p1/feeds/b'), feed()));
    await assertSucceeds(get(ref(as(MEMBER), 'live/p1/feeds')));
    await assertFails(get(ref(as(STRANGER), 'live/p1/feeds')));
    await assertFails(set(ref(as(STRANGER), 'live/p1/feeds/c'), feed()));
    await assertFails(get(ref(as(MEMBER, false), 'live/p1/feeds')));
    await assertFails(get(ref(env.unauthenticatedContext().database(), 'live/p1/feeds')));
  });
  it('a feed must be the app’s shape', async () => {
    await assertFails(set(ref(as(MEMBER), 'live/p1/feeds/b'), { hello: 1 }));
    await assertSucceeds(set(ref(as(MEMBER), 'live/p1/feeds/b'), feed()));
    await assertSucceeds(remove(ref(as(MEMBER), 'live/p1/feeds/b')));
  });
  it('only the owner sets who may watch, and nobody takes over a plan', async () => {
    await assertFails(set(ref(as(MEMBER), 'live/p1/access'), { owner: MEMBER.uid, emails: {} }));
    await assertFails(set(ref(as(MEMBER), 'live/p1/access/emails/stranger@example,com'), true));
    await assertSucceeds(set(ref(as(OWNER), 'live/p1/access'), { owner: OWNER.uid, emails: { 'stranger@example,com': true } }));
    await assertSucceeds(get(ref(as(STRANGER), 'live/p1/feeds')));
  });
  it('a new plan’s owner can claim it', async () => {
    await assertSucceeds(set(ref(as(STRANGER), 'live/p2/access'), { owner: STRANGER.uid, emails: {} }));
    await assertFails(set(ref(as(STRANGER), 'live/p3/access'), { owner: OWNER.uid, emails: {} }));
  });
  it('only the owner clears a plan’s live data', async () => {
    await assertFails(remove(ref(as(MEMBER), 'live/p1')));
    await assertSucceeds(remove(ref(as(OWNER), 'live/p1')));
  });
});
