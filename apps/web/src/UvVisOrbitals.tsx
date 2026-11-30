import { useMemo, useState } from 'react';
import { divergingColor, useEditor, useVolumes } from '@clausto/viewport';
import type { ExcitedState, FchkFile, GaussianLog } from '@clausto/io';
import { excitationSites, mainAtoms, onHeavyAtoms } from './excitationSites';
import { moKey, openFchk, orbitalLabel, showFromCheckpoint } from './checkpoint';
import { sampleOrbitals } from './samples';
import { useShowOnAtoms } from './ResultsMore';

/** The checkpoint on this tab when it is this output's molecule and orbitals. */
function useMatchingCheckpoint(log: GaussianLog): { tab: number; fchk: FchkFile; selected: string } | null {
  const tab = useEditor((s) => s.activeTab);
  const wave = useVolumes((s) => s.waves[tab]);
  if (!wave) return null;
  const f = wave.fchk;
  const atoms = log.frames[log.frames.length - 1]?.atoms ?? [];
  const occupied = log.orbitals.alphaOccupied.length;
  const same = f.atoms.length === atoms.length && f.atoms.every((a, i) => a.element === atoms[i].element) && (!occupied || f.alphaElectrons === occupied);
  return same ? { tab, fchk: f, selected: wave.selected } : null;
}

/** How strongly the band moves charge, in words a newcomer can use. */
function character(moved: number): string {
  if (moved >= 0.5) return 'a charge-transfer band: the electron ends up on a different part of the molecule';
  if (moved >= 0.25) return 'partly charge transfer: the electron moves over, but the two orbitals still overlap';
  return 'a local excitation: the electron stays on roughly the same atoms (typical of π→π* or n→π* on one group)';
}

/**
 * Under a picked UV-Vis state: which orbitals give the band. With the job's .fchk on this tab, each main excitation
 * can draw the orbital the electron leaves and the one it goes to, the atoms they sit on are named, and the charge
 * that moves can go on the atoms. Without it, how to get it (the sample has its own).
 */
export function UvVisOrbitals({ log, state }: { log: GaussianLog; state: ExcitedState }) {
  const mol = useEditor((s) => s.mol);
  const fileName = useEditor((s) => s.fileName);
  const cp = useMatchingCheckpoint(log);
  const [loading, setLoading] = useState(false);
  const sites = useMemo(() => (cp ? excitationSites(cp.fchk, state) : null), [cp?.fchk, state]);
  const heavy = useMemo(() => (sites && cp ? onHeavyAtoms(sites.delta, cp.fchk.atoms) : null), [sites, cp?.fchk]);
  const range = heavy ? Math.max(0.05, ...heavy.map(Math.abs)) : 1;
  const build = useMemo(
    () => () => ({
      text: mol.atoms.map((_, i) => (heavy && Math.abs(heavy[i] ?? 0) >= 0.02 ? `${heavy[i] > 0 ? '+' : '−'}${Math.abs(heavy[i]).toFixed(2)}` : null)),
      colors: mol.atoms.map((_, i) => (heavy && Math.abs(heavy[i] ?? 0) >= 0.02 ? divergingColor(heavy[i], range) : null)),
    }),
    [heavy, range, mol.atoms],
  );
  const labels = useShowOnAtoms(log, `Charge moved by state ${state.state}`, build);
  const name = (i: number) => `${mol.atoms[i]?.element ?? '?'}${i + 1}`;
  const main = state.transitions.filter((t) => !t.back).sort((a, b) => b.coefficient ** 2 - a.coefficient ** 2);
  const big = main.filter((t, k) => k === 0 || t.coefficient ** 2 / (main[0].coefficient ** 2 || 1) > 0.2).slice(0, 3);
  const sample = sampleOrbitals(fileName);

  if (!cp) {
    return (
      <div className="uv-orbitals" id="uv-orbitals">
        <p className="small muted">
          To see the orbitals behind this band (where the electron leaves and where it goes), load this job&rsquo;s orbitals: the <b>.fchk</b> file.
          {!sample && <> Make it from the checkpoint with <code>formchk job.chk job.fchk</code> (add <code>%chk=job.chk</code> to the input before running).</>}
        </p>
        <button
          type="button"
          className="small"
          id="uv-load-orbitals"
          disabled={loading}
          onClick={() => {
            if (!sample) {
              window.dispatchEvent(new Event('clausto:open'));
              return;
            }
            setLoading(true);
            void sample
              .load()
              .then((text) => openFchk(sample.file, text))
              .catch((e: Error) => useEditor.getState().say(`Could not load the orbitals: ${e.message}`))
              .finally(() => setLoading(false));
          }}
        >
          {loading ? 'Loading the orbitals…' : sample ? 'Load this sample’s orbitals' : 'Open the .fchk…'}
        </button>
      </div>
    );
  }

  const holeAt = heavy ? mainAtoms(heavy.map((d) => Math.max(0, -d))) : [];
  const electronAt = heavy ? mainAtoms(heavy.map((d) => Math.max(0, d))) : [];
  const draw = (index: number, beta?: boolean) => void showFromCheckpoint(cp.tab, moKey(beta ? 'beta' : 'alpha', index));
  return (
    <div className="uv-orbitals" id="uv-orbitals">
      <div className="small uv-orbitals-title">What gives this band</div>
      {big.map((t, k) => {
        const from = t.from - 1;
        const to = t.to - 1;
        const spin = t.beta ? 'beta' : 'alpha';
        // a closed-shell excitation counts both spins: 2c²
        const share = (cp.fchk.beta ? 1 : 2) * t.coefficient ** 2 * 100;
        return (
          <div className="uv-pair" key={k}>
            <span className="uv-share mono">{share.toFixed(0)}%</span>
            <button type="button" className={`uv-mo${cp.selected === moKey(spin, from) ? ' on' : ''}`} onClick={() => draw(from, t.beta)} title={`Draw MO ${t.from}, the orbital the electron leaves`} data-mo={t.from}>
              {orbitalLabel(cp.fchk, spin, from)} <span className="muted">({t.from})</span>
            </button>
            <span aria-hidden>→</span>
            <button type="button" className={`uv-mo${cp.selected === moKey(spin, to) ? ' on' : ''}`} onClick={() => draw(to, t.beta)} title={`Draw MO ${t.to}, the orbital the electron goes to`} data-mo={t.to}>
              {orbitalLabel(cp.fchk, spin, to)} <span className="muted">({t.to})</span>
            </button>
          </div>
        );
      })}
      {sites && (
        <>
          <p className="small uv-story" id="uv-story">
            The electron leaves mostly from <b>{holeAt.map((x) => name(x.atom)).join(', ') || '—'}</b> and arrives mostly on{' '}
            <b>{electronAt.map((x) => name(x.atom)).join(', ') || '—'}</b>. This is {character(sites.moved)}.
          </p>
          <div className="row-inline small ir-controls">
            <label className="row-inline" title="Red atoms lose electron density in this excitation, blue atoms gain it (hydrogens counted with their atom)">
              <input type="checkbox" id="uv-charge-labels" checked={labels.on} onChange={labels.toggle} /> Show where the charge goes on the atoms
            </label>
          </div>
          <p className="muted uv-note">Click an orbital to draw it (blue +, red −). Shares on atoms come from the orbital coefficients, a quick picture rather than a full analysis.</p>
        </>
      )}
    </div>
  );
}
