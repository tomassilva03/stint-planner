import { describe, expect, it } from 'vitest';
import { emailKey, isUuid, pickCopy, roleFor, rowFrom, type CloudRow } from './cloud';
import { newPlan } from './model';

const row = (updated_at: string): CloudRow => ({
  id: 'p1', owner_id: 'u-owner', owner_email: 'owner@x.com', name: 'x', data: newPlan(), updated_at, updated_by: null,
  member_emails: ['ed@x.com', 'v@x.com'], editors: ['ed@x.com'],
});

describe('sync conflict rules', () => {
  const local = newPlan();
  it('takes the cloud copy when there is no local one', () => {
    expect(pickCopy(undefined, undefined, false, row('2026-01-01T00:00:00Z'))).toBe('remote');
  });
  it('keeps unsaved local edits', () => {
    expect(pickCopy(local, '2026-01-01T00:00:00Z', true, row('2026-02-01T00:00:00Z'))).toBe('local');
  });
  it('takes a newer cloud copy', () => {
    expect(pickCopy(local, '2026-01-01T00:00:00Z', false, row('2026-02-01T00:00:00Z'))).toBe('remote');
  });
  it('keeps the local copy when it is already up to date', () => {
    expect(pickCopy(local, '2026-02-01T00:00:00Z', false, row('2026-02-01T00:00:00Z'))).toBe('local');
  });
});

describe('roles', () => {
  const session = (id: string, email: string) => ({ user: { id, email } }) as any;
  it('owner, editor, viewer', () => {
    expect(roleFor(row('2026-01-01T00:00:00Z'), session('u-owner', 'owner@x.com'))).toBe('owner');
    expect(roleFor(row('2026-01-01T00:00:00Z'), session('u2', 'Ed@x.com'))).toBe('editor');
    expect(roleFor(row('2026-01-01T00:00:00Z'), session('u3', 'v@x.com'))).toBe('viewer');
  });
  it('recognises cloud ids', () => {
    expect(isUuid('example-24h')).toBe(false);
    expect(isUuid('11111111-1111-1111-1111-111111111111')).toBe(true);
  });
});

describe('stored plans', () => {
  it('reads a plan document back whole, lists of lists included', () => {
    const plan = { ...newPlan(), name: 'Daytona' } as any;
    plan.extra = [[1, 2], [3]];
    const r = rowFrom('p9', { ownerId: 'u1', ownerEmail: 'a@x.com', name: 'Daytona', dataJson: JSON.stringify(plan), memberEmails: ['b@x.com'], editors: [] });
    expect(r.data).toEqual(plan);
    expect(r.owner_id).toBe('u1');
    expect(r.member_emails).toEqual(['b@x.com']);
    expect(r.updated_at).toBe(new Date(0).toISOString());
  });
  it('turns emails into live database keys', () => {
    expect(emailKey(' Luis.Cunha@Gmail.com ')).toBe('luis,cunha@gmail,com');
  });
});
