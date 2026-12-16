import { useState } from 'react';
import { ELEMENT_NAMES, element } from '@clausto/core';
import { EraserIcon, Hash, MousePointer2Icon, TypeIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Tip } from '../components/ui/tooltip';
import { cn } from '../lib/utils';
import { KIND, KIND_STYLE, ROWS } from '../Builder';
import { type ArrowKind, type BondOrder, type BondStyle, type ShapeKind, ABBREVIATIONS, PLACEHOLDERS } from './model';
import { type Tool, type ToolOptions, useDraw } from './store';

/** The 2D tools down the left: each opens its choices (bond kinds, ring sizes, the periodic table…) on a second click. */

const svgProps = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, className: 'size-5' };

export function BondIcon({ order = 1, style = 'plain' }: { order?: BondOrder; style?: BondStyle }) {
  const a = { x: 5, y: 18 };
  const b = { x: 19, y: 6 };
  const n = { x: 0.65, y: 0.76 };
  const ln = (o: number, extra = {}) => <line x1={a.x + n.x * o} y1={a.y + n.y * o} x2={b.x + n.x * o} y2={b.y + n.y * o} {...extra} />;
  return (
    <svg {...svgProps}>
      {style === 'wedge' && <polygon points="5,18 17.3,4.1 20.7,7.9" fill="currentColor" stroke="none" />}
      {style === 'hash' &&
        [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((t) => {
          const c = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          const w = 0.4 + 2.4 * t;
          return <line key={t} x1={c.x - n.x * w} y1={c.y - n.y * w} x2={c.x + n.x * w} y2={c.y + n.y * w} strokeWidth={1.2} />;
        })}
      {style === 'wavy' && <path d="M5 18 q2.5 -4.5 3.5 -3 q1 1.5 3.5 -3 q2.5 -4.5 3.5 -3 q1 1.5 3.5 -3" />}
      {style === 'bold' && ln(0, { strokeWidth: 4, strokeLinecap: 'butt' })}
      {style === 'dashed' && ln(0, { strokeDasharray: '2.5 2.5' })}
      {style === 'plain' && order === 1 && ln(0)}
      {style === 'plain' && order === 2 && (
        <>
          {ln(-1.6)}
          {ln(1.6)}
        </>
      )}
      {style === 'plain' && order === 3 && (
        <>
          {ln(-2.6)}
          {ln(0)}
          {ln(2.6)}
        </>
      )}
    </svg>
  );
}

export function RingIcon({ n, aromatic }: { n: number; aromatic?: boolean }) {
  const R = 8;
  const pts = Array.from({ length: n }, (_, i) => [12 + R * Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / n), 12.5 + R * Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / n)]);
  return (
    <svg {...svgProps}>
      <polygon points={pts.map((p) => p.join(',')).join(' ')} strokeLinejoin="round" />
      {aromatic && n === 6 && [0, 2, 4].map((i) => {
        const p = pts[i];
        const q = pts[(i + 1) % n];
        const k = 0.72;
        const c = [12, 12.5];
        const s = (v: number[]) => [c[0] + (v[0] - c[0]) * k, c[1] + (v[1] - c[1]) * k];
        const [p2, q2] = [s(p), s(q)];
        return <line key={i} x1={p2[0] + (q2[0] - p2[0]) * 0.15} y1={p2[1] + (q2[1] - p2[1]) * 0.15} x2={p2[0] + (q2[0] - p2[0]) * 0.85} y2={p2[1] + (q2[1] - p2[1]) * 0.85} />;
      })}
    </svg>
  );
}

export function ArrowIcon({ kind }: { kind: ArrowKind }) {
  return (
    <svg {...svgProps}>
      {kind === 'forward' && (
        <>
          <line x1="3" y1="12" x2="19" y2="12" />
          <polygon points="21,12 15,9 16.5,12 15,15" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === 'dashed' && (
        <>
          <line x1="3" y1="12" x2="18" y2="12" strokeDasharray="3 2.5" />
          <polygon points="21,12 15,9 16.5,12 15,15" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === 'failed' && (
        <>
          <line x1="3" y1="12" x2="19" y2="12" />
          <polygon points="21,12 15,9 16.5,12 15,15" fill="currentColor" stroke="none" />
          <path d="M9 9 l4 6 M13 9 l-4 6" />
        </>
      )}
      {kind === 'equilibrium' && (
        <>
          <path d="M3 10 H20 l-4 -3" />
          <path d="M21 14 H4 l4 3" />
        </>
      )}
      {kind === 'retro' && (
        <>
          <path d="M3 10 H18 M3 14 H18" />
          <path d="M16 6.5 L21.5 12 L16 17.5" />
        </>
      )}
      {kind === 'resonance' && (
        <>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polygon points="21,12 15.5,9 17,12 15.5,15" fill="currentColor" stroke="none" />
          <polygon points="3,12 8.5,9 7,12 8.5,15" fill="currentColor" stroke="none" />
        </>
      )}
      {(kind === 'curved' || kind === 'fishhook') && (
        <>
          <path d="M4 17 Q11 2 18 14" />
          <polygon points={kind === 'curved' ? '19.5,17 14.5,13.2 17.6,13.3 19.2,10.6' : '19.5,17 14.5,13.2 17.6,13.3'} fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

export function ShapeIcon({ kind }: { kind: ShapeKind }) {
  return (
    <svg {...svgProps}>
      {kind === 'plus' && <path d="M12 6 V18 M6 12 H18" />}
      {(kind === 'square' || kind === 'ts') && <path d="M7 4 H4 V20 H7 M17 4 H20 V20 H17" />}
      {kind === 'ts' && <text x="20" y="5" fontSize="6" fill="currentColor" stroke="none">‡</text>}
      {kind === 'round' && <path d="M7 4 Q2 12 7 20 M17 4 Q22 12 17 20" />}
      {kind === 'brace' && <path d="M7 4 Q5 4 5 6 V10 Q5 12 3 12 Q5 12 5 14 V18 Q5 20 7 20 M17 4 Q19 4 19 6 V10 Q19 12 21 12 Q19 12 19 14 V18 Q19 20 17 20" />}
      {kind === 'rect' && <rect x="4" y="5" width="16" height="14" rx="1" />}
      {kind === 'circle' && <ellipse cx="12" cy="12" rx="8" ry="7" />}
    </svg>
  );
}

const BONDS: { order: BondOrder; style: BondStyle; label: string; key?: string }[] = [
  { order: 1, style: 'plain', label: 'Single bond', key: 'B' },
  { order: 2, style: 'plain', label: 'Double bond' },
  { order: 3, style: 'plain', label: 'Triple bond' },
  { order: 1, style: 'wedge', label: 'Wedge (towards you)' },
  { order: 1, style: 'hash', label: 'Hashed wedge (away from you)' },
  { order: 1, style: 'wavy', label: 'Wavy (either / unknown stereo)' },
  { order: 1, style: 'bold', label: 'Bold' },
  { order: 1, style: 'dashed', label: 'Dashed (partial bond, H-bond)' },
];
const RINGS: { n: number; aromatic: boolean; label: string }[] = [
  { n: 3, aromatic: false, label: 'Cyclopropane' },
  { n: 4, aromatic: false, label: 'Cyclobutane' },
  { n: 5, aromatic: false, label: 'Cyclopentane' },
  { n: 6, aromatic: false, label: 'Cyclohexane' },
  { n: 6, aromatic: true, label: 'Benzene' },
  { n: 7, aromatic: false, label: 'Cycloheptane' },
  { n: 8, aromatic: false, label: 'Cyclooctane' },
];
const ARROWS: { kind: ArrowKind; label: string }[] = [
  { kind: 'forward', label: 'Reaction arrow' },
  { kind: 'equilibrium', label: 'Equilibrium' },
  { kind: 'retro', label: 'Retrosynthetic (disconnection)' },
  { kind: 'resonance', label: 'Resonance' },
  { kind: 'dashed', label: 'Dashed (several steps, proposed)' },
  { kind: 'failed', label: 'Did not work (crossed)' },
  { kind: 'curved', label: 'Curved: an electron pair moves' },
  { kind: 'fishhook', label: 'Fishhook: one electron moves' },
];
const SHAPES: { kind: ShapeKind; label: string }[] = [
  { kind: 'plus', label: 'Plus sign' },
  { kind: 'square', label: 'Square brackets' },
  { kind: 'ts', label: 'Transition state brackets ‡' },
  { kind: 'round', label: 'Round brackets' },
  { kind: 'brace', label: 'Braces' },
  { kind: 'rect', label: 'Box' },
  { kind: 'circle', label: 'Circle' },
];

function ToolButton({ label, shortcut, on, onClick, children, id }: { label: string; shortcut?: string; on: boolean; onClick?: () => void; children: React.ReactNode; id?: string }) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <button
        id={id}
        type="button"
        aria-label={label}
        aria-pressed={on}
        onClick={onClick}
        className={cn('relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-md transition-colors', on ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/40' : 'text-foreground/80 hover:bg-accent hover:text-foreground')}
      >
        {children}
      </button>
    </Tip>
  );
}

/** A tool with choices: the button picks it, and opens the choices when it is already picked. */
function ToolWithChoices({ tool, label, shortcut, icon, children, id }: { tool: Tool; label: string; shortcut?: string; icon: React.ReactNode; children: (close: () => void) => React.ReactNode; id?: string }) {
  const s = useDraw();
  const [open, setOpen] = useState(false);
  const on = s.tool === tool;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={`${label}${on ? ' (click for choices)' : ''}`} shortcut={shortcut}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            aria-label={label}
            aria-pressed={on}
            onClick={(e) => {
              if (!on) {
                e.preventDefault();
                s.setTool(tool);
              }
            }}
            className={cn('relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-md transition-colors', on ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/40' : 'text-foreground/80 hover:bg-accent hover:text-foreground')}
          >
            {icon}
            <svg className="absolute right-0.5 bottom-0.5 size-1.5 opacity-60" viewBox="0 0 6 6" aria-hidden>
              <polygon points="6,0 6,6 0,6" fill="currentColor" />
            </svg>
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="right" align="start" className="w-auto p-2">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

function Choice({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px]', on ? 'bg-primary/15 text-primary' : 'hover:bg-accent')}>
      {children}
      <span>{label}</span>
    </button>
  );
}

/** The periodic table and the placeholders, for the atom tool. */
export function AtomPicker({ onPick }: { onPick: (o: Partial<ToolOptions>) => void }) {
  const s = useDraw();
  const [custom, setCustom] = useState('');
  return (
    <div className="w-[min(560px,calc(100vw-5rem))] space-y-3" id="draw-atom-picker">
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: 'repeat(18, minmax(0, 1fr))' }} role="grid" aria-label="Periodic table">
        {ROWS.flatMap((row, r) =>
          row.map((sym, c) => {
            if (!sym) return <div key={`${r}-${c}`} />;
            const z = element(sym)?.z;
            const on = !s.opts.label && s.opts.element === sym;
            return (
              <button
                key={sym}
                type="button"
                title={z ? `${ELEMENT_NAMES[z] ?? sym} (${z})` : sym}
                aria-label={z ? (ELEMENT_NAMES[z] ?? sym) : sym}
                data-element={sym}
                onClick={() => onPick({ element: sym, label: null })}
                className={cn('relative flex aspect-square min-w-0 cursor-pointer items-center justify-center rounded-[4px] text-[11.5px] font-semibold leading-none', KIND_STYLE[KIND[sym] ?? 'transition'], on && 'bg-primary! text-primary-foreground')}
              >
                {sym}
              </button>
            );
          }),
        )}
      </div>
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Placeholders (explain them in the legend)</div>
        <div className="flex flex-wrap gap-1">
          {PLACEHOLDERS.map((p) => (
            <button key={p} type="button" data-label={p} onClick={() => onPick({ label: p })} className={cn('min-w-8 cursor-pointer rounded-md border border-border px-1.5 py-1 text-[13px] font-medium hover:border-primary/60', s.opts.label === p && 'border-primary bg-primary/15 text-primary')}>
              {p}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Groups (count in the formula and go to 3D as real atoms)</div>
        <div className="flex flex-wrap gap-1">
          {['Me', 'Et', 'iPr', 'tBu', 'Ph', 'Bn', 'OMe', 'OAc', 'OTs', 'OTf', 'Ac', 'Boc', 'Cbz', 'Ts', 'TMS', 'TBS', 'CO2Me', 'CO2Et', 'CN', 'NO2', 'CF3', 'Bpin'].map((p) => (
            <button key={p} type="button" data-label={p} onClick={() => onPick({ label: p })} className={cn('cursor-pointer rounded-md border border-border px-1.5 py-1 text-[12px] hover:border-primary/60', s.opts.label === p && 'border-primary bg-primary/15 text-primary')}>
              {p}
            </button>
          ))}
        </div>
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim()) onPick({ label: custom.trim() });
        }}
      >
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Any other label: Ar¹, M, Fmoc…" className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-sm" aria-label="Custom label" />
        <button type="submit" className="h-8 cursor-pointer rounded-md bg-primary px-3 text-sm text-primary-foreground">
          Use
        </button>
      </form>
      <p className="text-[11px] text-muted-foreground">{Object.keys(ABBREVIATIONS).length} groups are known by name; any other label is a placeholder.</p>
    </div>
  );
}

export function DrawRail() {
  const s = useDraw();
  const o = s.opts;
  const cur = BONDS.find((b) => b.order === o.order && b.style === o.bondStyle) ?? BONDS[0];
  return (
    <nav className="rail flex flex-col items-center gap-1 overflow-y-auto border-r border-border bg-card/60 px-1.5 py-2 [grid-area:rail] max-md:flex-row max-md:gap-0.5 max-md:overflow-x-auto max-md:border-r-0 max-md:border-b" aria-label="Drawing tools" data-tour="draw-rail">
      <ToolButton label="Select and move" shortcut="V" on={s.tool === 'select'} onClick={() => s.setTool('select')} id="draw-tool-select">
        <MousePointer2Icon className="size-5" />
      </ToolButton>
      <ToolWithChoices tool="bond" label={`Bond: ${cur.label.toLowerCase()}`} shortcut="B" icon={<BondIcon order={o.order} style={o.bondStyle} />} id="draw-tool-bond">
        {(close) => (
          <div className="w-60" role="listbox" aria-label="Bond kinds">
            {BONDS.map((b) => (
              <Choice key={b.label} label={b.label} on={b.order === o.order && b.style === o.bondStyle} onClick={() => (s.setTool('bond', { order: b.order, bondStyle: b.style }), close())}>
                <BondIcon order={b.order} style={b.style} />
              </Choice>
            ))}
          </div>
        )}
      </ToolWithChoices>
      <ToolButton label="Chain: drag to draw a zigzag of any length" shortcut="K" on={s.tool === 'chain'} onClick={() => s.setTool('chain')} id="draw-tool-chain">
        <svg {...svgProps}>
          <path d="M3 15 L8 9 L13 15 L18 9 L21 12" strokeLinejoin="round" />
        </svg>
      </ToolButton>
      <ToolWithChoices tool="ring" label={o.ringSize === 6 && o.aromatic ? 'Ring: benzene' : `Ring: ${o.ringSize} atoms`} shortcut="R" icon={<RingIcon n={o.ringSize} aromatic={o.aromatic} />} id="draw-tool-ring">
        {(close) => (
          <div className="w-56">
            {RINGS.map((r) => (
              <Choice key={r.label} label={r.label} on={o.ringSize === r.n && (r.n !== 6 || o.aromatic === r.aromatic)} onClick={() => (s.setTool('ring', { ringSize: r.n, aromatic: r.aromatic }), close())}>
                <RingIcon n={r.n} aromatic={r.aromatic} />
              </Choice>
            ))}
          </div>
        )}
      </ToolWithChoices>
      <ToolWithChoices
        tool="atom"
        label={`Atom: ${o.label ?? o.element} (periodic table, placeholders, groups)`}
        shortcut="A"
        id="draw-tool-atom"
        icon={<span className="text-[14px] font-bold leading-none">{(o.label ?? o.element).slice(0, 3)}</span>}
      >
        {(close) => <AtomPicker onPick={(p) => (s.setTool('atom', p), close())} />}
      </ToolWithChoices>
      <ToolWithChoices tool="charge" label={`Charge: ${o.charge > 0 ? 'plus' : 'minus'}`} icon={<span className="text-[16px] font-semibold leading-none">{o.charge > 0 ? '⊕' : '⊖'}</span>} id="draw-tool-charge">
        {(close) => (
          <div className="w-44">
            <Choice label="Positive charge" on={o.charge > 0} onClick={() => (s.setTool('charge', { charge: 1 }), close())}>
              <span className="w-5 text-center text-base">⊕</span>
            </Choice>
            <Choice label="Negative charge" on={o.charge < 0} onClick={() => (s.setTool('charge', { charge: -1 }), close())}>
              <span className="w-5 text-center text-base">⊖</span>
            </Choice>
          </div>
        )}
      </ToolWithChoices>
      <div className="rail-sep my-1 h-px w-6 shrink-0 bg-border max-md:mx-1 max-md:my-0 max-md:h-6 max-md:w-px" />
      <ToolWithChoices tool="arrow" label={`Arrow: ${(ARROWS.find((a) => a.kind === o.arrow) ?? ARROWS[0]).label.toLowerCase()}`} shortcut="W" icon={<ArrowIcon kind={o.arrow} />} id="draw-tool-arrow">
        {(close) => (
          <div className="w-72">
            {ARROWS.map((a) => (
              <Choice key={a.kind} label={a.label} on={o.arrow === a.kind} onClick={() => (s.setTool('arrow', { arrow: a.kind }), close())}>
                <ArrowIcon kind={a.kind} />
              </Choice>
            ))}
          </div>
        )}
      </ToolWithChoices>
      <ToolWithChoices tool="shape" label={`${(SHAPES.find((x) => x.kind === o.shape) ?? SHAPES[0]).label}`} icon={<ShapeIcon kind={o.shape} />} id="draw-tool-shape">
        {(close) => (
          <div className="w-64">
            {SHAPES.map((x) => (
              <Choice key={x.kind} label={x.label} on={o.shape === x.kind} onClick={() => (s.setTool('shape', { shape: x.kind }), close())}>
                <ShapeIcon kind={x.kind} />
              </Choice>
            ))}
          </div>
        )}
      </ToolWithChoices>
      <ToolButton label="Text: click the paper to write" shortcut="T" on={s.tool === 'text'} onClick={() => s.setTool('text')} id="draw-tool-text">
        <TypeIcon className="size-5" />
      </ToolButton>
      <ToolButton label="Compound number: click a structure" on={s.tool === 'number'} onClick={() => s.setTool('number')} id="draw-tool-number">
        <Hash className="size-5" />
      </ToolButton>
      <ToolButton label="Eraser" shortcut="E" on={s.tool === 'erase'} onClick={() => s.setTool('erase')} id="draw-tool-erase">
        <EraserIcon className="size-5" />
      </ToolButton>
    </nav>
  );
}
