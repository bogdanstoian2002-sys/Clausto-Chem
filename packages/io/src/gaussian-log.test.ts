import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGaussianLog, frontierOrbitals, finalEnergy, bestEnergy, correlatedEnergy, moleculeFromLog, HARTREE_TO_EV } from './gaussian-log';

const text = readFileSync(join(__dirname, '..', 'fixtures', 'water-opt-freq.log'), 'utf8');
const log = parseGaussianLog(text);

describe('Gaussian log parser', () => {
  it('reads the run time, cores and basis size when the file has them', () => {
    expect(log.timing).toBeUndefined();
    const timed = parseGaussianLog(
      [' %nprocshared=16', ' Will use up to   16 processors via shared memory.', text, '    96 basis functions,   180 primitive gaussians,   100 cartesian basis functions', ' Job cpu time:       1 days  2 hours  3 minutes  4.5 seconds.', ' Elapsed time:       0 days  1 hours 40 minutes 10.0 seconds.', ' Job cpu time:       0 days  0 hours 10 minutes  0.0 seconds.'].join('\n'),
    );
    expect(timed.timing).toEqual({ cpuSeconds: 86400 + 2 * 3600 + 3 * 60 + 4.5 + 600, wallSeconds: 3600 + 40 * 60 + 10, nproc: 16, basisFunctions: 96 });
    expect(timed.frames).toHaveLength(4);
  });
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

describe('excited states, NMR and charges', () => {
  const text = [
    ' Excitation energies and oscillator strengths:',
    '',
    ' Excited State   1:      Singlet-A      9.9000 eV  125.24 nm  f=0.0000  <S**2>=0.000',
    '       4 ->   6         0.10000',
    ' Excitation energies and oscillator strengths:',
    '',
    ' Excited State   1:      Singlet-B1     7.3825 eV  167.94 nm  f=0.0190  <S**2>=0.000',
    '       5 ->   6         0.70575',
    ' This state for optimization and/or second-order correction.',
    ' Excited State   2:   Triplet-A1     9.1234 eV  135.89 nm  f=0.0000',
    '       4 ->   6         0.69876',
    '       6 <-   4        -0.10500',
    ' Excited State   3:  3.000-A      5.1000 eV  243.10 nm  f=0.1200  <S**2>=2.010',
    '      5A ->   6A        0.65000',
    '      5B ->   6B        0.30000',
    '',
    ' SCF GIAO Magnetic shielding tensor (ppm):',
    '      1  O    Isotropic =   326.4567   Anisotropy =    48.1234',
    '   XX=   300.0000   YX=     0.0000   ZX=     0.0000',
    '      2  H    Isotropic =    30.9876   Anisotropy =    18.4321',
    '      3  H    Isotropic =    30.9876   Anisotropy =    18.4321',
    ' Mulliken charges:',
    '               1',
    '     1  O   -0.834567',
    '     2  H    0.417283',
    '     3  H    0.417284',
    ' Sum of Mulliken charges =   0.00000',
    ' Mulliken charges with hydrogens summed into heavy atoms:',
    '               1',
    '     1  O    0.000000',
    ' ESP charges:',
    '               1',
    '     1  O   -0.700000',
    '     2  H    0.350000',
    '     3  H    0.350000',
    ' Hirshfeld charges, spin densities, dipoles, and CM5 charges using IRadAn=      4:',
    '              Q-H        S-H        Dx         Dy         Dz        Q-CM5',
    '     1  O   -0.318446   0.000000   0.000000   0.000000  -0.087009  -0.645834',
    '     2  H    0.159223   0.000000   0.000000   0.124123   0.051234   0.322917',
    '     3  H    0.159223   0.000000   0.000000  -0.124123   0.051234   0.322917',
    '       Tot   0.000000   0.000000   0.000000   0.000000   0.000000   0.000000',
    ' Summary of Natural Population Analysis:',
    '',
    '                                       Natural Population',
    '                Natural  -----------------------------------------------',
    '    Atom No    Charge         Core      Valence    Rydberg      Total',
    ' -----------------------------------------------------------------------',
    '      O    1   -0.91728      1.99986     6.90884    0.00858     8.91728',
    '      H    2    0.45864      0.00000     0.53970    0.00166     0.54136',
    '      H    3    0.45864      0.00000     0.53970    0.00166     0.54136',
    ' =======================================================================',
  ].join('\n');
  const log = parseGaussianLog(text);
  it('reads the last block of excited states with their orbital excitations', () => {
    expect(log.excited.map((s) => s.label)).toEqual(['Singlet-B1', 'Triplet-A1', '3.000-A']);
    expect(log.excited[0]).toMatchObject({ state: 1, energyEv: 7.3825, wavelengthNm: 167.94, f: 0.019, s2: 0 });
    expect(log.excited[0].transitions).toEqual([{ from: 5, to: 6, coefficient: 0.70575 }]);
    expect(log.excited[1].s2).toBeUndefined();
    expect(log.excited[1].transitions[1]).toEqual({ from: 6, to: 4, coefficient: -0.105, back: true });
    expect(log.excited[2].transitions[1]).toEqual({ from: 5, to: 6, coefficient: 0.3, beta: true });
  });
  it('reads NMR shieldings per atom', () => {
    expect(log.nmr).toEqual([
      { atom: 0, element: 'O', isotropic: 326.4567, anisotropy: 48.1234 },
      { atom: 1, element: 'H', isotropic: 30.9876, anisotropy: 18.4321 },
      { atom: 2, element: 'H', isotropic: 30.9876, anisotropy: 18.4321 },
    ]);
  });
  it('reads Mulliken, ESP, Hirshfeld, CM5 and NBO charges', () => {
    expect(log.charges.Mulliken).toEqual([-0.834567, 0.417283, 0.417284]);
    expect(log.charges.ESP).toEqual([-0.7, 0.35, 0.35]);
    expect(log.charges.Hirshfeld).toEqual([-0.318446, 0.159223, 0.159223]);
    expect(log.charges.CM5).toEqual([-0.645834, 0.322917, 0.322917]);
    expect(log.charges.NBO).toEqual([-0.91728, 0.45864, 0.45864]);
    expect(log.charges.APT).toBeUndefined();
  });
});

describe('relaxed scans', () => {
  const scan = parseGaussianLog(readFileSync(join(__dirname, '..', 'fixtures', 'scan-h2-synthetic.log'), 'utf8'));
  it('reads the scanned coordinate and marks each optimised point', () => {
    expect(scan.scans).toEqual([{ kind: 'B', atoms: [0, 1], steps: 3, stepSize: 0.1 }]);
    expect(scan.frames).toHaveLength(8);
    expect(scan.frames.filter((f) => f.optimized).map((f) => f.energy)).toEqual([-1.117, -1.115, -1.108, -1.098]);
  });
  it('reads dihedral and angle scans, skipping frozen lines', () => {
    const t = parseGaussianLog([' The following ModRedundant input section has been read:', ' B       1       2 F', ' D       1       2       3       4 S  36 10.0000', ' A 1 2 3 S 5 -2.0', '', ' Charge =  0 Multiplicity = 1'].join('\n'));
    expect(t.scans).toEqual([
      { kind: 'D', atoms: [0, 1, 2, 3], steps: 36, stepSize: 10 },
      { kind: 'A', atoms: [0, 1, 2], steps: 5, stepSize: -2 },
    ]);
  });
});

describe('files in the Gaussian layout from another program', () => {
  it('reads the title after the route when there is no link summary, and a PySCF termination line', () => {
    const t = parseGaussianLog([' -----', ' #p SP B3LYP/6-31G(d) pop=npa', ' -----', ' -------', ' A title', ' -------', ' Charge =  0 Multiplicity = 1', ' Normal termination of PySCF (Clausto sample, not a Gaussian run).'].join('\n'));
    expect(t.title).toBe('A title');
    expect(t.terminations).toEqual([true]);
  });
});

describe('the other spectra a job prints', () => {
  it('reads Raman activities and VCD rotatory strengths from the frequency block', () => {
    const text = [
      '                      1                      2',
      '                      A                      A',
      ' Frequencies --   1000.0000              1500.0000',
      ' Red. masses --      1.0000                 2.0000',
      ' Frc consts  --      0.5000                 1.0000',
      ' IR Inten    --     30.0000                 2.0000',
      ' Raman Activ --     12.3400                 0.5600',
      ' Depolar (P) --      0.7500                 0.1000',
      ' Rot. str.   --     -8.0000                24.0000',
      '  Atom  AN      X      Y      Z        X      Y      Z',
      '     1   1     0.00   0.00   0.71     0.00   0.71   0.00',
      '',
    ].join('\n');
    const log = parseGaussianLog(text);
    expect(log.modes.map((m) => [m.irIntensity, m.ramanActivity, m.rotatoryStrength])).toEqual([
      [30, 12.34, -8],
      [2, 0.56, 24],
    ]);
  });

  it('reads the ECD rotatory strengths in both gauges and puts each on its own state', () => {
    const text = [
      ' Excitation energies and oscillator strengths:',
      '',
      ' Excited State   1:      Singlet-A      4.0000 eV  309.96 nm  f=0.3000  <S**2>=0.000',
      '       5 ->   6         0.70000',
      ' Excited State   2:      Singlet-A      5.0000 eV  247.97 nm  f=0.1000  <S**2>=0.000',
      '       4 ->   6         0.68000',
      ' <0|del|b> * <b|rxdel|0> + <0|del|b> * <b|r+rxdel|0>',
      '      state          XX          YY          ZZ     R(velocity)    E-M Angle',
      '         1         1.1000      2.2000      3.3000        28.5000      95.12',
      '         2        -1.0000     -2.0000     -3.0000       -14.2000      88.40',
      ' 1/2[<0|r|b>*<b|rxdel|0> + (<0|rxdel|b>*<b|r|0>)*]',
      '      state          XX          YY          ZZ     R(length)',
      '         1         1.0000      2.0000      3.0000        30.1000',
      '         2        -1.1000     -2.1000     -3.1000       -15.4000',
      ' 1/2[<0|r|b>*<b|r|0>]',
      '',
    ].join('\n');
    const states = parseGaussianLog(text).excited!;
    expect(states.map((s) => [s.rotatoryLength, s.rotatoryVelocity])).toEqual([
      [30.1, 28.5],
      [-15.4, -14.2],
    ]);
  });
});
