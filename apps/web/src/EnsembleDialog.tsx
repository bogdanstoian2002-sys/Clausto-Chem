import { useEffect, useMemo, useRef, useState } from 'react';
import { LayersIcon } from 'lucide-react';
import { HARTREE_TO_KCAL, parseGaussianLog, type GaussianLog } from '@clausto/io';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { copy } from './clipboard';
import { folderPopulations, useFolder, type FolderEntry } from './Folder';
import { describeThermo, useThermo } from './thermoSettings';
import { averageShieldings, weightedIrPeaks, weightedStates } from './ensemble';
import { broadenIr, irRange } from './irSpectrum';
import { TMS_DEFAULT, nmrPeaks, uvVisCurve, uvVisRange } from './spectra';

/** Open the conformer ensemble from anywhere (the folder panel, search). */
export const openEnsemble = () => window.dispatchEvent(new Event('clausto:ensemble'));

interface Member {
  entry: FolderEntry;
  fraction: number;
  /** kcal/mol above the lowest, in the energy the populations come from. */
  rel: number;
}

interface Group {
  key: string;
  label: string;
  from: 'G' | 'E';
  members: Member[];
}

/** Sets of conformers that have populations (same formula and method, transition states apart). */
export function ensembleGroups(outputs: FolderEntry[], pop: ReturnType<typeof folderPopulations>['pop'], qhG: (number | undefined)[]): Group[] {
  const groups = new Map<string, Group>();
  outputs.forEach((e, i) => {
    const p = pop[i];
    const s = e.summary;
    if (p.fraction === undefined || !s) return;
    const key = `${s.formula}|${s.method ?? ''}|${s.ts ? 'ts' : 'min'}`;
    const g = groups.get(key) ?? { key, label: `${s.formula}${s.method ? ` · ${s.method.replace(/^R(?=[A-Z])/, '')}` : ''}${s.ts ? ' · transition states' : ''}`, from: p.from ?? 'E', members: [] };
    g.members.push({ entry: e, fraction: p.fraction, rel: (g.from === 'G' ? qhG[i] : s.energy) ?? 0 });
    groups.set(key, g);
  });
  return [...groups.values()].map((g) => {
    const low = Math.min(...g.members.map((m) => m.rel));
    const members = g.members.map((m) => ({ ...m, rel: (m.rel - low) * HARTREE_TO_KCAL })).sort((a, b) => b.fraction - a.fraction);
    return { ...g, label: `${g.label} · ${members.length} conformers`, members };
  });
}

/** A spectrum as a filled curve. IR hangs from the top with wavenumbers falling to the right; UV-Vis rises. */
function SpectrumChart({ id, curve, from, to, title, unit, hanging, step }: { id: string; curve: [number, number][]; from: number; to: number; title: string; unit: string; hanging?: boolean; step: number }) {
  const W = 520;
  const H = 150;
  const L = 8;
  const R = 8;
  const T = 18;
  const B = 20;
  const max = Math.max(...curve.map((c) => c[1]), 1e-12);
  const x = (v: number) => (hanging ? L + ((W - L - R) * (to - v)) / (to - from) : L + ((W - L - R) * (v - from)) / (to - from));
  const y = (v: number) => (hanging ? T + ((H - T - B) * v) / max : H - B - ((H - T - B) * v) / max);
  const base = hanging ? T : H - B;
  const area = `M${x(curve[0][0]).toFixed(1)},${base} ${curve.map(([a, b]) => `L${x(a).toFixed(1)},${y(b).toFixed(1)}`).join(' ')} L${x(curve[curve.length - 1][0]).toFixed(1)},${base} Z`;
  const ticks: number[] = [];
  for (let v = Math.ceil(from / step) * step; v <= to; v += step) ticks.push(v);
  return (
    <svg id={id} className="chart ir-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${from}–${to} ${unit}`}>
      <line x1={L} x2={W - R} y1={T} y2={T} className="grid" />
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis" />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={x(v)} x2={x(v)} y1={H - B} y2={H - B + 3} className="axis" />
          <text x={x(v)} y={H - 6} className="tick" textAnchor={x(v) < 16 ? 'start' : x(v) > W - 16 ? 'end' : 'middle'}>{v}</text>
        </g>
      ))}
      <path d={area} className="area" />
      <text x={L} y={T - 6} className="tick">{title}</text>
      <text x={W - R} y={T - 6} className="tick" textAnchor="end">{unit}</text>
    </svg>
  );
}

const table = (head: string[], rows: (string | number)[][]) => [head.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n');

/**
 * A conformer ensemble from the open folder: the conformers' populations and their NMR shifts, IR and UV-Vis spectra
 * averaged with those populations (what an experiment on the real mixture measures).
 */
export function EnsembleDialog() {
  const [open, setOpen] = useState(false);
  const entries = useFolder((s) => s.entries);
  const thermo = useThermo();
  const outputs = useMemo(() => entries.filter((e) => e.kind === 'output'), [entries]);
  const groups = useMemo(() => {
    const { qhG, pop } = folderPopulations(outputs, thermo);
    return ensembleGroups(outputs, pop, qhG);
  }, [outputs, thermo]);
  const [picked, setPicked] = useState<string | null>(null);
  const group = groups.find((g) => g.key === picked) ?? groups[0];
  const cache = useRef(new Map<string, GaussianLog>());
  const [logs, setLogs] = useState<(GaussianLog | null)[] | null>(null);
  const [tms, setTms] = useState(TMS_DEFAULT);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('clausto:ensemble', show);
    return () => window.removeEventListener('clausto:ensemble', show);
  }, []);
  // a new folder: forget the files read for the last one
  useEffect(() => cache.current.clear(), [entries]);
  useEffect(() => {
    if (!open || !group) return;
    let live = true;
    setLogs(null);
    void Promise.all(
      group.members.map(async (m) => {
        const hit = cache.current.get(m.entry.path);
        if (hit) return hit;
        try {
          const log = parseGaussianLog(await m.entry.file.text());
          cache.current.set(m.entry.path, log);
          return log;
        } catch {
          return null;
        }
      }),
    ).then((l) => live && setLogs(l));
    return () => {
      live = false;
    };
  }, [open, group]);

  const weights = group?.members.map((m) => m.fraction) ?? [];
  const ready = logs && logs.every((l): l is GaussianLog => !!l) ? (logs as GaussianLog[]) : null;
  const nmr = useMemo(() => {
    if (!ready || !ready.every((l) => l.nmr.length)) return null;
    const avg = averageShieldings(ready.map((l) => l.nmr), weights);
    if (!avg) return { mismatch: true as const };
    const peaks = nmrPeaks(avg, tms);
    const byAtom = new Map(avg.map((a) => [a.atom, a]));
    return { mismatch: false as const, peaks, spread: (atoms: number[]) => Math.max(...atoms.map((a) => byAtom.get(a)!.max - byAtom.get(a)!.min)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tms, weights.join()]);
  const ir = useMemo(() => {
    if (!ready || !ready.every((l) => l.modes.some((m) => m.irIntensity !== undefined))) return null;
    const peaks = weightedIrPeaks(ready.map((l) => l.modes), weights, thermo.scale);
    const range = irRange(peaks, 20);
    return { peaks, ...range, curve: broadenIr(peaks, { ...range, fwhm: 20 }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, thermo.scale, weights.join()]);
  const uv = useMemo(() => {
    if (!ready || !ready.every((l) => l.excited?.length)) return null;
    const states = weightedStates(ready.map((l) => l.excited ?? []), weights);
    const range = uvVisRange(states);
    return { states, ...range, curve: uvVisCurve(states, range) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, weights.join()]);

  const name = (e: FolderEntry) => e.name.replace(/\.(log|out)$/i, '');
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,780px)] max-w-4xl flex-col gap-0 overflow-hidden p-0" aria-describedby="ensemble-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <LayersIcon className="size-4 text-primary" /> Conformer ensemble
          </DialogTitle>
          <DialogDescription id="ensemble-desc" className="mt-1 text-xs">
            A real sample is a mixture of conformers. Each one&rsquo;s NMR shifts and spectra count by its Boltzmann population, which is what an experiment measures.
          </DialogDescription>
        </div>
        {!group ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">Open a folder with two or more finished outputs of the same molecule at the same level of theory (conformers) to average them.</p>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[280px_minmax(0,1fr)] md:overflow-hidden">
            <div className="min-h-0 space-y-2 border-b border-border p-3 md:overflow-y-auto md:border-r md:border-b-0">
              {groups.length > 1 && (
                <select id="ensemble-group" aria-label="Which molecule" className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] text-foreground" value={group.key} onChange={(e) => setPicked(e.target.value)}>
                  {groups.map((g) => (
                    <option key={g.key} value={g.key}>{g.label}</option>
                  ))}
                </select>
              )}
              {groups.length === 1 && <p className="small">{group.label}</p>}
              <div className="folder-table">
                <table id="ensemble-members">
                  <thead>
                    <tr>
                      <th>Conformer</th>
                      <th title={group.from === 'G' ? 'Quasi-harmonic G above the lowest' : 'Electronic energy above the lowest (not every output has frequencies)'}>{group.from === 'G' ? 'ΔG(qh)' : 'ΔE'}</th>
                      <th>Pop.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.members.map((m) => (
                      <tr key={m.entry.path} onClick={() => void useFolder.getState().open(m.entry.path)} title={`${m.entry.path}: click to open`}>
                        <td className="file">{name(m.entry)}</td>
                        <td className="num">{m.rel.toFixed(2)}</td>
                        <td className="num">{(m.fraction * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">
                kcal/mol; populations at {describeThermo(thermo)} from {group.from === 'G' ? 'quasi-harmonic G' : 'the electronic energy'}. Change the temperature under Results › Free energy. Duplicates are left out.
              </p>
            </div>
            <div className="min-h-0 space-y-4 p-3 md:overflow-y-auto">
              {!logs && <p className="muted small">Reading the conformers…</p>}
              {logs && !ready && <p className="bad-text small">Some of these outputs could not be read again.</p>}
              {ready && !nmr && !ir && !uv && (
                <p className="muted small" id="ensemble-empty">
                  Nothing to average yet: run NMR, freq (IR) or TD (UV-Vis) jobs on every conformer, and they show up here.
                </p>
              )}
              {nmr?.mismatch && <p className="bad-text small">The conformers&rsquo; atoms are not numbered the same way, so their NMR shieldings can&rsquo;t be averaged atom by atom.</p>}
              {nmr && !nmr.mismatch && (
                <section id="ensemble-nmr">
                  <h3 className="small row-inline">
                    NMR shifts, population-weighted
                    <button type="button" className="link small ml-auto" onClick={() => copy(table(['Signal', 'Atoms', 'Shielding (ppm)', 'Shift (ppm)', 'Spread across conformers (ppm)'], nmr.peaks.map((p) => [p.element, p.atoms.map((a) => `${p.element}${a + 1}`).join(' '), p.shielding.toFixed(4), p.shift?.toFixed(3) ?? '', nmr.spread(p.atoms).toFixed(3)])), 'the averaged NMR shifts (paste into Excel)')}>
                      Copy data
                    </button>
                  </h3>
                  <div className="row-inline small ir-controls">
                    <span className="muted">TMS σ</span>
                    <label htmlFor="ensemble-tms-h">¹H</label>
                    <input id="ensemble-tms-h" type="number" step={0.01} value={tms.H} onChange={(e) => setTms({ ...tms, H: +e.target.value })} />
                    <label htmlFor="ensemble-tms-c">¹³C</label>
                    <input id="ensemble-tms-c" type="number" step={0.01} value={tms.C} onChange={(e) => setTms({ ...tms, C: +e.target.value })} />
                  </div>
                  <div className="mode-table">
                    <table>
                      <thead>
                        <tr><th>Atoms</th><th>δ ppm</th><th title="How much this signal moves between conformers (largest minus smallest shielding)">spread</th></tr>
                      </thead>
                      <tbody>
                        {nmr.peaks.map((p, k) => (
                          <tr key={k}>
                            <td>{p.atoms.map((a) => `${p.element}${a + 1}`).join(' ')}</td>
                            <td>{p.shift !== undefined ? p.shift.toFixed(p.element === 'H' ? 2 : 1) : `σ ${p.shielding.toFixed(1)}`}</td>
                            <td className={nmr.spread(p.atoms) > (p.element === 'H' ? 0.3 : 3) ? 'bad-text' : 'muted'}>{nmr.spread(p.atoms).toFixed(p.element === 'H' ? 2 : 1)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {ir && (
                <section id="ensemble-ir">
                  <h3 className="small row-inline">
                    IR spectrum, population-weighted
                    <button type="button" className="link small ml-auto" onClick={() => copy(table(['Wavenumber (cm-1)', 'Intensity (km/mol, weighted, FWHM 20 cm-1)'], [...ir.curve].reverse().map(([a, b]) => [a.toFixed(1), b.toFixed(4)])), 'the averaged IR spectrum (paste into Excel)')}>
                      Copy data
                    </button>
                  </h3>
                  <SpectrumChart id="ensemble-ir-chart" curve={ir.curve} from={ir.from} to={ir.to} title={`IR, ${group.members.length} conformers${thermo.scale !== 1 ? `, frequencies × ${thermo.scale}` : ''}`} unit="cm⁻¹" hanging step={500} />
                </section>
              )}
              {uv && (
                <section id="ensemble-uv">
                  <h3 className="small row-inline">
                    UV-Vis spectrum, population-weighted
                    <button type="button" className="link small ml-auto" onClick={() => copy(table(['Wavelength (nm)', 'epsilon (L mol-1 cm-1, weighted)'], uv.curve.map(([a, b]) => [a.toFixed(1), b.toFixed(1)])), 'the averaged UV-Vis spectrum (paste into Excel)')}>
                      Copy data
                    </button>
                  </h3>
                  <SpectrumChart id="ensemble-uv-chart" curve={uv.curve} from={uv.from} to={uv.to} title={`UV-Vis, ${group.members.length} conformers`} unit="nm" step={50} />
                </section>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
