import { describe, expect, it } from 'vitest';
import { parseXyz } from '@clausto/io';
import { openTabs, sessionSnapshot, useEditor } from './store';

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

describe('fitting one part of a structure into the rest', () => {
  const s = () => useEditor.getState();
  const guestAndHost = () => parseXyz('6\nhost and guest\nNe 0 0 0\nNe 4 0 0\nNe 0 4 0\nNe 4 4 0\nNe 2 2 8\nNe 2 2 12\n');

  it('says what to select rather than fitting nothing, or everything', async () => {
    s().load(guestAndHost(), 'host.xyz');
    s().clearSelection();
    await s().fitSelection();
    expect(s().message).toMatch(/Select the atoms that should move/);
    s().selectAll();
    await s().fitSelection();
    expect(s().message).toMatch(/Everything is selected/);
    expect(s().busy).toBe(false);
  });
});

describe('tabs', () => {
  const s = () => useEditor.getState();
  const water = () => parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
  const names = () => openTabs(s()).map((t) => t.fileName);

  it('open each file in its own tab, keeping edits, undo history and selection per tab', () => {
    s().load(water(), 'first.gjf', { replace: true });
    const before = s().tabs.length;
    s().setJob({ title: 'my edits' });
    s().setSelection([1]);
    const edited = s().mol;
    s().load(water(), 'second.gjf');
    expect(s().tabs.length).toBe(before + 1);
    expect(s().fileName).toBe('second.gjf');
    expect(s().unsaved).toBe(false);
    expect(s().selection).toEqual([]);
    expect(openTabs(s()).find((t) => t.fileName === 'first.gjf')?.unsaved).toBe(true);
    const first = s().tabs.find((t) => t.fileName === 'first.gjf')!;
    s().switchTab(first.id);
    expect(s().fileName).toBe('first.gjf');
    expect(s().mol).toBe(edited);
    expect(s().unsaved).toBe(true);
    expect(s().selection).toEqual([1]);
    s().undo();
    expect(s().unsaved).toBe(false); // its undo history came along
  });

  it('reuse an empty tab or the untouched startup sample, not a tab with work in it', () => {
    s().newTab();
    const n = s().tabs.length;
    s().load(water(), 'into-empty.gjf');
    expect(s().tabs.length).toBe(n);
    s().load(water(), 'sample.gjf', { replace: true, scratch: true });
    s().load(water(), 'replaces-sample.gjf');
    expect(s().tabs.length).toBe(n);
    expect(names()).not.toContain('sample.gjf');
    s().setJob({ title: 'touched' });
    s().load(water(), 'new-tab.gjf');
    expect(s().tabs.length).toBe(n + 1);
  });

  it('close tabs: the neighbour is shown, and closing the last leaves an empty one', () => {
    s().load(water(), 'a.gjf');
    s().load(water(), 'b.gjf');
    const a = s().tabs.find((t) => t.fileName === 'a.gjf')!;
    s().switchTab(a.id);
    s().closeTab(a.id);
    expect(names()).not.toContain('a.gjf');
    expect(s().fileName).toBe('b.gjf');
    for (const t of [...s().tabs]) s().closeTab(t.id);
    expect(s().tabs.length).toBe(1);
    expect(s().mol.atoms.length).toBe(0);
    expect(s().fileName).toBe('untitled.gjf');
  });

  it('move a tab', () => {
    s().load(water(), 'one.gjf', { replace: false });
    s().load(water(), 'two.gjf', { replace: false });
    const two = s().tabs.find((t) => t.fileName === 'two.gjf')!;
    s().moveTab(two.id, 0);
    expect(names()[0]).toBe('two.gjf');
  });

  it('save the open tabs as a session and reopen them, unsaved edits and all', () => {
    for (const t of [...s().tabs]) s().closeTab(t.id);
    s().load(water(), 'kept.gjf');
    s().setJob({ title: 'edited' });
    s().load(water(), 'clean.gjf');
    s().newTab(); // empty: not worth keeping
    const snap = sessionSnapshot();
    expect(snap.tabs.map((t) => t.fileName)).toEqual(['kept.gjf', 'clean.gjf']);
    expect(snap.tabs[1].saved).toBeNull();
    for (const t of [...s().tabs]) s().closeTab(t.id);
    const ids = s().restoreSession(structuredClone(snap));
    expect(ids.length).toBe(2);
    expect(names()).toEqual(['kept.gjf', 'clean.gjf']);
    expect(openTabs(s()).map((t) => t.unsaved)).toEqual([true, false]);
    expect(s().fileName).toBe('kept.gjf'); // the empty tab was shown, so a reopened one takes its place
  });

  it('keep a tab with work in it shown when reopening a session', () => {
    const snap = sessionSnapshot();
    s().load(water(), 'just-opened.gjf', { replace: false });
    s().setJob({ title: 'work' });
    s().restoreSession(structuredClone(snap));
    expect(s().fileName).toBe('just-opened.gjf');
    expect(names().slice(0, 2)).toEqual(['kept.gjf', 'clean.gjf']);
  });
});
