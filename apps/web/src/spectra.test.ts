import { describe, expect, it } from 'vitest';
import { parseGaussianLog, type ExcitedState } from '@clausto/io';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { excitations, matchCurves, nmrPeaks, orbitalName, scanPoints, uvVisCurve, uvVisRange } from './spectra';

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
