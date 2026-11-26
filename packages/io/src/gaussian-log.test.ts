import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGaussianLog, frontierOrbitals, finalEnergy, bestEnergy, correlatedEnergy, moleculeFromLog, HARTREE_TO_EV } from './gaussian-log';

const text = readFileSync(join(__dirname, '..', 'fixtures', 'water-opt-freq.log'), 'utf8');
const log = parseGaussianLog(text);

describe('Gaussian log parser', () => {
  it('reads routes, title, charge and multiplicity', () => {
    expect(log.routes[0]).toBe('#p B3LYP/6-31G(d) opt freq');
    expect(log.routes).toHaveLength(2);
    expect(log.title).toBe('water');
    expect([log.charge, log.multiplicity]).toEqual([0, 1]);
  });
  it('collects one frame per optimisation step (standard orientation wins over input)', () => {
    // 3 optimisation steps + the frequency job's reprint
    expect(log.frames).toHaveLength(4);
    expect(log.frames[0].atoms[0].position[2]).toBeCloseTo(0.124444);
    expect(log.frames.map((f) => f.energy)).toEqual([-76.4071234567, -76.4088765432, -76.4089533888, -76.4089533889]);
    expect(log.frames[2].optimized).toBe(true);
    expect(log.frames[0].convergence?.maxForce).toEqual({ value: 0.019802, threshold: 0.00045, converged: false });
    expect(log.frames[2].convergence?.rmsDisplacement?.converged).toBe(true);
    expect(log.frames.map((f) => f.job)).toEqual([1, 1, 1, 2]);
    expect(finalEnergy(log)).toBeCloseTo(-76.4089533889, 10);
  });
  it('reads frequencies with symmetry, intensities and displacements', () => {
    expect(log.modes.map((m) => m.frequency)).toEqual([1713.1046, 3727.4027, 3849.1257]);
    expect(log.modes.map((m) => m.symmetry)).toEqual(['A1', 'A1', 'B2']);
    expect(log.modes[0].irIntensity).toBeCloseTo(75.3217);
    expect(log.modes[2].displacements[1]).toEqual([0, -0.56, 0.43]);
  });
  it('reads orbitals from the last population analysis, dipole and thermochemistry', () => {
    const f = frontierOrbitals(log);
    expect(f.homo).toBe(-0.29169);
    expect(f.lumo).toBe(0.0647);
    expect(f.gapEv).toBeCloseTo((0.0647 + 0.29169) * HARTREE_TO_EV, 6);
    expect(log.orbitals.alphaVirtual).toHaveLength(3);
    expect(log.dipole?.total).toBe(2.0975);
    expect(log.thermo.zeroPointCorrection).toBe(0.021233);
    expect(log.thermo.electronicPlusGibbs).toBe(-76.405357);
    expect(log.terminations).toEqual([true, true]);
  });
  it('turns a frame into an editable molecule', () => {
    const m = moleculeFromLog(log, 2);
    expect(m.atoms.map((a) => a.element)).toEqual(['O', 'H', 'H']);
    expect(m.bonds).toHaveLength(2);
    expect(m.job.title).toBe('water');
  });
  it('reports error terminations', () => {
    const bad = parseGaussianLog(' Charge =  1 Multiplicity = 2\n Convergence failure -- run terminated.\n Error termination via Lnk1e in /g16/l502.exe\n');
    expect(bad.terminations).toEqual([false]);
    expect(bad.errors[0]).toMatch(/Convergence failure/);
    expect(bad.charge).toBe(1);
    expect(() => moleculeFromLog(bad)).toThrow(/No geometry/);
  });

  it('does not count the geometry reprinted after "Optimization completed" as a step', () => {
    const block = (kind: string, z: number) =>
      `                         ${kind} orientation:\n ---\n Center     Atomic      Atomic             Coordinates (Angstroms)\n Number     Number       Type             X           Y           Z\n ---\n      1          8           0        0.000000    0.000000    ${z.toFixed(6)}\n      2          1           0        0.000000    0.800000   -0.497778\n ---\n`;
    const text = [
      block('Input', 0.2) + block('Standard', 0.1),
      ' SCF Done:  E(RB3LYP) =  -76.1     A.U. after    8 cycles\n',
      block('Input', 0.15) + block('Standard', 0.12),
      ' SCF Done:  E(RB3LYP) =  -76.2     A.U. after    8 cycles\n',
      ' Optimization completed.\n',
      // reprint: input orientation differs (not reoriented yet), standard equals the last step
      block('Input', 0.16) + block('Standard', 0.12),
      ' Normal termination of Gaussian 16\n',
    ].join('');
    const log = parseGaussianLog(text);
    expect(log.frames.map((f) => f.energy)).toEqual([-76.1, -76.2]);
    expect(log.frames[1].optimized).toBe(true);
    // the same reprint with identical input orientation
    const log2 = parseGaussianLog(text.replace(/0\.160000/, '0.120000'));
    expect(log2.frames).toHaveLength(2);
  });

  it('reads post-HF energies and keeps the SCF energy apart', () => {
    const geom =
      '                         Standard orientation:\n ---\n Center     Atomic      Atomic             Coordinates (Angstroms)\n Number     Number       Type             X           Y           Z\n ---\n      1          8           0        0.000000    0.000000    0.110000\n ---\n';
    const text = [
      ' ----------\n #P CCSD(T)/STO-3G\n ----------\n',
      geom,
      ' SCF Done:  E(RHF) =  -74.9643287914     A.U. after    7 cycles\n',
      ' E2 =    -0.3795333610D-01 EUMP2 =    -0.75002282127453D+02\n',
      ' E3=       -0.10518803D-01        EUMP3=      -0.75012800931D+02\n',
      ' MP4(SDQ)= -0.41D-02 UMP4(SDQ)= -0.75016900000D+02\n',
      ' Wavefunction amplitudes converged. E(Corr)=     -75.017683639    \n',
      ' CCSD(T)= -0.75018012345D+02\n',
    ].join('');
    const log = parseGaussianLog(text);
    expect(log.frames[0].method).toBe('RHF');
    expect(finalEnergy(log)).toBe(-74.9643287914);
    expect(log.frames[0].correlated).toEqual({ method: 'CCSD(T)', energy: -75.018012345 });
    expect(bestEnergy(log)).toEqual({ method: 'CCSD(T)', energy: -75.018012345 });
    expect(correlatedEnergy(' E2 =    -0.3795333610D-01 EUMP2 =    -0.75002282127453D+02')).toEqual({ method: 'MP2', energy: -75.002282127453 });
    expect(correlatedEnergy(' Wavefunction amplitudes converged. E(Corr)=     -75.0', '#p QCISD/6-31G')?.method).toBe('QCISD');
    expect(correlatedEnergy(' MP4(SDTQ)= -0.1D-01 UMP4(SDTQ)= -0.75D+02')).toEqual({ method: 'MP4(SDTQ)', energy: -75 });
    // without a post-HF energy the best one is the SCF energy with its method
    expect(bestEnergy(parseGaussianLog(geom + ' SCF Done:  E(RB3LYP) =  -76.4     A.U. after    8 cycles\n'))).toEqual({ method: 'RB3LYP', energy: -76.4 });
    expect(bestEnergy(parseGaussianLog(''))).toBeUndefined();
  });

  it('reads orbitals from the MP2 "Orbital energies and kinetic energies" table', () => {
    const text = [
      ' Orbital energies and kinetic energies (alpha):\n',
      '                                 1                 2\n',
      '   1         (A1)--O         -20.243755         28.659911\n',
      '   5         (B1)--O          -0.388215          2.528731\n',
      '   6         (A1)--V           0.570748          2.700187\n',
      '   7         (B2)--V           0.708592          2.745955\n',
      ' Total kinetic energy from orbitals= 7.451686029031D+01\n',
    ].join('');
    const f = frontierOrbitals(parseGaussianLog(text));
    expect([f.homo, f.lumo]).toEqual([-0.388215, 0.570748]);
    // eigenvalue lines, when printed, win over the table
    const both = parseGaussianLog(' Alpha  occ. eigenvalues --  -0.30000\n Alpha virt. eigenvalues --    0.10000\n' + text);
    expect(frontierOrbitals(both).homo).toBe(-0.3);
  });
});

/** A small hand-made IRC output in the Gaussian 16 layout: TS, two reverse and two forward points. */
function fakeIrc(): string {
  const orient = (x: number) => [
    '                          Input orientation:',
    ' ---------------------------------------------------------------------',
    ' Center     Atomic      Atomic             Coordinates (Angstroms)',
    ' Number     Number       Type             X           Y           Z',
    ' ---------------------------------------------------------------------',
    `      1          1           0        0.000000    0.000000    0.000000`,
    `      2          1           0        ${x.toFixed(6)}    0.000000    0.000000`,
    ' ---------------------------------------------------------------------',
  ];
  const scf = (e: number) => ` SCF Done:  E(RHF) =  ${e.toFixed(9)}     A.U. after    5 cycles`;
  const point = (n: number, path: number, x: number, rc: number) => [
    ` Point Number:   ${n}          Path Number:   ${path}`,
    '                    CURRENT STRUCTURE',
    '                Cartesian Coordinates (Ang):',
    ' ---------------------------------------------------------------------',
    ' Center     Atomic                     Coordinates (Angstroms)',
    ' Number     Number                        X           Y           Z',
    ' ---------------------------------------------------------------------',
    '      1          1                    0.000000    0.000000    0.000000',
    `      2          1                    ${x.toFixed(6)}    0.000000    0.000000`,
    ' ---------------------------------------------------------------------',
    `   CHANGE IN THE REACTION COORDINATE =    0.10000`,
    `   NET REACTION COORDINATE UP TO THIS POINT =    ${rc.toFixed(5)}`,
  ];
  return [
    ' ----------------------------',
    ' #p IRC=(calcfc,maxpoints=2) hf/sto-3g',
    ' ----------------------------',
    ' Charge =  0 Multiplicity = 1',
    ...orient(1.0),
    scf(-1.0),
    ' Point Number:   0          Path Number:   1',
    ...orient(0.9),
    scf(-1.01),
    ...point(1, 1, 0.9, 0.1),
    ...orient(0.8),
    scf(-1.03),
    ...point(2, 1, 0.8, 0.2),
    ...orient(1.1),
    scf(-1.02),
    ...point(1, 2, 1.1, 0.1),
    ...orient(1.2),
    ...point(2, 2, 1.2, 0.2),
    '    Summary of reaction path following',
    ' --------------------------------------------------------------------------',
    '                        Energy    RxCoord',
    '   1                   -0.05000  -0.20000',
    '   2                   -0.02000  -0.10000',
    '   3                    0.00000   0.00000',
    '   4                   -0.01000   0.10000',
    '   5                   -0.03000   0.20000',
    ' --------------------------------------------------------------------------',
    ' Normal termination of Gaussian 16',
  ].join('\n');
}

describe('IRC', () => {
  it('orders the path reverse end → TS → forward end and makes it the frames', () => {
    const log = parseGaussianLog(fakeIrc());
    expect(log.irc?.map((p) => p.coordinate)).toEqual([-0.2, -0.1, 0, 0.1, 0.2]);
    expect(log.frames.map((f) => f.atoms[1].position[0])).toEqual([1.2, 1.1, 1.0, 0.9, 0.8]);
    // SCF energies where printed; the last reverse point has none, so it comes from the summary (TS + relative)
    expect(log.irc?.map((p) => p.energy)).toEqual([-1.05, -1.02, -1.0, -1.01, -1.03]);
    expect(log.frames[2].method).toBe('RHF');
  });
  it('leaves ordinary optimisations alone', () => {
    expect(parseGaussianLog(text).irc).toBeUndefined();
  });
});

describe('freq=HPModes', () => {
  it('takes the 5-decimal displacements over the rounded table', () => {
    const text = [
      '                      1',
      '                     SGG',
      '       Frequencies ---  4401.2345',
      '    Reduced masses ---     1.0078',
      ' Coord Atom Element:',
      '   1     1     1          0.00000',
      '   2     1     1          0.00000',
      '   3     1     1          0.70711',
      '   1     2     1          0.00000',
      '   2     2     1          0.00000',
      '   3     2     1         -0.70711',
      '                      1',
      '                     SGG',
      ' Frequencies --   4401.2345',
      ' Red. masses --      1.0078',
      '  Atom  AN      X      Y      Z',
      '     1   1     0.00   0.00   0.71',
      '     2   1     0.00   0.00  -0.71',
      '',
    ].join('\n');
    const log = parseGaussianLog(text);
    expect(log.modes).toHaveLength(1);
    expect(log.modes[0].displacements).toEqual([[0, 0, 0.70711], [0, 0, -0.70711]]);
    expect(log.modes[0].reducedMass).toBe(1.0078);
  });
});
