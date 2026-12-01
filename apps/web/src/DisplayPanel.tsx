import { useMemo } from 'react';
import {
  BACKGROUNDS,
  LABEL_LABEL,
  LIGHTING_LABEL,
  MATERIAL_LABEL,
  QUALITY_LABEL,
  defaultAtomColor,
  useDisplay,
  useEditor,
  type LabelMode,
  type Lighting,
  type Material,
  type Quality,
} from '@clausto/viewport';
import { ELEMENT_NAMES, element } from '@clausto/core';
import { EyeIcon, EyeOffIcon, RotateCcwIcon } from 'lucide-react';
import { Button } from './components/ui/button';
import { ToggleGroup, ToggleGroupItem } from './components/ui/toggle-group';
import { cn } from './lib/utils';

/** Element symbols in the molecule, heaviest first (metals on top: that's usually what you want to isolate). */
export function useElementsPresent(): { symbol: string; count: number }[] {
  const mol = useEditor((s) => s.mol);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of mol.atoms) counts.set(a.element, (counts.get(a.element) ?? 0) + 1);
    return [...counts].map(([symbol, count]) => ({ symbol, count })).sort((a, b) => (element(b.symbol)?.z ?? 0) - (element(a.symbol)?.z ?? 0));
  }, [mol]);
}

export function Swatches({ value, onPick, colors = BACKGROUNDS }: { value: string; onPick: (c: string) => void; colors?: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Background ${c}`}
          onClick={() => onPick(c)}
          className={cn('size-6 cursor-pointer rounded-md ring-1 ring-border transition-transform hover:scale-110', value.toLowerCase() === c && 'ring-2 ring-primary ring-offset-1 ring-offset-popover')}
          style={{ background: c }}
        />
      ))}
      <label className="relative size-6 cursor-pointer overflow-hidden rounded-md ring-1 ring-border" title="Any colour">
        <span className="absolute inset-0" style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }} />
        <input type="color" value={value} onChange={(e) => onPick(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Custom background colour" />
      </label>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, format }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <label className="grid grid-cols-[5.5rem_1fr_3rem] items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="accent-[var(--primary)]" aria-label={label} />
      <span className="text-right font-mono tabular-nums">{format(value)}</span>
    </label>
  );
}

/** Elements in the molecule: tick to show, colour swatch to recolour, "only" to isolate one. */
export function ElementList({ checked, onToggle, onOnly, colors = true }: { checked: (s: string) => boolean; onToggle: (s: string) => void; onOnly?: (s: string) => void; colors?: boolean }) {
  const present = useElementsPresent();
  const d = useDisplay();
  return (
    <ul className="m-0 grid max-h-56 list-none gap-0.5 overflow-y-auto p-0" aria-label="Elements">
      {present.map(({ symbol, count }) => {
        const on = checked(symbol);
        const name = ELEMENT_NAMES[element(symbol)?.z ?? 0] ?? (symbol === 'X' ? 'Dummy' : symbol);
        return (
          <li key={symbol} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent/60">
            <input type="checkbox" checked={on} onChange={() => onToggle(symbol)} aria-label={`Show ${name}`} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
            {colors ? (
              <label className="relative m-0 size-4 shrink-0 cursor-pointer rounded-full ring-1 ring-black/30" style={{ background: d.colors[symbol] ?? defaultAtomColor(symbol) }} title={`Colour of ${name}`}>
                <input type="color" value={d.colors[symbol] ?? defaultAtomColor(symbol)} onChange={(e) => d.setColor(symbol, e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`Colour of ${name}`} />
              </label>
            ) : (
              <span className="size-4 shrink-0 rounded-full ring-1 ring-black/30" style={{ background: d.colors[symbol] ?? defaultAtomColor(symbol) }} />
            )}
            <span className={cn('flex-1 truncate text-[13px]', !on && 'text-muted-foreground line-through')}>
              <span className="font-semibold">{symbol}</span> <span className="text-muted-foreground">{name}</span>
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">{count}</span>
            {colors && d.colors[symbol] && (
              <button type="button" className="h-auto cursor-pointer bg-transparent p-0 text-muted-foreground hover:text-foreground" title="Back to the standard colour" onClick={() => d.setColor(symbol, null)}>
                <RotateCcwIcon className="size-3.5" />
              </button>
            )}
            {onOnly && (
              <button type="button" className="h-auto cursor-pointer rounded bg-transparent px-1.5 py-0.5 text-[11px] text-primary opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => onOnly(symbol)}>
                only
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Everything about how the molecule looks: background, lighting, material, quality, size, opacity, elements. */
export function DisplayPanel() {
  const d = useDisplay();
  const present = useElementsPresent();
  return (
    <div className="grid w-[min(340px,calc(100vw-2rem))] gap-4">
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold">Display</div>
        <Button variant="ghost" size="sm" onClick={d.reset}>
          <RotateCcwIcon /> Reset
        </Button>
      </div>
      <Row label="Background">
        <Swatches value={d.background} onPick={(c) => d.set({ background: c })} />
      </Row>
      <Row label="Lighting">
        <ToggleGroup type="single" value={d.lighting} onValueChange={(v) => v && d.set({ lighting: v as Lighting })} className="w-full">
          {(Object.keys(LIGHTING_LABEL) as Lighting[]).map((k) => (
            <ToggleGroupItem key={k} value={k} className="flex-1">
              {LIGHTING_LABEL[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label="Material">
        <ToggleGroup type="single" value={d.material} onValueChange={(v) => v && d.set({ material: v as Material })} className="w-full">
          {(Object.keys(MATERIAL_LABEL) as Material[]).map((k) => (
            <ToggleGroupItem key={k} value={k} className="flex-1 px-1.5">
              {MATERIAL_LABEL[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label="Quality">
        <ToggleGroup type="single" value={d.quality} onValueChange={(v) => v && d.set({ quality: v as Quality })} className="w-full">
          {(Object.keys(QUALITY_LABEL) as Quality[]).map((k) => (
            <ToggleGroupItem key={k} value={k} className="flex-1">
              {QUALITY_LABEL[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label="Atom labels">
        <ToggleGroup type="single" value={d.labels} onValueChange={(v) => v && d.set({ labels: v as LabelMode })} className="w-full">
          {(Object.keys(LABEL_LABEL) as LabelMode[]).map((k) => (
            <ToggleGroupItem key={k} value={k} className="flex-1 px-1.5">
              {LABEL_LABEL[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={d.measure} onChange={(e) => d.set({ measure: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
          Show the distance or angle of selected atoms in the view
        </label>
      </Row>
      <Row label="Show">
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {(
            [
              ['Hydrogens', !d.hidden.includes('H'), (on: boolean) => d.toggleElement('H', on)],
              ['Bonds', d.bonds, (on: boolean) => d.set({ bonds: on })],
              ['Cartesian axes', d.axes, (on: boolean) => d.set({ axes: on })],
              ['Hydrogen bonds', d.hbonds, (on: boolean) => d.set({ hbonds: on })],
              ['Unit cell', d.cellBox, (on: boolean) => d.set({ cellBox: on })],
            ] as const
          ).map(([name, on, change]) => (
            <label key={name} className="flex cursor-pointer items-center gap-2 text-xs">
              <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
              {name}
            </label>
          ))}
        </div>
      </Row>
      <div className="grid gap-1.5">
        <Slider label="Opacity" value={d.opacity} min={0.1} max={1} step={0.05} onChange={(v) => d.set({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Atom size" value={d.atomScale} min={0.4} max={2} step={0.05} onChange={(v) => d.set({ atomScale: v })} format={(v) => `${v.toFixed(2)}×`} />
        <Slider label="Bond size" value={d.bondScale} min={0.3} max={2.5} step={0.05} onChange={(v) => d.set({ bondScale: v })} format={(v) => `${v.toFixed(2)}×`} />
      </div>
      <Row label="Elements · tick to show, dot to recolour">
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => d.showOnly([], [])}>
            <EyeIcon /> Show all
          </Button>
          {d.hidden.length > 0 && (
            <span className="ml-auto self-center text-[11px] text-muted-foreground">
              <EyeOffIcon className="mr-1 inline size-3" />
              {d.hidden.length} hidden
            </span>
          )}
        </div>
        <ElementList checked={(s) => !d.hidden.includes(s)} onToggle={(s) => d.toggleElement(s)} onOnly={(s) => d.showOnly([s], present.map((p) => p.symbol))} />
      </Row>
    </div>
  );
}
