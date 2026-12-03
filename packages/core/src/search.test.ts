import { describe, expect, it } from 'vitest';
import { fuzzyScore, search, similarity, editDistance } from './search';

const labels = ['Clean (broom)', 'Insert fragment: Phenyl', 'Insert fragment: Methyl', 'Add atom: Chlorine (Cl)', 'Space fill', 'Save .gjf', 'Select all'];

describe('search', () => {
  it('prefers substring and word-start matches', () => {
    const r = search(labels, 'phen', (s) => s);
    expect(r.matches[0].item).toBe('Insert fragment: Phenyl');
    expect(search(labels, 'broom', (s) => s).matches[0].item).toBe('Clean (broom)');
    expect(fuzzyScore('sa', 'Save .gjf')!).toBeGreaterThan(fuzzyScore('sa', 'Space fill') ?? -1);
  });
  it('matches words in any order and subsequences', () => {
    expect(fuzzyScore('fragment methyl', 'Insert fragment: Methyl')).not.toBeNull();
    expect(fuzzyScore('chl', 'Add atom: Chlorine (Cl)')).not.toBeNull();
    expect(fuzzyScore('xyzq', 'Save .gjf')).toBeNull();
    // letters scattered over a long label are not a match
    expect(fuzzyScore('chlorene', 'Add atom: Chlorine (Cl) Cl element')).toBeNull();
  });
  it('suggests close spellings when nothing matches', () => {
    const r = search(labels, 'phenly', (s) => s);
    expect(r.matches).toHaveLength(0);
    expect(r.suggestions[0].item).toBe('Insert fragment: Phenyl');
    expect(search(labels, 'chlorien', (s) => s).suggestions[0].item).toBe('Add atom: Chlorine (Cl)');
  });
  it('edit distance and similarity basics', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(similarity('broom', 'Clean (broom)')).toBe(1);
  });
  it('ranks a match in the visible name above one only in the keywords', () => {
    const items = [
      { label: 'Atom H14', keywords: 'Hydrogen' },
      { label: 'Remove hydrogens', keywords: 'delete strip h hydrogen' },
    ];
    const r = search(items, 'hyd', (i) => `${i.label} ${i.keywords}`, 10, (i) => i.label);
    expect(r.matches[0].item.label).toBe('Remove hydrogens');
  });
});
