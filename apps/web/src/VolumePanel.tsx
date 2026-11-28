import { type VolumeEntry, type WaveEntry, useEditor, useShownVolume, useShownWave, useVolumes } from '@clausto/viewport';
import { DownloadIcon, EyeIcon, EyeOffIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type FchkFile, HARTREE_TO_EV, isSigned, writeCube } from '@clausto/io';
import { defaultIso } from './cube';
import { baseName, saveFile } from './save';
import { type Spin, forgetCheckpoint, isOpenShell, mapPotential, moKey, occupation, orbitalLabel, selectionLabel, showFromCheckpoint } from './checkpoint';

// the isovalue slider is logarithmic: 1e-4 … 0.5
const LO = Math.log10(1e-4);
const HI = Math.log10(0.5);
const fmt = (v: number) => (v >= 0.01 ? v.toFixed(3) : v.toExponential(1));
const ev = (h: number) => (h * HARTREE_TO_EV).toFixed(2);

/** Orbitals of a checkpoint as an energy ladder, highest on top, around the HOMO–LUMO gap; click one to draw it. */
function OrbitalLadder({ tab, wave }: { tab: number; wave: WaveEntry }) {
  const f: FchkFile = wave.fchk;
  const [all, setAll] = useState(false);
  const [spinPick, setSpin] = useState<Spin>('alpha');
  const spin: Spin = f.beta ? spinPick : 'alpha';
  const set = spin === 'beta' && f.beta ? f.beta : f.alpha;
  const nmo = set.energies.length;
  const occ = spin === 'beta' ? f.betaElectrons : f.alphaElectrons;
  const from = all ? 0 : Math.max(0, occ - 10);
  const to = all ? nmo : Math.min(nmo, occ + 10);
  const rows: number[] = [];
  for (let i = to - 1; i >= from; i--) rows.push(i);
  const list = useRef<HTMLDivElement>(null);
  const homoRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // show the frontier orbitals in the middle of the list
    const l = list.current;
    const h = homoRow.current;
    if (l && h) l.scrollTop = h.offsetTop - l.clientHeight / 2;
  }, [spin, all, tab]);
  const gap = occ > 0 && occ < nmo ? (set.energies[occ] - set.energies[occ - 1]) * HARTREE_TO_EV : undefined;
  return (
    <>
      <span className="muted">
        {[f.method, f.basisName].filter(Boolean).join('/')}
        {gap !== undefined && ` · gap ${gap.toFixed(2)} eV`}
      </span>
      {f.beta && (
        <div className="seg" role="group" aria-label="Spin">
          {(['alpha', 'beta'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={spin === s} onClick={() => setSpin(s)}>
              {s === 'alpha' ? 'α orbitals' : 'β orbitals'}
            </button>
          ))}
        </div>
      )}
      <div className="mo-ladder" ref={list} role="listbox" aria-label="Orbitals">
        {rows.map((i) => {
          const key = moKey(spin, i);
          const n = occupation(f, spin, i);
          const label = orbitalLabel(f, spin, i);
          return (
            <button
              key={key}
              ref={i === occ - 1 ? homoRow : undefined}
              type="button"
              role="option"
              aria-selected={wave.selected === key}
              className={`mo-row${n ? ' occ' : ''}${i === occ - 1 || i === occ ? ' frontier' : ''}`}
              data-mo={i + 1}
              title={`MO ${i + 1}: ${set.energies[i].toFixed(5)} hartree, ${n} electron${n === 1 ? '' : 's'}`}
              onClick={() => void showFromCheckpoint(tab, key)}
            >
              <span className="mo-label">{label}</span>
              <span className="mo-num">{i + 1}</span>
              <span className="mo-e">{ev(set.energies[i])}</span>
              <span className="mo-occ" aria-hidden>
                {n === 2 ? '↑↓' : n === 1 ? (spin === 'beta' ? '↓' : '↑') : ''}
              </span>
            </button>
          );
        })}
      </div>
      <div className="row-inline">
        {nmo > 20 && (
          <button type="button" className="link-btn" onClick={() => setAll(!all)}>
            {all ? 'Frontier only' : `All ${nmo}`}
          </button>
        )}
        <span className="muted ml-auto">eV</span>
      </div>
      <div className="seg" role="group" aria-label="Density">
        <button type="button" aria-pressed={wave.selected === 'density'} onClick={() => void showFromCheckpoint(tab, 'density')}>
          Density
        </button>
        {isOpenShell(f) && (
          <button type="button" aria-pressed={wave.selected === 'spin'} onClick={() => void showFromCheckpoint(tab, 'spin')}>
            Spin density
          </button>
        )}
      </div>
      <label className="row-inline" title="More points: a smoother surface, but slower to compute">
        <span>Grid</span>
        <select id="grid-quality" value={wave.quality} onChange={(e) => void showFromCheckpoint(tab, wave.selected, e.target.value as WaveEntry['quality'])}>
          <option value="coarse">Coarse (fast)</option>
          <option value="medium">Medium</option>
          <option value="fine">Fine (slow)</option>
        </select>
      </label>
      {wave.progress !== undefined && (
        <div className="mo-progress" role="status">
          Computing {selectionLabel(f, wave.selected)}… {Math.round(wave.progress * 100)}%
          <progress max={1} value={wave.progress} />
        </div>
      )}
    </>
  );
}

/** The red → blue scale of a mapped potential, its ends, and the ± range to edit. */
function ColorScale({ range, onRange }: { range: number; onRange: (r: number) => void }) {
  return (
    <div className="esp-scale">
      <div className="esp-bar" aria-hidden />
      <div className="row-inline esp-ends">
        <span className="mono">−{range}</span>
        <span className="mono ml-auto">+{range}</span>
      </div>
      <label className="row-inline">
        <span>Range ±</span>
        <input
          id="esp-range"
          type="number"
          min={0.001}
          max={1}
          step={0.005}
          value={range}
          onChange={(e) => {
            const r = +e.target.value;
            if (r > 0) onRange(r);
          }}
        />
        <span className="muted">a.u.</span>
      </label>
    </div>
  );
}

/** Colour the density surface by the electrostatic potential: the switch, the colour scale and its range. */
function EspControls({ tab, wave, v }: { tab: number; wave: WaveEntry; v: VolumeEntry }) {
  const { update, updateWave } = useVolumes.getState();
  const on = !!wave.esp;
  const stale = on && (!v.mapped || v.mapped.iso !== v.iso);
  const busy = wave.espProgress !== undefined;
  useEffect(() => {
    if (!stale || busy) return;
    // after the isovalue settles, compute the potential on the new surface (one at a time)
    const t = setTimeout(() => void mapPotential(tab), 350);
    return () => clearTimeout(t);
  }, [stale, busy, tab, v.iso]);
  const range = v.mapped?.range;
  return (
    <>
      <label className="row-inline" title="The electrostatic potential on the density surface: red where it is negative (electron rich), blue where it is positive">
        <input
          id="esp-toggle"
          type="checkbox"
          checked={on}
          onChange={(e) => {
            updateWave(tab, { esp: e.target.checked });
            if (!e.target.checked) update(tab, { mapped: undefined });
          }}
        />
        Colour by potential (MEP)
      </label>
      {on && wave.espProgress !== undefined && (
        <div className="mo-progress" role="status">
          Computing the potential… {Math.round(wave.espProgress * 100)}%
          <progress max={1} value={wave.espProgress} />
        </div>
      )}
      {on && range !== undefined && v.mapped && <ColorScale range={range} onRange={(r) => v.mapped && update(tab, { mapped: { ...v.mapped, range: r } })} />}
    </>
  );
}

/** On the 3D view, top left: the surface from a .cube or .fchk file, with its isovalue, opacity, orbital and visibility. */
export function VolumePanel() {
  const shown = useShownVolume();
  const shownWave = useShownWave();
  const { update, remove } = useVolumes.getState();
  if (!shown && !shownWave) return null;
  const tab = shownWave?.tab ?? shown!.tab;
  const v = shown?.volume;
  const wave = shownWave?.wave;
  const name = wave?.name ?? v!.name;
  const label = v?.cube.orbitals?.length ? `MO ${v.cube.orbitals[v.field] ?? ''}` : v?.signed ? 'Orbital' : 'Density';
  return (
    <div className="volume-panel" role="group" aria-label={wave ? 'Orbitals from the checkpoint' : 'Surface from the cube file'}>
      <div className="row-inline">
        <b className="truncate" title={v ? `${v.cube.title}\n${v.cube.comment}` : name}>
          {name}
        </b>
        {v && (
          <button
            type="button"
            className="icon-btn ml-auto"
            onClick={() => {
              // e.g. water-homo.cube, or the cube's own name
              const what = wave && v.source ? (v.source === 'density' ? 'density' : v.source === 'spin' ? 'spin' : selectionLabel(wave.fchk, v.source).split(' ')[0].toLowerCase().replace('−', '-')) : '';
              const file = what ? `${baseName(name)}-${what}.cube` : name.replace(/\.cub$/i, '.cube');
              void saveFile(file, writeCube(v.cube, v.field)).then((msg) => useEditor.getState().say(msg));
            }}
            aria-label="Save the grid as a .cube file"
            title="Save the grid as a .cube file (for GaussView, VMD…)"
          >
            <DownloadIcon className="size-3.5" />
          </button>
        )}
        {v && (
          <button type="button" className="icon-btn" onClick={() => update(tab, { visible: !v.visible })} aria-label={v.visible ? 'Hide the surface' : 'Show the surface'} title={v.visible ? 'Hide the surface' : 'Show the surface'}>
            {v.visible ? <EyeIcon className="size-3.5" /> : <EyeOffIcon className="size-3.5" />}
          </button>
        )}
        <button
          type="button"
          className={`icon-btn${v ? '' : ' ml-auto'}`}
          onClick={() => {
            forgetCheckpoint(tab);
            remove(tab);
          }}
          aria-label="Remove the surface"
          title="Remove the surface"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {wave ? (
        <OrbitalLadder tab={tab} wave={wave} />
      ) : v && v.cube.fields.length > 1 ? (
        <select
          aria-label="Orbital"
          value={v.field}
          onChange={(e) => {
            const field = +e.target.value;
            const signed = isSigned(v.cube.fields[field]);
            update(tab, { field, signed, iso: signed === v.signed ? v.iso : defaultIso(signed) });
          }}
        >
          {v.cube.fields.map((_, k) => (
            <option key={k} value={k}>
              MO {v.cube.orbitals?.[k] ?? k + 1}
            </option>
          ))}
        </select>
      ) : (
        v && (
          <span className="muted">
            {label} · {v.cube.n.join('×')} grid
          </span>
        )
      )}
      {wave && v?.source === 'density' && <EspControls tab={tab} wave={wave} v={v} />}
      {v?.mapGrid && (
        <>
          <div className="row-inline">
            <span className="truncate mapped-name" title={v.mapGrid.name}>
              Coloured by {v.mapGrid.name}
            </span>
            <button type="button" className="icon-btn ml-auto" onClick={() => update(tab, { mapGrid: undefined })} aria-label="Remove the colours" title="Remove the colours">
              <XIcon className="size-3.5" />
            </button>
          </div>
          <ColorScale range={v.mapGrid.range} onRange={(r) => v.mapGrid && update(tab, { mapGrid: { ...v.mapGrid, range: r } })} />
        </>
      )}
      {v && (
        <>
          <label className="row-inline" title={v.signed ? 'Surfaces at +value (blue) and −value (red)' : 'Surface at this density'}>
            <span>Isovalue</span>
            <input
              id="iso-slider"
              type="range"
              min={0}
              max={1000}
              value={Math.round(((Math.log10(v.iso) - LO) / (HI - LO)) * 1000)}
              onChange={(e) => update(tab, { iso: 10 ** (LO + ((HI - LO) * +e.target.value) / 1000) })}
            />
            <span className="mono" id="iso-value">
              {v.signed ? '±' : ''}
              {fmt(v.iso)}
            </span>
          </label>
          <label className="row-inline">
            <span>Opacity</span>
            <input type="range" min={0.2} max={1} step={0.05} value={v.opacity} onChange={(e) => update(tab, { opacity: +e.target.value })} />
          </label>
        </>
      )}
    </div>
  );
}
