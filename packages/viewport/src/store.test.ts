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
