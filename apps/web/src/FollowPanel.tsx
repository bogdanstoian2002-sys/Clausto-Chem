import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { TRACK_UNIT, pathChanges, trackKind, trackSeries, type PathChange, type TrackKind } from '@clausto/core';
import { useEditor } from '@clausto/viewport';
import type { GaussianLog } from '@clausto/io';
import { XIcon } from 'lucide-react';
import { copy } from './clipboard';
import { niceStep, niceTicks, tickDigits } from './chartTicks';

/** How many measurements can be followed at once: the palette, and as many lines as a small chart stays readable with. */
const MAX_TRACKS = 4;

/**
 * Looking for the bonds that changed means a distance for every pair in a few frames, which is fine for a molecule
 * and not for a trajectory of a solvated box. Above this many atoms it waits to be asked.
 */
const AUTO_ATOM_LIMIT = 1500;

interface Track {
  key: string;
  idx: number[];
  kind: TrackKind;
  label: string;
  values: (number | undefined)[];
}

const KIND_NAME: Record<TrackKind, string> = { distance: 'distance', angle: 'angle', dihedral: 'dihedral' };

/**
 * Following a measurement along the path: pick two, three or four atoms and watch the distance, angle or dihedral
 * across every frame, next to the energy.
 *
 * The energy against the step number says how far the reaction got; it does not say what happened. That is
 * geometric, and before this the only way to get it was to step through eighty frames with the measure tool,
 * writing numbers down. The bonds that break and form are offered without being asked for, because on a path
 * nobody has looked at yet they are the question.
 */
export function FollowPanel({ log, frame, onPick }: { log: GaussianLog; frame: number; onPick: (i: number) => void }) {
  const selection = useEditor((s) => s.selection);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [asked, setAsked] = useState(false);
  const atoms = log.frames[0]?.atoms ?? [];
  const big = atoms.length > AUTO_ATOM_LIMIT;

  const name = (i: number) => `${atoms[i]?.element ?? '?'}${i + 1}`;
  const labelOf = (idx: number[]) => idx.map(name).join('–');

  /**
   * What to offer. A bond that breaks or forms is the answer on a reaction path, so that is looked for first; an
   * ordinary optimization breaks nothing, and there the question is which bond moved most, so the threshold drops
   * to 0.05 Å and the chips say "moved" instead. Either way the path opens on something, rather than on a prompt.
   */
  const { changes, broke } = useMemo<{ changes: PathChange[]; broke: boolean }>(() => {
    if (big && !asked) return { changes: [], broke: false };
    const hard = pathChanges(log.frames, { limit: 8 });
    return hard.length ? { changes: hard, broke: true } : { changes: pathChanges(log.frames, { minChange: 0.05, limit: 6 }), broke: false };
  }, [log, big, asked]);

  const make = (idx: number[]): Track | null => {
    const kind = trackKind(idx);
    if (!kind) return null;
    const values = trackSeries(log.frames, idx);
    if (values.every((v) => v === undefined)) return null;
    return { key: idx.join(','), idx: [...idx], kind, label: labelOf(idx), values };
  };

  const add = (idx: number[]) => {
    const t = make(idx);
    if (!t) return;
    setTracks((prev) => (prev.some((p) => p.key === t.key) ? prev : [...prev, t].slice(-MAX_TRACKS)));
  };

  // a path nobody has looked at yet opens on its answer: the two bonds that changed most
  useEffect(() => {
    const first = changes.slice(0, 2).map((c) => make([c.i, c.j])).filter((t): t is Track => !!t);
    setTracks(first);
  }, [changes]);

  if (log.frames.length < 2) return null;

  const units = [...new Set(tracks.map((t) => TRACK_UNIT[t.kind]))];
  const selectable = trackKind(selection);
  const rows = [
    ['Frame', ...(log.irc ? ['Reaction coordinate'] : []), 'Energy (Hartree)', ...tracks.map((t) => `${KIND_NAME[t.kind]} ${t.label} (${TRACK_UNIT[t.kind]})`)].join('\t'),
    ...log.frames.map((f, i) =>
      [i + 1, ...(log.irc ? [log.irc[i]?.coordinate ?? ''] : []), f.energy ?? '', ...tracks.map((t) => (t.values[i] === undefined ? '' : t.values[i]!.toFixed(4)))].join('\t'),
    ),
  ].join('\n');

  return (
    <div className="follow" id="follow-panel">
      <h3 className="small">
        Follow along the path
        <span className="muted"> · {changes.length === 0 ? 'what changed, frame by frame' : broke ? 'the bonds that break and form' : 'the bonds that moved most'}</span>
      </h3>
      {big && !asked && (
        <div className="row-inline small">
          <span className="muted">{atoms.length} atoms: looking for the bonds that changed takes a moment.</span>
          <button type="button" className="link" id="follow-find" onClick={() => setAsked(true)}>
            Look anyway
          </button>
        </div>
      )}
      {changes.length > 0 && (
        <div className="chips follow-changes" title={broke ? 'The bonds that break and form along this path' : 'Nothing breaks along this path: the bonds that moved most'}>
          {changes.map((c) => (
            <button
              key={`${c.i}-${c.j}`}
              type="button"
              className="link"
              data-follow-change={`${c.i + 1}-${c.j + 1}`}
              title={`${c.from.toFixed(2)} → ${c.to.toFixed(2)} Å${c.transient ? `, and ${c.min.toFixed(2)} Å on the way` : ''}. Click to follow it.`}
              onClick={() => add([c.i, c.j])}
            >
              {labelOf([c.i, c.j])}{' '}
              <span className="muted">
                {c.transient ? 'forms and breaks' : c.kind === 'changes' ? `moved ${(c.max - c.min).toFixed(2)} Å` : c.kind}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="row-inline small follow-tools">
        <button
          type="button"
          className="link"
          id="follow-add"
          disabled={!selectable}
          title={selectable ? `Follow the ${KIND_NAME[selectable]} of the selected atoms` : 'Select two atoms for a distance, three for an angle, four for a dihedral'}
          onClick={() => add(selection)}
        >
          {selectable ? `Follow this ${KIND_NAME[selectable]}` : 'Follow the selection'}
        </button>
        {tracks.length > 0 && (
          <>
            <button type="button" className="link" id="follow-copy" onClick={() => copy(rows, `${tracks.length} measurement${tracks.length > 1 ? 's' : ''} along the path (paste into Excel)`)}>
              Copy
            </button>
            <button type="button" className="link ml-auto" id="follow-clear" onClick={() => setTracks([])}>
              Clear
            </button>
          </>
        )}
      </div>
      {tracks.length === 0 ? (
        <p className="small muted" id="follow-empty">
          {changes.length > 0
            ? 'Pick one above, or select atoms in the view: two for a bond length, three for an angle, four for a dihedral.'
            : 'Select atoms in the view: two for a bond length, three for an angle, four for a dihedral. No bond breaks or forms along this path.'}
        </p>
      ) : (
        units.map((unit) => (
          <PathChart
            key={unit}
            unit={unit}
            tracks={tracks.filter((t) => TRACK_UNIT[t.kind] === unit)}
            colour={(t) => tracks.indexOf(t) % MAX_TRACKS}
            count={log.frames.length}
            frame={frame}
            onPick={onPick}
            point={log.irc ? 'point' : 'frame'}
            onDrop={(key) => setTracks((prev) => prev.filter((p) => p.key !== key))}
          />
        ))
      )}
    </div>
  );
}

/** One chart, for the tracks that share a unit: mixing Å and ° on one axis would say nothing. */
function PathChart({
  unit,
  tracks,
  colour,
  count,
  frame,
  onPick,
  point,
  onDrop,
}: {
  unit: string;
  tracks: Track[];
  colour: (t: Track) => number;
  count: number;
  frame: number;
  onPick: (i: number) => void;
  point: string;
  onDrop: (key: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setW(Math.max(240, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = Math.round(Math.min(240, Math.max(120, W * 0.42)));
  const L = 40;
  const R = 8;
  const T = 10;
  const B = 18;
  const all = tracks.flatMap((t) => t.values.filter((v): v is number => v !== undefined));
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (!(hi > lo)) {
    lo -= 0.05;
    hi += 0.05;
  }
  const pad = (hi - lo) * 0.08;
  const yTarget = Math.max(4, Math.round((H - T - B) / 26));
  const yTicks = niceTicks(lo - pad, hi + pad, yTarget);
  const top = Math.max(hi + pad, yTicks[yTicks.length - 1]);
  const bottom = Math.min(lo - pad, yTicks[0]);
  const digits = tickDigits(niceStep(top - bottom, yTarget));
  const xTicks = niceTicks(1, count, Math.max(5, Math.round(W / 56))).filter((v) => Number.isInteger(v) && v >= 1 && v <= count);
  const x = (i: number) => L + ((W - L - R) * i) / (count - 1 || 1);
  const y = (v: number) => T + ((H - T - B) * (top - v)) / (top - bottom || 1);
  const dots = count <= 60;
  const at = hover ?? frame;

  const frameAt = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(count - 1, Math.round(((vx - L) / (W - L - R)) * (count - 1))));
  };

  return (
    <div className="follow-chart" ref={wrap}>
      <svg
        className="chart follow"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${tracks.map((t) => t.label).join(', ')} in ${unit} at every ${point} of the path. Click to show that ${point}.`}
        onPointerMove={(e) => setHover(frameAt(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => onPick(frameAt(e))}
        style={{ cursor: 'crosshair', touchAction: 'none' }}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 4} y={y(v) + 3} className="tick" textAnchor="end">{v.toFixed(digits)}</text>
          </g>
        ))}
        {xTicks.map((v) => (
          <g key={v}>
            <line x1={x(v - 1)} x2={x(v - 1)} y1={H - B} y2={H - B + 3} className="axis" />
            <text x={x(v - 1)} y={H - 5} className="tick" textAnchor={x(v - 1) < L + 8 ? 'start' : x(v - 1) > W - 14 ? 'end' : 'middle'}>{v}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis" />
        <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="cursor" />
        {tracks.map((t) => {
          const d = t.values
            .map((v, i) => (v === undefined ? '' : `${i && t.values[i - 1] !== undefined ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`))
            .filter(Boolean)
            .join(' ');
          return (
            <g key={t.key} className={`s${colour(t)}`}>
              <path d={d} className="line" />
              {dots && t.values.map((v, i) => (v === undefined ? null : <circle key={i} cx={x(i)} cy={y(v)} r={i === frame ? 4 : 2} className={i === frame ? 'dot on' : 'dot'} />))}
              {!dots && t.values[frame] !== undefined && <circle cx={x(frame)} cy={y(t.values[frame]!)} r={4} className="dot on" />}
            </g>
          );
        })}
        <text x={W - R} y={T + 9} className="tick halo" textAnchor="end">{unit}</text>
      </svg>
      <ul className="follow-legend small">
        {tracks.map((t) => (
          <li key={t.key} className={`s${colour(t)}`} data-follow-track={t.label}>
            <button type="button" className="link follow-name" title="Select these atoms in the view" onClick={() => useEditor.getState().setSelection(t.idx)}>
              <span className="swatch" aria-hidden="true" />
              {t.label}
            </button>
            <span className="muted">
              {t.values[at] === undefined ? '—' : `${t.values[at]!.toFixed(unit === 'Å' ? 3 : 1)} ${unit}`}
              {' at '}
              {point} {at + 1}
            </span>
            <button type="button" className="link follow-drop" title="Stop following it" aria-label={`Stop following ${t.label}`} onClick={() => onDrop(t.key)}>
              <XIcon className="size-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
