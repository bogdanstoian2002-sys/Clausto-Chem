import { describe, expect, it } from 'vitest';
import { moleculeFromMessage } from './embedApi';

describe('embedded viewer driven by its page', () => {
  it('builds the molecule with the bonds given', () => {
    const mol = moleculeFromMessage({ clausto: 'show', name: 'ab', atoms: [['C', 0, 0, 0], ['O', 1.2, 0, 0], ['H', -1, 0, 0]], bonds: [[0, 1, 2], [0, 2]] })!;
    expect(mol.atoms.map((a) => a.element)).toEqual(['C', 'O', 'H']);
    expect(mol.bonds).toEqual([{ a: 0, b: 1, order: 2 }, { a: 0, b: 2, order: 1 }]);
  });
  it('drops bonds to atoms that are not there and refuses broken atoms', () => {
    expect(moleculeFromMessage({ clausto: 'show', atoms: [['C', 0, 0, 0]], bonds: [[0, 5], [0, 0]] })!.bonds).toEqual([]);
    expect(moleculeFromMessage({ clausto: 'show', atoms: [['C', 0, NaN, 0]] })).toBeNull();
    expect(moleculeFromMessage({ clausto: 'show', atoms: [] })).toBeNull();
  });
});
