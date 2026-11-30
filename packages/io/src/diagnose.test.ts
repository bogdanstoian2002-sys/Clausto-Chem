import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyRouteFix, diagnose, expectedS2, routeKeyword, withOptions } from './diagnose';
import { parseGaussianLog, type GaussianLog } from './gaussian-log';

/**
 * A minimal output with the lines that matter. The real error messages are quoted verbatim from Gaussian, because the
 * whole point of the diagnosis is to recognise them as they are printed.
 */
function fake(route: string, body: string, extra: Partial<GaussianLog> = {}): GaussianLog {
  const text = [
    ' Entering Gaussian System, Link 0=g16',
    ' ------------------',
    ` ${route}`,
    ' ------------------',
    ' Charge =  0 Multiplicity = 1',
    body,
  ].join('\n');
  return { ...parseGaussianLog(text), ...extra };
}

const ids = (log: GaussianLog) => diagnose(log).map((d) => d.id);

describe('route editing', () => {
  it('finds a keyword and keeps its options', () => {
    expect(routeKeyword('#p opt=(ts,calcfc) freq b3lyp/6-31g(d)', 'opt')).toBe('opt=(ts,calcfc)');
    expect(routeKeyword('#p opt freq', 'freq')).toBe('freq');
    expect(routeKeyword('#p opt freq', 'scf')).toBeUndefined();
  });

  it('adds options to a keyword without losing the ones there', () => {
    expect(withOptions('opt', ['maxcycles=200'])).toBe('opt=(maxcycles=200)');
    expect(withOptions('opt=ts', ['calcfc'])).toBe('opt=(ts,calcfc)');
    expect(withOptions('opt=(ts,calcfc)', ['noeigentest'])).toBe('opt=(ts,calcfc,noeigentest)');
    // already there: not added twice, and the existing value wins
    expect(withOptions('opt=(maxcycles=300)', ['maxcycles=200'])).toBe('opt=(maxcycles=300)');
  });

  it('applies a fix to a route, keeping the method and the rest', () => {
    const route = '#p opt=(ts,calcfc) freq b3lyp/6-31g(d) scrf=(smd,solvent=water)';
    expect(applyRouteFix(route, { add: ['scf=xqc'] })).toBe('#p opt=(ts,calcfc) freq b3lyp/6-31g(d) scrf=(smd,solvent=water) scf=xqc');
    expect(applyRouteFix(route, { replace: [{ from: 'opt', to: 'opt=(ts,calcfc,maxcycles=200)' }] })).toBe(
      '#p opt=(ts,calcfc,maxcycles=200) freq b3lyp/6-31g(d) scrf=(smd,solvent=water)',
    );
    expect(applyRouteFix('#p sp b3lyp/6-31g(d) guess=read geom=check', { remove: ['guess', 'geom'] })).toBe('#p sp b3lyp/6-31g(d)');
    // a keyword that is not there is added rather than lost
    expect(applyRouteFix('#n sp hf/sto-3g', { replace: [{ from: 'opt', to: 'opt=cartesian' }] })).toBe('#n sp hf/sto-3g opt=cartesian');
  });

  it('keeps the hash as written', () => {
    expect(applyRouteFix('# opt b3lyp/6-31g(d)', { add: ['int=ultrafine'] })).toBe('# opt b3lyp/6-31g(d) int=ultrafine');
    expect(applyRouteFix('#T opt b3lyp/6-31g(d)', { add: ['int=ultrafine'] })).toBe('#T opt b3lyp/6-31g(d) int=ultrafine');
  });
});

describe('a run that stopped', () => {
  it('reads an SCF convergence failure and offers scf=xqc', () => {
    const log = fake('#p opt b3lyp/6-31g(d)', [' >>>>>>>>>> Convergence criterion not met.', ' SCF Done:  E(RB3LYP) =  -76.4 A.U.', ' Convergence failure -- run terminated.', ' Error termination via Lnk1e in /opt/g16/l502.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('scf-failure');
    expect(d[0].severity).toBe('error');
    expect(d[0].route?.add).toEqual(['scf=xqc']);
    expect(d[0].title).toMatch(/SCF/);
  });

  it('reads an optimization that ran out of steps and raises maxcycles', () => {
    const log = fake('#p opt=(calcfc) b3lyp/6-31g(d)', [' Optimization stopped.', '    -- Number of steps exceeded,  NStep=  62', ' Error termination request processed by link 9999.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('opt-steps');
    expect(d[0].route?.replace?.[0]).toEqual({ from: 'opt', to: 'opt=(calcfc,maxcycles=200)' });
    expect(d[0].restart).toBe(true);
  });

  it('reads a transition-state search that lost its downhill direction', () => {
    const log = fake('#p opt=ts freq b3lyp/6-31g(d)', [' Optimization stopped.', '    -- Wrong number of Negative eigenvalues: Desired=   1 Actual=   2', ' Error termination request processed by link 9999.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('eigenvalues');
    expect(d[0].title).toContain('wanted 1, found 2');
    expect(d[0].route?.replace?.[0].to).toBe('opt=(ts,calcfc,noeigentest)');
  });

  it('reads FormBX and a linear angle, and sends both to Cartesian coordinates', () => {
    const bx = fake('#p opt b3lyp/6-31g(d)', [' FormBX had a problem.', ' Error termination via Lnk1e in /opt/g16/l103.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(diagnose(bx)[0].id).toBe('coordinates');
    expect(diagnose(bx)[0].route?.replace?.[0].to).toBe('opt=(cartesian)');
    const linear = fake('#p opt b3lyp/6-31g(d)', [' Linear angle in Tors.', ' Error termination via Lnk1e in /opt/g16/l103.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(ids(linear)).toContain('linear-angle');
  });

  it('reads an impossible charge and multiplicity and says which numbers', () => {
    const log = fake('#p opt b3lyp/6-31g(d)', [' The combination of multiplicity 2 and 20 electrons is impossible.', ' Error termination via Lnk1e in /opt/g16/l301.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('multiplicity');
    expect(d[0].what).toContain('20 electrons cannot give multiplicity 2');
  });

  it('reads a basis set that does not reach the element', () => {
    const log = fake('#p opt b3lyp/6-31g(d)', [' Atomic number out of range for 6-31G basis set.', ' Error termination via Lnk1e in /opt/g16/l301.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(diagnose(log)[0].id).toBe('basis');
    expect(diagnose(log)[0].fix).toMatch(/def2/);
  });

  it('reads out of memory and out of disk apart', () => {
    const mem = fake('#p freq b3lyp/6-31g(d)', [' galloc:  could not allocate memory.', ' Error termination via Lnk1e in /opt/g16/l1002.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(diagnose(mem)[0].id).toBe('memory');
    expect(diagnose(mem)[0].mem).toBe(true);
    const disk = fake('#p sp mp2/cc-pvtz', [' Erroneous write. Write 8192 instead of 12288.', ' Error termination via Lnk1e in /opt/g16/l801.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(diagnose(disk)[0].id).toBe('disk');
  });

  it('reads a checkpoint that does not match and takes guess=read out', () => {
    const log = fake('#p sp b3lyp/6-31g(d) guess=read geom=check', [' NtrErr Called from FileIO.', ' Error termination in NtrErr:', ' Error termination via Lnk1e in /opt/g16/l1.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('checkpoint');
    expect(applyRouteFix(log.routes[0], d[0].route!)).toBe('#p sp b3lyp/6-31g(d)');
  });

  it('names the link when the message is one it does not know', () => {
    const log = fake('#p opt b3lyp/6-31g(d)', [' Something nobody has written a rule for.', ' Error termination via Lnk1e in /opt/g16/l502.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    const d = diagnose(log);
    expect(d[0].id).toBe('unknown-error');
    expect(d[0].title).toContain('the SCF');
    expect(d[0].what).toContain('Something nobody has written a rule for');
  });

  it('says nothing about a clean run', () => {
    const log = parseGaussianLog(readFileSync(join(__dirname, '..', 'fixtures', 'water-opt-freq.log'), 'utf8'));
    expect(log.terminations.every(Boolean)).toBe(true);
    expect(ids(log).filter((i) => i !== 'no-frequencies')).toEqual([]);
  });
});

describe('a run that finished but is wrong', () => {
  const freqBody = (freqs: number[]) =>
    [
      ' Normal termination of Gaussian 16 at Mon Nov 30 10:00:00 2026.',
      ' Harmonic frequencies (cm**-1), IR intensities (KM/Mole)',
      ' Frequencies --' + freqs.map((f) => f.toFixed(4).padStart(12)).join(''),
    ].join('\n');

  it('catches a minimization that ended on a saddle point, and offers the mode to follow', () => {
    const log = fake('#p opt freq b3lyp/6-31g(d)', freqBody([-412.3, 820.1, 1600.4]));
    const d = diagnose(log);
    expect(d[0].id).toBe('not-a-minimum');
    expect(d[0].severity).toBe('error');
    expect(d[0].title).toContain('412i');
    expect(d[0].title).not.toContain('-412');
    expect(log.modes[d[0].followMode!].frequency).toBe(-412.3);
  });

  it('treats a tiny imaginary frequency as a grid problem, not a geometry one', () => {
    const log = fake('#p opt freq b3lyp/6-31g(d)', freqBody([-18.2, 820.1, 1600.4]));
    const d = diagnose(log);
    expect(d[0].id).toBe('not-a-minimum');
    expect(d[0].severity).toBe('warning');
    expect(d[0].what).toMatch(/grid/);
    expect(applyRouteFix(log.routes[0], d[0].route!)).toContain('int=ultrafine');
    expect(applyRouteFix(log.routes[0], d[0].route!)).toContain('opt=(tight)');
  });

  it('catches a transition state with no imaginary frequency', () => {
    const log = fake('#p opt=(ts,calcfc,noeigentest) freq b3lyp/6-31g(d)', freqBody([120.5, 820.1, 1600.4]));
    const d = diagnose(log);
    expect(d[0].id).toBe('not-a-ts');
    expect(d[0].fix).toMatch(/scan/);
  });

  it('catches a transition state with two imaginary frequencies and points at the second', () => {
    const log = fake('#p opt=ts freq b3lyp/6-31g(d)', freqBody([-1420.0, -31.5, 1600.4]));
    const d = diagnose(log);
    expect(d[0].id).toBe('ts-two-modes');
    expect(d[0].severity).toBe('warning');
    // the one to clear is the small one, not the reaction mode
    expect(log.modes[d[0].followMode!].frequency).toBe(-31.5);
  });

  it('is happy with a transition state that has exactly one', () => {
    const log = fake('#p opt=ts freq b3lyp/6-31g(d)', freqBody([-1420.0, 820.1, 1600.4]));
    expect(ids(log)).toEqual([]);
  });

  it('catches spin contamination only when it is real', () => {
    const body = (s2: number) => [` <Sx>= 0.0000 <Sy>= 0.0000 <Sz>= 0.5000 <S**2>= ${s2.toFixed(4)} S= 0.5000`, ' Normal termination of Gaussian 16 at Mon Nov 30 10:00:00 2026.'].join('\n');
    const doublet = (s2: number) => ({ ...fake('#p opt ub3lyp/6-31g(d)', body(s2)), multiplicity: 2 });
    expect(expectedS2(2)).toBeCloseTo(0.75);
    expect(ids(doublet(0.7589))).not.toContain('spin-contamination');
    const bad = diagnose(doublet(1.42)).find((d) => d.id === 'spin-contamination')!;
    expect(bad.severity).toBe('error');
    expect(bad.title).toContain('1.420');
    const mild = diagnose(doublet(0.91)).find((d) => d.id === 'spin-contamination')!;
    expect(mild.severity).toBe('warning');
    // a closed-shell job is restricted: Gaussian prints no ⟨S²⟩, and a stray one is not a contamination
    expect(ids(fake('#p opt b3lyp/6-31g(d)', body(0.0)))).not.toContain('spin-contamination');
  });

  it('notes an optimization with no frequency job, and only then', () => {
    expect(ids(fake('#p opt b3lyp/6-31g(d)', ' Normal termination of Gaussian 16 at Mon Nov 30 10:00:00 2026.'))).toEqual(['no-frequencies']);
    expect(ids(fake('#p opt freq b3lyp/6-31g(d)', freqBody([820.1, 1600.4])))).toEqual([]);
    // a single point was never meant to be a minimum
    expect(ids(fake('#p sp b3lyp/6-31g(d)', ' Normal termination of Gaussian 16 at Mon Nov 30 10:00:00 2026.'))).toEqual([]);
  });

  it('warns when the optimization stopped on small forces alone', () => {
    const log = fake('#p opt freq b3lyp/6-31g(d)', [' >>>>>>>>>> Convergence criterion not met.', ' Optimization completed on the basis of negligible forces.', freqBody([820.1, 1600.4])].join('\n'));
    expect(ids(log)).toContain('loose-convergence');
  });
});

describe('the clues the parser keeps', () => {
  it('keeps each kind of line once, however many times it is printed', () => {
    const repeated = Array.from({ length: 500 }, (_, i) => ` >>>>>>>>>> Convergence criterion not met. Step ${i}`);
    const log = fake('#p opt b3lyp/6-31g(d)', [...repeated, ' Convergence failure -- run terminated.', ' Error termination via Lnk1e in /opt/g16/l502.exe at Mon Nov 30 10:00:00 2026.'].join('\n'));
    expect(log.clues.length).toBeLessThan(10);
    expect(log.clues.some((c) => /Convergence failure/.test(c))).toBe(true);
    expect(log.clues.some((c) => /Error termination/.test(c))).toBe(true);
  });

  it('keeps nothing from a clean file', () => {
    const log = parseGaussianLog(readFileSync(join(__dirname, '..', 'fixtures', 'water-opt-freq.log'), 'utf8'));
    expect(log.clues.filter((c) => /Error|failure/i.test(c))).toEqual([]);
  });
});
