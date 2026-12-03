import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { ArrowDownIcon, ArrowUpIcon, ChartNoAxesColumnIcon, PlusIcon, XIcon } from 'lucide-react';
import { openTabs, tabLog, useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { Button } from './components/ui/button';
import { copy } from './clipboard';
import { saveFile } from './save';
import { useFolder } from './Folder';
import { ThermoControls } from './ThermoSection';
import { describeThermo, thermoOptions, useThermo } from './thermoSettings';
import { energySpan, eyring, formatDuration, formatRate, highestBarrier } from './kinetics';
import { HARTREE_TO_KCAL } from '@clausto/io';
import {
  KINDS,
  PAPER,
  applyThermo,
  isTs,
  relativeEnergies,
  UNITS,
  countsFromFormula,
  kindsAvailable,
  labelFrom,
  profileSvg,
  profileTable,
  profileWarnings,
  sourceFromLog,
  type EnergyKind,
  type ProfileColors,
  type ProfileSource,
  type ProfileStep,
  type Unit,
} from './profile';

/** Open the reaction energy profile from anywhere (Results, the folder panel, search). */
export const openProfile = () => window.dispatchEvent(new Event('clausto:profile'));

/** The outputs that can go in the profile: open tabs with a Gaussian output, then the open folder's outputs. */
function gatherSources(): ProfileSource[] {
  const s = useEditor.getState();
  const out: ProfileSource[] = [];
  const tabNames = new Set<string>();
  for (const t of openTabs(s)) {
    const log = tabLog(t.id);
    if (!log) continue;
    const src = sourceFromLog(`tab:${t.id}`, t.fileName, log);
    if (src.energies.E === undefined) continue;
    out.push(src);
    tabNames.add(t.fileName);
  }
  for (const e of useFolder.getState().entries) {
    const m = e.summary;
    if (e.kind !== 'output' || !m || m.energy === undefined || tabNames.has(e.name)) continue;
    out.push({ key: `folder:${e.path}`, name: e.path, energies: { E: m.energy, ZPE: m.zpe, H: m.enthalpy, G: m.gibbs }, atoms: countsFromFormula(m.formula), ts: !!m.ts, method: m.method, thermo: m.thermo });
  }
  return out;
}

interface ProfileStore {
  steps: ProfileStep[];
  /** Picked by hand; otherwise the best one every state has. */
  kind: EnergyKind | null;
  unit: Unit;
  /** Read the states as a catalytic cycle (energy span, turnover frequency). */
  cycle: boolean;
  set: (p: Partial<Omit<ProfileStore, 'set'>>) => void;
}
const useProfile = create<ProfileStore>((set) => ({ steps: [], kind: null, unit: 'kcal/mol', cycle: false, set: (p) => set(p) }));

/** Set the states (and energy) the profile opens with, e.g. for a sample; outputs are `tab:<id>` keys. */
export function presetProfile(steps: ProfileStep[], kind: EnergyKind | null = null) {
  useProfile.setState({ steps, kind });
}

/** The page's own colours, so the diagram matches light and dark themes. */
function pageColors(): ProfileColors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { ink: v('--foreground', PAPER.ink), muted: v('--muted-foreground', PAPER.muted), grid: v('--border', PAPER.grid), level: v('--foreground', PAPER.level), ts: v('--primary', PAPER.ts) };
}

async function svgToPng(svg: string, width: number, height: number, scale = 3): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((ok, fail) => {
      img.onload = ok;
      img.onerror = () => fail(new Error('could not draw the diagram'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const g = canvas.getContext('2d')!;
    g.scale(scale, scale);
    g.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('could not make the picture');
    return blob.arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reaction energy profile: pick the states in order (each one or more outputs), see and save the diagram. */
export function ProfileDialog() {
  const [open, setOpen] = useState(false);
  const [raw, setSources] = useState<ProfileSource[]>([]);
  const thermo = useThermo();
  const sources = useMemo(() => applyThermo(raw, thermoOptions(thermo)), [raw, thermo]);
  const { steps, kind: picked, unit, cycle, set } = useProfile();

  useEffect(() => {
    const show = () => {
      const src = gatherSources();
      const keys = new Set(src.map((s) => s.key));
      // keep the states from last time, minus outputs that were closed since
      let kept = useProfile.getState().steps.map((s) => ({ ...s, parts: s.parts.filter((k) => keys.has(k)) })).filter((s) => s.parts.length);
      if (!kept.length) {
        const tabs = src.filter((s) => s.key.startsWith('tab:'));
        const first = tabs.length ? tabs : src.slice(0, 8);
        kept = first.map((s) => ({ label: labelFrom(s.name.split('/').pop() ?? s.name), parts: [s.key] }));
      }
      setSources(src);
      set({ steps: kept });
      setOpen(true);
    };
    window.addEventListener('clausto:profile', show);
    return () => window.removeEventListener('clausto:profile', show);
  }, [set]);

  const kinds = useMemo(() => kindsAvailable(steps, sources), [steps, sources]);
  const kind: EnergyKind = picked && kinds.includes(picked) ? picked : (kinds[0] ?? 'E');
  const drawing = useMemo(() => (open && steps.length ? profileSvg(steps, sources, kind, unit, pageColors()) : null), [open, steps, sources, kind, unit]);
  const warnings = useMemo(() => profileWarnings(steps, sources), [steps, sources]);
  const kinetics = useMemo(() => {
    if ((kind !== 'G' && kind !== 'qhG') || steps.length < 2) return null;
    const rel = relativeEnergies(steps, sources, kind, 'kcal/mol');
    if (rel.some((v) => v === undefined)) return null;
    const e = rel as number[];
    const ts = steps.map((s) => isTs(s, sources));
    // G is at the temperature the files printed it at; qh-G at the one chosen
    const fileT = sources.find((s) => s.thermo?.fileTemperature)?.thermo?.fileTemperature ?? 298.15;
    const T = kind === 'qhG' ? thermo.temperature : fileT;
    return { T, barrier: highestBarrier(e, ts), span: steps.length >= 3 ? energySpan(e, ts, T) : null };
  }, [kind, steps, sources, thermo.temperature]);
  const inUnit = (kcal: number) => `${((kcal / HARTREE_TO_KCAL) * UNITS[unit]).toFixed(unit === 'eV' ? 3 : 1)} ${unit}`;
  const byKey = useMemo(() => new Map(sources.map((s) => [s.key, s])), [sources]);

  const update = (i: number, p: Partial<ProfileStep>) => set({ steps: steps.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    set({ steps: next });
  };
  const addStep = (key: string) => {
    const s = byKey.get(key);
    if (s) set({ steps: [...steps, { label: labelFrom(s.name.split('/').pop() ?? s.name), parts: [key] }] });
  };
  const fileBase = 'reaction-profile';
  const save = async (fmt: 'svg' | 'png') => {
    const paper = profileSvg(steps, sources, kind, unit, PAPER);
    try {
      const data = fmt === 'svg' ? paper.svg : await svgToPng(paper.svg, paper.width, paper.height);
      useEditor.getState().say(await saveFile(`${fileBase}.${fmt}`, data));
    } catch (e) {
      useEditor.getState().say(`Could not save the profile: ${(e as Error).message}`);
    }
  };
  const sourceOptions = (exclude: string[] = []) =>
    sources
      .filter((s) => !exclude.includes(s.key))
      .map((s) => (
        <option key={s.key} value={s.key}>
          {s.name}
          {s.ts ? ' (TS)' : ''}
        </option>
      ));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[min(90vh,760px)] max-w-5xl flex-col gap-0 overflow-hidden p-0" aria-describedby="profile-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <ChartNoAxesColumnIcon className="size-4 text-primary" /> Reaction energy profile
          </DialogTitle>
          <DialogDescription id="profile-desc" className="mt-1 text-xs">
            Each state&rsquo;s energy relative to the first. A state can add up several outputs (a catalyst and a substrate computed apart), so every state has the same atoms.
          </DialogDescription>
        </div>
        {!sources.length ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">Open two or more finished Gaussian outputs (or a folder of them) to compare their energies.</p>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[300px_minmax(0,1fr)] md:overflow-hidden">
            <div className="profile-states min-h-0 space-y-2 border-b border-border p-3 md:overflow-y-auto md:border-r md:border-b-0" id="profile-states">
              {steps.map((s, i) => (
                <div key={i} className="profile-state">
                  <div className="row-inline">
                    <span className="profile-num">{i + 1}</span>
                    <input aria-label={`Name of state ${i + 1}`} className="profile-label h-7 rounded-md border border-input bg-background text-foreground" value={s.label} onChange={(e) => update(i, { label: e.target.value })} />
                    <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move state ${i + 1} up`} title="Move up"><ArrowUpIcon className="size-3.5" /></button>
                    <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={`Move state ${i + 1} down`} title="Move down"><ArrowDownIcon className="size-3.5" /></button>
                    <button type="button" className="icon-btn" onClick={() => set({ steps: steps.filter((_, k) => k !== i) })} aria-label={`Remove state ${i + 1}`} title="Remove this state"><XIcon className="size-3.5" /></button>
                  </div>
                  <div className="profile-parts">
                    {s.parts.map((k, j) => (
                      <span key={k} className="profile-part" title={byKey.get(k)?.name}>
                        {j > 0 && <span className="muted">+ </span>}
                        {(byKey.get(k)?.name ?? k).split('/').pop()}
                        {s.parts.length > 1 && (
                          <button type="button" onClick={() => update(i, { parts: s.parts.filter((x) => x !== k) })} aria-label={`Take ${byKey.get(k)?.name} out of state ${i + 1}`}><XIcon className="size-3" /></button>
                        )}
                      </span>
                    ))}
                    <select className="profile-add-part h-6 rounded-md border border-input bg-background text-foreground" aria-label={`Add an output to state ${i + 1}`} value="" onChange={(e) => e.target.value && update(i, { parts: [...s.parts, e.target.value] })} title="Add another output to this state (e.g. the other reactant)">
                      <option value="">+ add</option>
                      {sourceOptions(s.parts)}
                    </select>
                  </div>
                </div>
              ))}
              <div className="row-inline small">
                <PlusIcon className="size-3.5 text-muted-foreground" />
                <select id="profile-add-step" className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-foreground flex-1" aria-label="Add a state" value="" onChange={(e) => e.target.value && addStep(e.target.value)}>
                  <option value="">Add a state…</option>
                  {sourceOptions()}
                </select>
              </div>
            </div>
            <div className="flex min-h-0 flex-col gap-2 p-3 md:overflow-y-auto">
              <div className="row-inline small flex-wrap">
                <label htmlFor="profile-kind">Energy</label>
                <select id="profile-kind" className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-foreground" value={kind} onChange={(e) => set({ kind: e.target.value as EnergyKind })} disabled={!kinds.length}>
                  {KINDS.filter((k) => kinds.includes(k.kind)).map((k) => (
                    <option key={k.kind} value={k.kind}>{`${k.label} (${k.symbol})`}</option>
                  ))}
                  {!kinds.length && <option value="E">No energy every state has</option>}
                </select>
                <select id="profile-unit" className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-foreground" aria-label="Unit" value={unit} onChange={(e) => set({ unit: e.target.value as Unit })}>
                  {Object.keys(UNITS).map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </div>
              {drawing ? (
                <div className="profile-chart" id="profile-chart" dangerouslySetInnerHTML={{ __html: drawing.svg }} />
              ) : (
                <p className="muted small">Add states to draw the profile.</p>
              )}
              {kinds.length > 0 && kinds[0] !== 'G' && steps.length > 0 && <p className="muted small">Gibbs energies need a frequency job (freq) on every output.</p>}
              {kind === 'qhG' && (
                <>
                  <ThermoControls idPrefix="profile-thermo" />
                  <p className="muted small">Quasi-harmonic G recomputed from each output's frequencies ({describeThermo(thermo)}); 1 M adds the same correction to every molecule, so it changes steps where molecules join or split.</p>
                </>
              )}
              {warnings.map((w) => (
                <p key={w} className="bad-text small">{w}</p>
              ))}
              {kinetics?.barrier && (
                <div className="small profile-kinetics" id="profile-kinetics">
                  <p>
                    Highest barrier <b>{inUnit(kinetics.barrier.barrier)}</b>, {steps[kinetics.barrier.from].label} → {steps[kinetics.barrier.ts].label}: k = {formatRate(eyring(kinetics.barrier.barrier, kinetics.T))}, half-life{' '}
                    {formatDuration(Math.LN2 / eyring(kinetics.barrier.barrier, kinetics.T))} at {kinetics.T} K (Eyring, first order).
                  </p>
                  {steps.length >= 3 && (
                    <label className="row-inline" title="The last state is the first one again plus the product: the energy span model (Kozuch and Shaik) then gives the turnover frequency">
                      <input type="checkbox" id="profile-cycle" checked={cycle} onChange={(e) => set({ cycle: e.target.checked })} />
                      Catalytic cycle (the last state is the catalyst again, with the product)
                    </label>
                  )}
                  {cycle && kinetics.span && (
                    <p id="profile-span">
                      Energy span <b>{inUnit(kinetics.span.span)}</b> between {steps[kinetics.span.tdi].label} and {steps[kinetics.span.tdts].label}
                      {kinetics.span.tdts < kinetics.span.tdi ? ' (in the next turn)' : ''}: TOF {formatRate(kinetics.span.tof)} at {kinetics.T} K.
                      {kinetics.span.reaction > 0 ? ' The cycle goes uphill overall, so it cannot turn over on its own.' : ''}
                    </p>
                  )}
                </div>
              )}
              <div className="row-inline small flex-wrap gap-2">
                <Button size="sm" variant="outline" id="profile-copy" onClick={() => copy(profileTable(steps, sources, kind, unit), 'the profile (paste into Excel)')} disabled={!steps.length}>Copy table</Button>
                <Button size="sm" variant="outline" id="profile-svg" onClick={() => void save('svg')} disabled={!steps.length} title="For papers and slides: scales without blurring">Save .svg</Button>
                <Button size="sm" variant="outline" id="profile-png" onClick={() => void save('png')} disabled={!steps.length}>Save .png</Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
