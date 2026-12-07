import { type MouseEvent, useEffect, useMemo, useState } from 'react';
import { divergingColor, useAnnotations, useEditor } from '@clausto/viewport';
import { normalizeSigned, normalizeSpectrum, type ChargeScheme, type GaussianLog, type MeasuredSpectrum } from '@clausto/io';
import { copy } from './clipboard';
import { UvVisOrbitals } from './UvVisOrbitals';
import { TMS_DEFAULT, ecdCurve, excitations, hasEcd, homoNumber, matchCurves, nmrPeaks, rotatoryStrength, scanPoints, uvVisCurve, uvVisRange } from './spectra';
import { MatchBadge, MeasuredRow, MirrorVerdict, readMeasured } from './MeasuredSpectrum';

const atomName = (log: GaussianLog, mol: { atoms: { element: string }[] }, i: number) => `${mol.atoms[i]?.element ?? log.nmr.find((s) => s.atom === i)?.element ?? '?'}${i + 1}`;

/** Visible light, 380–750 nm, as a strip under the UV-Vis axis. */
const RAINBOW: [number, string][] = [[380, '#7a00c4'], [440, '#2b2bff'], [490, '#00b3ff'], [510, '#00d35e'], [580, '#ffe500'], [645, '#ff3b00'], [750, '#a30000']];

/**
 * UV-Vis spectrum from a TD-DFT / CIS job: ε against wavelength, with each excited state as a line.
 * Clicking a line (or a row) shows which orbital excitations make up that state.
 */
export function UvVisSection({ log }: { log: GaussianLog }) {
  const states = log.excited ?? [];
  const [pick, setPick] = useState<number | null>(null);
  const [sigma, setSigma] = useState(0.4);
  const [measured, setMeasured] = useState<MeasuredSpectrum | null>(null);
  // ECD is only on offer when the job printed rotatory strengths, which only a chiral molecule has
  const [wantEcd, setWantEcd] = useState(false);
  const canEcd = useMemo(() => hasEcd(states), [states]);
  const ecd = canEcd && wantEcd;
  const strengthOf = ecd ? rotatoryStrength : (st: typeof states[number]) => st.f;
  const range = useMemo(() => (states.length ? uvVisRange(states, sigma, ecd ? rotatoryStrength : undefined) : { from: 200, to: 400 }), [states, sigma, ecd]);
  const curve = useMemo(() => (ecd ? ecdCurve(states, { ...range, sigmaEv: sigma }) : uvVisCurve(states, { ...range, sigmaEv: sigma })), [states, range, sigma, ecd]);
  const theirs = useMemo(() => (measured ? (ecd ? normalizeSigned(measured, 1) : normalizeSpectrum(measured, 1)) : null), [measured, ecd]);
  const match = useMemo(() => (theirs ? matchCurves(curve, theirs, { signed: ecd }) : null), [curve, theirs, ecd]);
  useEffect(() => {
    setPick(null);
    setMeasured(null);
  }, [log]);
  useEffect(() => setMeasured(null), [ecd]);
  if (!states.length) return null;
  const homo = homoNumber(log);
  const W = 250;
  const H = 120;
  const L = 6;
  const R = 6;
  const T = 16;
  const B = 24;
  const maxEps = Math.max(...curve.map((c) => Math.abs(c[1])), 1e-9);
  const maxF = Math.max(...states.map((st) => Math.abs(strengthOf(st))), 1e-9);
  const x = (nm: number) => L + ((W - L - R) * (nm - range.from)) / (range.to - range.from);
  // absorption grows up from the axis; an ECD band grows either way from a zero line through the middle
  const zero = ecd ? T + (H - T - B) / 2 : H - B;
  const y = (frac: number) => zero - (ecd ? (H - T - B) / 2 : H - T - B) * frac;
  const inView = states.map((s, i) => ({ s, i })).filter(({ s }) => s.wavelengthNm >= range.from && s.wavelengthNm <= range.to);
  const path = curve.map(([nm, e], k) => `${k ? 'L' : 'M'}${x(nm).toFixed(1)},${y(e / maxEps).toFixed(1)}`).join(' ');
  const span = range.to - range.from;
  const step = span > 600 ? 200 : span > 250 ? 100 : 50;
  const ticks: number[] = [];
  for (let nm = Math.ceil(range.from / step) * step; nm <= range.to; nm += step) ticks.push(nm);
  const brightest = states.reduce((a, b) => (b.f > a.f ? b : a));
  const strongest = states.reduce((a, b) => (Math.abs(rotatoryStrength(b)) > Math.abs(rotatoryStrength(a)) ? b : a));
  const nearest = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    let best: { i: number; d: number } | null = null;
    for (const { s, i } of inView) {
      const d = Math.abs(x(s.wavelengthNm) - vx);
      if (d < 10 && (!best || d < best.d)) best = { i, d };
    }
    return best?.i ?? null;
  };
  const cur = pick !== null ? states[pick] : null;
  const table = [`State\tLabel\tWavelength (nm)\tEnergy (eV)\tf\tMain excitations`, ...states.map((s) => `${s.state}\t${s.label}\t${s.wavelengthNm}\t${s.energyEv}\t${s.f}\t${excitations(s, homo).slice(0, 3).map((e) => `${e.text} ${e.percent.toFixed(0)}%`).join(', ')}`)];
  return (
    <div className="uvvis">
      <h3 className="small">
        {ecd ? 'ECD' : 'UV-Vis'}: {states.length} excited state{states.length === 1 ? '' : 's'}
        {ecd
          ? Math.abs(strengthOf(strongest)) > 0 && (
              <span className="muted">
                {' '}
                · strongest Cotton effect at {strongest.wavelengthNm.toFixed(0)} nm (R = {rotatoryStrength(strongest).toFixed(1)})
              </span>
            )
          : brightest.f > 0 && <span className="muted"> · strongest at {brightest.wavelengthNm.toFixed(0)} nm (f = {brightest.f.toFixed(3)})</span>}
      </h3>
      {canEcd && (
        <div className="row-inline small ir-controls chart-kinds" id="uv-kinds">
          <button type="button" className={`link small${ecd ? '' : ' on'}`} id="uv-kind-abs" onClick={() => setWantEcd(false)} title="Absorption: how strongly the molecule absorbs at each wavelength">
            Absorption
          </button>
          <button
            type="button"
            className={`link small${ecd ? ' on' : ''}`}
            id="uv-kind-ecd"
            onClick={() => setWantEcd(true)}
            title="Electronic circular dichroism: the same states, but each band points up or down depending on how it twists circularly polarised light. The pattern of signs is what tells one enantiomer from the other, which is how an absolute configuration is assigned."
          >
            ECD
          </button>
        </div>
      )}
      <svg
        className="chart ir-chart uv-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Calculated UV-Vis spectrum, ${range.from} to ${range.to} nm: click a line to see its orbital excitations`}
        onClick={(e) => {
          const i = nearest(e);
          if (i !== null) setPick(i === pick ? null : i);
        }}
      >
        <defs>
          <linearGradient id="uv-rainbow" x1={x(380)} x2={x(750)} gradientUnits="userSpaceOnUse">
            {RAINBOW.map(([nm, c]) => (
              <stop key={nm} offset={(nm - 380) / 370} stopColor={c} />
            ))}
          </linearGradient>
        </defs>
        {range.to > 380 && range.from < 750 && <rect x={x(Math.max(380, range.from))} width={x(Math.min(750, range.to)) - x(Math.max(380, range.from))} y={H - B + 1} height={3} fill="url(#uv-rainbow)" opacity={0.85} />}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis" />
        {ecd && <line x1={L} x2={W - R} y1={zero} y2={zero} className="axis" />}
        {ticks.map((nm) => (
          <g key={nm}>
            <line x1={x(nm)} x2={x(nm)} y1={H - B} y2={H - B + 5} className="axis" />
            <text x={x(nm)} y={H - 6} className="tick" textAnchor={x(nm) < 14 ? 'start' : x(nm) > W - 14 ? 'end' : 'middle'}>{nm}</text>
          </g>
        ))}
        {(ecd ? Math.abs(strengthOf(strongest)) > 0 : brightest.f > 0) && <path d={`${path} L${x(range.to).toFixed(1)},${zero} L${x(range.from).toFixed(1)},${zero} Z`} className="area" />}
        {inView.map(({ s, i }) => {
          const v = strengthOf(s) / maxF;
          return (
            <line key={i} x1={x(s.wavelengthNm)} x2={x(s.wavelengthNm)} y1={zero} y2={y(v === 0 ? 0.02 : v + 0.02 * Math.sign(v))} className={`stick${pick === i ? ' on' : ''}${strengthOf(s) === 0 ? ' dark' : ''}`} data-state={s.state}>
              <title>{`State ${s.state} (${s.label}): ${s.wavelengthNm.toFixed(1)} nm, ${s.energyEv.toFixed(2)} eV, ${ecd ? `R = ${rotatoryStrength(s).toFixed(1)}` : `f = ${s.f}`}`}</title>
            </line>
          );
        })}
        {theirs && (
          <path
            d={theirs
              .filter(([nm]) => nm >= range.from && nm <= range.to)
              .map(([nm, v], k) => `${k ? 'L' : 'M'}${x(nm).toFixed(1)},${y(v).toFixed(1)}`)
              .join(' ')}
            className="measured"
          />
        )}
        <text x={L} y={T - 5} className="tick">{ecd ? 'Δε' : 'ε'}, calculated{theirs ? ' and measured' : ''}</text>
        <text x={W - R} y={T - 5} className="tick" textAnchor="end">nm</text>
      </svg>
      {cur && (
        <p className="small uv-detail">
          <b>State {cur.state}</b> ({cur.label}) {cur.wavelengthNm.toFixed(1)} nm · {cur.energyEv.toFixed(3)} eV · f = {cur.f}
          {canEcd && <> · R = {rotatoryStrength(cur).toFixed(1)}</>}
          <br />
          {excitations(cur, homo).map((e) => `${e.text} ${e.percent.toFixed(0)}%`).join(', ') || 'no excitations printed'}
          <br />
          <span className="muted">H→L 95% means 95% of this band is one electron jumping from the HOMO (highest occupied orbital) to the LUMO (lowest empty one); H−1 is the orbital below the HOMO, L+1 the one above the LUMO.</span>
        </p>
      )}
      {cur && <UvVisOrbitals log={log} state={cur} />}
      <div className="mode-table">
        <table>
          <thead>
            <tr><th>#</th><th>nm</th><th>eV</th><th>f</th>{canEcd && <th title="Rotatory strength in 10⁻⁴⁰ cgs: its sign is which way that ECD band points">R</th>}<th>Main</th></tr>
          </thead>
          <tbody>
            {states.map((s, i) => {
              const main = excitations(s, homo)[0];
              return (
                <tr key={i} className={pick === i ? 'on' : ''} onClick={() => setPick(pick === i ? null : i)} title={`${s.label}: click to see its excitations`}>
                  <td>{s.state}</td>
                  <td>{s.wavelengthNm.toFixed(1)}</td>
                  <td>{s.energyEv.toFixed(2)}</td>
                  <td>{s.f.toFixed(4)}</td>
                  {canEcd && <td>{rotatoryStrength(s).toFixed(1)}</td>}
                  <td>{main ? `${main.text} ${main.percent.toFixed(0)}%` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row-inline small ir-controls">
        <label htmlFor="uv-sigma" title="Band width: σ of each Gaussian band in eV (0.4 eV is GaussView's 0.333 eV half-width at half height)">Width (eV)</label>
        <input id="uv-sigma" type="number" min={0.05} max={1.5} step={0.05} value={sigma} onChange={(e) => setSigma(Math.min(1.5, Math.max(0.05, +e.target.value || 0.4)))} />
        <button
          type="button"
          className="link small ml-auto"
          onClick={() =>
            copy(
              [...table, '', `Wavelength (nm)\t${ecd ? 'Delta epsilon (L/mol/cm)' : 'Epsilon (L/mol/cm)'}`, ...curve.map(([nm, e]) => `${nm.toFixed(1)}\t${ecd ? e.toFixed(4) : e.toFixed(1)}`)].join('\n'),
              `the excited states and ${ecd ? 'ECD' : 'UV-Vis'} spectrum (paste into Excel)`,
            )
          }
        >
          Copy data
        </button>
      </div>
      <MeasuredRow
        id="uv-measured"
        measured={measured}
        label="Compare with a measured spectrum…"
        onOpen={(f) => void readMeasured(f, ['uv'], ecd ? 'a UV-Vis or ECD one' : 'a UV-Vis one', 'nm').then((m) => m && setMeasured(m))}
        onRemove={() => setMeasured(null)}
      >
        {match && !ecd && <MatchBadge id="uv-match" overlap={match.overlap} title="How much of one curve lies under the other, once both are scaled to the same height. A good calculation on the right molecule usually gets past 60%, but where the bands sit matters more than this number." />}
        {match && ecd && <MirrorVerdict id="uv-ecd" overlap={match.overlap} what="ECD" />}
      </MeasuredRow>
      {match && (
        <p className="small muted" id="uv-match-detail">
          {ecd ? <>Strongest band</> : <>λ<sub>max</sub></>} calculated {match.calculatedMax.toFixed(0)} nm
          {ecd && <> ({match.calculatedPeak > 0 ? 'positive' : 'negative'})</>}, measured {match.measuredMax.toFixed(0)} nm
          {ecd && <> ({match.measuredPeak > 0 ? 'positive' : 'negative'})</>}
          {Math.abs(match.shift) < 1 ? ' — the same band' : ` — ${Math.abs(match.shift).toFixed(0)} nm to the ${match.shift > 0 ? 'red' : 'blue'} of the calculated one`}.{' '}
          {ecd
            ? 'For ECD the signs are what matter: if the measured bands point the way the calculated ones do, the sample is the enantiomer you built, and if they are all turned over it is the other one. Check the bands line up first, because a sign comparison means nothing between bands that are not the same band.'
            : 'TD-DFT with a hybrid functional is normally out by 0.1–0.5 eV, which is tens of nm, so a shift of this size is expected; the shape and the order of the bands say more than the absolute positions.'}
        </p>
      )}
    </div>
  );
}

/** Show per-atom values on the 3D view while this toggle is on; the same output's other toggle replaces them. */
export function useShowOnAtoms(log: GaussianLog, title: string, build: () => { text: (string | null)[]; colors?: (string | null)[] }) {
  const current = useAnnotations((s) => s.current);
  const on = !!current && current.log === log && current.title === title;
  const show = useAnnotations((s) => s.show);
  // refresh the labels when what they show changes (scheme, reference…)
  useEffect(() => {
    if (on) show({ title, log, ...build() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, build]);
  return { on, toggle: () => show(on ? null : { title, log, ...build() }) };
}

/** NMR: shieldings and chemical shifts (vs. TMS), equivalent nuclei grouped; clicking a signal selects its atoms. */
export function NmrSection({ log }: { log: GaussianLog }) {
  const mol = useEditor((s) => s.mol);
  const [ref, setRef] = useState<Record<'H' | 'C', number>>(TMS_DEFAULT);
  const nmr = log.nmr ?? [];
  const peaks = useMemo(() => nmrPeaks(nmr, ref), [nmr, ref]);
  const build = useMemo(
    () => () => {
      const text: (string | null)[] = mol.atoms.map(() => null);
      for (const p of peaks) for (const a of p.atoms) if (a < text.length) text[a] = p.shift !== undefined ? `${p.shift.toFixed(p.element === 'H' ? 2 : 1)}` : null;
      return { text };
    },
    [peaks, mol.atoms],
  );
  const labels = useShowOnAtoms(log, 'NMR shifts', build);
  if (!nmr.length) return null;
  const select = (atoms: number[]) => useEditor.getState().setSelection(atoms);
  const rows = ['Signal\tAtoms\tShielding (ppm)\tShift (ppm)', ...peaks.map((p) => `${p.element}\t${p.atoms.map((a) => atomName(log, mol, a)).join(' ')}\t${p.shielding.toFixed(4)}\t${p.shift?.toFixed(3) ?? ''}`)];
  return (
    <div className="nmr">
      <h3 className="small">NMR: shifts vs. TMS</h3>
      <div className="mode-table">
        <table>
          <thead>
            <tr><th>Atoms</th><th>δ ppm</th><th>σ ppm</th></tr>
          </thead>
          <tbody>
            {peaks.map((p, k) => (
              <tr key={k} onClick={() => select(p.atoms)} title="Click to select these atoms">
                <td>
                  {p.atoms.map((a) => atomName(log, mol, a)).join(', ')}
                  {p.atoms.length > 1 && <span className="muted"> ({p.atoms.length}{p.element})</span>}
                </td>
                <td>{p.shift !== undefined ? p.shift.toFixed(p.element === 'H' ? 2 : 1) : '—'}</td>
                <td>{p.shielding.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-inline small ir-controls">
        <span title="Shielding of TMS at your level of theory: compute TMS the same way for accurate shifts">TMS σ</span>
        <label htmlFor="tms-h">H</label>
        <input id="tms-h" type="number" step={0.01} value={ref.H} onChange={(e) => setRef({ ...ref, H: +e.target.value || TMS_DEFAULT.H })} />
        <label htmlFor="tms-c">C</label>
        <input id="tms-c" type="number" step={0.01} value={ref.C} onChange={(e) => setRef({ ...ref, C: +e.target.value || TMS_DEFAULT.C })} />
      </div>
      <div className="row-inline small ir-controls">
        <label className="row-inline">
          <input type="checkbox" checked={labels.on} onChange={labels.toggle} /> Shifts on the atoms
        </label>
        <button type="button" className="link small ml-auto" onClick={() => copy(rows.join('\n'), 'the NMR shifts (paste into Excel)')}>
          Copy data
        </button>
      </div>
    </div>
  );
}

const SCHEME_NOTE: Record<ChargeScheme, string> = {
  Mulliken: 'Mulliken: always printed, but depends strongly on the basis set',
  APT: 'APT: from the frequency job (dipole derivatives)',
  ESP: 'ESP: fitted to the electrostatic potential (Pop=MK or CHelpG), good for force fields',
  Hirshfeld: 'Hirshfeld: small values, little basis-set dependence (Pop=Hirshfeld)',
  CM5: 'CM5: Hirshfeld scaled to reproduce dipoles (Pop=Hirshfeld)',
  NBO: 'NBO natural charges: robust, the usual choice for discussing bonding (Pop=NBO)',
};
const SCHEME_ORDER: ChargeScheme[] = ['NBO', 'CM5', 'ESP', 'Hirshfeld', 'APT', 'Mulliken'];

/** Atomic charges (Mulliken, ESP, NBO…): a table, and colours and values on the atoms in the 3D view. */
export function ChargesSection({ log }: { log: GaussianLog }) {
  const mol = useEditor((s) => s.mol);
  const schemes = SCHEME_ORDER.filter((k) => log.charges?.[k]?.length);
  const [scheme, setScheme] = useState<ChargeScheme | null>(null);
  const use = scheme && schemes.includes(scheme) ? scheme : schemes[0];
  const q = use ? log.charges[use]! : [];
  const range = Math.max(0.1, ...q.map(Math.abs));
  const build = useMemo(
    () => () => ({ text: mol.atoms.map((_, i) => (q[i] !== undefined ? `${q[i] > 0 ? '+' : ''}${q[i].toFixed(2)}` : null)), colors: mol.atoms.map((_, i) => (q[i] !== undefined ? divergingColor(q[i], range) : null)) }),
    [q, range, mol.atoms],
  );
  const labels = useShowOnAtoms(log, `${use} charges`, build);
  if (!use) return null;
  const rows = [`Atom\t${use} charge`, ...q.map((v, i) => `${atomName(log, mol, i)}\t${v}`)];
  const total = q.reduce((s, v) => s + v, 0);
  return (
    <div className="charges">
      <h3 className="small row-inline">
        Atomic charges
        {schemes.length > 1 ? (
          <select aria-label="Charge scheme" className="ml-auto" value={use} onChange={(e) => setScheme(e.target.value as ChargeScheme)}>
            {schemes.map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        ) : (
          <span className="muted ml-auto">{use}</span>
        )}
      </h3>
      <p className="small muted">{SCHEME_NOTE[use]}</p>
      <div className="mode-table">
        <table>
          <thead>
            <tr><th>Atom</th><th>Charge</th><th aria-hidden /></tr>
          </thead>
          <tbody>
            {q.map((v, i) => (
              <tr key={i} onClick={() => useEditor.getState().setSelection([i])} title="Click to select this atom">
                <td>{atomName(log, mol, i)}</td>
                <td>{v.toFixed(4)}</td>
                <td><span className="charge-bar" style={{ background: divergingColor(v, range), width: `${Math.max(4, (Math.abs(v) / range) * 60)}px` }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-inline small ir-controls">
        <label className="row-inline">
          <input type="checkbox" checked={labels.on} onChange={labels.toggle} /> Colour atoms by charge
        </label>
        <span className="muted" title="Sum of the charges">Σ {total.toFixed(3)}</span>
        <button type="button" className="link small ml-auto" onClick={() => copy(rows.join('\n'), `the ${use} charges (paste into Excel)`)}>
          Copy data
        </button>
      </div>
      {labels.on && (
        <div className="charge-legend small" aria-label={`Colour scale from −${range.toFixed(2)} (red) to +${range.toFixed(2)} (blue)`}>
          <span>−{range.toFixed(2)}</span>
          <span className="charge-ramp" style={{ background: `linear-gradient(90deg, ${divergingColor(-range, range)}, #ffffff, ${divergingColor(range, range)})` }} />
          <span>+{range.toFixed(2)}</span>
        </div>
      )}
    </div>
  );
}

const SCAN_NAME = { B: 'bond', A: 'angle', D: 'dihedral' } as const;

/**
 * Relaxed scan (opt=modredundant … S): energy against the scanned bond, angle or dihedral, one dot per optimised
 * point. Clicking a dot shows that geometry.
 */
export function ScanSection({ log, frame, onPick }: { log: GaussianLog; frame: number; onPick: (i: number) => void }) {
  const pts = useMemo(() => scanPoints(log), [log]);
  if (pts.length < 2) return null;
  const scan = log.scans[0];
  const unit = scan.kind === 'B' ? 'Å' : '°';
  const what = `${SCAN_NAME[scan.kind]} ${scan.atoms.map((a) => a + 1).join('-')}`;
  const W = 250;
  const H = 120;
  const L = 34;
  const R = 8;
  const T = 14;
  const B = 20;
  const xs = pts.map((p) => p.x);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const maxE = Math.max(...pts.map((p) => p.dE), 0.01);
  const x = (v: number) => L + ((W - L - R) * (v - x0)) / (x1 - x0 || 1);
  const y = (e: number) => T + ((H - T - B) * (maxE - e)) / maxE;
  const path = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.dE).toFixed(1)}`).join(' ');
  const digits = scan.kind === 'B' ? 2 : 0;
  const cur = pts.find((p) => p.frame === frame);
  const top = pts.reduce((a, b) => (b.dE > a.dE ? b : a));
  const rows = [`${what} (${unit})\tEnergy (kcal/mol, vs lowest)\tStep`, ...pts.map((p) => `${p.x.toFixed(4)}\t${p.dE.toFixed(3)}\t${p.frame + 1}`)];
  return (
    <div className="scan">
      <h3 className="small">
        Scan of the {what}: {pts.length} points
        <span className="muted"> · highest {top.dE.toFixed(1)} kcal/mol at {top.x.toFixed(digits === 0 ? 0 : 2)} {unit}</span>
      </h3>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Energy against the scanned ${what}: click a point to show that geometry`}>
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="grid" />
        <text x={L - 3} y={y(maxE) + 4} className="tick" textAnchor="end">{maxE.toFixed(maxE < 10 ? 1 : 0)}</text>
        <text x={L - 3} y={y(0) + 4} className="tick" textAnchor="end">0</text>
        <text x={L} y={H - 5} className="tick">{x0.toFixed(digits)}{unit}</text>
        <text x={W - R} y={H - 5} className="tick" textAnchor="end">{x1.toFixed(digits)}{unit}</text>
        <path d={path} className="line" />
        {pts.map((p) => (
          <circle key={p.frame} cx={x(p.x)} cy={y(p.dE)} r={p.frame === frame ? 4.5 : 3} className={p.frame === frame ? 'dot on' : 'dot'} onClick={() => onPick(p.frame)} data-frame={p.frame}>
            <title>{`${p.x.toFixed(digits + 2)} ${unit}: ${p.dE.toFixed(2)} kcal/mol (step ${p.frame + 1})`}</title>
          </circle>
        ))}
        {cur && <line x1={x(cur.x)} x2={x(cur.x)} y1={T} y2={H - B} className="cursor" />}
        <text x={W - R} y={T - 3} className="tick halo" textAnchor="end">ΔE, kcal/mol</text>
      </svg>
      <div className="row-inline small ir-controls">
        {cur ? <span>Showing {cur.x.toFixed(digits + 2)} {unit}, {cur.dE.toFixed(2)} kcal/mol</span> : <span className="muted">Click a point to see that geometry</span>}
        <button type="button" className="link small ml-auto" onClick={() => copy(rows.join('\n'), 'the scan (paste into Excel)')}>
          Copy data
        </button>
      </div>
    </div>
  );
}

/** What the NBO orbital types mean, for the row tooltips. */
const NBO_TYPE: Record<string, string> = {
  BD: 'bond',
  'BD*': 'antibond (empty)',
  LP: 'lone pair',
  LV: 'empty valence orbital',
  CR: 'core orbital',
  'RY*': 'Rydberg orbital (empty)',
  RY: 'Rydberg orbital',
  '3C': 'three-centre bond',
  '3C*': 'three-centre antibond',
  '3Cn': 'three-centre non-bonding',
};

/**
 * NBO's donor → acceptor table (second-order perturbation E(2)), strongest first; a row selects the donor's and the
 * acceptor's atoms so the interaction shows on the molecule.
 */
export function NboSection({ log }: { log: GaussianLog }) {
  const [min, setMin] = useState(1);
  const [picked, setPicked] = useState<number | null>(null);
  const all = log.nbo ?? [];
  const sorted = useMemo(() => all.map((x, i) => ({ ...x, i })).sort((a, b) => b.e2 - a.e2), [all]);
  if (!all.length) return null;
  const shown = sorted.filter((x) => x.e2 >= min);
  const spins = all.some((x) => x.spin);
  const pick = (x: (typeof sorted)[number]) => {
    setPicked(x.i);
    useEditor.getState().setSelection([...new Set([...x.donor.atoms, ...x.acceptor.atoms])]);
  };
  const rows = ['Donor\tAcceptor\tE(2) (kcal/mol)\tE(j)-E(i) (Hartree)\tF(i,j) (Hartree)' + (spins ? '\tSpin' : ''), ...sorted.map((x) => `${x.donor.label}\t${x.acceptor.label}\t${x.e2}\t${x.gap}\t${x.fock}${spins ? `\t${x.spin ?? ''}` : ''}`)];
  const kind = (t: string) => NBO_TYPE[t] ?? t;
  return (
    <div className="nbo" id="nbo-e2">
      <h3 className="small row-inline">
        NBO donor → acceptor
        <span className="muted ml-auto">E(2), kcal/mol</span>
      </h3>
      <p className="small muted">
        Electron density flowing from a filled orbital into an empty one, and how much that stabilises the molecule. Lone pair → antibond (LP → BD*) is the anomeric effect, or a hydrogen bond when the
        acceptor is on another molecule; bond → antibond (BD → BD*) is hyperconjugation. Click a row to see its atoms.
      </p>
      <div className="mode-table">
        <table>
          <thead>
            <tr><th>Donor</th><th>Acceptor</th><th>E(2)</th></tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.i} className={picked === x.i ? 'on' : ''} onClick={() => pick(x)} title={`${kind(x.donor.type)} → ${kind(x.acceptor.type)}; E(j)−E(i) ${x.gap} Ha, F(i,j) ${x.fock} Ha${x.spin ? `, ${x.spin} spin` : ''}. Click to select its atoms.`}>
                <td>{x.spin ? `${x.spin === 'alpha' ? 'α' : 'β'} ` : ''}{x.donor.label}</td>
                <td>{x.acceptor.label}</td>
                <td>{x.e2.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-inline small ir-controls">
        <label htmlFor="nbo-min" title="Hide weaker interactions">At least</label>
        <input id="nbo-min" type="number" min={0} step={0.5} value={min} onChange={(e) => setMin(Math.max(0, +e.target.value || 0))} />
        <span className="muted">
          kcal/mol · {shown.length} of {all.length}
        </span>
        <button type="button" className="link small ml-auto" onClick={() => copy(rows.join('\n'), 'the NBO interactions (paste into Excel)')}>
          Copy data
        </button>
      </div>
    </div>
  );
}
