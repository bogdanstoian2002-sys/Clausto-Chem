import { useShownVolume, useVolumes } from '@clausto/viewport';
import { EyeIcon, EyeOffIcon, XIcon } from 'lucide-react';
import { isSigned } from '@clausto/io';
import { defaultIso } from './cube';

// the isovalue slider is logarithmic: 1e-4 … 0.5
const LO = Math.log10(1e-4);
const HI = Math.log10(0.5);
const fmt = (v: number) => (v >= 0.01 ? v.toFixed(3) : v.toExponential(1));

/** On the 3D view, top left: the surface from a .cube file, with its isovalue, opacity, orbital and visibility. */
export function VolumePanel() {
  const shown = useShownVolume();
  const { update, remove } = useVolumes.getState();
  if (!shown) return null;
  const { tab, volume: v } = shown;
  const label = v.cube.orbitals?.length ? `MO ${v.cube.orbitals[v.field] ?? ''}` : v.signed ? 'Orbital' : 'Density';
  return (
    <div className="volume-panel" role="group" aria-label="Surface from the cube file">
      <div className="row-inline">
        <b className="truncate" title={`${v.cube.title}\n${v.cube.comment}`}>
          {v.name}
        </b>
        <button type="button" className="icon-btn ml-auto" onClick={() => update(tab, { visible: !v.visible })} aria-label={v.visible ? 'Hide the surface' : 'Show the surface'} title={v.visible ? 'Hide the surface' : 'Show the surface'}>
          {v.visible ? <EyeIcon className="size-3.5" /> : <EyeOffIcon className="size-3.5" />}
        </button>
        <button type="button" className="icon-btn" onClick={() => remove(tab)} aria-label="Remove the surface" title="Remove the surface">
          <XIcon className="size-3.5" />
        </button>
      </div>
      {v.cube.fields.length > 1 ? (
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
        <span className="muted">
          {label} · {v.cube.n.join('×')} grid
        </span>
      )}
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
    </div>
  );
}
