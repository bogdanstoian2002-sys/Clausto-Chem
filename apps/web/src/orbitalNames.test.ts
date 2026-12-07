import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type FchkFile, parseFchk } from '@clausto/io';
import { frontierList, occupation, orbitalLabel, parseSelection, selectionLabel } from './orbitalNames';

const h2 = parseFchk(readFileSync(join(__dirname, '../../../packages/io/fixtures/h2-sto3g-synthetic.fchk'), 'utf8'));
// a pretend water-sized closed shell (5 occupied of 8) and an open-shell UHF one (5 α, 4 β)
const fake = (alpha: number, beta: number, unrestricted: boolean): FchkFile => {
  const set = { energies: Float64Array.from({ length: 8 }, (_, i) => -1 + i * 0.2), coefficients: new Float64Array(64) };
  return { ...h2, nbasis: 8, alphaElectrons: alpha, betaElectrons: beta, alpha: set, beta: unrestricted ? set : undefined };
};

describe('orbital names', () => {
  it('labels HOMO, HOMO−n, LUMO and LUMO+n', () => {
    const f = fake(5, 5, false);
    expect([0, 3, 4, 5, 7].map((i) => orbitalLabel(f, 'alpha', i))).toEqual(['HOMO−4', 'HOMO−1', 'HOMO', 'LUMO', 'LUMO+2']);
    expect(selectionLabel(f, 'mo:alpha:4')).toBe('HOMO (MO 5)');
    expect(selectionLabel(f, 'density')).toBe('Electron density');
  });

  it('counts electrons per orbital: 2 / 0 restricted, 1 / 0 unrestricted, 2 / 1 / 0 restricted open shell', () => {
    expect(occupation(fake(5, 5, false), 'alpha', 4)).toBe(2);
    expect(occupation(fake(5, 5, false), 'alpha', 5)).toBe(0);
    expect(occupation(fake(5, 4, true), 'beta', 4)).toBe(0);
    expect(occupation(fake(5, 4, true), 'alpha', 4)).toBe(1);
    expect(occupation(fake(5, 4, false), 'alpha', 4)).toBe(1);
    expect(occupation(fake(5, 4, false), 'alpha', 3)).toBe(2);
  });

  it('reads what someone asks for', () => {
    const f = fake(5, 5, false);
    expect(parseSelection(f, 'HOMO')).toBe('mo:alpha:4');
    expect(parseSelection(f, 'lumo + 1')).toBe('mo:alpha:6');
    expect(parseSelection(f, 'HOMO−2')).toBe('mo:alpha:2');
    expect(parseSelection(f, '3')).toBe('mo:alpha:2');
    expect(parseSelection(f, 'MO 8')).toBe('mo:alpha:7');
    expect(parseSelection(f, 'electron density')).toBe('density');
    expect(() => parseSelection(f, 'LUMO+9')).toThrow(/MOs go from 1 to 8/);
    expect(() => parseSelection(f, 'spin')).toThrow(/closed-shell/);
    expect(() => parseSelection(f, 'banana')).toThrow(/not an orbital/);
    const u = fake(5, 4, true);
    expect(parseSelection(u, 'HOMO', 'beta')).toBe('mo:beta:3');
    expect(parseSelection(u, 'spin density')).toBe('spin');
  });

  it('lists the orbitals around the gap with energies in eV', () => {
    expect(frontierList(h2)).toBe('LUMO (MO 2) 18.23 eV, 0 e; HOMO (MO 1) -15.73 eV, 2 e');
  });
});
