import { describe, expect, it } from 'vitest';
import { parseGaussianLog, type ExcitedState } from '@clausto/io';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ecdCurve, excitations, hasEcd, matchCurves, mirrored, nmrPeaks, orbitalName, rotatoryStrength, scanPoints, uvVisCurve, uvVisRange } from './spectra';

const state = (energyEv: number, f: number, transitions: ExcitedState['transitions'] = [], label = 'Singlet-A'): ExcitedState => ({ state: 1, label, energyEv, wavelengthNm: 1239.84198 / energyEv, f, transitions });

describe('UV-Vis', () => {
  it('peaks at the state wavelength with ε from the oscillator strength', () => {
    const s = state(4.1328, 0.5); // 300 nm
    const curve = uvVisCurve([s], { from: 200, to: 400, points: 200 });
    const top = curve.reduce((a, b) => (b[1] > a[1] ? b : a));
    expect(top[0]).toBeCloseTo(300, 0);
    // ε max = 1.3062974e8 · f / σ(cm-1), σ = 0.4 eV
    expect(top[1]).toBeCloseTo((1.3062974e8 * 0.5) / (0.4 * 8065.544), -1);
  });
  it('ignores dark states and picks a window around the bright ones', () => {
    expect(uvVisCurve([state(4, 0)], { from: 200, to: 400 }).every(([, e]) => e === 0)).toBe(true);
    expect(uvVisRange([state(4.1328, 0.5), state(8, 0)])).toEqual({ from: 250, to: 400 });
  });
  it('names orbitals like GaussView and gives each excitation its share', () => {
    expect([orbitalName(5, 5), orbitalName(4, 5), orbitalName(6, 5), orbitalName(8, 5), orbitalName(6, 0)]).toEqual(['H', 'H-1', 'L', 'L+2', '6']);
    const ex = excitations(state(4, 0.1, [{ from: 4, to: 6, coefficient: 0.1 }, { from: 5, to: 6, coefficient: 0.7 }, { from: 6, to: 5, coefficient: -0.1, back: true }]), 5);
    expect(ex.map((e) => e.text)).toEqual(['H→L', 'H-1→L']);
    expect(ex[0].percent).toBeCloseTo(98);
    const open = excitations(state(4, 0.1, [{ from: 5, to: 6, coefficient: 0.9 }], '3.000-A'), 5);
    expect(open[0]).toEqual({ text: 'H→L α', percent: expect.closeTo(81) });
  });
});

describe('NMR', () => {
  it('groups equivalent nuclei and turns shieldings into shifts', () => {
    const peaks = nmrPeaks(
      [
        { atom: 0, element: 'C', isotropic: 160 },
        { atom: 1, element: 'H', isotropic: 30.01 },
        { atom: 2, element: 'H', isotropic: 30.03 },
        { atom: 3, element: 'H', isotropic: 30.05 },
        { atom: 4, element: 'H', isotropic: 27 },
        { atom: 5, element: 'O', isotropic: 300 },
      ],
      { H: 31.88, C: 182.47 },
    );
    expect(peaks.map((p) => [p.element, p.atoms])).toEqual([['C', [0]], ['H', [4]], ['H', [1, 2, 3]], ['O', [5]]]);
    expect(peaks[0].shift).toBeCloseTo(22.47);
    expect(peaks[2].shift).toBeCloseTo(1.85);
    expect(peaks[3].shift).toBeUndefined();
  });
});

describe('relaxed scan', () => {
  it('measures the scanned bond on each optimised point, energies vs the lowest', () => {
    const log = parseGaussianLog(readFileSync(join(__dirname, '..', '..', '..', 'packages', 'io', 'fixtures', 'scan-h2-synthetic.log'), 'utf8'));
    const pts = scanPoints(log);
    expect(pts.map((p) => p.frame)).toEqual([1, 3, 5, 7]);
    expect(pts.map((p) => +p.x.toFixed(2))).toEqual([0.7, 0.8, 0.9, 1]);
    expect(pts[0].dE).toBe(0);
    expect(pts[3].dE).toBeCloseTo(0.019 * 627.5095, 1);
  });
});

describe('a calculated curve against a measured one', () => {
  const band = (centre: number, width: number, from = 200, to = 600): [number, number][] => {
    const out: [number, number][] = [];
    for (let x = from; x <= to; x += 1) out.push([x, Math.exp(-(((x - centre) / width) ** 2))]);
    return out;
  };

  it('says where each is highest and how far apart they are', () => {
    const m = matchCurves(band(350, 30), band(368, 30))!;
    expect(m.calculatedMax).toBeCloseTo(350, 0);
    expect(m.measuredMax).toBeCloseTo(368, 0);
    expect(m.shift).toBeCloseTo(18, 0);
    // the same shape 18 nm apart still overlaps a good deal
    expect(m.overlap).toBeGreaterThan(0.6);
    expect(m.overlap).toBeLessThan(0.95);
  });

  it('gives an overlap of about one for the same curve, whatever its height', () => {
    const a = band(400, 20);
    const b: [number, number][] = a.map(([x, y]) => [x, y * 1234]);
    const m = matchCurves(a, b)!;
    expect(m.overlap).toBeCloseTo(1, 5);
    expect(m.shift).toBeCloseTo(0, 5);
  });

  it('reads a curve written backwards (high x first) the same way', () => {
    const forward = matchCurves(band(350, 30), band(368, 30))!;
    const backward = matchCurves([...band(350, 30)].reverse(), band(368, 30))!;
    expect(backward.shift).toBeCloseTo(forward.shift, 6);
  });

  it('only compares where both reach, and gives nothing back when they never meet', () => {
    expect(matchCurves(band(300, 20, 200, 400), band(500, 20, 450, 600))).toBeNull();
    const partial = matchCurves(band(350, 30, 200, 600), band(360, 30, 300, 420))!;
    expect(partial.measuredMax).toBeGreaterThan(300);
    expect(partial.measuredMax).toBeLessThan(420);
  });
});

describe('ECD', () => {
  const chiral = (energyEv: number, r: number): ExcitedState => ({ ...state(energyEv, 0.3), rotatoryLength: r });

  it('gives a band whose area matches the rotatory strength that made it', () => {
    // the relation ECD is defined by: R = 2.296e-39 ∫ Δε(ν̃)/ν̃ dν̃, with R in cgs and Δε in L mol⁻¹ cm⁻¹
    const r = 40; // 10⁻⁴⁰ cgs, a strong Cotton effect
    const s = chiral(4, r);
    const curve = ecdCurve([s], { from: 200, to: 500, points: 4000 });
    // integrate in wavenumbers, which is where the relation holds
    let integral = 0;
    for (let k = 1; k < curve.length; k++) {
      const [nm0, y0] = curve[k - 1];
      const [nm1, y1] = curve[k];
      const [wn0, wn1] = [1e7 / nm0, 1e7 / nm1];
      integral += ((y0 / wn0 + y1 / wn1) / 2) * (wn0 - wn1);
    }
    expect((integral * 2.296e-39) / 1e-40).toBeCloseTo(r, 0);
  });

  it('is signed, and turning every sign over gives the other enantiomer', () => {
    const one = ecdCurve([chiral(4, 30), chiral(5, -20)], { from: 200, to: 400 });
    const other = ecdCurve([chiral(4, -30), chiral(5, 20)], { from: 200, to: 400 });
    expect(one.some(([, y]) => y > 0) && one.some(([, y]) => y < 0)).toBe(true);
    expect(mirrored(one).map(([, y]) => +y.toFixed(9))).toEqual(other.map(([, y]) => +y.toFixed(9)));
  });

  it('uses the length gauge when there is one, the velocity gauge otherwise, and ignores states with neither', () => {
    expect(rotatoryStrength({ ...state(4, 0.1), rotatoryLength: 5, rotatoryVelocity: 7 })).toBe(5);
    expect(rotatoryStrength({ ...state(4, 0.1), rotatoryVelocity: 7 })).toBe(7);
    expect(rotatoryStrength(state(4, 0.1))).toBe(0);
    expect(hasEcd([state(4, 0.1)])).toBe(false);
    expect(hasEcd([state(4, 0.1), chiral(5, -1)])).toBe(true);
    expect(ecdCurve([state(4, 0.9)], { from: 200, to: 400 }).every(([, y]) => y === 0)).toBe(true);
  });

  it('says when a measured spectrum is the mirror of the calculated one, which means the other enantiomer', () => {
    const calc = ecdCurve([chiral(4, 30), chiral(4.6, -20)], { from: 200, to: 400, points: 400 });
    const same = matchCurves(calc, calc, { signed: true })!;
    const flipped = matchCurves(calc, mirrored(calc), { signed: true })!;
    expect(same.overlap).toBeCloseTo(1, 6);
    expect(flipped.overlap).toBeCloseTo(-1, 6);
    // the strongest point is the one furthest from zero, whichever way it points
    const negative = matchCurves(mirrored(calc), mirrored(calc), { signed: true })!;
    expect(negative.calculatedPeak).toBeLessThan(0);
    expect(negative.calculatedMax).toBeCloseTo(same.calculatedMax, 6);
    // without `signed` the strongest point is the highest, so a downward band is not seen
    expect(matchCurves(mirrored(calc), mirrored(calc))!.calculatedPeak).toBeGreaterThan(0);
  });
});
