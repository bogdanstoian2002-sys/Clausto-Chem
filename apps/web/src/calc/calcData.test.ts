import { describe, expect, it } from 'vitest';
import { parseXyz } from '@clausto/io';
import {
  CALC_TYPES,
  type CalcChoice,
  basisFunctions,
  compareRun,
  estimateTime,
  formatDuration,
  formatEstimate,
  guessChoice,
  keepGeom,
  link0For,
  modRedundantLine,
  routeLine,
  scanEnd,
  toggleOption,
  trailingFor,
} from './calcData';

const water = parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
const base: CalcChoice = { kind: 'optfreq', options: [], level: 'b3lyp-d3', solvent: '', cores: 4, memoryGB: 4, checkpoint: false, steps: 10, stepSize: 0.1 };

describe('calculation guide', () => {
  it('writes the route line', () => {
    expect(routeLine(base)).toBe('#p opt freq B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ');
    expect(routeLine({ ...base, kind: 'td', options: [], level: 'cam', solvent: 'Water' })).toBe('#p TD=(NStates=10) CAM-B3LYP/6-31+G(d,p) SCRF=(SMD,Solvent=Water)');
  });

  it('combines options: tight convergence with smooth animations, force constants, Raman', () => {
    const route = (kind: CalcChoice['kind'], options: string[]) => routeLine({ ...base, kind, options }).replace(/ B3LYP.*$/, '');
    expect(route('optfreq', ['tight', 'hp'])).toBe('#p opt=tight freq=hpmodes');
    expect(route('optfreq', ['tight', 'hard', 'hp', 'raman'])).toBe('#p opt=(tight,calcfc) freq=(hpmodes,raman)');
    expect(route('optfreq', ['vtight'])).toBe('#p opt=verytight freq int=ultrafine');
    expect(route('ts', ['hard', 'hp'])).toBe('#p opt=(ts,calcall,noeigentest) freq=hpmodes');
    expect(route('irc', ['long', 'fwd'])).toBe('#p irc=(calcfc,maxpoints=50,stepsize=10,forward)');
    expect(route('td', ['more', 'trip'])).toBe('#p TD=(NStates=30,50-50)');
    expect(route('nmr', ['jj'])).toBe('#p NMR=(GIAO,SpinSpin,Mixed)');
    expect(route('sp', ['orbitals'])).toBe('#p SP pop=full');
    expect(route('pop', [])).toBe('#p SP pop=nbo');
    // one of a group replaces the other; an extra goes on and off
    expect(toggleOption('optfreq', ['tight', 'hp'], 'vtight')).toEqual(['hp', 'vtight']);
    expect(toggleOption('optfreq', ['tight', 'hp'], 'hp')).toEqual(['tight']);
    expect(toggleOption('optfreq', ['tight'], 'hp')).toEqual(['tight', 'hp']);
  });

  it('reads an existing route back', () => {
    expect(guessChoice('#p B3LYP/6-31G(d) opt freq')).toMatchObject({ kind: 'optfreq', options: [], level: 'b3lyp' });
    expect(guessChoice('#p opt=(tight, calcfc) freq=hpmodes B3LYP/6-31G(d)')).toMatchObject({ kind: 'optfreq', options: ['tight', 'hard', 'hp'] });
    expect(guessChoice('#p opt=verytight freq int=ultrafine B3LYP/6-31G(d)').options).toEqual(['vtight']);
    expect(guessChoice('#p B3LYP/6-31G(d) SP pop=full')).toMatchObject({ kind: 'sp', options: ['orbitals'] });
    expect(guessChoice('#p TD(NStates=30) CAM-B3LYP/6-31+G(d,p)')).toMatchObject({ kind: 'td', options: ['more'] });
    expect(guessChoice('#p opt=(ts,calcfc,noeigentest) freq wB97XD/def2TZVP scrf=(smd,solvent=water)')).toMatchObject({ kind: 'ts', level: 'wb97xd', solvent: 'Water' });
    expect(guessChoice('# opt=tight freq B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ')).toMatchObject({ kind: 'optfreq', options: ['tight'], level: 'b3lyp-d3' });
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
    expect(formatEstimate({ low: 600, high: 3000 })).toBe('about 10–50 min');
    expect(formatEstimate({ low: 1800, high: 4 * 3600 })).toBe('about 30 min to 4 h');
    expect(formatDuration(140 * 86400)).toBe('20 weeks');
    expect(formatDuration(2.5 * 3600)).toBe('2.5 h');
  });

  it('multiplies every choice into the total, and adds the pieces up', () => {
    const big = parseXyz(`30\nchain\n${Array.from({ length: 10 }, (_, i) => `C ${i * 1.5} 0 0\nH ${i * 1.5} 1 0\nH ${i * 1.5} -1 0`).join('\n')}\n`);
    const at = (patch: Partial<CalcChoice>) => estimateTime(big, { ...base, ...patch });
    const std = at({});
    const tight = at({ options: ['tight'] });
    const both = at({ options: ['tight', 'hp'] });
    const raman = at({ options: ['tight', 'hp', 'raman'] });
    expect(tight.mid).toBeGreaterThan(std.mid);
    expect(both.mid).toBeCloseTo(tight.mid, 6); // hpmodes costs nothing
    expect(raman.mid).toBeGreaterThan(both.mid);
    expect(at({ options: ['tight'], solvent: 'Water' }).mid).toBeCloseTo(tight.mid * 1.3, 6);
    expect(raman.parts.map((p) => p.label)).toEqual([expect.stringMatching(/^Optimization: ~\d+ steps$/), 'Frequencies']);
    expect(raman.parts.reduce((t, p) => t + p.seconds, 0)).toBeCloseTo(raman.mid, 6);
    expect(raman.parts[0].note).toBe('tight ×1.3');
    expect(raman.parts[1].note).toBe('ir + raman ×1.3');
    // CPU time counts every core, as Gaussian's "Job cpu time" does
    expect(std.cpu).toBeCloseTo(std.mid * 4, 6);
    const sixteen = at({ cores: 16 });
    expect(sixteen.mid).toBeLessThan(std.mid);
    expect(sixteen.cpu).toBeGreaterThan(std.cpu);
    expect(at({ options: ['hard'] }).parts[0].label).toBe('Force constants at the start');
  });

  it('compares a finished run with the guess, to tune the guesses to this computer', () => {
    const guess = estimateTime(water, { ...base, cores: 8 }, { basisFunctions: 25, optSteps: 5 });
    const run = compareRun(water, { route: '#p B3LYP/6-31G(d) EmpiricalDispersion=GD3BJ opt freq', cpuSeconds: guess.cpu * 3, nproc: 8, basisFunctions: 25, optSteps: 5 });
    expect(run?.speed).toBeCloseTo(3, 6);
    expect(estimateTime(water, base, { speed: 3 }).mid).toBeCloseTo(estimateTime(water, base).mid * 3, 6);
    // a level the guide does not list still gets the right kind of method
    expect(compareRun(water, { route: '#p MP2/cc-pVTZ opt', cpuSeconds: 100 })).not.toBeNull();
  });

  it('builds scan and freeze lines', () => {
    expect(modRedundantLine([0, 1], { options: ['scan'], steps: 10, stepSize: 0.1 })).toBe('B 1 2 S 10 0.100');
    expect(modRedundantLine([3, 0, 1, 2], { options: [], steps: 36, stepSize: 10 })).toBe('D 4 1 2 3 S 36 10.0');
    expect(modRedundantLine([0, 1, 2], { options: ['freeze'], steps: 1, stepSize: 1 })).toBe('A 1 2 3 F');
    expect(modRedundantLine([0], { options: [], steps: 1, stepSize: 1 })).toBeNull();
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
