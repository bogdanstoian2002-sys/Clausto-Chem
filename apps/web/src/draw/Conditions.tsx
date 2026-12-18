import { useEffect, useRef, useState } from 'react';
import { CheckIcon, XIcon } from 'lucide-react';
import type { DArrow } from './model';
import { edit } from './actions';
import { FormatBar, markKey } from './FormatBar';
import { cn } from '../lib/utils';
import { toggleSteps, withPick } from './labels';

export { addTo, toggleSteps, withPick } from './labels';

/**
 * What goes over and under a reaction arrow, picked or typed: reagents and catalysts over it; the solvent, the
 * medium (acidic, basic, aqueous), the temperature, the time, the atmosphere and the yield under it. Each pick is
 * added to the line it belongs to, separated by commas the way papers write them; digits in formulas come out as
 * subscripts when drawn (K2CO3 → K₂CO₃).
 */
export type Where = 'above' | 'below';
export interface ChipGroup {
  name: string;
  where: Where;
  items: string[];
}

export const CONDITION_GROUPS: ChipGroup[] = [
  { name: 'Reagents', where: 'above', items: ['H2, Pd/C', 'NaBH4', 'LiAlH4', 'DIBAL-H', 'PCC', 'DMP', 'KMnO4', 'mCPBA', 'O3; Me2S', 'Br2', 'NBS', 'SOCl2', 'Ac2O', 'TsCl', 'Boc2O', 'TFA', 'n-BuLi', 'LDA', 'RMgBr', 'NaH', 'Pd(PPh3)4', 'K2CO3', 'Et3N', 'DMAP', 'EDC, HOBt', 'NaOH', 'HCl', 'H2SO4'] },
  { name: 'Medium', where: 'below', items: ['acidic (H^+)', 'basic (OH^−)', 'H3O^+', 'aq.', 'neutral', 'pH 7 buffer', 'cat. H^+'] },
  { name: 'Solvent', where: 'below', items: ['THF', 'CH2Cl2', 'Et2O', 'MeOH', 'EtOH', 'H2O', 'DMF', 'DMSO', 'MeCN', 'toluene', 'hexane', 'EtOAc', 'acetone', 'dioxane', 'neat'] },
  { name: 'Temperature', where: 'below', items: ['rt', '0 °C', '−78 °C', 'reflux', 'Δ', '80 °C', 'hν', 'µw'] },
  { name: 'Time', where: 'below', items: ['10 min', '30 min', '1 h', '2 h', '12 h', '24 h', 'overnight'] },
  { name: 'Atmosphere', where: 'below', items: ['N2', 'Ar', 'air', 'H2 (1 atm)', 'O2'] },
];

export function ConditionChips({ onAdd, compact = false }: { onAdd: (where: Where, text: string) => void; compact?: boolean }) {
  const [temp, setTemp] = useState('');
  const [yieldPct, setYield] = useState('');
  return (
    <div className={cn('space-y-1.5', compact && 'max-h-[210px] overflow-y-auto pr-1')} id="draw-conditions">
      {CONDITION_GROUPS.map((g) => (
        <div key={g.name} className="flex flex-wrap items-center gap-1">
          <span className="w-[72px] shrink-0 text-[11px] text-muted-foreground" title={g.where === 'above' ? 'Goes over the arrow' : 'Goes under the arrow'}>
            {g.name} {g.where === 'above' ? '↑' : '↓'}
          </span>
          {g.items.map((c) => (
            <button key={c} type="button" className="draw-cond-chip" data-chip={c} onMouseDown={(e) => e.preventDefault()} onClick={() => onAdd(g.where, c)}>
              {pretty(c)}
            </button>
          ))}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1">
        <span className="w-[72px] shrink-0 text-[11px] text-muted-foreground">Your own ↓</span>
        <input className="h-6 w-16 rounded border border-border bg-background px-1.5 text-xs" placeholder="°C" value={temp} onChange={(e) => setTemp(e.target.value)} aria-label="Temperature in °C" id="draw-cond-temp" onKeyDown={(e) => e.key === 'Enter' && temp.trim() && (onAdd('below', `${temp.trim().replace('-', '−')} °C`), setTemp(''))} />
        <button type="button" className="draw-cond-chip" disabled={!temp.trim()} onClick={() => (onAdd('below', `${temp.trim().replace('-', '−')} °C`), setTemp(''))}>
          add °C
        </button>
        <input className="h-6 w-16 rounded border border-border bg-background px-1.5 text-xs" placeholder="yield %" value={yieldPct} onChange={(e) => setYield(e.target.value)} aria-label="Yield in %" id="draw-cond-yield" onKeyDown={(e) => e.key === 'Enter' && yieldPct.trim() && (onAdd('below', `\n${yieldPct.trim().replace(/%$/, '')}%`), setYield(''))} />
        <button type="button" className="draw-cond-chip" disabled={!yieldPct.trim()} onClick={() => (onAdd('below', `\n${yieldPct.trim().replace(/%$/, '')}%`), setYield(''))}>
          add yield
        </button>
      </div>
    </div>
  );
}

/** How a chip reads (the markup and the formula digits drawn as they print). */
function pretty(c: string) {
  return c
    .replace(/\^\+/g, '⁺')
    .replace(/\^−/g, '⁻')
    .replace(/([A-Za-z)])(\d+)/g, (_, a: string, n: string) => a + [...n].map((x) => '₀₁₂₃₄₅₆₇₈₉'[+x]).join(''));
}

/**
 * Over and under an arrow, on the paper: opens with a double-click on a reaction arrow. Two boxes with the format
 * buttons, the picks below them; Enter with Ctrl (or clicking away) keeps it, Esc as well, the cross throws it away.
 */
export function ArrowTextEditor({ arrow, left, top, onClose }: { arrow: DArrow; left: number; top: number; onClose: () => void }) {
  const [above, setAbove] = useState(arrow.above ?? '');
  const [below, setBelow] = useState(arrow.below ?? '');
  const [focus, setFocus] = useState<Where>('above');
  const refA = useRef<HTMLTextAreaElement>(null);
  const refB = useRef<HTMLTextAreaElement>(null);
  useEffect(() => refA.current?.focus(), []);
  const box = useRef<HTMLDivElement>(null);
  const keepRef = useRef<() => void>(() => {});
  // clicking anywhere else keeps what was typed
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) keepRef.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  const keep = () => {
    const a = above.trim() ? above.replace(/\s+$/, '') : undefined;
    const b = below.trim() ? below.replace(/\s+$/, '') : undefined;
    if (a !== arrow.above || b !== arrow.below) edit((ed) => void (ed.d.arrows = ed.d.arrows.map((x) => (x.id === arrow.id ? { ...x, above: a, below: b } : x))), 'Changed the text on the arrow');
    onClose();
  };
  keepRef.current = keep;
  const key = (set: (v: string) => void) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (markKey(e, set)) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      keep();
    }
  };
  return (
    <div
      className="draw-arrow-editor absolute z-30 max-h-[440px] w-[400px] max-w-[calc(100%-16px)] space-y-2 overflow-y-auto rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-xl"
      ref={box}
      style={{ left, top }}
      id="draw-arrow-editor"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        <b className="text-xs">Over and under the arrow</b>
        <FormatBar target={focus === 'above' ? refA : refB} onChange={focus === 'above' ? setAbove : setBelow} className="ml-auto" symbols={false} />
      </div>
      <label className="block text-[11px] text-muted-foreground">
        Over it: reagents, catalysts
        <textarea ref={refA} id="draw-arrow-above-inline" rows={Math.max(1, above.split('\n').length)} className="mt-0.5 block w-full resize-none rounded border border-border bg-background px-1.5 py-1 text-[13px] text-foreground" placeholder="Pd(PPh3)4, K2CO3" value={above} onFocus={() => setFocus('above')} onChange={(e) => setAbove(e.target.value)} onKeyDown={key(setAbove)} />
      </label>
      <label className="block text-[11px] text-muted-foreground">
        Under it: solvent, medium, temperature, time, yield
        <textarea ref={refB} id="draw-arrow-below-inline" rows={Math.max(1, below.split('\n').length)} className="mt-0.5 block w-full resize-none rounded border border-border bg-background px-1.5 py-1 text-[13px] text-foreground" placeholder={'THF, 65 °C, 12 h\n85%'} value={below} onFocus={() => setFocus('below')} onChange={(e) => setBelow(e.target.value)} onKeyDown={key(setBelow)} />
      </label>
      <ConditionChips compact onAdd={(where, text) => (where === 'above' ? setAbove((v) => withPick(v, text)) : setBelow((v) => withPick(v, text)))} />
      <div className="flex items-center gap-1.5 pt-0.5">
        <button type="button" className="draw-cond-chip" title="Number the lines: (1) … (2) … for operations done one after the other" onClick={() => (focus === 'above' ? setAbove(toggleSteps(above)) : setBelow(toggleSteps(below)))}>
          (1) (2) steps
        </button>
        <span className="text-[10.5px] text-muted-foreground">Ctrl+Enter keeps it</span>
        <button type="button" className="ml-auto grid size-7 place-items-center rounded-md hover:bg-accent" onClick={onClose} aria-label="Throw the changes away" title="Throw the changes away">
          <XIcon className="size-4" />
        </button>
        <button type="button" className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90" onClick={keep} aria-label="Keep it" title="Keep it (Ctrl+Enter)" id="draw-arrow-editor-ok">
          <CheckIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}
