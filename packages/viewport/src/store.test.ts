import { describe, expect, it } from 'vitest';
import { useEditor } from './store';

describe('Gaussian job edits', () => {
  it('add an undo step only when something changed', () => {
    const s = () => useEditor.getState();
    const before = s().mol.job;
    s().setJob({ title: before.title, route: before.route });
    expect(s().mol.job).toBe(before);
    s().setJob({ title: 'new title' });
    expect(s().mol.job.title).toBe('new title');
    s().undo();
    expect(s().mol.job.title).toBe(before.title);
  });
});

describe('unsaved changes', () => {
  it('follow edits, undo back to the saved state, saving and opening', () => {
    const s = () => useEditor.getState();
    s().load(s().mol, 'test.gjf');
    expect(s().unsaved).toBe(false);
    s().setJob({ title: 'changed' });
    expect(s().unsaved).toBe(true);
    s().undo();
    expect(s().unsaved).toBe(false);
    s().redo();
    expect(s().unsaved).toBe(true);
    s().markSaved();
    expect(s().unsaved).toBe(false);
    s().setJob({ title: 'changed again' });
    expect(s().unsaved).toBe(true);
    s().load(s().mol, 'other.gjf');
    expect(s().unsaved).toBe(false);
  });
});
