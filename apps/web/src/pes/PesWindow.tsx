import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BoxIcon, CopyIcon, ImageIcon, MapIcon, MountainIcon, PauseIcon, PlayIcon } from 'lucide-react';
import { PES_UNIT_LABEL, axisName, axisUnit, contourSegments, contourStep, lowestPath, relative, surfaceTable, type PesPath, type StationaryPoint, type Surface } from '@clausto/core';
import { useEditor } from '@clausto/viewport';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group';
import { niceTicks, tickDigits, niceStep } from '../chartTicks';
import { copy } from '../clipboard';
import { saveFile } from '../save';
import { svgToPng } from '../retro/engine';
import { inputFromStep } from '../modeTools';
import { openInputs } from '../newInputs';
import { contourInk, rampCss, rampRgb } from './ramp';
import { surfaceOf, usePes } from './surface';

const Surface3D = lazy(() => import('./Surface3D'));

const KIND_NAME: Record<StationaryPoint['kind'], string> = { minimum: 'Minimum', saddle: 'Saddle point', maximum: 'Top', edge: 'Valley end' };
const KIND_WHAT: Record<StationaryPoint['kind'], string> = {
  minimum: 'a stable structure: every way out goes uphill',
  saddle: 'the pass between two valleys: downhill two ways, uphill the other two. The transition state is here',
  maximum: 'the top of the curve: the transition state along this coordinate',
  edge: 'the lowest point of a valley that runs off the side of the scan, where the path into it starts',
};

/** Values along an axis with the digits its steps need. */
const fmt = (v: number, unit: string, step: number) => `${v.toFixed(Math.max(unit === 'Å' ? 2 : 0, tickDigits(step) + 1))} ${unit}`;

/**
 * The top of the colour scale. The walls of a scan can be ten times higher than the pass that matters, and a scale
 * running up to them paints every valley the same pale colour; so it stops at two and a half times the highest
 * saddle point (or, with none, at the energy below which nine points in ten lie), and everything above is the darkest colour.
 */
function scaleTop(s: Surface, unit: 'kcal' | 'kj' | 'ev'): number {
  const rel = s.points.map((p) => relative(s, p.energy, unit)).sort((a, b) => a - b);
  const max = rel[rel.length - 1] || 1;
  const ts = s.stationary.filter((p) => p.kind === 'saddle' || p.kind === 'maximum').map((p) => relative(s, p.energy, unit));
  const want = ts.length ? Math.max(...ts) * 2.5 : rel[Math.floor(rel.length * 0.9)];
  return Math.min(max, Math.max(want, max * 0.02)) || 1;
}

/** Where on the screen a value lies on an axis running from `a` to `b` over `from`..`to` pixels. */
const scale = (a: number, b: number, from: number, to: number) => (v: number) => from + ((v - a) / (b - a || 1)) * (to - from);

/** Where a fractional grid index lies in axis values. */
const atIndex = (vals: number[], t: number) => {
  if (vals.length < 2) return vals[0] ?? 0;
  const i = Math.max(0, Math.min(vals.length - 2, Math.floor(t)));
  return vals[i] + (vals[i + 1] - vals[i]) * (t - i);
};

/** The nearest grid index to a value. */
const nearest = (vals: number[], v: number) => vals.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(vals[best] - v) ? i : best), 0);

/** The 2D map: the energy as colour with contour lines, the stationary points, the lowest path and the shown step. */
function MapPlot({ s, unit, top, path, frame, onPick, svgRef }: { s: Surface; unit: 'kcal' | 'kj' | 'ev'; top: number; path: PesPath | null; frame: number; onPick: (f: number) => void; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const atoms = useEditor((st) => st.log?.frames[0]?.atoms);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const W = 560;
  const H = 440;
  const L = 56;
  const R = 74;
  const T = 14;
  const B = 44;
  const [x0, x1] = [s.xs[0], s.xs[s.xs.length - 1]];
  const [y0, y1] = [s.ys[0], s.ys[s.ys.length - 1]];
  const X = scale(x0, x1, L, W - R);
  const Y = scale(y0, y1, H - B, T);
  // the colours: one pixel per grid point, smoothed by the browser as it is stretched over the plot
  const image = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = s.xs.length;
    c.height = s.ys.length;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(c.width, c.height);
    s.energy.forEach((row, iy) =>
      row.forEach((e, ix) => {
        const k = ((c.height - 1 - iy) * c.width + ix) * 4;
        if (e === null) return;
        const [r, g, b] = rampRgb(relative(s, e, unit) / top);
        img.data.set([r, g, b, 255], k);
      }),
    );
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }, [s, unit, top]);
  const step = contourStep(top, 10);
  const contours = useMemo(() => {
    const out: { level: number; d: string }[] = [];
    for (let lv = step; lv < top - 1e-9; lv += step) {
      const e = s.lowest + lv * (unit === 'kcal' ? 1 / 627.5094740631 : unit === 'kj' ? 1 / 2625.4996394799 : 1 / 27.211386245988);
      const d = contourSegments(s, e)
        .map(([ax, ay, bx, by]) => `M${X(atIndex(s.xs, ax)).toFixed(1)},${Y(atIndex(s.ys, ay)).toFixed(1)}L${X(atIndex(s.xs, bx)).toFixed(1)},${Y(atIndex(s.ys, by)).toFixed(1)}`)
        .join('');
      if (d) out.push({ level: lv, d });
    }
    return out;
  }, [s, unit, top]); // eslint-disable-line react-hooks/exhaustive-deps
  const hx = (x1 - x0) / Math.max(1, s.xs.length - 1) / 2;
  const hy = (y1 - y0) / Math.max(1, s.ys.length - 1) / 2;
  const xt = niceTicks(x0, x1, 5);
  const yt = niceTicks(y0, y1, 5);
  const ct = niceTicks(0, top, 5);
  const [ux, uy] = [axisUnit(s.axes[0]), axisUnit(s.axes[1])];
  const shown = (() => {
    for (let iy = 0; iy < s.ys.length; iy++) for (let ix = 0; ix < s.xs.length; ix++) if (s.frame[iy][ix] === frame) return [ix, iy] as const;
    return null;
  })();
  const locate = (e: React.PointerEvent<SVGSVGElement>): [number, number] | null => {
    const svg = e.currentTarget;
    const m = svg.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    if (p.x < L || p.x > W - R || p.y < T || p.y > H - B) return null;
    const vx = x0 + ((p.x - L) / (W - R - L)) * (x1 - x0);
    const vy = y0 + ((H - B - p.y) / (H - B - T)) * (y1 - y0);
    return [nearest(s.xs, vx), nearest(s.ys, vy)];
  };
  const hoverE = hover ? s.energy[hover[1]][hover[0]] : null;
  // the path steps from grid point to grid point; drawn with its corners rounded off (two passes of corner cutting),
  // which is closer to the smooth valley floor it follows than a staircase
  const pathD = (() => {
    if (!path) return '';
    let pts = path.steps.map((p) => [X(p.x), Y(p.y)] as [number, number]);
    for (let pass = 0; pass < 2 && pts.length > 2; pass++) {
      const next: [number, number][] = [pts[0]];
      for (let k = 0; k + 1 < pts.length; k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    return pts.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  })();
  return (
    <div className="pes-map">
      <svg
        ref={svgRef}
        id="pes-map-chart"
        className="chart pes-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Energy map over ${axisName(s.axes[0], atoms)} and ${axisName(s.axes[1], atoms)}: click a point to show that geometry`}
        onPointerMove={(e) => setHover(locate(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const at = locate(e as unknown as React.PointerEvent<SVGSVGElement>);
          const f = at ? s.frame[at[1]][at[0]] : null;
          if (f !== null && f !== undefined) onPick(f);
        }}
      >
        <defs>
          <clipPath id="pes-clip">
            <rect x={L} y={T} width={W - R - L} height={H - B - T} />
          </clipPath>
          <linearGradient id="pes-ramp" x1="0" y1="1" x2="0" y2="0">
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <stop key={t} offset={t} stopColor={rampCss(t)} />
            ))}
          </linearGradient>
        </defs>
        <rect x={L} y={T} width={W - R - L} height={H - B - T} className="pes-empty" />
        <g clipPath="url(#pes-clip)">
          <image href={image} x={X(x0 - hx)} y={Y(y1 + hy)} width={X(x1 + hx) - X(x0 - hx)} height={Y(y0 - hy) - Y(y1 + hy)} preserveAspectRatio="none" />
          {contours.map((c) => (
            <path key={c.level} d={c.d} stroke={contourInk(c.level / top)} strokeWidth={0.8} fill="none" />
          ))}
          {path && (
            <>
              <path d={pathD} className="pes-path-ring" />
              <path d={pathD} className="pes-path" />
            </>
          )}
        </g>
        <rect x={L} y={T} width={W - R - L} height={H - B - T} className="pes-frame" />
        {xt.map((v) => (
          <g key={`x${v}`}>
            <line x1={X(v)} x2={X(v)} y1={H - B} y2={H - B + 4} className="axis" />
            <text x={X(v)} y={H - B + 15} className="tick" textAnchor="middle">{v.toFixed(tickDigits(niceStep(x1 - x0, 5)))}</text>
          </g>
        ))}
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={L - 4} x2={L} y1={Y(v)} y2={Y(v)} className="axis" />
            <text x={L - 6} y={Y(v) + 3.5} className="tick" textAnchor="end">{v.toFixed(tickDigits(niceStep(y1 - y0, 5)))}</text>
          </g>
        ))}
        <text x={(L + W - R) / 2} y={H - 8} className="tick label" textAnchor="middle">{axisName(s.axes[0], atoms)}, {ux}</text>
        <text x={14} y={(T + H - B) / 2} className="tick label" textAnchor="middle" transform={`rotate(-90 14 ${(T + H - B) / 2})`}>{axisName(s.axes[1], atoms)}, {uy}</text>
        {/* colour bar */}
        <rect x={W - R + 18} y={T} width={12} height={H - B - T} fill="url(#pes-ramp)" className="pes-bar" />
        {ct.map((v) => (
          <text key={`c${v}`} x={W - R + 34} y={T + (H - B - T) * (1 - v / top) + 3.5} className="tick">{v.toFixed(tickDigits(niceStep(top, 5)))}</text>
        ))}
        <text x={W - R + 18} y={H - B + 15} className="tick">{PES_UNIT_LABEL[unit]}</text>
        <text x={W - R + 18} y={H - B + 27} className="tick">{`top ≥ ${top.toFixed(top < 10 ? 1 : 0)}`}</text>
        {s.stationary.map((p) => (
          <g key={p.label} className={`pes-mark ${p.kind}`} transform={`translate(${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)})`}>
            {p.kind === 'saddle' || p.kind === 'maximum' ? <rect x={-5} y={-5} width={10} height={10} transform="rotate(45)" /> : <circle r={p.kind === 'edge' ? 4.5 : 5} />}
            <text x={8} y={-7} className="tick halo pes-label">{p.label}</text>
            <title>{`${p.label}, ${KIND_NAME[p.kind].toLowerCase()}: ${relative(s, p.energy, unit).toFixed(1)} ${PES_UNIT_LABEL[unit]}`}</title>
          </g>
        ))}
        {shown && <circle cx={X(s.xs[shown[0]])} cy={Y(s.ys[shown[1]])} r={7} className="pes-shown" />}
        {hover && <circle cx={X(s.xs[hover[0]])} cy={Y(s.ys[hover[1]])} r={5} className="pes-hover" />}
      </svg>
      <p className="pes-readout small" id="pes-readout" aria-live="polite">
        {hover && hoverE !== null ? (
          <>
            {axisName(s.axes[0], atoms)} {fmt(s.xs[hover[0]], ux, hx * 2)}, {axisName(s.axes[1], atoms)} {fmt(s.ys[hover[1]], uy, hy * 2)}: <b>{relative(s, hoverE, unit).toFixed(2)}</b> {PES_UNIT_LABEL[unit]}. Click to show this geometry.
          </>
        ) : (
          <span className="muted">Point at the map to read the energy; click to show that geometry in the 3D view.</span>
        )}
      </p>
    </div>
  );
}

/** A curve of energy against one coordinate (a 1D scan), or along the lowest path of a map. */
function CurvePlot({ pts, xLabel, unit, marks, frame, onPick, svgRef, id, height = 220 }: {
  pts: { x: number; e: number; frame: number }[];
  xLabel: string;
  unit: 'kcal' | 'kj' | 'ev';
  marks: { x: number; e: number; label: string; ts: boolean }[];
  frame: number;
  onPick: (f: number) => void;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  id: string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560;
  const H = height;
  const L = 48;
  const R = 14;
  const T = 16;
  const B = 36;
  const xs = pts.map((p) => p.x);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const eMax = Math.max(...pts.map((p) => p.e), ...marks.map((m) => m.e), 1e-6);
  const X = scale(x0, x1, L, W - R);
  const Y = scale(0, eMax * 1.08, H - B, T);
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.e).toFixed(1)}`).join('');
  const xt = niceTicks(x0, x1, 5);
  const yt = niceTicks(0, eMax, 4);
  const cur = pts.find((p) => p.frame === frame);
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const m = e.currentTarget.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const v = x0 + ((p.x - L) / (W - R - L)) * (x1 - x0);
    return nearest(xs, v);
  };
  const h = hover !== null ? pts[hover] : null;
  return (
    <div>
      <svg
        ref={svgRef}
        id={id}
        className="chart pes-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Energy against ${xLabel}: click a point to show that geometry`}
        onPointerMove={(e) => setHover(pick(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const k = pick(e as unknown as React.PointerEvent<SVGSVGElement>);
          if (k !== null) onPick(pts[k].frame);
        }}
      >
        <rect x={L} y={T} width={W - R - L} height={H - B - T} className="pes-plot-bg" />
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="grid" />
            <text x={L - 6} y={Y(v) + 3.5} className="tick" textAnchor="end">{v.toFixed(tickDigits(niceStep(eMax, 4)))}</text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} x={X(v)} y={H - B + 15} className="tick" textAnchor="middle">{v.toFixed(tickDigits(niceStep(x1 - x0, 5)))}</text>
        ))}
        <text x={(L + W - R) / 2} y={H - 6} className="tick label" textAnchor="middle">{xLabel}</text>
        <text x={L} y={T - 4} className="tick">ΔE, {PES_UNIT_LABEL[unit]}</text>
        <path d={d} className="line" />
        {pts.map((p, k) => (
          <circle key={k} cx={X(p.x)} cy={Y(p.e)} r={p.frame === frame ? 4.5 : 2.6} className={p.frame === frame ? 'dot on' : 'dot'} />
        ))}
        {marks.map((m) => (
          <g key={m.label} className={`pes-mark ${m.ts ? 'saddle' : 'minimum'}`} transform={`translate(${X(m.x).toFixed(1)},${Y(m.e).toFixed(1)})`}>
            {m.ts ? <rect x={-4.5} y={-4.5} width={9} height={9} transform="rotate(45)" /> : <circle r={4.5} />}
            <text y={m.ts ? -10 : 16} className="tick halo pes-label" textAnchor="middle">{`${m.label} ${m.e.toFixed(1)}`}</text>
          </g>
        ))}
        {cur && <line x1={X(cur.x)} x2={X(cur.x)} y1={T} y2={H - B} className="cursor" />}
        {h && <line x1={X(h.x)} x2={X(h.x)} y1={T} y2={H - B} className="cursor hover" />}
      </svg>
      <p className="pes-readout small" aria-live="polite">
        {h ? (
          <>
            {xLabel.replace(/, [^,]+$/, '')} {h.x.toFixed(3)}: <b>{h.e.toFixed(2)}</b> {PES_UNIT_LABEL[unit]}. Click to show this geometry.
          </>
        ) : (
          <span className="muted">Point at the curve to read it; click to show that geometry.</span>
        )}
      </p>
    </div>
  );
}

/**
 * The potential energy surface of the open scan: a map of the energy over the two scanned coordinates (or a curve
 * over one), with the minima, the saddle points between them and the lowest path from one valley to another. It
 * sits beside the 3D view rather than over it, so clicking a point shows that geometry straight away.
 */
export function PesWindow() {
  const open = usePes((st) => st.open);
  const view = usePes((st) => st.view);
  const unit = usePes((st) => st.unit);
  const ends = usePes((st) => st.ends);
  const set = usePes((st) => st.set);
  const log = useEditor((st) => st.log);
  const frame = useEditor((st) => st.frame);
  const fileName = useEditor((st) => st.fileName);
  const s = useMemo(() => surfaceOf(log), [log]);
  const mapRef = useRef<SVGSVGElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);
  useEffect(() => {
    if (!open && timer.current) {
      clearInterval(timer.current);
      timer.current = null;
      setPlaying(false);
    }
  }, [open]);

  const valleys = useMemo(() => (s ? s.stationary.filter((p) => p.kind === 'minimum' || p.kind === 'edge') : []), [s]);
  const [from, to] = useMemo(() => {
    if (!s || s.dims !== 2 || valleys.length < 2) return [null, null] as const;
    const pick = (l: string) => valleys.find((v) => v.label === l) ?? null;
    if (ends) return [pick(ends[0]), pick(ends[1])] as const;
    return [valleys[0], valleys[1]] as const;
  }, [s, valleys, ends]);
  const path = useMemo(() => (s && from && to && from !== to ? lowestPath(s, [from.ix, from.iy], [to.ix, to.iy]) : null), [s, from, to]);

  if (!open) return null;
  const atoms = log?.frames[0]?.atoms;
  const pick = (f: number) => useEditor.getState().setFrame(f);
  const top = s ? scaleTop(s, unit) : 1;
  const rel = (e: number) => (s ? relative(s, e, unit) : 0);
  const u = PES_UNIT_LABEL[unit];
  const stem = (fileName || 'scan').replace(/\.[^.]+$/, '');

  const play = () => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
      setPlaying(false);
      return;
    }
    if (!path) return;
    let k = 0;
    setPlaying(true);
    timer.current = setInterval(() => {
      const step = path.steps[k++];
      if (!step) {
        clearInterval(timer.current!);
        timer.current = null;
        setPlaying(false);
        return;
      }
      pick(step.frame);
    }, 110);
  };

  const newInput = (p: StationaryPoint) => {
    if (!log) return;
    const ts = p.kind === 'saddle' || p.kind === 'maximum';
    openInputs([inputFromStep(log, fileName, p.frame, ts ? 'ts' : 'opt', p.label)]);
  };

  const savePicture = async () => {
    const svg = mapRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    // the picture carries its own colours: the page's style sheet does not travel with it
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', '1120');
    clone.setAttribute('height', String(Math.round((1120 * svg.viewBox.baseVal.height) / svg.viewBox.baseVal.width)));
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `text{font:10px system-ui,sans-serif;fill:#333}.halo{paint-order:stroke;stroke:#fff;stroke-width:3px}.line{fill:none;stroke:#d9822b;stroke-width:2}.dot{fill:#fff;stroke:#d9822b}.grid{stroke:#ddd}.axis{stroke:#888}.pes-frame,.pes-plot-bg{fill:none;stroke:#bbb}.pes-empty{fill:#f2f2f2}.pes-path{fill:none;stroke:#d9822b;stroke-width:2.5}.pes-path-ring{fill:none;stroke:#fff;stroke-width:5}.pes-mark circle,.pes-mark rect{fill:#fff;stroke:#191919;stroke-width:1.5}.pes-mark.saddle rect,.pes-mark.maximum rect{fill:#d9822b}.pes-mark.edge circle{stroke-dasharray:2 2}.pes-shown,.pes-hover,.cursor{display:none}`;
    clone.insertBefore(style, clone.firstChild);
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#fff');
    clone.insertBefore(bg, style.nextSibling);
    const text = new XMLSerializer().serializeToString(clone);
    const png = await svgToPng(text, 1);
    useEditor.getState().say(await saveFile(`${stem}-energy-surface.png`, await png.arrayBuffer()));
  };

  const lowestTs = s?.stationary.filter((p) => p.kind === 'saddle' || p.kind === 'maximum').sort((a, b) => a.energy - b.energy)[0];
  const pathTop = path?.top;
  const nearTs = pathTop && s ? s.stationary.find((p) => (p.kind === 'saddle' || p.kind === 'maximum') && Math.abs(p.ix - pathTop.ix) <= 1 && Math.abs(p.iy - pathTop.iy) <= 1) : undefined;

  return (
    <Dialog open modal={false} onOpenChange={(v) => !v && set({ open: false })}>
      <DialogContent
        id="pes-window"
        aria-describedby="pes-desc"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className="pes-window left-auto right-3 top-[3.75rem] flex max-h-[calc(100dvh-4.5rem)] w-[min(600px,calc(100vw-1.5rem))] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0 max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:max-h-[44dvh] max-sm:w-full max-sm:rounded-b-none"
      >
        <div className="shrink-0 border-b border-border px-4 py-2.5 pr-11" data-drag-handle="">
          <DialogTitle className="flex items-center gap-2 text-sm">
            <MountainIcon className="size-4 text-primary" /> Potential energy surface
          </DialogTitle>
          <DialogDescription id="pes-desc" className="mt-0.5 text-xs">
            {s
              ? s.dims === 2
                ? `A 2D scan of ${axisName(s.axes[0], atoms)} and ${axisName(s.axes[1], atoms)}: ${s.xs.length} × ${s.ys.length} grid, ${s.points.length} points${s.points.length < s.xs.length * s.ys.length ? ` (${s.xs.length * s.ys.length - s.points.length} missing)` : ''}.`
                : `A scan of ${axisName(s.axes[0], atoms)}: ${s.points.length} points.`
              : 'The open output is not a scan.'}
          </DialogDescription>
        </div>
        {!s ? (
          <p className="p-4 text-sm text-muted-foreground">
            Open the output of a scan to see its energy surface: a Gaussian relaxed scan (opt=modredundant with one or two coordinates set to S), or an .xyz file of the scan's steps with the energy on each comment line, as ORCA and xtb write them.
          </p>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-3 py-1.5">
              {s.dims === 2 && (
                <ToggleGroup type="single" value={view} onValueChange={(v) => v && set({ view: v as 'map' | '3d' })} aria-label="Show as" id="pes-view" className="grid grid-cols-2">
                  <ToggleGroupItem value="map" id="pes-view-map" className="px-2.5 text-xs" title="Seen from above: colour for the energy, contour lines">
                    <MapIcon className="size-3.5" /> Map
                  </ToggleGroupItem>
                  <ToggleGroupItem value="3d" id="pes-view-3d" className="px-2.5 text-xs" title="As a landscape you can turn: drag to turn it, scroll to zoom">
                    <BoxIcon className="size-3.5" /> 3D
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
              <label className="flex items-center gap-1.5 text-xs">
                Energy in
                <select id="pes-unit" value={unit} onChange={(e) => set({ unit: e.target.value as 'kcal' | 'kj' | 'ev' })}>
                  <option value="kcal">kcal/mol</option>
                  <option value="kj">kJ/mol</option>
                  <option value="ev">eV</option>
                </select>
              </label>
              <div className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" id="pes-copy" onClick={() => copy(surfaceTable(s, unit, atoms), s.dims === 2 ? 'the energy grid (paste into Excel or Origin)' : 'the scan (paste into Excel)')} title="The energies as a table: one row per value of the second coordinate, one column per value of the first">
                  {/* icons alone on a phone, so the buttons share a row with the view and the unit */}
                  <CopyIcon /> <span className="max-sm:sr-only">Copy data</span>
                </Button>
                <Button size="sm" variant="ghost" id="pes-png" onClick={() => void savePicture()} title="The map or the curve as a picture">
                  <ImageIcon /> <span className="max-sm:sr-only">PNG</span>
                </Button>
              </div>
            </div>
            <div className="panel min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2.5 text-xs">
              {s.dims === 2 ? (
                view === '3d' ? (
                  <Suspense fallback={<p className="p-6 text-center text-muted-foreground">Drawing…</p>}>
                    <Surface3D s={s} unit={unit} top={top} path={path} frame={frame} onPick={pick} />
                  </Suspense>
                ) : (
                  <MapPlot s={s} unit={unit} top={top} path={path} frame={frame} onPick={pick} svgRef={mapRef} />
                )
              ) : (
                <CurvePlot
                  id="pes-curve"
                  svgRef={mapRef}
                  pts={s.xs.map((x, i) => ({ x, e: rel(s.energy[0][i]!), frame: s.frame[0][i]! }))}
                  xLabel={`${axisName(s.axes[0], atoms)}, ${axisUnit(s.axes[0])}`}
                  unit={unit}
                  marks={s.stationary.filter((p) => p.kind !== 'edge').map((p) => ({ x: p.x, e: rel(p.energy), label: p.label, ts: p.kind === 'maximum' }))}
                  frame={frame}
                  onPick={pick}
                />
              )}

              {s.stationary.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Stationary points</h3>
                  <table className="pes-table w-full" id="pes-points">
                    <tbody>
                      {s.stationary.map((p) => (
                        <tr key={p.label} data-label={p.label} data-kind={p.kind} className={s.frame[p.iy][p.ix] === frame ? 'on' : ''}>
                          <td className="font-semibold">{p.label}</td>
                          <td title={KIND_WHAT[p.kind]}>{KIND_NAME[p.kind]}</td>
                          <td className="text-muted-foreground">
                            {s.dims === 2 ? `${p.x.toFixed(axisUnit(s.axes[0]) === 'Å' ? 2 : 0)}, ${p.y.toFixed(axisUnit(s.axes[1]) === 'Å' ? 2 : 0)}` : `${p.x.toFixed(axisUnit(s.axes[0]) === 'Å' ? 2 : 0)} ${axisUnit(s.axes[0])}`}
                          </td>
                          <td className="text-right tabular-nums">
                            {rel(p.energy).toFixed(1)} {u}
                          </td>
                          <td className="text-right">
                            <button type="button" className="link" onClick={() => pick(p.frame)} title="Show the scan's geometry at this point">
                              Show
                            </button>{' '}
                            {p.kind !== 'edge' && (
                              <button type="button" className="link" data-action="input" onClick={() => newInput(p)} title={p.kind === 'saddle' || p.kind === 'maximum' ? 'A new input from this geometry: opt=(ts,calcfc,noeigentest) freq, the same method and basis' : 'A new input from this geometry: opt freq, the same method and basis'}>
                                {p.kind === 'saddle' || p.kind === 'maximum' ? 'TS search' : 'Optimize'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-1 text-muted-foreground">
                    {s.dims === 2
                      ? 'Saddle points and minima are placed between the grid points by fitting the points around them. The scan held its coordinates fixed, so a saddle point here is a guess: the TS search finds the true transition state from it.'
                      : 'The top of the curve is the highest point along this one coordinate. The scan held it fixed, so the TS search from it finds the true transition state.'}
                  </p>
                </div>
              )}

              {s.dims === 2 && valleys.length >= 2 && (
                <div id="pes-path-box">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Lowest path</h3>
                    <label className="flex items-center gap-1">
                      from
                      <select id="pes-from" value={from?.label ?? ''} onChange={(e) => set({ ends: [e.target.value, to?.label ?? valleys[1].label] })}>
                        {valleys.map((v) => (
                          <option key={v.label} value={v.label}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-1">
                      to
                      <select id="pes-to" value={to?.label ?? ''} onChange={(e) => set({ ends: [from?.label ?? valleys[0].label, e.target.value] })}>
                        {valleys.map((v) => (
                          <option key={v.label} value={v.label}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button size="sm" variant="outline" id="pes-play" className="ml-auto h-7" disabled={!path} onClick={play} title="Step along the path in the 3D view">
                      {playing ? <PauseIcon /> : <PlayIcon />} {playing ? 'Stop' : 'Play along it'}
                    </Button>
                  </div>
                  {path && from && to ? (
                    <>
                      <p id="pes-barrier">
                        From {from.label} to {to.label} the path climbs <b>{(rel(path.top.energy) - rel(from.energy)).toFixed(1)} {u}</b>
                        {nearTs ? `, over ${nearTs.label} (${rel(nearTs.energy).toFixed(1)} ${u} above the lowest point)` : ''}; back from {to.label} it is {(rel(path.top.energy) - rel(to.energy)).toFixed(1)} {u}. The reaction energy {from.label} → {to.label} is {(rel(to.energy) - rel(from.energy)).toFixed(1)} {u}.
                      </p>
                      <CurvePlot
                        id="pes-path-curve"
                        height={170}
                        pts={path.steps.map((p) => ({ x: p.along / (path.steps[path.steps.length - 1].along || 1), e: rel(p.energy), frame: p.frame }))}
                        xLabel={`along the path, ${from.label} (0) to ${to.label} (1)`}
                        unit={unit}
                        marks={[{ x: path.top.along / (path.steps[path.steps.length - 1].along || 1), e: rel(path.top.energy), label: 'top', ts: true }]}
                        frame={frame}
                        onPick={pick}
                      />
                    </>
                  ) : (
                    <p className="text-muted-foreground">Pick two different valleys.</p>
                  )}
                </div>
              )}
              {s.dims === 2 && valleys.length < 2 && lowestTs === undefined && <p className="text-muted-foreground">One valley and no pass: the scan does not reach a second minimum.</p>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
