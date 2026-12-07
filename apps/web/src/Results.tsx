import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { SkipBackIcon, SkipForwardIcon } from 'lucide-react';
import { MODE_ASSIGN_LIMIT, assignMode, atomLabel, moleculeFromAtoms, motionLabel, type ModeAssignment, type Molecule } from '@clausto/core';
import { copy } from './clipboard';
import { HARTREE_TO_KCAL, bestEnergy, frontierOrbitals, HARTREE_TO_EV, normalizeSigned, normalizeSpectrum, type GaussianLog, type MeasuredSpectrum } from '@clausto/io';
import { broadenIr, fitScale, hasSpectrum, irRange, irTable, suggestedScale, vibrationalPeaks, type ScaleFit, type VibrationalSpectrum } from './irSpectrum';
import { matchCurves } from './spectra';
import { ChargesSection, NboSection, NmrSection, ScanSection, UvVisSection } from './ResultsMore';
import { ThermoSection } from './ThermoSection';
import { EnergyChart } from './EnergyChart';
import { FollowPanel } from './FollowPanel';
import { PesEntry } from './pes/PesEntry';
import { surfaceOf } from './pes/surface';
import { formatDuration } from './calc/calcData';
import { ircInput, isTsSearch, pushedInput } from './modeTools';
import { openInputs } from './newInputs';
import { openProfile } from './ProfileDialog';
import { WhatWentWrong } from './WhatWentWrong';
import { MatchBadge, MeasuredRow, MirrorVerdict, readMeasured } from './MeasuredSpectrum';

const fmtE = (v?: number) => (v === undefined ? '—' : v.toFixed(6));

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

/** What each vibrational spectrum is called, what it is measured in, and what a measured file of it may hold. */
const SPECTRUM_INFO: Record<VibrationalSpectrum, { name: string; axis: string; unit: string; quantity: string; accepts: ('ir' | 'raman' | 'nmr' | 'uv')[]; article: string; digits: number }> = {
  ir: { name: 'IR', axis: 'IR', unit: 'km/mol', quantity: 'IR intensity (km/mol)', accepts: ['ir', 'raman'], article: 'an IR one', digits: 1 },
  raman: { name: 'Raman', axis: 'Raman', unit: 'arb.', quantity: 'Raman intensity (arbitrary units)', accepts: ['raman', 'ir'], article: 'a Raman one', digits: 2 },
  vcd: { name: 'VCD', axis: '\u0394\u03b5, VCD', unit: 'M\u207b\u00b9cm\u207b\u00b9', quantity: 'Delta epsilon (L/mol/cm)', accepts: ['ir', 'raman'], article: 'a VCD one', digits: 4 },
};

/**
 * The calculated IR spectrum, drawn like a lab spectrum (wavenumber falling to the right, bands pointing down).
 * Each band is a vibration: clicking it (or using the arrow keys) plays that vibration in the 3D view.
 */
function IrSpectrum({ log, mode, onPick, names }: { log: GaussianLog; mode: number | null; onPick: (i: number | null) => void; names: string[] | null }) {
  const [scale, setScale] = useState(1);
  const [fwhm, setFwhm] = useState(20);
  const [kind, setKind] = useState<VibrationalSpectrum>('ir');
  const [laserNm, setLaserNm] = useState(532);
  const [hover, setHover] = useState<number | null>(null);
  const [measured, setMeasured] = useState<MeasuredSpectrum | null>(null);
  const [fit, setFit] = useState<ScaleFit | null>(null);
  // Raman and VCD are only there if the job asked for them; the chooser appears when there is a choice
  const kinds = useMemo(() => (['ir', 'raman', 'vcd'] as VibrationalSpectrum[]).filter((k) => hasSpectrum(log.modes, k)), [log]);
  const shownKind = kinds.includes(kind) ? kind : 'ir';
  const signed = shownKind === 'vcd';
  const peaks = useMemo(() => vibrationalPeaks(log.modes, shownKind, { scale, fwhm, laserNm }), [log, shownKind, scale, fwhm, laserNm]);
  const { from, to } = useMemo(() => irRange(peaks, fwhm), [peaks, fwhm]);
  const curve = useMemo(() => broadenIr(peaks, { from, to, fwhm }), [peaks, from, to, fwhm]);
  // the measurement: an absorption one turned the right way up and its baseline moved to zero; a VCD one left
  // about zero, because which side of zero a VCD band falls on is the measurement
  const theirs = useMemo(() => (measured ? (signed ? normalizeSigned(measured, 1) : normalizeSpectrum(measured, 1)) : null), [measured, signed]);
  const match = useMemo(() => (signed && theirs ? matchCurves(curve, theirs, { signed: true }) : null), [signed, curve, theirs]);
  const openMeasured = async (file: File) => {
    const want = SPECTRUM_INFO[shownKind];
    const m = await readMeasured(file, want.accepts, want.article, 'cm⁻¹');
    if (!m) return;
    setMeasured(m);
    if (signed) {
      setFit(null);
      return;
    }
    const f = fitScale(vibrationalPeaks(log.modes, shownKind, { fwhm, laserNm }), normalizeSpectrum(m, 1), { fwhm });
    setFit(f);
    if (f) useEditor.getState().say(`${file.name}: ${m.points.length} points. The bands line up best at scale ${f.scale} (${(f.overlap * 100).toFixed(0)}% overlap).`);
  };
  useEffect(() => {
    setMeasured(null);
    setFit(null);
  }, [shownKind]);
  if (!peaks.length) return null;
  const typical = suggestedScale(log.routes.join(' '));
  const W = 250;
  const H = 120;
  const L = 6;
  const R = 6;
  const T = 16;
  const B = 18;
  const norm = Math.max(...curve.map((c) => Math.abs(c[1])), ...peaks.map((p) => Math.abs(p.intensity)), 1e-9);
  const x = (wn: number) => L + ((W - L - R) * (to - wn)) / (to - from);
  // an absorption spectrum hangs from the top; a signed one (VCD) hangs from a zero line through the middle
  const zero = signed ? T + (H - T - B) / 2 : T;
  const y = (v: number) => zero + (((signed ? (H - T - B) / 2 : H - T - B) * v) / norm) * (signed ? -1 : 1);
  const area = `M${x(from).toFixed(1)},${zero} ${curve.map(([wn, v]) => `L${x(wn).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} L${x(to).toFixed(1)},${zero} Z`;
  const ticks: number[] = [];
  for (let wn = Math.ceil(from / 500) * 500; wn <= to; wn += 500) ticks.push(wn);
  // the band nearest the pointer (within a few pixels), so close bands can still be picked
  const nearest = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    let best: { mode: number; d: number } | null = null;
    for (const p of peaks) {
      const d = Math.abs(x(p.wavenumber) - vx);
      if (d < 10 && (!best || d < best.d)) best = { mode: p.mode, d };
    }
    return best?.mode ?? null;
  };
  // arrow keys step through the bands in the order they are drawn (left = higher wavenumber)
  const order = [...peaks].sort((a, b) => b.wavenumber - a.wavenumber).map((p) => p.mode);
  const step = (dir: number) => {
    const k = mode === null ? -1 : order.indexOf(mode);
    const next = order[Math.min(order.length - 1, Math.max(0, k < 0 ? (dir > 0 ? 0 : order.length - 1) : k + dir))];
    onPick(next);
  };
  const shown = hover ?? mode;
  const lit = peaks.find((p) => p.mode === shown);
  const info = SPECTRUM_INFO[shownKind];
  const label = (p: typeof peaks[number]) =>
    `${p.wavenumber.toFixed(0)} cm⁻¹, ${p.intensity.toFixed(info.digits)} ${info.unit} (mode ${p.mode + 1}${log.modes[p.mode].symmetry ? `, ${log.modes[p.mode].symmetry}` : ''})${names?.[p.mode] ? `: ${names[p.mode]}` : ''}`;
  return (
    <div className="ir">
      <svg
        className="chart ir-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        tabIndex={0}
        aria-label={`Calculated ${info.name} spectrum: click a band, or use the arrow keys, to play that vibration`}
        aria-valuemin={1}
        aria-valuemax={log.modes.length}
        aria-valuenow={mode !== null ? mode + 1 : undefined}
        aria-valuetext={lit && mode !== null ? `Playing ${label(lit)}` : 'No vibration playing'}
        onMouseMove={(e) => setHover(nearest(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const m = nearest(e);
          if (m !== null) onPick(m === mode ? null : m);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
          else if (e.key === 'Escape' && mode !== null) onPick(null);
          else return;
          e.preventDefault();
        }}
        style={{ cursor: hover !== null ? 'pointer' : undefined }}
      >
        <line x1={L} x2={W - R} y1={zero} y2={zero} className={signed ? 'axis' : 'grid'} />
        {ticks.map((wn) => (
          <g key={wn}>
            <line x1={x(wn)} x2={x(wn)} y1={H - B} y2={H - B + (wn % 1000 ? 2 : 4)} className="axis" />
            {wn % 1000 === 0 && <text x={x(wn)} y={H - 4} className="tick" textAnchor={x(wn) < 14 ? 'start' : x(wn) > W - 14 ? 'end' : 'middle'}>{wn}</text>}
          </g>
        ))}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis" />
        <path d={area} className="area" />
        {peaks.map((p) => (
          <line key={p.mode} x1={x(p.wavenumber)} x2={x(p.wavenumber)} y1={zero} y2={y(p.intensity)} className={`stick${p.mode === mode ? ' on' : ''}`} data-mode={p.mode}>
            <title>{`${label(p)}: click to play`}</title>
          </line>
        ))}
        {lit && (
          <>
            <line x1={x(lit.wavenumber)} x2={x(lit.wavenumber)} y1={T} y2={H - B} className="cursor" />
            <text x={Math.min(W - R, Math.max(L, x(lit.wavenumber)))} y={Math.min(H - B - 3, y(lit.intensity) + 11)} className="tick halo" textAnchor={x(lit.wavenumber) > W / 2 ? 'end' : 'start'} dx={x(lit.wavenumber) > W / 2 ? -3 : 3}>
              {lit.wavenumber.toFixed(0)}
            </text>
          </>
        )}
        {theirs && (
          <path
            d={`M${theirs
              .filter(([wn]) => wn >= from && wn <= to)
              .map(([wn, v], i) => `${i ? 'L' : ''}${x(wn).toFixed(1)},${(zero + (signed ? -1 : 1) * (signed ? (H - T - B) / 2 : H - T - B) * v).toFixed(1)}`)
              .join(' ')}`}
            className="measured"
          />
        )}
        <text x={L} y={T - 5} className="tick">{info.axis}, calculated{theirs ? ' and measured' : ''}</text>
        <text x={W - R} y={T - 5} className="tick" textAnchor="end">cm⁻¹</text>
      </svg>
      {kinds.length > 1 && (
        <div className="row-inline small ir-controls chart-kinds" id="ir-kinds">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              className={`link small${k === shownKind ? ' on' : ''}`}
              id={`ir-kind-${k}`}
              onClick={() => setKind(k)}
              title={
                k === 'ir'
                  ? 'Infrared absorption, in km/mol'
                  : k === 'raman'
                    ? 'Raman scattering: the same vibrations, but what a Raman spectrometer sees rather than what an IR one does. A band strong in one is often weak in the other.'
                    : 'Vibrational circular dichroism: each band points up or down, and the pattern tells one enantiomer from the other.'
              }
            >
              {SPECTRUM_INFO[k].name}
            </button>
          ))}
        </div>
      )}
      <div className="row-inline small ir-controls">
        <label htmlFor="ir-scale" title="Calculated frequencies run a few % high: multiply them to compare with an experimental spectrum">Scale ×</label>
        <input id="ir-scale" type="number" min={0.8} max={1.1} step={0.001} value={scale} onChange={(e) => setScale(+e.target.value > 0 ? +e.target.value : 1)} />
        {typical !== undefined && scale !== typical && (
          <button type="button" className="link small" onClick={() => setScale(typical)} title="A typical scale factor for this method and basis set (rounded, from published benchmark sets)">
            use {typical}
          </button>
        )}
        <label htmlFor="ir-fwhm" title="Width of each band at half height">Width</label>
        <input id="ir-fwhm" type="number" min={2} max={200} step={1} value={fwhm} onChange={(e) => setFwhm(Math.min(200, Math.max(2, +e.target.value || 20)))} />
        {shownKind === 'raman' && (
          <>
            <label htmlFor="ir-laser" title="Your laser's wavelength. Gaussian prints the scattering activity; what a spectrometer sees also goes as the fourth power of the scattered frequency and depends on how many molecules sit in the ground state, which lifts the low-wavenumber bands a long way.">
              Laser nm
            </label>
            <input id="ir-laser" type="number" min={200} max={1200} step={1} value={laserNm} onChange={(e) => setLaserNm(Math.min(1200, Math.max(200, +e.target.value || 532)))} />
          </>
        )}
        <button type="button" id="ir-copy" className="link small ml-auto" onClick={() => copy(irTable(curve, peaks, fwhm, scale, info.quantity, names ?? undefined), `the ${info.name} spectrum (paste into Excel)`)} title="Copy the spectrum as a table (tab-separated) to plot it in Excel or Origin">
          Copy data
        </button>
      </div>
      <MeasuredRow
        id="ir-measured"
        measured={measured}
        label="Compare with a measured spectrum…"
        onOpen={(f) => void openMeasured(f)}
        onRemove={() => {
          setMeasured(null);
          setFit(null);
        }}
      >
        {fit && <MatchBadge id="ir-fit" overlap={fit.overlap} title="How much of the two curves lies on top of each other at the best scale: a real spectrum of the right molecule usually gets past 60%" />}
        {fit && Math.abs(scale - fit.scale) > 5e-4 && (
          <button type="button" className="link small" id="ir-use-fit" onClick={() => setScale(fit.scale)} title="Set the scale factor to the one that lines the calculated bands up best with this measurement, instead of a value from a table">
            fit: {fit.scale}
          </button>
        )}
        {!signed && (
          <button type="button" className="link small" id="ir-refit" onClick={() => setFit(measured ? fitScale(vibrationalPeaks(log.modes, shownKind, { fwhm, laserNm }), normalizeSpectrum(measured, 1), { fwhm }) : null)} title="Fit the scale again at the band width now set">
            refit
          </button>
        )}
        {match && <MirrorVerdict id="ir-vcd" overlap={match.overlap} what="VCD" />}
      </MeasuredRow>
    </div>
  );
}


/** Whether the frequencies say what the job was after: one imaginary for a transition state, none for a minimum. */
function FrequencyCheck({ log }: { log: GaussianLog }) {
  const imag = log.modes.filter((m) => m.frequency < 0).length;
  const ts = isTsSearch(log.routes[0] ?? '');
  const text = ts
    ? imag === 1
      ? 'One imaginary frequency, as a transition state should have. Play it: it should be the bonds you expect to change.'
      : imag === 0
        ? 'No imaginary frequency: this is a minimum, not a transition state.'
        : `${imag} imaginary frequencies: a transition state has exactly one. Push along the extra ones and search again.`
    : imag
      ? `Not a true minimum: ${imag === 1 ? 'click the imaginary frequency' : 'click an imaginary frequency'} and push the geometry off it.`
      : '';
  if (!text) return null;
  return <p id="freq-check" className={`small hint-line ${(ts ? imag === 1 : imag === 0) ? 'good-text' : 'bad-text'}`}>{text}</p>;
}

/** New inputs from the vibration playing: push the geometry along it (GaussView's manual displacement), or an IRC. */
function ModeTools({ log, mode }: { log: GaussianLog; mode: number }) {
  const [shift, setShift] = useState(0.15);
  const fileName = useEditor((s) => s.fileName);
  const m = log.modes[mode];
  if (!m || m.displacements.length !== log.frames.at(-1)?.atoms.length) return null;
  const ts = isTsSearch(log.routes[0] ?? '') && m.frequency < 0;
  const push = (signs: (1 | -1)[]) => {
    try {
      openInputs(signs.map((sign) => pushedInput(log, fileName, mode, shift, sign)));
    } catch (e) {
      useEditor.getState().say(`Could not push along this vibration: ${(e as Error).message}`);
    }
  };
  return (
    <div className="mode-tools" id="mode-tools">
      <p className="small muted">
        {ts
          ? 'This vibration is the reaction: push the transition state both ways and optimize, or follow the path with an IRC.'
          : m.frequency < 0
            ? 'Push the geometry along this vibration and optimize again to reach the minimum.'
            : 'New optimization from the geometry pushed along this vibration:'}
      </p>
      <div className="row-inline small">
        <label htmlFor="push-by" title="How far the atom that moves most is moved">Push</label>
        <input id="push-by" type="number" min={0.05} max={0.5} step={0.05} value={shift} onChange={(e) => setShift(Math.min(0.5, Math.max(0.01, +e.target.value || 0.15)))} />
        <span>Å</span>
        <button type="button" id="push-forward" onClick={() => push([1])} title="New tab: this geometry moved along the vibration, set up to optimize (opt freq) with the same method">Forward</button>
        <button type="button" id="push-back" onClick={() => push([-1])} title="New tab: moved the other way along the vibration">Back</button>
        {ts && <button type="button" id="push-both" onClick={() => push([1, -1])} title="Two new tabs, one each way: optimizing both shows which reactant and product this transition state joins">Both ways</button>}
      </div>
      {ts && (
        <button type="button" className="link small" id="irc-input" onClick={() => openInputs([ircInput(log, fileName)])} title="New tab with this transition state, set up to follow the reaction path (IRC) with the same method">
          Set up the reaction path (IRC) from this transition state
        </button>
      )}
    </div>
  );
}

/**
 * What the vibration playing actually is: the coordinates it changes most, and where in the molecule it happens.
 * The sizes are relative to the biggest change in the mode, because the internal coordinates overlap (every bond,
 * every angle, every torsion) and so they are not shares of a whole.
 */
function WhatItIs({ mol, assignment }: { mol: Molecule; assignment: ModeAssignment }) {
  if (!assignment.motions.length) return null;
  const where = assignment.movers.filter((x) => x.share >= 0.1).slice(0, 4);
  const share = Math.round(where.reduce((s, x) => s + x.share, 0) * 100);
  return (
    <div className="mode-what small" id="mode-what">
      <span className="muted">Changes most</span>
      <div className="mode-what-list" title="Next to the biggest change in this mode. Click one to select its atoms.">
        {assignment.motions.slice(0, 4).map((m) => (
          <button
            key={`${m.kind}${m.atoms.join('-')}${m.group ?? ''}`}
            type="button"
            className="link"
            data-mode-motion={m.atoms.join('-')}
            title="Select these atoms in the view"
            onClick={() => useEditor.getState().setSelection(m.atoms)}
          >
            {motionLabel(mol, m)}
            {m.rel < 0.999 && <span className="muted"> {Math.round(m.rel * 100)}%</span>}
          </button>
        ))}
      </div>
      {where.length > 0 && (
        <span className="muted" id="mode-movers">
          {share}% of the movement is on {where.map((x) => atomLabel(mol, x.atom)).join(', ')}
        </span>
      )}
    </div>
  );
}

export function Results() {
  const log = useEditor((s) => s.log);
  const frame = useEditor((s) => s.frame);
  const mode = useEditor((s) => s.mode);
  const amp = useEditor((s) => s.modeAmplitude);
  const { setFrame, setMode, setModeAmplitude } = useEditor.getState();
  const table = useRef<HTMLDivElement>(null);
  // what each vibration is, worked out from the displacements. The geometry has to be the one the frequency job
  // ran on (the last in the file), not whatever is in the tab now, or the coordinates would be measured against
  // a molecule that has since been edited.
  const assigned = useMemo(() => {
    const atoms = log?.frames.at(-1)?.atoms;
    if (!log?.modes.length || !atoms || atoms.length > MODE_ASSIGN_LIMIT) return null;
    const mol = moleculeFromAtoms(atoms);
    return { mol, list: log.modes.map((m) => assignMode(mol, m.displacements, m.frequency)) };
  }, [log]);
  // the row of the vibration playing stays in view (it may have been picked on the spectrum)
  useEffect(() => {
    // (braces: newer browsers return a promise from scrollIntoView, which React would take for a cleanup)
    table.current?.querySelector('tr.on')?.scrollIntoView({ block: 'nearest' });
  }, [mode]);
  if (!log) return null;
  const tsEnergy = log.irc?.find((p) => p.coordinate === 0)?.energy;
  const f = log.frames[frame];
  const last = log.frames.map((x) => x.energy).filter((e) => e !== undefined).at(-1);
  const fo = frontierOrbitals(log);
  const best = bestEnergy(log);
  const scfMethod = log.frames.map((x) => x.method).filter(Boolean).at(-1);
  const ok = log.terminations.length > 0 && log.terminations.every(Boolean);
  const imag = log.modes.filter((m) => m.frequency < 0).length;
  const hasRaman = log.modes.some((m) => m.ramanActivity !== undefined);
  const hasVcd = log.modes.some((m) => m.rotatoryStrength !== undefined);
  const crit = f?.convergence;
  const t = log.thermo;
  // an XYZ path is geometries and perhaps energies: there is no route, no termination and nothing to call the method
  const traj = log.kind === 'trajectory';
  const scfLabel = traj ? 'Energy on the comment line' : `SCF energy${scfMethod ? ` (${scfMethod.replace(/^[RU]O?(?=[A-Z])/, '')})` : ''}`;
  // the same values as rows for "Copy all" (full precision, tab-separated for spreadsheets)
  const summaryRows: string[][] = [['File', useEditor.getState().fileName, ''], ...(traj ? [['Frames', String(log.frames.length), '']] : [['Route', log.routes[0] ?? '', ''], ['Termination', ok ? 'normal' : 'error', '']])];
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
  if (log.timing) {
    addRow('CPU time', log.timing.cpuSeconds, 's');
    addRow('Wall time', log.timing.wallSeconds, 's');
    addRow('Cores', log.timing.nproc, '');
  }
  if (log.modes.length) summaryRows.push(['Imaginary frequencies', String(imag), '']);
  log.modes.forEach((m, i) => summaryRows.push([`Frequency ${i + 1} (${m.symmetry || '?'})`, String(m.frequency), 'cm-1']));
  return (
    <section className="results">
      <h2>
        {traj ? 'Geometries from the file' : 'Gaussian output'}
        <button type="button" className="link small ml-auto" onClick={() => copy(summaryRows.map((r) => r.join('\t')).join('\n'), 'the results (paste into Excel)')} title="Copy the values as a table (tab-separated, pastes into Excel)">
          Copy all
        </button>
      </h2>
      {traj ? (
        <p className="status-pill" id="traj-pill">
          {log.frames.length} frames read from the file
        </p>
      ) : (
        <p className={`status-pill ${ok ? 'good' : 'bad'}`}>
          {ok ? `Normal termination${log.terminations.length > 1 ? ` (${log.terminations.length} jobs)` : ''}` : log.terminations.length ? 'Error termination' : 'No termination line'}
        </p>
      )}
      {traj ? (
        <p className="muted small" id="traj-what">
          An XYZ file holds geometries and, if the program wrote them on the comment line, energies. There are no frequencies, no thermochemistry and no orbitals in it, so none are shown.
        </p>
      ) : (
        <>
          <WhatWentWrong log={log} />
          <p className="mono small">{log.routes[0]}</p>
        </>
      )}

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
        {log.timing && (
          <>
            <dt title="Gaussian's 'Job cpu time' adds up every core, so on 16 cores it is about 16 times the wall clock">Run time</dt>
            <dd id="run-time">
              {log.timing.wallSeconds !== undefined ? `${formatDuration(log.timing.wallSeconds)} · ` : ''}CPU {formatDuration(log.timing.cpuSeconds)}
              {log.timing.nproc ? ` on ${log.timing.nproc} cores` : ''}
            </dd>
          </>
        )}
      </dl>
      {!traj && (
        <button type="button" className="link small" id="open-profile" onClick={openProfile} title="Compare this output with the other open ones (reactant, transition state, product) in an energy diagram">
          Reaction energy profile with the other open outputs…
        </button>
      )}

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
          <PesEntry log={log} />
          {log.scans.length < 2 && <ScanSection log={log} frame={frame} onPick={setFrame} />}
          {/* the steps of a 2D scan run row after row, so energy against step is a saw that says nothing the map does not */}
          {surfaceOf(log)?.dims !== 2 && <EnergyChart log={log} frame={frame} onPick={setFrame} />}
          <FollowPanel log={log} frame={frame} onPick={setFrame} />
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
          <FrequencyCheck log={log} />
          <IrSpectrum log={log} mode={mode} onPick={setMode} names={assigned?.list.map((a) => a.label) ?? null} />
          <div className="mode-table" ref={table}>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>cm⁻¹</th>
                  <th>Sym.</th>
                  {assigned && <th title="What the vibration is, from the bond lengths, angles and torsions it changes. Click the row for the details.">Motion</th>}
                  <th title="Infrared intensity, km/mol">IR</th>
                  {hasRaman && <th title="Raman scattering activity as the output prints it, Å⁴/amu (the chart turns this into what a spectrometer at your laser would see)">Raman</th>}
                  {hasVcd && <th title="VCD rotatory strength, 10⁻⁴⁴ cgs: its sign is which way that band points">R</th>}
                </tr>
              </thead>
              <tbody>
                {log.modes.map((m, i) => (
                  <tr key={i} id={`mode-row-${i}`} className={`${mode === i ? 'on' : ''} ${m.frequency < 0 ? 'imag' : ''}`} onClick={() => setMode(mode === i ? null : i)} title="Click to animate this vibration">
                    <td>{i + 1}</td>
                    <td>{m.frequency < 0 ? `${Math.abs(m.frequency).toFixed(1)}i` : m.frequency.toFixed(1)}</td>
                    <td>{m.symmetry}</td>
                    {assigned && <td className="mode-name">{assigned.list[i]?.label ?? ''}</td>}
                    <td>{m.irIntensity?.toFixed(1) ?? ''}</td>
                    {hasRaman && <td>{m.ramanActivity?.toFixed(2) ?? ''}</td>}
                    {hasVcd && <td>{m.rotatoryStrength?.toFixed(1) ?? ''}</td>}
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
          {mode !== null && assigned?.list[mode] && <WhatItIs mol={assigned.mol} assignment={assigned.list[mode]} />}
          {mode !== null && <ModeTools log={log} mode={mode} />}
        </div>
      )}
      <ThermoSection log={log} />
      <UvVisSection log={log} />
      <NmrSection log={log} />
      <ChargesSection log={log} />
      <NboSection log={log} />
    </section>
  );
}
