import { describe, expect, it } from 'vitest';
import type { VibrationalMode } from '@clausto/io';
import { broadenIr, fitScale, irPeaks, irRange, irTable, lorentzian, suggestedScale } from './irSpectrum';

const mode = (frequency: number, irIntensity?: number): VibrationalMode => ({ frequency, symmetry: 'A1', irIntensity, displacements: [] });

describe('IR spectrum', () => {
  it('takes real vibrations with an intensity, scaled', () => {
    const peaks = irPeaks([mode(-250, 40), mode(1650, 75), mode(3700), mode(3800, 20)], 0.96);
    expect(peaks.map((p) => p.mode)).toEqual([1, 3]);
    expect(peaks[0].wavenumber).toBeCloseTo(1584);
    expect(peaks[1].intensity).toBe(20);
  });

  it('draws 4000–400 cm-1 unless a line falls outside', () => {
    expect(irRange(irPeaks([mode(1650, 1)]))).toEqual({ from: 400, to: 4000 });
    expect(irRange(irPeaks([mode(120, 1), mode(4400, 1)]))).toEqual({ from: 0, to: 4500 });
  });

  it('broadens each line to a Lorentzian of its height and half width', () => {
    expect(lorentzian(1000, 1000, 20)).toBe(1);
    expect(lorentzian(1010, 1000, 20)).toBeCloseTo(0.5);
    const peaks = irPeaks([mode(1650, 75), mode(3800, 20)]);
    const curve = broadenIr(peaks, { from: 400, to: 4000, fwhm: 20 });
    const at = (wn: number) => curve.find(([x]) => x === wn)![1];
    expect(at(1650)).toBeCloseTo(75, 0);
    expect(at(3800)).toBeCloseTo(20, 0);
    expect(curve[0][0]).toBe(400);
    expect(curve.at(-1)![0]).toBe(4000);
    // sorted and fine enough to show a 20 cm-1 band
    expect(curve.every(([x], i) => i === 0 || x >= curve[i - 1][0])).toBe(true);
    expect(curve.length).toBeGreaterThan(3600 / 5);
  });

  it('copies as a table, high wavenumber first, with the lines after', () => {
    const peaks = irPeaks([mode(1650, 75)]);
    const t = irTable(broadenIr(peaks, { from: 400, to: 4000 }), peaks, 20, 1).split('\n');
    expect(t[0]).toBe('Wavenumber (cm-1)\tIntensity (Lorentzian, FWHM 20 cm-1)');
    expect(t[1].startsWith('4000.0\t')).toBe(true);
    expect(t.at(-1)).toBe('1\t1650.0\t75');
  });

  it('suggests a typical scale factor for common methods', () => {
    expect(suggestedScale('#P B3LYP/6-31G(d) Opt Freq')).toBe(0.96);
    expect(suggestedScale('# opt freq b3lyp/6-311+g(d,p)')).toBe(0.967);
    expect(suggestedScale('#P HF/STO-3G Freq')).toBe(0.9);
    expect(suggestedScale('#P PM7 Freq')).toBeUndefined();
  });
});

describe('fitting the scale to a measured spectrum', () => {
  /** A measured curve made from bands at known places, as an instrument would record them. */
  const measuredFrom = (centres: number[], fwhm = 20): [number, number][] => {
    const out: [number, number][] = [];
    for (let x = 400; x <= 4000; x += 2) out.push([x, centres.reduce((a, c) => a + lorentzian(x, c, fwhm), 0)]);
    return out;
  };

  it('finds the factor that lines the calculated bands up with the measured ones', () => {
    // calculated bands 4% high, as harmonic frequencies are
    const calculated = [1000, 1600, 2950, 3400].map((wn) => ({ mode: 0, wavenumber: wn / 0.96, intensity: 1 }));
    const fit = fitScale(calculated, measuredFrom([1000, 1600, 2950, 3400]))!;
    expect(fit).not.toBeNull();
    expect(fit.scale).toBeCloseTo(0.96, 2);
    expect(fit.overlap).toBeGreaterThan(0.95);
    // and it is worth doing: unscaled they do not line up nearly as well
    expect(fit.overlap).toBeGreaterThan(fit.unscaledOverlap + 0.1);
  });

  it('leaves a spectrum that already matches at a scale of 1', () => {
    const centres = [900, 1450, 3010];
    const fit = fitScale(centres.map((wn) => ({ mode: 0, wavenumber: wn, intensity: 1 })), measuredFrom(centres))!;
    expect(fit.scale).toBeCloseTo(1, 2);
    expect(fit.overlap).toBeGreaterThan(0.98);
  });

  it('reports a poor overlap when the two have nothing in common', () => {
    const fit = fitScale([{ mode: 0, wavenumber: 1000, intensity: 1 }], measuredFrom([3800]))!;
    expect(fit.overlap).toBeLessThan(0.3);
  });

  it('gives nothing back when there are no bands or no measurement', () => {
    expect(fitScale([], measuredFrom([1000]))).toBeNull();
    expect(fitScale([{ mode: 0, wavenumber: 1000, intensity: 1 }], [])).toBeNull();
    // a measured range too narrow to say anything
    expect(fitScale([{ mode: 0, wavenumber: 1000, intensity: 1 }], [[1000, 1], [1050, 1]])).toBeNull();
  });

  it('only compares where the measurement reaches', () => {
    // a measurement that stops at 2000 cannot be told anything by the C–H bands above it
    const calculated = [1000, 1600, 2950].map((wn) => ({ mode: 0, wavenumber: wn / 0.97, intensity: 1 }));
    const narrow = measuredFrom([1000, 1600]).filter(([x]) => x <= 2000);
    const fit = fitScale(calculated, narrow)!;
    expect(fit.scale).toBeCloseTo(0.97, 2);
  });
});
