import { describe, expect, it } from 'vitest';
import { commentEnergy, logFromTrajectory, looksLikeOrcaOutput, readTrajectory } from './trajectory';

const frame = (comment: string, z: number, elements = ['O', 'H', 'H']) =>
  [String(elements.length), comment, ...elements.map((e, i) => `${e} ${(i * 0.9).toFixed(3)} 0.000 ${z.toFixed(3)}`)].join('\n');

const path = (comments: string[]) => comments.map((c, i) => frame(c, i * 0.05)).join('\n') + '\n';

describe('the energy on a comment line, which every program writes its own way', () => {
  it('reads it after an E or the word energy, however it is punctuated', () => {
    expect(commentEnergy('Coordinates from ORCA-job water E -76.02653861')?.hartree).toBeCloseTo(-76.02653861, 8);
    expect(commentEnergy('energy: -8.1234567 gnorm: 0.0012')?.hartree).toBeCloseTo(-8.1234567, 7);
    expect(commentEnergy('Step 4  E= -76.0265')?.hartree).toBeCloseTo(-76.0265, 6);
    expect(commentEnergy('Etot = -76.0265 Hartree')?.hartree).toBeCloseTo(-76.0265, 6);
  });

  it('reads a comment that is nothing but the number', () => {
    expect(commentEnergy('-76.02653861')?.hartree).toBeCloseTo(-76.02653861, 8);
    expect(commentEnergy('  -76.0265  ')?.hartree).toBeCloseTo(-76.0265, 6);
    // but not a number that is part of something else: a title with a number in it is a title
    expect(commentEnergy('frame 12')).toBeNull();
    expect(commentEnergy('aspirin conformer 3')).toBeNull();
  });

  it('converts a named unit, so one plot does not mix two scales', () => {
    const ev = commentEnergy('E = -2068.75 eV')!;
    expect(ev.unit).toBe('ev');
    expect(ev.hartree).toBeCloseTo(-2068.75 / 27.211386245988, 8);
    expect(commentEnergy('energy: -12.5 kcal/mol')!.hartree).toBeCloseTo(-12.5 / 627.5094740631, 10);
    expect(commentEnergy('energy: -52.3 kJ/mol')!.unit).toBe('kj');
    // a.u. and Hartree mean the number is already in Hartree
    expect(commentEnergy('E -76.0265 a.u.')!.unit).toBe('hartree');
  });

  it('reads Fortran’s exponent as well as the usual one', () => {
    expect(commentEnergy('E -7.60265D+01')?.hartree).toBeCloseTo(-76.0265, 6);
    expect(commentEnergy('E -7.60265e+01')?.hartree).toBeCloseTo(-76.0265, 6);
  });

  it('says nothing where there is nothing to say', () => {
    expect(commentEnergy('')).toBeNull();
    expect(commentEnergy('water')).toBeNull();
  });
});

describe('reading a multi-frame XYZ', () => {
  it('keeps every frame, which is the whole point', () => {
    const t = readTrajectory(path(['E -76.1', 'E -76.2', 'E -76.3']));
    expect(t.frames).toHaveLength(3);
    expect(t.energies).toEqual([-76.1, -76.2, -76.3]);
    expect(t.frames[2].atoms[0].element).toBe('O');
  });

  it('calls it a path when every frame holds the same atoms in the same order', () => {
    const t = readTrajectory(path(['', '', '']));
    expect(t.samePath).toBe(true);
    expect(t.notes.join(' ')).toMatch(/3 frames, all with the same 3 atoms in the same order/);
  });

  it('calls it a set of structures when the atoms differ, because those belong in separate tabs', () => {
    const text = [frame('water', 0), frame('methane-ish', 0, ['C', 'H', 'H', 'H', 'H'])].join('\n');
    const t = readTrajectory(text);
    expect(t.samePath).toBe(false);
    expect(t.notes.join(' ')).toMatch(/set of different structures rather than one path/);
  });

  it('notices the same atoms in a different order, which is not one molecule moving', () => {
    const text = [frame('a', 0, ['O', 'H', 'H']), frame('b', 0, ['H', 'O', 'H'])].join('\n');
    expect(readTrajectory(text).samePath).toBe(false);
  });

  it('says plainly when there are no energies rather than inventing any', () => {
    const t = readTrajectory(path(['frame 1', 'frame 2']));
    expect(t.energies).toEqual([undefined, undefined]);
    expect(t.unit).toBeNull();
    expect(t.notes.join(' ')).toMatch(/No energies: an XYZ comment line is free text/);
  });

  it('counts the frames that do carry one', () => {
    const t = readTrajectory(path(['E -76.1', 'nothing here', 'E -76.3']));
    expect(t.energies).toEqual([-76.1, undefined, -76.3]);
    expect(t.notes.join(' ')).toMatch(/2 of the 3 comment lines carry an energy/);
  });

  it('says it converted the unit, so a reader is not left wondering what the numbers are', () => {
    const t = readTrajectory(path(['E -2068.7 eV', 'E -2068.9 eV']));
    expect(t.unit).toBe('ev');
    expect(t.energies[0]).toBeCloseTo(-2068.7 / 27.211386245988, 8);
    expect(t.notes.join(' ')).toMatch(/energy in electronvolts, converted to Hartree/);
  });

  it('is a single structure, not a path, when there is only one frame', () => {
    const t = readTrajectory(frame('water', 0));
    expect(t.samePath).toBe(false);
    expect(t.notes[0]).toBe('One structure in the file.');
  });
});

describe('a trajectory dressed as a log, so the step slider works on it', () => {
  it('carries the geometries and the energies and nothing it does not have', () => {
    const log = logFromTrajectory(readTrajectory(path(['E -76.1', 'E -76.2'])), 'orca_trj');
    expect(log.kind).toBe('trajectory');
    expect(log.frames.map((f) => f.energy)).toEqual([-76.1, -76.2]);
    expect(log.title).toBe('orca_trj');
    // an XYZ file holds none of this, so none of it is invented
    expect(log.modes).toEqual([]);
    expect(log.thermo).toEqual({});
    expect(log.excited).toEqual([]);
    expect(log.charges).toEqual({});
    // and no termination line, because there is no job here that could have ended
    expect(log.terminations).toEqual([]);
  });
});

describe('telling an ORCA output from a Gaussian one, since both are called .out', () => {
  it('knows the ORCA banner and the line everybody greps for', () => {
    expect(looksLikeOrcaOutput('          * O   R   C   A *\n\n  Program Version 5.0.4\n')).toBe(true);
    expect(looksLikeOrcaOutput('something\nFINAL SINGLE POINT ENERGY      -76.026538610000\n')).toBe(true);
    expect(looksLikeOrcaOutput('                 ****ORCA TERMINATED NORMALLY****\n')).toBe(true);
  });

  it('does not mistake a Gaussian output for one', () => {
    expect(looksLikeOrcaOutput(' Entering Gaussian System, Link 0=g16\n Gaussian 16:  ES64L-G16RevC.01\n')).toBe(false);
    expect(looksLikeOrcaOutput('3\nwater\nO 0 0 0\n')).toBe(false);
  });
});
