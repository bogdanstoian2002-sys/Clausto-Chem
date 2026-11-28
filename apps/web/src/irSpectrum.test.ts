import { describe, expect, it } from 'vitest';
import type { VibrationalMode } from '@clausto/io';
import { broadenIr, irPeaks, irRange, irTable, lorentzian, suggestedScale } from './irSpectrum';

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
