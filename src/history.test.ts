import { describe, expect, it } from 'vitest';
import { addSnapshot, emptyUndo, recordEdit, redoStep, SNAPSHOT_EVERY_MS, SNAPSHOT_LIMIT, undoStep, UNDO_LIMIT } from './history';
import { newPlan, type Plan } from './model';

const named = (name: string): Plan => ({ ...newPlan('team'), name });

describe('undo', () => {
  it('steps back and forward through edits', () => {
    const a = named('a'), b = named('b'), c = named('c');
    let u = recordEdit(recordEdit(emptyUndo(), a), b);
    const back = undoStep(u, c)!;
    expect(back.plan).toBe(b);
    const back2 = undoStep(back.undo, b)!;
    expect(back2.plan).toBe(a);
    expect(undoStep(back2.undo, a)).toBeNull();
    const fwd = redoStep(back2.undo, a)!;
    expect(fwd.plan).toBe(b);
    u = fwd.undo;
    // A new edit drops what was undone
    u = recordEdit(u, named('d'));
    expect(u.future).toEqual([]);
  });

  it('records the same plan once, so running an update twice is safe', () => {
    const a = named('a');
    const u = recordEdit(recordEdit(emptyUndo(), a), a);
    expect(u.past).toHaveLength(1);
  });

  it('keeps at most the limit', () => {
    let u = emptyUndo();
    for (let i = 0; i < UNDO_LIMIT + 20; i++) u = recordEdit(u, named(String(i)));
    expect(u.past).toHaveLength(UNDO_LIMIT);
    expect(u.past[0].name).toBe('20');
  });
});

describe('earlier versions', () => {
  it('keeps one every ten minutes while editing, and always one with a reason', () => {
    let list = addSnapshot([], named('a'), 0);
    expect(list).toHaveLength(1);
    list = addSnapshot(list, named('b'), 60_000);
    expect(list).toHaveLength(1);
    list = addSnapshot(list, named('c'), 120_000, 'Before clearing live times');
    expect(list.map((s) => s.plan.name)).toEqual(['c', 'a']);
    list = addSnapshot(list, named('d'), 120_000 + SNAPSHOT_EVERY_MS);
    expect(list[0].plan.name).toBe('d');
  });

  it('does not keep the same plan twice in a row', () => {
    const a = named('a');
    const list = addSnapshot([], a, 0, 'x');
    expect(addSnapshot(list, a, 1, 'x')).toBe(list);
  });

  it('keeps at most the limit, dropping the oldest', () => {
    let list: ReturnType<typeof addSnapshot> = [];
    for (let i = 0; i < SNAPSHOT_LIMIT + 5; i++) list = addSnapshot(list, named(String(i)), i, 'r');
    expect(list).toHaveLength(SNAPSHOT_LIMIT);
    expect(list[list.length - 1].plan.name).toBe('5');
  });
});
