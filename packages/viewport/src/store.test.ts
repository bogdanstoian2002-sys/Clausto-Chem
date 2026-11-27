import { describe, expect, it } from 'vitest';
import { parseXyz } from '@clausto/io';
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

describe('opening a file over unsaved edits', () => {
  it('sets them aside and can bring them back', () => {
    const s = () => useEditor.getState();
    const base = parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
    s().load(base, 'first.gjf');
    s().setJob({ title: 'my edits' });
    const edited = s().mol;
    s().load(base, 'second.gjf');
    expect(s().previous).toEqual({ fileName: 'first.gjf' });
    expect(s().unsaved).toBe(false);
    s().restorePrevious();
    expect(s().fileName).toBe('first.gjf');
    expect(s().mol).toBe(edited);
    expect(s().unsaved).toBe(true);
    expect(s().previous).toBe(null); // second.gjf had no edits, nothing to keep
    s().undo();
    expect(s().unsaved).toBe(false); // its undo history came back too
  });
});
