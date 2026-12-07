import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HARTREE_TO_KCAL, parseGaussianLog, standardStateCorrection, thermochemistry, thermoInput, type ThermoInput } from '@clausto/io';

// Reference values from GoodVibes 4.4.0 (pip install goodvibes) run on the same sample files, printed to 1 µHartree.
const read = (f: string) => thermoInput(parseGaussianLog(readFileSync(new URL(`./sample-files/${f}`, import.meta.url), 'utf8')))!;
const ANILINE = read('n-methylaniline-opt-freq.log');
const TS = read('proline-aminoxylation-ts.log');
const NITROSO = read('nitrosobenzene.log');
const ENAMINE = read('proline-enamine.log');

type Row = Partial<Record<'energy' | 'zpe' | 'enthalpy' | 'qhEnthalpy' | 'ts' | 'qhTs' | 'gibbs' | 'qhGibbs', number>>;
function same(input: ThermoInput, options: Parameters<typeof thermochemistry>[1], want: Row) {
  const got = thermochemistry(input, options);
  for (const [k, v] of Object.entries(want)) expect(Math.abs(got[k as keyof Row] - v!), k).toBeLessThan(1.5e-6);
}

describe('thermochemistry like GoodVibes', () => {
  it('reads what the recomputation needs from a frequency job', () => {
    expect(ANILINE.mass).toBeCloseTo(107.0735, 4);
    expect(ANILINE.frequencies).toHaveLength(3 * 17 - 6);
    expect(ANILINE.symmetryNumber).toBe(1);
    expect(ANILINE.fileTemperature).toBe(298.15);
    expect(TS.frequencies.every((f) => f > 0)).toBe(true); // the imaginary mode is left out
    expect(thermoInput(parseGaussianLog(' #p B3LYP/6-31G(d) opt'))).toBeNull();
  });

  it('matches Gaussian and GoodVibes at 298.15 K, 1 atm', () => {
    same(ANILINE, {}, { energy: -326.664901, zpe: 0.142118, enthalpy: -326.514489, ts: 0.039668, qhTs: 0.039535, gibbs: -326.554157, qhGibbs: -326.554024 });
    same(NITROSO, {}, { enthalpy: -361.430368, ts: 0.037571, qhTs: 0.03745, gibbs: -361.467939, qhGibbs: -361.467818 });
    same(TS, {}, { energy: -879.405138, zpe: 0.304487, enthalpy: -879.082686, ts: 0.062861, qhTs: 0.060664, gibbs: -879.145547, qhGibbs: -879.14335 });
    same(ENAMINE, {}, { enthalpy: -517.658218, ts: 0.049481, qhTs: 0.0483, gibbs: -517.7077, qhGibbs: -517.706518 });
  });

  it('follows GoodVibes for the temperature, scaling, 1 M and quasi-harmonic enthalpy', () => {
    same(ANILINE, { qhEnthalpy: true }, { qhEnthalpy: -326.514824, qhGibbs: -326.554359 });
    same(TS, { qhEnthalpy: true }, { qhEnthalpy: -879.085101, qhGibbs: -879.145765 });
    same(ANILINE, { temperature: 350 }, { enthalpy: -326.511754, ts: 0.04952, qhTs: 0.04931, gibbs: -326.561275, qhGibbs: -326.561065 });
    same(NITROSO, { temperature: 350 }, { enthalpy: -361.428132, gibbs: -361.474652, qhGibbs: -361.474466 });
    same(TS, { temperature: 350 }, { enthalpy: -879.076599, gibbs: -879.156966, qhGibbs: -879.153964 });
    same(ANILINE, { scale: 0.98 }, { zpe: 0.139276, enthalpy: -326.517204, ts: 0.039888, qhTs: 0.039749, gibbs: -326.557092, qhGibbs: -326.556953 });
    same(TS, { scale: 0.98 }, { zpe: 0.298397, enthalpy: -879.088481, gibbs: -879.151926, qhGibbs: -879.149684 });
    same(ANILINE, { concentration: 1 }, { ts: 0.036649, gibbs: -326.551138, qhGibbs: -326.551005 });
    same(TS, { concentration: 1 }, { gibbs: -879.142528, qhGibbs: -879.140331 });
    const all = { temperature: 350, qhEnthalpy: true, concentration: 1, scale: 0.98 };
    same(ANILINE, all, { zpe: 0.139276, enthalpy: -326.514417, qhEnthalpy: -326.5148, ts: 0.046114, qhTs: 0.045897, gibbs: -326.560531, qhGibbs: -326.560697 });
    same(TS, all, { zpe: 0.298397, enthalpy: -879.082278, qhEnthalpy: -879.085081, gibbs: -879.159735, qhGibbs: -879.159482 });
  });

  it('knows the 1 M correction, +1.89 kcal/mol at room temperature', () => {
    expect(standardStateCorrection() * HARTREE_TO_KCAL).toBeCloseTo(1.894, 3);
    const gas = thermochemistry(ANILINE);
    const sol = thermochemistry(ANILINE, { concentration: 1 });
    expect(sol.gibbs - gas.gibbs).toBeCloseTo(standardStateCorrection(), 9);
  });
});
