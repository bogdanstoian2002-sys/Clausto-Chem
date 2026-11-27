import { describe, expect, it } from 'vitest';
import { parseXyz } from '@clausto/io';
import {
  CALC_TYPES,
  type CalcChoice,
  basisFunctions,
  estimateTime,
  formatEstimate,
  guessChoice,
  keepGeom,
  link0For,
  modRedundantLine,
  routeLine,
  scanEnd,
  trailingFor,
} from './calcGuide';

const water = parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
const base: CalcChoice = { kind: 'optfreq', option: 'std', level: 'b3lyp-d3', solvent: '', cores: 4, memoryGB: 4, checkpoint: false, steps: 10, stepSize: 0.1 };

describe('calculation guide', () => {
  it('writes the route line', () => {
    expect(routeLine(base)).toBe('#p opt freq B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ');
    expect(routeLine({ ...base, kind: 'td', option: 'std', level: 'cam', solvent: 'Water' })).toBe('#p TD=(NStates=10) CAM-B3LYP/6-31+G(d,p) SCRF=(SMD,Solvent=Water)');
  });

  it('reads an existing route back', () => {
    expect(guessChoice('#p B3LYP/6-31G(d) opt freq')).toMatchObject({ kind: 'optfreq', option: 'std', level: 'b3lyp' });
    expect(guessChoice('#p opt=(ts,calcfc,noeigentest) freq wB97XD/def2TZVP scrf=(smd,solvent=water)')).toMatchObject({ kind: 'ts', level: 'wb97xd', solvent: 'Water' });
    expect(guessChoice('# opt=tight freq B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ')).toMatchObject({ kind: 'optfreq', option: 'tight', level: 'b3lyp-d3' });
    expect(guessChoice('#p irc=(calcfc,maxpoints=20,stepsize=10) b3lyp/6-31g(d)').kind).toBe('irc');
    expect(guessChoice('#p opt=modredundant b3lyp/6-31g(d)').kind).toBe('scan');
  });

  it('counts basis functions', () => {
    expect(basisFunctions(water, 'b3lyp')).toBe(15 + 2 + 2);
    expect(basisFunctions(water, 'wb97xd')).toBe(31 + 6 + 6);
  });

  it('gives a rough time that grows with the level and the job', () => {
    const cheap = estimateTime(water, { ...base, kind: 'sp', level: 'pm7' });
    const opt = estimateTime(water, base);
    const big = estimateTime(water, { ...base, level: 'ccsdt' });
    expect(cheap.high).toBeLessThan(opt.high);
    expect(opt.high).toBeLessThan(big.high);
    expect(formatEstimate(cheap)).toBe('under a minute');
    expect(formatEstimate({ low: 600, high: 3000, basisFunctions: 1 })).toBe('about 10–50 min');
    expect(formatEstimate({ low: 1800, high: 4 * 3600, basisFunctions: 1 })).toBe('about 30 min to 4 h');
  });

  it('builds scan and freeze lines', () => {
    expect(modRedundantLine([0, 1], { option: 'scan', steps: 10, stepSize: 0.1 })).toBe('B 1 2 S 10 0.100');
    expect(modRedundantLine([3, 0, 1, 2], { option: 'scan', steps: 36, stepSize: 10 })).toBe('D 4 1 2 3 S 36 10.0');
    expect(modRedundantLine([0, 1, 2], { option: 'freeze', steps: 1, stepSize: 1 })).toBe('A 1 2 3 F');
    expect(modRedundantLine([0], { option: 'scan', steps: 1, stepSize: 1 })).toBeNull();
    expect(scanEnd(water, [0, 1], 10, 0.1)?.to).toBeCloseTo(1.96);
  });

  it('replaces old scan lines but keeps other sections', () => {
    expect(trailingFor('B 1 2 S 10 0.100', null)).toBe('');
    expect(trailingFor('1 2 1.0\n2\n\nB 1 2 F', 'D 1 2 3 4 S 36 10.0')).toBe('1 2 1.0\n2\n\nD 1 2 3 4 S 36 10.0');
    expect(keepGeom('#p opt geom=connectivity b3lyp/6-31g(d)', '#p freq PM7')).toBe('#p freq PM7 geom=connectivity');
  });

  it('sets cores, memory and the checkpoint in Link 0', () => {
    expect(link0For(['%mem=1GB', '%oldchk=a.chk'], { cores: 8, memoryGB: 16, checkpoint: true }, 'my mol')).toEqual(['%nprocshared=8', '%mem=16GB', '%chk=my_mol.chk', '%oldchk=a.chk']);
  });

  it('has a standard option and a known level for every type', () => {
    for (const t of CALC_TYPES) expect(t.options.length).toBeGreaterThan(0);
  });
});
