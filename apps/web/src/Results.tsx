import { useEditor } from '@clausto/viewport';
import { SkipBackIcon, SkipForwardIcon } from 'lucide-react';
import { HARTREE_TO_KCAL, bestEnergy, frontierOrbitals, HARTREE_TO_EV, type GaussianLog } from '@clausto/io';

const fmtE = (v?: number) => (v === undefined ? '—' : v.toFixed(6));

/** Copy text; falls back to a hidden textarea where the clipboard API is blocked (some iframes). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

const copy = (text: string, what: string) => void copyText(text).then((ok) => useEditor.getState().say(ok ? `Copied ${what}` : 'Could not copy here'));

/** A result value that copies itself (full precision) when clicked. */
function Value({ v, digits = 6, unit, label }: { v?: number; digits?: number; unit: string; label: string }) {
  if (v === undefined) return <dd>—</dd>;
  const full = String(v);
  return (
    <dd>
      <button type="button" className="copy" onClick={() => copy(full, `${label}: ${full} ${unit}`)} title={`Copy ${full}`}>
        {v.toFixed(digits)} {unit}
      </button>
    </dd>
  );
}

function EnergyChart({ log, frame, onPick }: { log: GaussianLog; frame: number; onPick: (i: number) => void }) {
  const pts = log.frames.map((f, i) => ({ i, e: f.energy })).filter((p): p is { i: number; e: number } => p.e !== undefined);
  if (pts.length < 2) return null;
  const ref = pts[pts.length - 1].e;
  const rel = pts.map((p) => ({ i: p.i, d: (p.e - ref) * HARTREE_TO_KCAL }));
  const W = 250;
  const H = 110;
  const L = 38;
  const B = 18;
  const T = 8;
  const maxD = Math.max(...rel.map((r) => r.d), 0.001);
  const minD = Math.min(...rel.map((r) => r.d), 0);
  const n = log.frames.length - 1 || 1;
  const x = (i: number) => L + 5 + ((W - L - 11) * i) / n;
  const y = (d: number) => T + ((H - T - B) * (maxD - d)) / (maxD - minD || 1);
  const path = rel.map((r, k) => `${k ? 'L' : 'M'}${x(r.i).toFixed(1)},${y(r.d).toFixed(1)}`).join(' ');
  const cur = rel.find((r) => r.i === frame);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Energy relative to the last ${log.irc ? 'point' : 'step'}, kcal/mol, for each ${log.irc ? 'IRC point' : 'step'}`}>
      <line x1={L} x2={W - 6} y1={y(0)} y2={y(0)} className="grid" />
      <text x={L - 3} y={y(maxD) + 4} className="tick" textAnchor="end">{maxD.toFixed(maxD < 10 ? 1 : 0)}</text>
      <text x={L - 3} y={y(0) + 4} className="tick" textAnchor="end">0</text>
      <text x={L} y={H - 4} className="tick">{log.irc ? 'point 1' : 'step 1'}</text>
      <text x={W - 6} y={H - 4} className="tick" textAnchor="end">{log.frames.length}</text>
      <path d={path} className="line" />
      {rel.map((r) => (
        <circle key={r.i} cx={x(r.i)} cy={y(r.d)} r={r.i === frame ? 4.5 : 2.5} className={r.i === frame ? 'dot on' : 'dot'} onClick={() => onPick(r.i)}>
          <title>{`${log.irc ? 'Point' : 'Step'} ${r.i + 1}: ${r.d.toFixed(2)} kcal/mol`}</title>
        </circle>
      ))}
      {cur && <line x1={x(cur.i)} x2={x(cur.i)} y1={T} y2={H - B} className="cursor" />}
      <text x={W - 6} y={T + 8} className="tick halo" textAnchor="end">ΔE, kcal/mol</text>
    </svg>
  );
}

export function Results() {
  const log = useEditor((s) => s.log);
  const frame = useEditor((s) => s.frame);
  const mode = useEditor((s) => s.mode);
  const amp = useEditor((s) => s.modeAmplitude);
  const { setFrame, setMode, setModeAmplitude } = useEditor.getState();
  if (!log) return null;
  const tsEnergy = log.irc?.find((p) => p.coordinate === 0)?.energy;
  const f = log.frames[frame];
  const last = log.frames.map((x) => x.energy).filter((e) => e !== undefined).at(-1);
  const fo = frontierOrbitals(log);
  const best = bestEnergy(log);
  const scfMethod = log.frames.map((x) => x.method).filter(Boolean).at(-1);
  const ok = log.terminations.length > 0 && log.terminations.every(Boolean);
  const imag = log.modes.filter((m) => m.frequency < 0).length;
  const crit = f?.convergence;
  const t = log.thermo;
  const scfLabel = `SCF energy${scfMethod ? ` (${scfMethod.replace(/^[RU]O?(?=[A-Z])/, '')})` : ''}`;
  // the same values as rows for "Copy all" (full precision, tab-separated for spreadsheets)
  const summaryRows: string[][] = [['File', useEditor.getState().fileName, ''], ['Route', log.routes[0] ?? '', ''], ['Termination', ok ? 'normal' : 'error', '']];
  const addRow = (name: string, v: number | undefined, unit: string) => v !== undefined && summaryRows.push([name, String(v), unit]);
  addRow(scfLabel, last, 'Ha');
  if (best && best.energy !== last) addRow(`${best.method} energy`, best.energy, 'Ha');
  addRow('E + ZPE', t.electronicPlusZPE, 'Ha');
  addRow('Enthalpy H', t.electronicPlusEnthalpy, 'Ha');
  addRow('Gibbs G', t.electronicPlusGibbs, 'Ha');
  const ev = (h?: number) => (h === undefined ? undefined : Number((h * HARTREE_TO_EV).toFixed(4)));
  addRow('HOMO', ev(fo.homo), 'eV');
  addRow('LUMO', ev(fo.lumo), 'eV');
  addRow('Gap', fo.gapEv !== undefined ? Number(fo.gapEv.toFixed(4)) : undefined, 'eV');
  addRow('Dipole', log.dipole?.total, 'D');
  if (log.modes.length) summaryRows.push(['Imaginary frequencies', String(imag), '']);
  log.modes.forEach((m, i) => summaryRows.push([`Frequency ${i + 1} (${m.symmetry || '?'})`, String(m.frequency), 'cm-1']));
  return (
    <section className="results">
      <h2>
        Gaussian output
        <button type="button" className="link small ml-auto" onClick={() => copy(summaryRows.map((r) => r.join('\t')).join('\n'), 'the results (paste into Excel)')} title="Copy the values as a table (tab-separated, pastes into Excel)">
          Copy all
        </button>
      </h2>
      <p className={`status-pill ${ok ? 'good' : 'bad'}`}>
        {ok ? `Normal termination${log.terminations.length > 1 ? ` (${log.terminations.length} jobs)` : ''}` : log.terminations.length ? 'Error termination' : 'No termination line'}
      </p>
      {log.errors.map((e, i) => (
        <p key={i} className="small bad-text">{e}</p>
      ))}
      <p className="mono small">{log.routes[0]}</p>

      <dl className="kv">
        <dt>{scfLabel}</dt>
        <Value v={last} unit="Ha" label={scfLabel} />
        {best && best.energy !== last && (<><dt>{best.method} energy</dt><Value v={best.energy} unit="Ha" label={`${best.method} energy`} /></>)}
        {t.electronicPlusZPE !== undefined && (<><dt>E + ZPE</dt><Value v={t.electronicPlusZPE} unit="Ha" label="E + ZPE" /></>)}
        {t.electronicPlusEnthalpy !== undefined && (<><dt>Enthalpy H</dt><Value v={t.electronicPlusEnthalpy} unit="Ha" label="Enthalpy H" /></>)}
        {t.electronicPlusGibbs !== undefined && (<><dt>Gibbs G</dt><Value v={t.electronicPlusGibbs} unit="Ha" label="Gibbs G" /></>)}
        {fo.homo !== undefined && (<><dt>HOMO / LUMO</dt><dd>{(fo.homo * HARTREE_TO_EV).toFixed(2)} / {fo.lumo !== undefined ? (fo.lumo * HARTREE_TO_EV).toFixed(2) : '—'} eV</dd></>)}
        {fo.gapEv !== undefined && (<><dt>Gap</dt><dd>{fo.gapEv.toFixed(2)} eV</dd></>)}
        {log.dipole && (<><dt>Dipole</dt><dd>{log.dipole.total.toFixed(3)} D</dd></>)}
      </dl>

      {log.frames.length > 1 && (
        <div className="steps">
          <label htmlFor="step-slider" className="small">
            {log.irc ? (
              <>
                IRC point {frame + 1} of {log.frames.length} · reaction coordinate {log.irc[frame]?.coordinate.toFixed(2)}
                {f?.energy !== undefined && tsEnergy !== undefined && <> · {((f.energy - tsEnergy) * HARTREE_TO_KCAL).toFixed(2)} kcal/mol vs TS</>}
              </>
            ) : (
              <>
                Step {frame + 1} of {log.frames.length}
                {f?.energy !== undefined && last !== undefined && <> · ΔE {((f.energy - last) * HARTREE_TO_KCAL).toFixed(2)} kcal/mol</>}
              </>
            )}
            {f?.optimized && <span className="tag">optimised</span>}
          </label>
          <div className="row-inline">
            <button onClick={() => setFrame(0)} title={log.irc ? 'First point' : 'First step'} aria-label={log.irc ? 'First point' : 'First step'}><SkipBackIcon className="size-3.5" /></button>
            <input id="step-slider" type="range" min={0} max={log.frames.length - 1} value={frame} onChange={(e) => setFrame(+e.target.value)} />
            <button onClick={() => setFrame(log.frames.length - 1)} title={log.irc ? 'Last point' : 'Final geometry'} aria-label={log.irc ? 'Last point' : 'Final geometry'}><SkipForwardIcon className="size-3.5" /></button>
          </div>
          <EnergyChart log={log} frame={frame} onPick={setFrame} />
          {crit && (
            <div className="crit">
              {(['maxForce', 'rmsForce', 'maxDisplacement', 'rmsDisplacement'] as const).map((k) =>
                crit[k] ? (
                  <span key={k} className={crit[k]!.converged ? 'yes' : 'no'} title={`${crit[k]!.value} (threshold ${crit[k]!.threshold})`}>
                    {k.replace('max', 'Max ').replace('rms', 'RMS ').replace('Displacement', 'disp.')}
                  </span>
                ) : null,
              )}
            </div>
          )}
        </div>
      )}

      {log.modes.length > 0 && (
        <div className="modes">
          <div className="row-inline small">
            <span>
              {log.modes.length} frequencies{imag ? `, ${imag} imaginary` : ', no imaginary'}
            </span>
          </div>
          <div className="mode-table">
            <table>
              <thead>
                <tr><th>#</th><th>cm⁻¹</th><th>Sym.</th><th>IR</th></tr>
              </thead>
              <tbody>
                {log.modes.map((m, i) => (
                  <tr key={i} className={`${mode === i ? 'on' : ''} ${m.frequency < 0 ? 'imag' : ''}`} onClick={() => setMode(mode === i ? null : i)} title="Click to animate this vibration">
                    <td>{i + 1}</td>
                    <td>{m.frequency < 0 ? `${Math.abs(m.frequency).toFixed(1)}i` : m.frequency.toFixed(1)}</td>
                    <td>{m.symmetry}</td>
                    <td>{m.irIntensity?.toFixed(1) ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {mode !== null && (
            <div className="row-inline small">
              <label htmlFor="amp">Amplitude</label>
              <input id="amp" type="range" min={0.1} max={1.5} step={0.05} value={amp} onChange={(e) => setModeAmplitude(+e.target.value)} />
              <button onClick={() => setMode(null)}>Stop</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
