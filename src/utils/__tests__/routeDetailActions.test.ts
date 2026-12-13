import { describe, it, expect } from 'vitest';
import {
  nextStopIndex,
  overflowActionsFor,
  primaryActionFor,
  resolveSheetDrag,
  type OverflowContext,
} from '../routeDetailActions';

const ctx: OverflowContext = {
  canNavigate: true,
  hasStops: true,
  isCached: false,
  isCaching: false,
  cachePercent: 0,
  isDuplicating: false,
  isDeleting: false,
};

const ids = (status: Parameters<typeof overflowActionsFor>[0], c = ctx) =>
  overflowActionsFor(status, c).map((a) => a.id);

describe('primaryActionFor', () => {
  it('gives one primary action per status', () => {
    expect(primaryActionFor('draft', true).id).toBe('publish');
    expect(primaryActionFor('published', true).id).toBe('start');
    expect(primaryActionFor('active', true).id).toBe('resume');
    expect(primaryActionFor('completed', true).id).toBe('archive');
    expect(primaryActionFor('archived', true).id).toBe('restore');
  });

  it('disables Start and Resume without directions, with a reason', () => {
    const start = primaryActionFor('published', false);
    expect(start.disabled).toBe(true);
    expect(start.disabledReason).toMatch(/navigation data/);
    expect(primaryActionFor('active', false).disabled).toBe(true);
    expect(primaryActionFor('draft', false).disabled).toBe(false);
  });
});

describe('overflowActionsFor', () => {
  it('offers Unpublish only for a published run', () => {
    expect(ids('published')).toContain('unpublish');
    expect(ids('draft')).not.toContain('unpublish');
    expect(ids('active')).not.toContain('unpublish');
  });

  it('offers every printed document from one "Print and PDFs" item, whatever the status', () => {
    for (const status of ['draft', 'published', 'active', 'completed'] as const) {
      expect(ids(status)).toContain('print');
    }
  });

  it('offers Reset only for an ended run', () => {
    expect(ids('completed')).toEqual(expect.arrayContaining(['reset-published', 'reset-draft']));
    expect(ids('active')).not.toContain('reset-draft');
    expect(ids('published')).not.toContain('reset-published');
  });

  it('leaves the navigator to the primary action for published and active runs', () => {
    expect(ids('published')).not.toContain('navigate');
    expect(ids('active')).not.toContain('navigate');
    expect(ids('draft')).toContain('navigate');
  });

  it('blocks delete for published and live runs with a reason', () => {
    const del = (s: Parameters<typeof overflowActionsFor>[0]) =>
      overflowActionsFor(s, ctx).find((a) => a.id === 'delete')!;
    expect(del('draft').disabled).toBe(false);
    expect(del('published').disabled).toBe(true);
    expect(del('published').reason).toMatch(/published/);
    expect(del('active').disabled).toBe(true);
    expect(del('active').reason).toMatch(/live/);
    expect(del('active').danger).toBe(true);
  });

  it('blocks edit for a live run and share for a draft', () => {
    const find = (s: Parameters<typeof overflowActionsFor>[0], id: string) =>
      overflowActionsFor(s, ctx).find((a) => a.id === id)!;
    expect(find('active', 'edit').disabled).toBe(true);
    expect(find('published', 'edit').reason).toMatch(/Public/);
    expect(find('draft', 'share').disabled).toBe(true);
    expect(find('completed', 'share').disabled).toBe(false);
  });

  it('shows offline progress and hides offline without stops', () => {
    const caching = overflowActionsFor('draft', { ...ctx, isCaching: true, cachePercent: 42 })
      .find((a) => a.id === 'offline')!;
    expect(caching.label).toContain('42%');
    expect(caching.disabled).toBe(true);
    expect(ids('draft', { ...ctx, hasStops: false })).not.toContain('offline');
  });

  it('puts delete last', () => {
    const list = ids('completed');
    expect(list[list.length - 1]).toBe('delete');
  });
});

describe('nextStopIndex', () => {
  it('finds the first stop not yet completed', () => {
    expect(nextStopIndex([{ isCompleted: true }, { isCompleted: false }, { isCompleted: false }])).toBe(1);
  });

  it('is null when there are no stops or all are done', () => {
    expect(nextStopIndex([])).toBeNull();
    expect(nextStopIndex([{ isCompleted: true }])).toBeNull();
  });
});

describe('resolveSheetDrag', () => {
  it('opens on a drag up and closes on a drag down past the threshold', () => {
    expect(resolveSheetDrag(false, -60)).toBe(true);
    expect(resolveSheetDrag(true, 60)).toBe(false);
  });

  it('leaves the sheet as it was after a short drag', () => {
    expect(resolveSheetDrag(false, -10)).toBe(false);
    expect(resolveSheetDrag(true, 10)).toBe(true);
  });
});
