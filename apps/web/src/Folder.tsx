import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useEditor } from '@clausto/viewport';
import { formula, fuzzyScore, type Vec3 } from '@clausto/core';
import { HARTREE_TO_EV, HARTREE_TO_KCAL, HARTREE_TO_KJ, bestEnergy, frontierOrbitals, moleculeFromLog, parseByName, parseGaussianLog, thermoInput, type ThermoInput } from '@clausto/io';
import { saveFile } from './save';
import { isTsSearch } from './modeTools';
import { openProfile } from './ProfileDialog';
import { DUPLICATE_KCAL, DUPLICATE_RMSD, conformerPopulations } from './boltzmann';
import { describeThermo, qhGibbs, useThermo, type ThermoSettings } from './thermoSettings';
import { openEnsemble } from './EnsembleDialog';
import { folderFiles, isDesktop, openNativeFolder, pickScript, pythonInfo, rereadFolder, runScript } from './desktop';

const STRUCTURE = /\.(xyz|gjf|com|mol|sdf)$/i;
const OUTPUT = /\.(log|out)$/i;

export interface FolderEntry {
  path: string;
  name: string;
  file: File;
  kind: 'output' | 'input';
  summary?: {
    status: 'normal' | 'error' | 'unfinished';
    /** The highest-level energy of the last geometry (post-HF if printed, else SCF). */
    energy?: number;
    /** Which method `energy` comes from, e.g. "RB3LYP" or "MP2". */
    method?: string;
    zpe?: number;
    enthalpy?: number;
    gibbs?: number;
    imaginary?: number;
    /** A transition state search (opt=ts). */
    ts?: boolean;
    steps: number;
    formula: string;
    gapEv?: number;
    /** Frequency-job data for the quasi-harmonic G (populations, energy profile). */
    thermo?: ThermoInput;
    /** Final geometry, to spot the same conformer twice. */
    geometry?: { elements: string[]; positions: Vec3[] };
  };
  error?: string;
}

interface FolderState {
  name: string;
  /** The folder's real path (desktop app only; browsers don't reveal it). */
  dir?: string;
  entries: FolderEntry[];
  loading: number; // files still being read
  active: string | null;
  setFolder: (name: string, files: File[], dir?: string) => Promise<void>;
  close: () => void;
  open: (path: string) => Promise<void>;
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Summarise one Gaussian output for the folder table. */
export function summarize(text: string): NonNullable<FolderEntry['summary']> {
  const log = parseGaussianLog(text);
  const jobs = log.terminations.length;
  const status = jobs && log.terminations.every(Boolean) ? 'normal' : log.terminations.includes(false) ? 'error' : 'unfinished';
  let f = '';
  let geometry: { elements: string[]; positions: Vec3[] } | undefined;
  try {
    const mol = moleculeFromLog(log);
    f = formula(mol, mol.atoms.map((_, i) => i));
    geometry = { elements: mol.atoms.map((a) => a.element), positions: mol.atoms.map((a) => a.position) };
  } catch {
    /* no geometry */
  }
  const best = bestEnergy(log);
  return {
    status,
    energy: best?.energy,
    method: best?.method,
    zpe: log.thermo.electronicPlusZPE,
    enthalpy: log.thermo.electronicPlusEnthalpy,
    gibbs: log.thermo.electronicPlusGibbs,
    ts: isTsSearch(log.routes[0] ?? ''),
    imaginary: log.modes.length ? log.modes.filter((m) => m.frequency < 0).length : undefined,
    steps: log.frames.length,
    formula: f,
    gapEv: frontierOrbitals(log).gapEv,
    thermo: thermoInput(log) ?? undefined,
    geometry,
  };
}

let generation = 0;

export const useFolder = create<FolderState>((set, get) => ({
  name: '',
  entries: [],
  loading: 0,
  active: null,
  setFolder: async (name, files, dir) => {
    const entries: FolderEntry[] = files
      .filter((f) => STRUCTURE.test(f.name) || OUTPUT.test(f.name))
      .map((file) => {
        const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        return { path, name: file.name, file, kind: OUTPUT.test(file.name) ? 'output' : 'input' } as FolderEntry;
      })
      .sort((a, b) => natural(a.path, b.path));
    const outputs = entries.filter((e) => e.kind === 'output');
    const gen = ++generation;
    set({ name, dir, entries, loading: outputs.length, active: null });
    useEditor.getState().say(`Folder ${name}: ${outputs.length} outputs, ${entries.length - outputs.length} inputs`);
    // read outputs a few at a time so the page stays responsive on big folders
    for (let k = 0; k < outputs.length; k += 4) {
      const batch = outputs.slice(k, k + 4);
      const done = await Promise.all(
        batch.map(async (e) => {
          try {
            return { ...e, summary: summarize(await e.file.text()) };
          } catch (err) {
            return { ...e, error: (err as Error).message };
          }
        }),
      );
      if (gen !== generation) return; // another folder was opened meanwhile
      const byPath = new Map(done.map((d) => [d.path, d]));
      set((s) => ({ entries: s.entries.map((e) => byPath.get(e.path) ?? e), loading: s.loading - batch.length }));
      await new Promise((r) => setTimeout(r, 0));
    }
  },
  close: () => {
    generation++;
    set({ name: '', dir: undefined, entries: [], loading: 0, active: null });
  },
  open: async (path) => {
    const e = get().entries.find((x) => x.path === path);
    if (!e) return;
    const st = useEditor.getState();
    try {
      const text = await e.file.text();
      if (e.kind === 'output') st.loadLog(parseGaussianLog(text), e.name);
      else st.load(parseByName(e.name, text), e.name);
      set({ active: path });
    } catch (err) {
      st.say(`Could not open ${e.name}: ${(err as Error).message}`);
    }
  },
}));

const UNITS = { 'kcal/mol': HARTREE_TO_KCAL, 'kJ/mol': HARTREE_TO_KJ, eV: HARTREE_TO_EV } as const;
type Unit = keyof typeof UNITS;

/** Relative values against the lowest present one, in `unit`. */
export function relativeTo(values: (number | undefined)[], unit: Unit): (number | undefined)[] {
  const present = values.filter((v): v is number => v !== undefined);
  if (!present.length) return values.map(() => undefined);
  const min = Math.min(...present);
  return values.map((v) => (v === undefined ? undefined : (v - min) * UNITS[unit]));
}

const csvCell = (v: unknown) => {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Input for choosing a folder (all browsers support webkitdirectory). */
export function useFolderPicker() {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      hidden
      multiple
      // @ts-expect-error non-standard but supported by every current browser
      webkitdirectory=""
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        const first = (files[0] as File & { webkitRelativePath?: string })?.webkitRelativePath ?? '';
        if (files.length) void useFolder.getState().setFolder(first.split('/')[0] || 'Folder', files);
        e.target.value = '';
      }}
    />
  );
  const pick = async () => {
    if (!isDesktop()) return ref.current?.click();
    // the desktop app uses the system dialog, so it knows the real folder (needed to run scripts there)
    const f = await openNativeFolder();
    if (f) await useFolder.getState().setFolder(f.name, folderFiles(f), f.dir);
  };
  return { input, pick };
}

/**
 * Quasi-harmonic G of each output and the Boltzmann populations of conformers: weighed by qh-G (as GoodVibes does)
 * at the temperature set under Results, duplicates left out.
 */
export function folderPopulations(outputs: FolderEntry[], thermo: ThermoSettings) {
  const qhG = outputs.map((e) => qhGibbs(e.summary?.thermo, thermo));
  const pop = conformerPopulations(
    outputs.map((e, i) => ({ formula: e.summary?.formula ?? '', method: e.summary?.method, energy: e.summary?.energy, gibbs: qhG[i], ts: e.summary?.ts, ok: e.summary?.status === 'normal', geometry: e.summary?.geometry })),
    thermo.temperature,
  );
  return { qhG, pop };
}

/** The folder panel: every output with status and relative energies; click to open, save the table as CSV. */
export function FolderPanel() {
  const { name, dir, entries, loading, active, open, close } = useFolder();
  const [filter, setFilter] = useState('');
  const [unit, setUnit] = useState<Unit>('kcal/mol');
  const [showInputs, setShowInputs] = useState(false);

  const outputs = useMemo(() => entries.filter((e) => e.kind === 'output'), [entries]);
  const dE = useMemo(() => relativeTo(outputs.map((e) => e.summary?.energy), unit), [outputs, unit]);
  const dG = useMemo(() => relativeTo(outputs.map((e) => e.summary?.gibbs), unit), [outputs, unit]);
  const hasG = dG.some((v) => v !== undefined);
  const thermo = useThermo();
  const { qhG, pop } = useMemo(() => folderPopulations(outputs, thermo), [outputs, thermo]);
  const hasPop = pop.some((p) => p.fraction !== undefined || p.duplicate);
  const dupCount = pop.filter((p) => p.duplicate).length;
  if (!name) return null;

  const rows = outputs.map((e, i) => ({ e, dE: dE[i], dG: dG[i], qhG: qhG[i], pop: pop[i] }));
  const shown = filter.trim() ? rows.filter((r) => fuzzyScore(filter, `${r.e.path} ${r.e.summary?.formula ?? ''}`) !== null) : rows;
  const inputs = entries.filter((e) => e.kind === 'input');
  const fmt = (v: number | undefined, d = 2) => (v === undefined ? '' : v.toFixed(d));

  const saveCsv = async () => {
    const header = ['file', 'formula', 'status', 'steps', 'method', 'E (Hartree)', 'E+ZPE (Hartree)', 'G (Hartree)', `dE (${unit})`, `dG (${unit})`, 'imaginary', 'gap (eV)', `qh-G (Hartree; ${describeThermo(thermo)})`, `population at ${thermo.temperature} K (%)`, 'population from', 'duplicate of'];
    const lines = [header.join(',')];
    for (const r of rows) {
      const s = r.e.summary;
      lines.push([r.e.path, s?.formula, s?.status ?? r.e.error, s?.steps, s?.method, s?.energy, s?.zpe, s?.gibbs, r.dE, r.dG, s?.imaginary, s?.gapEv, r.qhG, r.pop.fraction === undefined ? undefined : +(r.pop.fraction * 100).toFixed(2), r.pop.from === 'G' ? 'qh-G' : r.pop.from === 'E' ? 'dE' : undefined, r.pop.duplicate ? outputs[r.pop.duplicate.of].path : undefined].map(csvCell).join(','));
    }
    useEditor.getState().say(await saveFile(`${name}-energies.csv`, lines.join('\n') + '\n'));
  };

  return (
    <section className="folder">
      <h2>
        Folder: {name}
        <button className="link" style={{ float: 'right' }} onClick={close} title="Close the folder">Close</button>
      </h2>
      <p className="muted small">
        {outputs.length} outputs{inputs.length ? `, ${inputs.length} inputs` : ''}
        {loading > 0 ? ` · reading ${loading}…` : ''}. Click a row to open it.
      </p>
      <div className="row-inline">
        <input id="folder-filter" className="filter" placeholder="Filter files…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select aria-label="Energy unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
          {Object.keys(UNITS).map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
      </div>
      <div className="folder-table">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th title="Normal termination"><span aria-hidden="true">✓</span><span className="sr-only">Normal termination</span></th>
              <th title={`Energy relative to the lowest, ${unit}`}>ΔE</th>
              {hasG && <th title={`Gibbs energy relative to the lowest, ${unit}`}>ΔG</th>}
              <th title="Imaginary frequencies">Imag</th>
              {hasPop && (
                <th title={`Boltzmann population at ${thermo.temperature} K among conformers: outputs with the same formula and method (transition states apart), weighed by quasi-harmonic G when all have frequencies, else by E. Temperature and settings under Results › Free energy.`}>Pop.</th>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ e, dE: de, dG: dg, pop: p }) => (
              <tr key={e.path} className={e.path === active ? 'on' : ''} onClick={() => open(e.path)} title={`${e.path}${e.summary?.formula ? ` · ${e.summary.formula}` : ''}${e.summary?.energy !== undefined ? ` · E(${e.summary.method ?? 'SCF'}) = ${e.summary.energy} Eh` : ''}`}>
                <td className="file">{e.name.replace(OUTPUT, '')}</td>
                <td className={e.summary?.status === 'normal' ? 'good' : 'bad'}>{e.error ? '!' : !e.summary ? '…' : e.summary.status === 'normal' ? '✓' : e.summary.status === 'error' ? '✗' : '…'}</td>
                <td className="num">{fmt(de)}</td>
                {hasG && <td className="num">{fmt(dg)}</td>}
                <td className={`num ${(e.summary?.imaginary ?? 0) > 0 ? 'bad' : ''}`}>{e.summary?.imaginary ?? ''}</td>
                {hasPop &&
                  (p.duplicate ? (
                    <td className="num pop muted" title={`The same conformer as ${outputs[p.duplicate.of].name} (heavy-atom RMSD ${p.duplicate.rmsd.toFixed(3)} Å, ${p.duplicate.dE.toFixed(2)} kcal/mol higher), so it is left out of the populations`}>
                      = {outputs[p.duplicate.of].name.replace(OUTPUT, '')}
                    </td>
                  ) : (
                    <td className="num pop" title={p.fraction === undefined ? undefined : `${(p.fraction * 100).toFixed(1)}% of ${p.group} ${e.summary?.ts ? 'transition states' : 'conformers'} of ${e.summary?.formula}, from ${p.from === 'G' ? 'qh-G' : 'ΔE'} at ${thermo.temperature} K`}>
                      {p.fraction === undefined ? '' : `${(p.fraction * 100).toFixed(p.fraction < 0.001 ? 2 : 1)}%`}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dupCount > 0 && (
        <p className="muted small" id="folder-duplicates">
          {dupCount === 1 ? '1 output is' : `${dupCount} outputs are`} the same conformer as another (same shape within {DUPLICATE_RMSD} Å, energy within {DUPLICATE_KCAL} kcal/mol), marked = and left out of the populations.
        </p>
      )}
      {inputs.length > 0 && (
        <>
          <button className="link small" onClick={() => setShowInputs(!showInputs)}>
            {showInputs ? 'Hide' : 'Show'} {inputs.length} input/structure files
          </button>
          {showInputs && (
            <ul className="folder-inputs">
              {inputs.map((e) => (
                <li key={e.path} className={e.path === active ? 'on' : ''} onClick={() => open(e.path)}>
                  {e.path}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="row-inline" style={{ marginTop: 6 }}>
        <button id="folder-csv" onClick={saveCsv} disabled={loading > 0 || !outputs.length}>Save table (.csv)</button>
        <button id="folder-profile" onClick={openProfile} disabled={loading > 0 || !outputs.length} title="Put outputs in order (reactant, transition state, product) and draw the energy diagram">Energy profile…</button>
        <button id="folder-ensemble" onClick={openEnsemble} disabled={loading > 0 || !pop.some((p) => p.fraction !== undefined)} title="NMR shifts and spectra averaged over the conformers, weighted by their populations">Ensemble…</button>
      </div>
      {dir && isDesktop() ? (
        <ScriptRunner dir={dir} name={name} busy={loading > 0} />
      ) : (
        <p className="muted small">For custom reports (bond lengths, any property) over hundreds of files, use the ClaustoAPI Python scripts.</p>
      )}
    </section>
  );
}

/** Desktop only: run a ClaustoAPI script (built-in template or the user's own .py) over the open folder. */
function ScriptRunner({ dir, name, busy }: { dir: string; name: string; busy: boolean }) {
  const [info, setInfo] = useState<{ version: string | null; templates: string[] } | null>(null);
  const [script, setScript] = useState('energies');
  const [custom, setCustom] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => void pythonInfo().then(setInfo, () => setInfo({ version: null, templates: [] })), []);
  if (!info) return null;
  const chosen = custom ?? script;
  const run = async () => {
    setRunning(true);
    setResult(null);
    try {
      const r = await runScript(chosen, dir);
      setResult({ ok: r.ok, text: (r.stdout + (r.stderr ? `\n${r.stderr}` : '')).trim() });
      // pick up the report (and anything else the script wrote) in the table
      const f = await rereadFolder(dir);
      if (f) await useFolder.getState().setFolder(name, folderFiles(f), dir);
      useEditor.getState().say(r.ok ? `Script finished: ${chosen.split(/[\\/]/).pop()}` : 'The script failed: see the output in the folder panel');
    } catch (e) {
      setResult({ ok: false, text: String(e) });
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className="script-runner">
      <h3>Run a Python script on this folder</h3>
      {info.version ? (
        <p className="muted small">Using {info.version}. Reports are saved into the folder (.xlsx with openpyxl, otherwise .csv).</p>
      ) : (
        <p className="bad small">No Python 3 found. Install it from python.org (on Windows tick “Add python.exe to PATH”), then reopen Clausto.</p>
      )}
      <div className="row-inline">
        <select id="script-choice" aria-label="Script" value={custom ? '__custom' : script} onChange={(e) => (e.target.value === '__custom' ? void pickScript().then((p) => p && setCustom(p)) : (setCustom(null), setScript(e.target.value)))}>
          {info.templates.map((t) => (
            <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
          ))}
          <option value="__custom">{custom ? custom.split(/[\\/]/).pop() : 'My own script (.py)…'}</option>
        </select>
        <button id="run-script" onClick={run} disabled={running || busy || !info.version}>{running ? 'Running…' : 'Run'}</button>
      </div>
      {result && <pre className={`script-output ${result.ok ? '' : 'bad'}`}>{result.text || (result.ok ? 'Done.' : 'Failed with no output.')}</pre>}
    </div>
  );
}
