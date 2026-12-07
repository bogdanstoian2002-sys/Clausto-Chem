import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { HARTREE_TO_KCAL, type GaussianLog } from '@clausto/io';
import { niceStep, niceTicks, tickDigits } from './chartTicks';

/**
 * Energy of every optimization step (or IRC point) relative to the last, like Gaussian's own plot: round energy
 * divisions, a readout under the pointer, click a point to show that step, drag across a part to zoom into it,
 * double-click (or Reset) to see all of it again.
 */
export function EnergyChart({ log, frame, onPick }: { log: GaussianLog; frame: number; onPick: (i: number) => void }) {
  const all = useMemo(() => {
    const pts = log.frames.map((f, i) => ({ i, e: f.energy })).filter((p): p is { i: number; e: number } => p.e !== undefined);
    const ref = pts.length ? pts[pts.length - 1].e : 0;
    return pts.map((p) => ({ i: p.i, d: (p.e - ref) * HARTREE_TO_KCAL }));
  }, [log]);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // drawn at its real size, so a wider panel gives a bigger graph with more divisions, not bigger letters
  const [W, setW] = useState(300);
  const show = all.length >= 2;
  useEffect(() => setZoom(null), [log]);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setW(Math.max(240, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [show]);
  if (!show) return null;

  const lastIndex = log.frames.length - 1 || 1;
  const [i0, i1] = zoom ?? [0, lastIndex];
  const shown = all.filter((r) => r.i >= i0 && r.i <= i1);
  const H = Math.round(Math.min(340, Math.max(150, W * 0.5)));
  const L = 40;
  const R = 8;
  const B = 20;
  const T = 10;
  let maxD = Math.max(...shown.map((r) => r.d));
  let minD = Math.min(...shown.map((r) => r.d));
  if (maxD - minD < 1e-6) {
    maxD += 0.05;
    minD -= 0.05;
  }
  const pad = (maxD - minD) * 0.05;
  const yTarget = Math.max(5, Math.round((H - T - B) / 26));
  const yTicks = niceTicks(minD - pad, maxD + pad, yTarget);
  const top = Math.max(maxD + pad, yTicks[yTicks.length - 1]);
  const bottom = Math.min(minD - pad, yTicks[0]);
  const yDigits = tickDigits(niceStep(top - bottom, yTarget));
  const xTicks = niceTicks(i0 + 1, i1 + 1, Math.max(6, Math.round(W / 50))).filter((v) => Number.isInteger(v));
  const x = (i: number) => L + ((W - L - R) * (i - i0)) / (i1 - i0 || 1);
  const y = (d: number) => T + ((H - T - B) * (top - d)) / (top - bottom || 1);
  const path = shown.map((r, k) => `${k ? 'L' : 'M'}${x(r.i).toFixed(1)},${y(r.d).toFixed(1)}`).join(' ');
  const dots = shown.length <= 80;
  const cur = all.find((r) => r.i === frame);
  const unit = log.irc ? 'Point' : 'Step';

  // pointer → the step under it (in the zoomed range)
  const stepAt = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    const i = i0 + ((vx - L) / (W - L - R)) * (i1 - i0);
    let best = shown[0];
    for (const p of shown) if (Math.abs(p.i - i) < Math.abs(best.i - i)) best = p;
    return best.i;
  };
  const lit = all.find((r) => r.i === (drag ? drag.to : hover ?? -1));
  return (
    <div className="energy-chart" ref={wrap}>
      <svg
        ref={svg}
        className="chart energy"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Energy relative to the last ${log.irc ? 'point' : 'step'}, kcal/mol, for each ${log.irc ? 'IRC point' : 'step'}. Drag to zoom, double-click to see all.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const s = stepAt(e);
          setDrag({ from: s, to: s });
        }}
        onPointerMove={(e) => {
          const s = stepAt(e);
          if (drag) setDrag({ ...drag, to: s });
          else setHover(s);
        }}
        onPointerUp={(e) => {
          if (!drag) return;
          const a = Math.min(drag.from, drag.to);
          const b = Math.max(drag.from, drag.to);
          setDrag(null);
          if (b - a >= 2) setZoom([a, b]);
          else onPick(stepAt(e));
        }}
        onPointerLeave={() => !drag && setHover(null)}
        onDoubleClick={() => setZoom(null)}
        style={{ cursor: drag ? 'col-resize' : 'crosshair', touchAction: 'none' }}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={Math.abs(v) < 1e-9 ? 'axis' : 'grid'} />
            <text x={L - 4} y={y(v) + 3} className="tick" textAnchor="end">{v.toFixed(yDigits)}</text>
          </g>
        ))}
        {xTicks.map((v) => (
          <g key={v}>
            <line x1={x(v - 1)} x2={x(v - 1)} y1={H - B} y2={H - B + 3} className="axis" />
            <text x={x(v - 1)} y={H - 6} className="tick" textAnchor={x(v - 1) < L + 8 ? 'start' : x(v - 1) > W - 14 ? 'end' : 'middle'}>{v}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis" />
        {drag && Math.abs(drag.to - drag.from) > 0 && (
          <rect x={Math.min(x(drag.from), x(drag.to))} y={T} width={Math.abs(x(drag.to) - x(drag.from))} height={H - T - B} className="zoom-box" />
        )}
        <path d={path} className="line" />
        {dots &&
          shown.map((r) => <circle key={r.i} cx={x(r.i)} cy={y(r.d)} r={r.i === frame ? 4.5 : 2.2} className={r.i === frame ? 'dot on' : 'dot'} />)}
        {!dots && cur && cur.i >= i0 && cur.i <= i1 && <circle cx={x(cur.i)} cy={y(cur.d)} r={4.5} className="dot on" />}
        {cur && cur.i >= i0 && cur.i <= i1 && <line x1={x(cur.i)} x2={x(cur.i)} y1={T} y2={H - B} className="cursor" />}
        {lit && (
          <>
            <line x1={x(lit.i)} x2={x(lit.i)} y1={T} y2={H - B} className="cursor" />
            <text x={x(lit.i) > W / 2 ? x(lit.i) - 4 : x(lit.i) + 4} y={T + 9} className="tick halo" textAnchor={x(lit.i) > W / 2 ? 'end' : 'start'}>
              {`${unit} ${lit.i + 1}: ${lit.d.toFixed(lit.d !== 0 && Math.abs(lit.d) < 0.1 ? 3 : 2)}`}
            </text>
          </>
        )}
        {!lit && <text x={W - R} y={T + 9} className="tick halo" textAnchor="end">ΔE, kcal/mol</text>}
      </svg>
      <div className="row-inline small muted energy-chart-hint">
        <span>{zoom ? `${unit}s ${i0 + 1}–${i1 + 1} of ${log.frames.length}` : `Drag across the graph to zoom in`}</span>
        {zoom && (
          <button type="button" className="link small ml-auto" id="energy-zoom-reset" onClick={() => setZoom(null)}>
            Show all
          </button>
        )}
      </div>
    </div>
  );
}
