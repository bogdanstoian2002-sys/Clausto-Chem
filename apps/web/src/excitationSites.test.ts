import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFchk, parseGaussianLog } from '@clausto/io';
import { excitationSites, mainAtoms, onHeavyAtoms, orbitalShares } from './excitationSites';

const dir = join(__dirname, 'sample-files');
const log = parseGaussianLog(readFileSync(join(dir, 'p-nitroaniline-uv-vis.log'), 'utf8'));
const fchk = parseFchk(readFileSync(join(dir, 'p-nitroaniline-uv-vis.fchk'), 'utf8'));
const name = (i: number) => `${fchk.atoms[i].element}${i + 1}`;

describe('where an excited state moves the electron (p-nitroaniline)', () => {
  it('the checkpoint is the same molecule and orbitals as the output', () => {
    expect(fchk.atoms.map((a) => a.element)).toEqual(log.frames[log.frames.length - 1].atoms.map((a) => a.element));
    expect(fchk.alphaElectrons).toBe(log.orbitals.alphaOccupied.length);
    const shares = orbitalShares(fchk, fchk.alphaElectrons - 1);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('the bright band is the push–pull one: from the amino end to the nitro group', () => {
    const bright = log.excited!.reduce((a, b) => (b.f > a.f ? b : a));
    const s = excitationSites(fchk, bright)!;
    expect(s.delta.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 12);
    const heavy = onHeavyAtoms(s.delta, fchk.atoms);
    const gains = mainAtoms(heavy.map((d) => Math.max(0, d))).map((x) => name(x.atom));
    const losses = mainAtoms(heavy.map((d) => Math.max(0, -d))).map((x) => name(x.atom));
    // N10 O11 O12 are the nitro group, N7 the amino nitrogen
    expect(gains.some((a) => /^(N10|O11|O12)$/.test(a))).toBe(true);
    expect(losses).toContain('N7');
    expect(s.moved).toBeGreaterThan(0.2);
  });
});
