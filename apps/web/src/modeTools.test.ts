import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGaussianLog } from '@clausto/io';
import { ircInput, isTsSearch, pushAlongMode, pushedInput, retargetRoute } from './modeTools';

const ts = parseGaussianLog(readFileSync(join(__dirname, 'sample-files', 'proline-aminoxylation-ts.log'), 'utf8'));

describe('new inputs from a vibration', () => {
  it('keeps the model chemistry and swaps the job keywords', () => {
    const route = '# opt=(calcfc,ts,recalc=2,noeigentest,maxcycles=200,maxstep=10) freq=noraman scrf=(solvent=Chloroform,smd) def2tzvpp empiricaldispersion=gd3 m062x';
    expect(retargetRoute(route, 'opt freq')).toBe('#p opt freq scrf=(solvent=Chloroform,smd) def2tzvpp empiricaldispersion=gd3 m062x');
    expect(retargetRoute('#P B3LYP/6-31G(d) Opt Freq=HPModes Geom=AllCheck Guess=Read', 'irc=(calcfc)')).toBe('#p irc=(calcfc) B3LYP/6-31G(d)');
    // a method written straight after the # stays whole
    expect(retargetRoute('#b3lyp/6-31g(d) opt freq=noraman', 'opt freq')).toBe('#p opt freq b3lyp/6-31g(d)');
    expect(retargetRoute('#p opt = ( ts , calcfc ) B3LYP/6-31G(d)', 'sp')).toBe('#p sp B3LYP/6-31G(d)');
  });

  it('tells a transition state search from a minimum search', () => {
    expect(isTsSearch(ts.routes[0])).toBe(true);
    expect(isTsSearch('#p opt=qst2 b3lyp/6-31g(d)')).toBe(true);
    expect(isTsSearch('#p opt=(tight,calcfc) freq b3lyp/6-31g(d)')).toBe(false);
    expect(isTsSearch('#p opt freq b3lyp/6-31g(d) scrf=(solvent=tetrahydrofuran)')).toBe(false);
  });

  it('pushes the geometry so the atom that moves most moves the chosen distance', () => {
    const mol = { atoms: [{ element: 'H', position: [0, 0, 0] as [number, number, number] }, { element: 'H', position: [0.74, 0, 0] as [number, number, number] }], bonds: [], groups: [], job: { link0: [], route: '', title: 't', charge: 0, multiplicity: 1, trailing: '' } };
    const out = pushAlongMode(mol, [[-0.7, 0, 0], [0.35, 0, 0]], 0.2, 1);
    expect(out.atoms[0].position[0]).toBeCloseTo(-0.2);
    expect(out.atoms[1].position[0]).toBeCloseTo(0.84);
    expect(pushAlongMode(mol, [[-0.7, 0, 0], [0.35, 0, 0]], 0.2, -1).atoms[0].position[0]).toBeCloseTo(0.2);
    expect(() => pushAlongMode(mol, [[1, 0, 0]], 0.2, 1)).toThrow();
  });

  it('makes an optimization pushed off the transition state, and an IRC from it', () => {
    const imaginary = ts.modes.findIndex((m) => m.frequency < 0);
    const fwd = pushedInput(ts, 'proline-aminoxylation-ts.log', imaginary, 0.15, 1);
    expect(fwd.fileName).toBe('proline-aminoxylation-ts-mode1-forward.gjf');
    expect(fwd.mol.job.route).toBe('#p opt freq scrf=(solvent=Chloroform,smd) def2tzvpp empiricaldispersion=gd3 m062x');
    expect(fwd.mol.job.title).toBe('proline-aminoxylation-ts, pushed 0.15 A forward along mode 1 (426i cm-1)');
    expect(fwd.mol.job.link0).toEqual(['%nprocshared=24', '%mem=4GB', '%chk=proline-aminoxylation-ts-mode1-forward.chk']);
    expect(fwd.mol.atoms).toHaveLength(37);
    // the proton between the carboxylic acid O18 and N21 moves most: 0.15 Å, one way or the other
    const last = ts.frames.at(-1)!.atoms;
    const back = pushedInput(ts, 'proline-aminoxylation-ts.log', imaginary, 0.15, -1);
    const moved = (m: typeof fwd.mol, i: number) => Math.hypot(...m.atoms[i].position.map((v, k) => v - last[i].position[k]));
    expect(moved(fwd.mol, 18)).toBeCloseTo(0.15);
    expect(moved(back.mol, 18)).toBeCloseTo(0.15);
    expect(fwd.mol.atoms[18].position[0] - last[18].position[0]).toBeCloseTo(-(back.mol.atoms[18].position[0] - last[18].position[0]));

    const irc = ircInput(ts, 'proline-aminoxylation-ts.log');
    expect(irc.fileName).toBe('proline-aminoxylation-ts-irc.gjf');
    expect(irc.mol.job.route).toBe('#p irc=(calcfc,maxpoints=20,stepsize=10) scrf=(solvent=Chloroform,smd) def2tzvpp empiricaldispersion=gd3 m062x');
    expect(irc.mol.atoms.map((a) => a.position)).toEqual(last.map((a) => a.position));
  });
});
