import { describe, expect, it } from 'vitest';
import type { ExcitedState, VibrationalMode } from '@clausto/io';
import { averageShieldings, weightedIrPeaks, weightedStates } from './ensemble';
import { broadenIr } from './irSpectrum';

const sh = (values: number[], elements = ['C', 'H', 'H']) => values.map((isotropic, atom) => ({ atom, element: elements[atom], isotropic }));
const mode = (frequency: number, irIntensity: number): VibrationalMode => ({ frequency, irIntensity, symmetry: 'A', displacements: [] }) as unknown as VibrationalMode;

describe('conformer ensemble averages', () => {
  it('weighs each atom’s shielding by population and keeps the spread', () => {
    const avg = averageShieldings([sh([150, 30, 28]), sh([140, 31, 29])], [0.75, 0.25])!;
    expect(avg[0].isotropic).toBeCloseTo(147.5, 9);
    expect(avg[1].isotropic).toBeCloseTo(30.25, 9);
    expect([avg[0].min, avg[0].max]).toEqual([140, 150]);
    // atoms in a different order are not the same molecule numbering
    expect(averageShieldings([sh([150, 30, 28]), sh([150, 30, 28], ['H', 'C', 'H'])], [0.5, 0.5])).toBeNull();
    expect(averageShieldings([sh([1]), []], [0.5, 0.5])).toBeNull();
  });

  it('makes the weighted spectrum from every conformer’s lines', () => {
    const peaks = weightedIrPeaks([[mode(1700, 100), mode(-50, 10)], [mode(1650, 200)]], [0.8, 0.2]);
    expect(peaks.map((p) => [p.wavenumber, p.intensity])).toEqual([[1700, 80], [1650, 40]]);
    // the broadened sum equals the weighted sum of the broadened spectra
    const a = broadenIr([{ mode: 0, wavenumber: 1700, intensity: 100 }], { from: 1500, to: 1900 });
    const b = broadenIr([{ mode: 0, wavenumber: 1650, intensity: 200 }], { from: 1500, to: 1900 });
    const ab = broadenIr(peaks, { from: 1500, to: 1900 });
    const at = (curve: [number, number][], x: number) => curve.find((c) => Math.abs(c[0] - x) < 1e-9)![1];
    expect(at(ab, 1600)).toBeCloseTo(0.8 * at(a, 1600) + 0.2 * at(b, 1600), 9);
    const states = weightedStates([[{ state: 1, label: 'Singlet-A', energyEv: 4, wavelengthNm: 310, f: 0.5, transitions: [] } as ExcitedState]], [0.4]);
    expect(states[0].f).toBeCloseTo(0.2, 12);
  });
});
