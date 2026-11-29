import { useMemo } from 'react';
import { HARTREE_TO_KCAL, thermochemistry, thermoInput, type GaussianLog } from '@clausto/io';
import { copy } from './clipboard';
import { THERMO_DEFAULTS, describeThermo, thermoOptions, useThermo } from './thermoSettings';

/** Temperature, scaling factor, standard state and quasi-harmonic enthalpy: shared by Results and the energy profile. */
export function ThermoControls({ idPrefix = 'thermo' }: { idPrefix?: string }) {
  const s = useThermo();
  const changed = s.temperature !== THERMO_DEFAULTS.temperature || s.scale !== 1 || s.molar || s.qhEnthalpy;
  return (
    <div className="row-inline small ir-controls thermo-controls">
      <label htmlFor={`${idPrefix}-t`}>T</label>
      <input id={`${idPrefix}-t`} type="number" min={1} step={5} value={s.temperature} onChange={(e) => +e.target.value > 0 && s.set({ temperature: +e.target.value })} />
      <span className="muted">K</span>
      <label htmlFor={`${idPrefix}-scale`} title="Frequency scaling factor for your method and basis set (1 = none)">Scale</label>
      <input id={`${idPrefix}-scale`} type="number" min={0.5} max={1.5} step={0.001} value={s.scale} onChange={(e) => +e.target.value > 0 && s.set({ scale: +e.target.value })} />
      <select id={`${idPrefix}-state`} aria-label="Standard state" value={s.molar ? 'M' : 'atm'} onChange={(e) => s.set({ molar: e.target.value === 'M' })} title="1 atm is the ideal gas Gaussian uses; 1 M is the usual standard state in solution (+1.89 kcal/mol per molecule at room temperature)">
        <option value="atm">1 atm (gas)</option>
        <option value="M">1 M (solution)</option>
      </select>
      <label className="row-inline" title="Also damp the low modes' enthalpy toward ½RT (Head-Gordon), as GoodVibes --qh">
        <input id={`${idPrefix}-qhh`} type="checkbox" checked={s.qhEnthalpy} onChange={(e) => s.set({ qhEnthalpy: e.target.checked })} />
        qh-H
      </label>
      {changed && (
        <button type="button" className="link small" onClick={() => s.set(THERMO_DEFAULTS)} title="298.15 K, no scaling, 1 atm, harmonic enthalpy">
          Reset
        </button>
      )}
    </div>
  );
}

const f6 = (v: number) => v.toFixed(6);

/**
 * Free energy recomputed from the frequencies (GoodVibes' equations): at another temperature, with scaled frequencies,
 * at 1 M, and quasi-harmonic so that floppy low modes don't inflate the entropy.
 */
export function ThermoSection({ log }: { log: GaussianLog }) {
  const settings = useThermo();
  const input = useMemo(() => thermoInput(log), [log]);
  const r = useMemo(() => (input ? thermochemistry(input, thermoOptions(settings)) : null), [input, settings]);
  if (!input || !r) return null;
  const low = input.frequencies.filter((f) => f < 100);
  const qh = settings.qhEnthalpy;
  const shift = (r.qhGibbs - r.gibbs) * HARTREE_TO_KCAL;
  const rows: [string, number, number][] = [
    ['E + ZPE', r.energy + r.zpe, r.energy + r.zpe],
    ['Enthalpy H', r.enthalpy, r.qhEnthalpy],
    ['T·S', r.ts, r.qhTs],
    ['Gibbs G', r.gibbs, r.qhGibbs],
  ];
  const fileT = input.fileTemperature;
  const text = [
    `Conditions\t${describeThermo(settings)}`,
    'Quantity\tHarmonic (Hartree)\tQuasi-harmonic (Hartree)',
    `E\t${r.energy}\t${r.energy}`,
    `ZPE\t${r.zpe}\t${r.zpe}`,
    ...rows.map(([k, a, b]) => `${k}\t${a}\t${b}`),
  ].join('\n');
  return (
    <div className="thermo" id="thermo">
      <h3 className="small row-inline">
        Free energy, recomputed
        <span className="muted ml-auto">Hartree</span>
      </h3>
      <p className="small muted">
        The harmonic oscillator gives modes below about 100 cm⁻¹ too much entropy. Quasi-harmonic G (qh-G) treats them as free rotors instead, as GoodVibes does; use it to compare
        conformers or build energy profiles. Change the temperature, scale the frequencies, or use 1 M for solution.
      </p>
      <ThermoControls />
      <table className="thermo-table">
        <thead>
          <tr>
            <th />
            <th>Harmonic</th>
            <th title={qh ? 'Grimme entropy and Head-Gordon enthalpy' : 'Grimme entropy (tick qh-H to correct the enthalpy too)'}>Quasi-harmonic</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, a, b]) => (
            <tr key={k} id={k === 'Gibbs G' ? 'thermo-g' : undefined}>
              <th>{k}</th>
              <td>
                <button type="button" className="copy" onClick={() => copy(String(a), `${k}: ${a} Ha`)} title={`Copy ${a}`}>{f6(a)}</button>
              </td>
              <td className={k === 'Gibbs G' ? 'strong' : ''}>
                <button type="button" className="copy" onClick={() => copy(String(b), `qh ${k}: ${b} Ha`)} title={`Copy ${b}`}>{f6(b)}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted" id="thermo-note">
        qh-G − G = {shift >= 0 ? '+' : ''}
        {shift.toFixed(2)} kcal/mol · {low.length ? `${low.length} mode${low.length === 1 ? '' : 's'} below 100 cm⁻¹` : 'no modes below 100 cm⁻¹'}
        {fileT !== undefined && Math.abs(fileT - settings.temperature) > 0.01 ? ` · Gaussian printed its values at ${fileT} K` : ''}
      </p>
      <div className="row-inline small">
        <span className="muted">Equations and constants of GoodVibes (Luchini et al. 2020); entropy: Grimme 2012; enthalpy: Head-Gordon 2015.</span>
        <button type="button" className="link small ml-auto" id="thermo-copy" onClick={() => copy(text, 'the free energies (paste into Excel)')}>
          Copy data
        </button>
      </div>
    </div>
  );
}
