import { describe, expect, it } from 'vitest';
import type { VibrationalMode } from '@clausto/io';
import { broadenIr, fitScale, hasSpectrum, irPeaks, irRange, irTable, lorentzian, ramanIntensity, suggestedScale, vibrationalPeaks } from './irSpectrum';

const mode = (frequency: number, irIntensity?: number): VibrationalMode => ({ frequency, symmetry: 'A1', irIntensity, displacements: [] });
const full = (frequency: number, extra: Partial<VibrationalMode>): VibrationalMode => ({ frequency, symmetry: 'A', displacements: [], ...extra });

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
    expect(t[0]).toBe('Wavenumber (cm-1)\tIR intensity (km/mol), Lorentzian FWHM 20 cm-1');
    expect(t[1].startsWith('4000.0\t')).toBe(true);
    expect(t.at(-1)).toBe('1\t1650.0\t75');
    // another spectrum names its own quantity, in both the curve and the line table
    const vcd = irTable([[1000, -0.5]], vibrationalPeaks([full(1000, { rotatoryStrength: -8 })], 'vcd'), 8, 0.98, 'Delta epsilon (L/mol/cm)').split('\n');
    expect(vcd[0]).toBe('Wavenumber (cm-1)\tDelta epsilon (L/mol/cm), Lorentzian FWHM 8 cm-1, frequencies x 0.98');
    expect(vcd.at(-2)).toBe('Mode\tWavenumber (cm-1)\tDelta epsilon (L/mol/cm)');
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

describe('Raman and VCD', () => {
  it('turns a Raman activity into what a spectrometer at that laser would see', () => {
    // the (ν̃₀−ν̃)⁴ / ν̃ / Boltzmann factor lifts a low band far above a high one of the same activity
    const low = ramanIntensity(10, 200, 532);
    const high = ramanIntensity(10, 3000, 532);
    expect(low / high).toBeGreaterThan(10);
    // a redder laser scatters less: 785 nm against 532 nm, at the fourth power of the scattered frequency
    const ratio = ramanIntensity(10, 1000, 532) / ramanIntensity(10, 1000, 785);
    expect(ratio).toBeCloseTo(((1e7 / 532 - 1000) / (1e7 / 785 - 1000)) ** 4, 6);
    // nothing comes back for a band beyond the laser, or for a frequency that is not a vibration
    expect(ramanIntensity(10, 20000, 532)).toBe(0);
    expect(ramanIntensity(10, 0, 532)).toBe(0);
  });

  it('picks the lines of whichever spectrum was asked for, and skips what the job did not print', () => {
    const modes = [full(-412, { irIntensity: 5 }), full(1000, { irIntensity: 30, ramanActivity: 12, rotatoryStrength: -8 }), full(3000, { irIntensity: 2 })];
    expect(vibrationalPeaks(modes, 'ir').map((p) => [p.mode, p.intensity])).toEqual([
      [1, 30],
      [2, 2],
    ]);
    // only the middle mode has a Raman activity or a rotatory strength, and the imaginary one is never a band
    expect(vibrationalPeaks(modes, 'raman').map((p) => p.mode)).toEqual([1]);
    expect(vibrationalPeaks(modes, 'vcd').map((p) => p.mode)).toEqual([1]);
    expect(vibrationalPeaks(modes, 'raman', { laserNm: null })[0].intensity).toBe(12);
    expect(vibrationalPeaks(modes, 'vcd')[0].intensity).toBeLessThan(0);
    expect([hasSpectrum(modes, 'ir'), hasSpectrum(modes, 'raman'), hasSpectrum(modes, 'vcd')]).toEqual([true, true, true]);
    expect(hasSpectrum([full(1000, { irIntensity: 30 })], 'raman')).toBe(false);
    // the frequency scale factor moves these lines as it moves the IR ones
    expect(vibrationalPeaks(modes, 'raman', { scale: 0.96 })[0].wavenumber).toBe(960);
  });

  it('gives a VCD band whose area matches the rotatory strength that made it', () => {
    // the relation CD is defined by: R = 2.296e-39 ∫ Δε(ν̃)/ν̃ dν̃, with R in cgs and Δε in L mol⁻¹ cm⁻¹
    const r = 30; // 10⁻⁴⁴ cgs
    const fwhm = 8;
    const peaks = vibrationalPeaks([full(1500, { rotatoryStrength: r })], 'vcd', { fwhm });
    const curve = broadenIr(peaks, { from: 1, to: 4000, fwhm, maxPoints: 200000 });
    let integral = 0;
    for (let k = 1; k < curve.length; k++) integral += ((curve[k - 1][1] / curve[k - 1][0] + curve[k][1] / curve[k][0]) / 2) * (curve[k][0] - curve[k - 1][0]);
    expect((integral * 2.296e-39) / 1e-44).toBeCloseTo(r, 0);
  });
});
