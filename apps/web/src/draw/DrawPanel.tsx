import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatBar, markKey } from './FormatBar';
import { ConditionChips, toggleSteps, withPick } from './Conditions';
import { AlignCenterHorizontalIcon, AlignCenterVerticalIcon, AlignEndHorizontalIcon, AlignEndVerticalIcon, AlignHorizontalSpaceAroundIcon, AlignStartHorizontalIcon, AlignStartVerticalIcon, AlignVerticalSpaceAroundIcon, BoxIcon, CopyIcon, FlipHorizontal2Icon, FlipVertical2Icon, PlusIcon, RotateCcwIcon, RotateCwIcon, Trash2Icon, XIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Tip } from '../components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { cn } from '../lib/utils';
import { type ArrowKind, type BondOrder, type BondStyle, type DArrow, type DAtom, type DBond, type DShape, type DText, type DoubleSide, type DrawStyle, FONTS, STYLE_PRESETS, dist, fontName, formulaOf, isPlaceholder, structures } from './model';
import { angleAt, dihedral2d, setAngle, setBondLength, setDihedral2d, syncLegend } from './ops';
import { movingIds } from './hit';
import { openReactionTable } from './ReactionTable';
import { align, say, showStereoLabels, copySmiles, deleteSelection, duplicate, edit, flip, renumberAll, rotate, setLegend, toThreeD } from './actions';
import { useDraw } from './store';
import { AtomPicker } from './DrawRail';
import { HidePanelButton } from '../sidePanel';

/** The 2D side panel: what is selected and how it looks, the numbers that define it, the legend, and the style. */

function Section({ title, children, id, right }: { title: string; children: React.ReactNode; id?: string; right?: React.ReactNode }) {
  return (
    <section className="border-b border-border px-3 py-3" id={id} aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {right}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5">{children}</span>
    </label>
  );
}

const field = 'h-7 min-w-0 rounded-md border border-border bg-background px-2 text-[13px] outline-none focus:ring-1 focus:ring-ring';

/** A number typed and applied on Enter or leaving the field. */
function NumField({ value, onSet, step = 0.1, min, max, suffix, id, digits = 2 }: { value: number; onSet: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; id?: string; digits?: number }) {
  const shown = Number.isFinite(value) ? String(Math.round(value * 10 ** digits) / 10 ** digits) : '';
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const apply = () => {
    const v = Number(text.replace(',', '.'));
    if (!Number.isFinite(v) || (min !== undefined && v < min) || (max !== undefined && v > max)) return setText(shown);
    if (v !== value) onSet(v);
  };
  return (
    <span className="flex min-w-0 items-center gap-1">
      <input id={id} className={cn(field, 'w-20')} inputMode="decimal" type="number" step={step} min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />
      {suffix && <span className="text-xs text-muted-foreground">{suffix}</span>}
    </span>
  );
}

function Color({ value, onSet, label }: { value: string; onSet: (c: string | undefined) => void; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <input type="color" aria-label={label} value={value} onChange={(e) => onSet(e.target.value)} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" />
      <button type="button" className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground" onClick={() => onSet(undefined)}>
        reset
      </button>
    </span>
  );
}

function Seg<T extends string | number>({ value, options, onSet, label }: { value: T; options: [T, React.ReactNode, string?][]; onSet: (v: T) => void; label: string }) {
  return (
    <span className="inline-flex flex-wrap rounded-md border border-border p-0.5" role="radiogroup" aria-label={label}>
      {options.map(([v, text, title]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} title={title} onClick={() => onSet(v)} className={cn('h-6 min-w-6 cursor-pointer rounded px-1.5 text-[12px]', v === value ? 'bg-primary/15 text-primary' : 'hover:bg-accent')}>
          {text}
        </button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- selection editors

function AtomEditor({ atoms }: { atoms: DAtom[] }) {
  const one = atoms.length === 1 ? atoms[0] : null;
  const set = (patch: Partial<DAtom>) => edit((ed) => atoms.forEach((a) => ed.updateAtom(a.id, patch)));
  const [picker, setPicker] = useState(false);
  const name = one ? (one.label ?? one.el) : `${atoms.length} atoms`;
  return (
    <Section title={one ? `Atom ${name}` : name} id="draw-atom-panel">
      <Row label="Element">
        <Popover open={picker} onOpenChange={setPicker}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="min-w-14 font-semibold">
              {name.length > 8 ? 'change' : name}
            </Button>
          </PopoverTrigger>
          <PopoverContent side="left" className="w-auto p-3">
            <AtomPicker
              onPick={(o) => {
                set(o.label ? { el: '*', label: o.label } : { el: o.element!, label: undefined });
                setPicker(false);
              }}
            />
          </PopoverContent>
        </Popover>
        {one?.label && <span className="truncate text-xs text-muted-foreground">{isPlaceholder(one.label) ? 'placeholder' : 'group'}</span>}
      </Row>
      {one && (
        <Row label="Charge">
          <Seg label="Charge" value={one.charge ?? 0} options={[[-2, '2−'], [-1, '−'], [0, '0'], [1, '+'], [2, '2+']]} onSet={(v) => set({ charge: v || undefined })} />
        </Row>
      )}
      {one && (
        <Row label="Electrons">
          <Seg label="Radical" value={one.radical ? 1 : 0} options={[[0, 'none'], [1, '• radical']]} onSet={(v) => set({ radical: v ? true : undefined })} />
        </Row>
      )}
      {one && (
        <Row label="Lone pairs">
          <Seg label="Lone pairs" value={one.lonePairs ?? 0} options={[[0, '0'], [1, '1'], [2, '2'], [3, '3']]} onSet={(v) => set({ lonePairs: v || undefined })} />
        </Row>
      )}
      {one && !one.label && (
        <Row label="Isotope">
          <NumField value={one.isotope ?? NaN} step={1} min={1} max={300} digits={0} onSet={(v) => set({ isotope: v || undefined })} />
          {one.el === 'C' && (
            <label className="ml-auto flex items-center gap-1 text-xs">
              <input type="checkbox" checked={!!one.showC} onChange={(e) => set({ showC: e.target.checked || undefined })} /> show C
            </label>
          )}
        </Row>
      )}
      <Row label="Colour">
        <Color label="Atom colour" value={one?.color ?? '#000000'} onSet={(c) => set({ color: c })} />
      </Row>
    </Section>
  );
}

function BondEditor({ bonds }: { bonds: DBond[] }) {
  const one = bonds.length === 1 ? bonds[0] : null;
  const set = (patch: Partial<DBond>) => edit((ed) => bonds.forEach((b) => ed.updateBond(b.id, patch)));
  const styles: [BondStyle, string][] = [
    ['plain', 'Plain'],
    ['wedge', 'Wedge'],
    ['hash', 'Hashed'],
    ['wavy', 'Wavy'],
    ['bold', 'Bold'],
    ['dashed', 'Dashed'],
  ];
  return (
    <Section title={one ? 'Bond' : `${bonds.length} bonds`} id="draw-bond-panel">
      <Row label="Order">
        <Seg<BondOrder> label="Bond order" value={one?.order ?? 1} options={[[1, 'single'], [2, 'double'], [3, 'triple']]} onSet={(v) => set({ order: v, ...(v > 1 && { style: one?.style === 'dashed' ? 'dashed' : 'plain' }) })} />
      </Row>
      <Row label="Style">
        <select className={field} value={one?.style ?? 'plain'} onChange={(e) => set({ style: e.target.value as BondStyle })} aria-label="Bond style">
          {styles.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        {one && (one.style === 'wedge' || one.style === 'hash') && (
          <Button size="sm" variant="ghost" onClick={() => set({ a: one.b, b: one.a })}>
            flip
          </Button>
        )}
      </Row>
      {(!one || one.order === 2) && (
        <Row label="2nd line">
          <Seg<DoubleSide> label="Second line of the double bond" value={one?.side ?? 'auto'} options={[['auto', 'auto'], ['center', 'centred'], ['left', 'one side'], ['right', 'other side']]} onSet={(v) => set({ side: v })} />
        </Row>
      )}
      <Row label="Colour">
        <Color label="Bond colour" value={one?.color ?? '#000000'} onSet={(c) => set({ color: c })} />
      </Row>
    </Section>
  );
}

/** Exact geometry: a bond's length, an angle, cis/trans, from what is selected. */
function Geometry() {
  const s = useDraw();
  const d = s.doc;
  const sel = new Set(s.selection);
  const selAtoms = d.atoms.filter((a) => sel.has(a.id)).map((a) => a.id);
  const selBonds = d.bonds.filter((b) => sel.has(b.id));
  const bondOf = (a: number, b: number) => d.bonds.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  // the atoms the selection is about: picked atoms, or the ends of picked bonds
  let atoms = selAtoms;
  if (!atoms.length && selBonds.length) atoms = [...new Set(selBonds.flatMap((b) => [b.a, b.b]))];
  const L = d.style.bondLength;
  let content: React.ReactNode = null;
  if (atoms.length === 2 && bondOf(atoms[0], atoms[1])) {
    const b = bondOf(atoms[0], atoms[1])!;
    const len = dist(d.atoms.find((a) => a.id === b.a)!, d.atoms.find((a) => a.id === b.b)!);
    content = (
      <Row label="Bond length">
        <NumField id="draw-bond-length" value={len} min={0.1} max={10} step={0.05} onSet={(v) => edit((ed) => setBondLength(ed, b.id, v), `Bond length ${v} × the standard`)} suffix={`× std (${(len * L).toFixed(1)} pt)`} />
      </Row>
    );
  } else if (atoms.length === 3) {
    // the middle atom is the one bonded to both others
    const mid = atoms.find((c) => atoms.every((o) => o === c || bondOf(c, o)));
    if (mid !== undefined) {
      const [a, b] = atoms.filter((x) => x !== mid);
      const ang = angleAt(d, a, mid, b);
      content = (
        <Row label="Angle">
          <NumField id="draw-angle" value={ang} min={1} max={180} step={1} digits={1} onSet={(v) => edit((ed) => setAngle(ed, a, mid, b, v), `Angle ${v}°`)} suffix="°" />
        </Row>
      );
    }
  } else if (atoms.length === 4) {
    // a chain a–b–c–d: the two middle atoms have two bonds within the four
    const within = (x: number) => atoms.filter((o) => o !== x && bondOf(x, o)).length;
    const ends = atoms.filter((x) => within(x) === 1);
    const mids = atoms.filter((x) => within(x) === 2);
    if (ends.length === 2 && mids.length === 2) {
      const a = ends[0];
      const b = mids.find((m) => bondOf(a, m))!;
      const c = mids.find((m) => m !== b)!;
      const e = ends[1];
      const now = dihedral2d(d, a, b, c, e);
      content = (
        <Row label="Dihedral">
          <Seg<number>
            label="Dihedral"
            value={now ?? -1}
            options={[
              [0, 'cis 0°', 'Both ends on the same side'],
              [180, 'trans 180°', 'The ends on opposite sides'],
            ]}
            onSet={(v) => {
              if (!edit((ed) => setDihedral2d(ed, a, b, c, e, v as 0 | 180), v ? 'Made it trans (180°)' : 'Made it cis (0°)')) say('That turn is inside a ring: it cannot be flipped without breaking the ring');
            }}
          />
        </Row>
      );
    }
  }
  if (!content)
    return (
      <Section title="Exact geometry" id="draw-geometry">
        <p className="text-xs text-muted-foreground">Pick one bond for its length, two bonds that meet (or three atoms) for the angle, three bonds in a row (or four atoms) for the dihedral.</p>
      </Section>
    );
  return (
    <Section title="Exact geometry" id="draw-geometry">
      {content}
      <p className="text-[11px] text-muted-foreground">A flat drawing has only two dihedrals: 0° (cis) and 180° (trans). The exact 3D value comes once it is built in 3D.</p>
    </Section>
  );
}

const WEIGHTS: [number, string][] = [
  [100, 'Thin'],
  [300, 'Light'],
  [400, 'Regular'],
  [500, 'Medium'],
  [600, 'Semibold'],
  [700, 'Bold'],
  [800, 'Extra bold'],
  [900, 'Black'],
];

function TextEditorPanel({ t }: { t: DText }) {
  const s = useDraw();
  const set = (patch: Partial<DText>) => edit((ed) => ed.updateText(t.id, patch));
  const [text, setText] = useState(t.text);
  useEffect(() => setText(t.text), [t.text]);
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <Section title={t.number ? 'Compound number' : t.legend ? 'Legend' : t.caption ? 'Caption' : 'Text'} id="draw-text-panel">
      {!t.legend && !t.number && <FormatBar target={ref} onChange={setText} />}
      {!t.legend && (
        <textarea ref={ref} id="draw-text-panel-input" className={cn(field, 'h-auto min-h-16 w-full py-1')} value={text} onKeyDown={(e) => markKey(e, setText)} onChange={(e) => setText(e.target.value)} onBlur={() => text !== t.text && set({ text })} aria-label="Text" />
      )}
      {!t.number && !t.legend && <p className="text-[11px] text-muted-foreground">Select letters and press B, I, x² or x₂ (or Ctrl+B, Ctrl+I, Ctrl+. and Ctrl+,). Typed by hand: **bold**, *italic*, {'^+ or ^{2+} up, _2 or _{12} down.'}</p>}
      <Row label="Font">
        <select className={field} value={t.font ?? ''} onChange={(e) => set({ font: e.target.value || undefined })} aria-label="Font">
          <option value="">Document ({fontName(s.doc.style.font)})</option>
          {FONTS.map((f) => (
            <option key={f} value={f}>
              {fontName(f)}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Size">
        <NumField value={t.size ?? s.doc.style.fontSize} min={4} max={96} step={0.5} digits={1} onSet={(v) => set({ size: v })} suffix="pt" />
      </Row>
      <Row label="Look">
        <Seg<string>
          label="Look"
          value=""
          options={[
            ['b', <b key="b">B</b>, 'Bold'],
            ['i', <i key="i">I</i>, 'Italic'],
            ['f', <span key="f">H₂O</span>, 'Write digits as subscripts (formulas)'],
          ]}
          onSet={(v) => set(v === 'b' ? { bold: !t.bold } : v === 'i' ? { italic: !t.italic } : { formula: !t.formula })}
        />
        <span className="text-[11px] text-muted-foreground">{[t.bold && 'bold', t.italic && 'italic', t.formula && 'formula'].filter(Boolean).join(', ')}</span>
      </Row>
      <Row label="Weight">
        <select className={field} value={t.weight ?? (t.bold ? 700 : 400)} onChange={(e) => set({ weight: +e.target.value === 400 ? undefined : +e.target.value, bold: undefined })} aria-label="Font weight" id="draw-text-weight">
          {WEIGHTS.map(([w, n]) => (
            <option key={w} value={w}>
              {n} ({w})
            </option>
          ))}
        </select>
      </Row>
      <Row label="Align">
        <Seg label="Align" value={t.align ?? 'left'} options={[['left', 'left'], ['center', 'centre'], ['right', 'right']]} onSet={(v) => set({ align: v as DText['align'] })} />
      </Row>
      <Row label="Colour">
        <Color label="Text colour" value={t.color ?? '#000000'} onSet={(c) => set({ color: c })} />
      </Row>
      {!t.number && !t.legend && (
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={!!t.caption} onChange={(e) => set({ caption: e.target.checked || undefined })} /> Caption (“Scheme 1.” in bold)
        </label>
      )}
    </Section>
  );
}

function ArrowEditor({ a }: { a: DArrow }) {
  const set = (patch: Partial<DArrow>) => edit((ed) => void (ed.d.arrows = ed.d.arrows.map((x) => (x.id === a.id ? { ...x, ...patch } : x))));
  const [above, setAbove] = useState(a.above ?? '');
  const [below, setBelow] = useState(a.below ?? '');
  useEffect(() => setAbove(a.above ?? ''), [a.above]);
  useEffect(() => setBelow(a.below ?? ''), [a.below]);
  const refA = useRef<HTMLTextAreaElement>(null);
  const refB = useRef<HTMLTextAreaElement>(null);
  const [focus, setFocus] = useState<'above' | 'below'>('above');
  const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  const curved = a.kind === 'curved' || a.kind === 'fishhook';
  const pick = (where: 'above' | 'below', text: string) => {
    const now = where === 'above' ? above : below;
    const v = withPick(now, text);
    (where === 'above' ? setAbove : setBelow)(v);
    set({ [where]: v || undefined });
  };
  const kinds: [ArrowKind, string][] = [
    ['forward', 'Reaction'],
    ['equilibrium', 'Equilibrium'],
    ['retro', 'Retrosynthetic'],
    ['resonance', 'Resonance'],
    ['dashed', 'Dashed'],
    ['failed', 'Did not work'],
    ['curved', 'Curved (2 e⁻)'],
    ['fishhook', 'Fishhook (1 e⁻)'],
  ];
  return (
    <Section title="Arrow" id="draw-arrow-panel">
      <Row label="Kind">
        <select className={field} value={a.kind} onChange={(e) => set({ kind: e.target.value as ArrowKind })} aria-label="Arrow kind">
          {kinds.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </Row>
      {!curved && (
        <>
          <FormatBar target={focus === 'above' ? refA : refB} onChange={(v) => (focus === 'above' ? setAbove(v) : setBelow(v))} />
          <label className="block text-[13px]">
            <span className="text-muted-foreground">Over the arrow (reagents, catalysts)</span>
            <textarea ref={refA} id="draw-arrow-above" className={cn(field, 'mt-1 h-auto min-h-12 w-full py-1')} placeholder="Pd(PPh3)4, K2CO3" value={above} onFocus={() => setFocus('above')} onKeyDown={(e) => markKey(e, setAbove)} onChange={(e) => setAbove(e.target.value)} onBlur={() => above !== (a.above ?? '') && set({ above: above || undefined })} />
          </label>
          <label className="block text-[13px]">
            <span className="text-muted-foreground">Under the arrow (solvent, medium, temperature, time, yield)</span>
            <textarea ref={refB} id="draw-arrow-below" className={cn(field, 'mt-1 h-auto min-h-12 w-full py-1')} placeholder={'THF, 65 °C, 12 h\n85%'} value={below} onFocus={() => setFocus('below')} onKeyDown={(e) => markKey(e, setBelow)} onChange={(e) => setBelow(e.target.value)} onBlur={() => below !== (a.below ?? '') && set({ below: below || undefined })} />
          </label>
          <p className="text-[11px] text-muted-foreground">Digits in formulas are subscripted for you (K2CO3 → K₂CO₃). Double-click the arrow to type on the paper.</p>
          <ConditionChips onAdd={pick} />
          <button
            type="button"
            className="draw-cond-chip"
            title="Number the lines: (1) … (2) … for operations done one after the other"
            onClick={() => {
              const v = toggleSteps(focus === 'above' ? above : below);
              (focus === 'above' ? setAbove : setBelow)(v);
              set({ [focus]: v || undefined });
            }}
          >
            (1) (2) number the lines {focus === 'above' ? 'over' : 'under'} it
          </button>
          {a.kind !== 'resonance' && (
            <Button size="sm" variant="outline" id="draw-rx-open" className="mt-1 w-full" onClick={() => openReactionTable(a.id)} title="Masses, equivalents, mmol and the yield of this step">
              Reaction table…{a.table ? ' (filled in)' : ''}
            </Button>
          )}
        </>
      )}
      <Row label="Length">
        <NumField
          value={len}
          min={0.5}
          max={40}
          step={0.5}
          onSet={(v) => {
            const k = v / (len || 1);
            set({ x2: a.x1 + (a.x2 - a.x1) * k, y2: a.y1 + (a.y2 - a.y1) * k });
          }}
          suffix="× bond"
        />
      </Row>
      {(a.kind === 'curved' || a.kind === 'fishhook') && (
        <Row label="Bend">
          <NumField value={a.bend ?? 0.35} min={-1.2} max={1.2} step={0.05} onSet={(v) => set({ bend: v })} />
        </Row>
      )}
      <Row label="Colour">
        <Color label="Arrow colour" value={a.color ?? '#000000'} onSet={(c) => set({ color: c })} />
      </Row>
    </Section>
  );
}

function ShapeEditor({ sh }: { sh: DShape }) {
  const set = (patch: Partial<DShape>) => edit((ed) => void (ed.d.shapes = ed.d.shapes.map((x) => (x.id === sh.id ? { ...x, ...patch } : x))));
  if (sh.kind === 'plus')
    return (
      <Section title="Plus sign">
        <Row label="Size">
          <NumField value={sh.w} min={0.2} max={3} step={0.05} onSet={(v) => set({ w: v, h: v })} suffix="× bond" />
        </Row>
      </Section>
    );
  return (
    <Section title={sh.kind === 'rect' ? 'Box' : sh.kind === 'circle' ? 'Circle' : 'Brackets'}>
      <Row label="Kind">
        <select className={field} value={sh.kind} onChange={(e) => set({ kind: e.target.value as DShape['kind'] })} aria-label="Bracket kind">
          <option value="square">Square [ ]</option>
          <option value="ts">Transition state [ ]‡</option>
          <option value="round">Round ( )</option>
          <option value="brace">Braces {'{ }'}</option>
          <option value="rect">Box</option>
          <option value="circle">Circle</option>
        </select>
      </Row>
      {sh.kind !== 'rect' && sh.kind !== 'circle' && (
        <>
          <Row label="Top right">
            <input className={field} value={sh.sup ?? ''} placeholder={sh.kind === 'ts' ? '‡' : 'charge, ‡'} onChange={(e) => set({ sup: e.target.value || undefined })} />
          </Row>
          <Row label="Bottom right">
            <input className={field} value={sh.sub ?? ''} placeholder="n" onChange={(e) => set({ sub: e.target.value || undefined })} />
          </Row>
        </>
      )}
      <Row label="Colour">
        <Color label="Colour" value={sh.color ?? '#000000'} onSet={(c) => set({ color: c })} />
      </Row>
    </Section>
  );
}

function Arrange() {
  const btn = (label: string, onClick: () => void, icon: React.ReactNode, id?: string) => (
    <Tip label={label}>
      <Button id={id} size="icon-sm" variant="ghost" onClick={onClick} aria-label={label}>
        {icon}
      </Button>
    </Tip>
  );
  return (
    <Section title="Arrange" id="draw-arrange">
      <div className="flex flex-wrap gap-0.5">
        {btn('Line up left edges', () => align('left'), <AlignStartVerticalIcon />)}
        {btn('Line up centres (across)', () => align('hcenter'), <AlignCenterVerticalIcon />, 'draw-align-hcenter')}
        {btn('Line up right edges', () => align('right'), <AlignEndVerticalIcon />)}
        {btn('Line up tops', () => align('top'), <AlignStartHorizontalIcon />)}
        {btn('Line up middles (one row)', () => align('vcenter'), <AlignCenterHorizontalIcon />, 'draw-align-vcenter')}
        {btn('Line up bottoms', () => align('bottom'), <AlignEndHorizontalIcon />)}
        {btn('Space evenly across', () => align('hspace'), <AlignHorizontalSpaceAroundIcon />)}
        {btn('Space evenly down', () => align('vspace'), <AlignVerticalSpaceAroundIcon />)}
      </div>
      <div className="flex flex-wrap gap-0.5">
        {btn('Flip left to right', () => flip('h'), <FlipHorizontal2Icon />)}
        {btn('Flip top to bottom', () => flip('v'), <FlipVertical2Icon />)}
        {btn('Turn 15° anticlockwise', () => rotate(-15), <RotateCcwIcon />)}
        {btn('Turn 15° clockwise', () => rotate(15), <RotateCwIcon />)}
        {btn('Duplicate (Ctrl+D)', duplicate, <CopyIcon />)}
        {btn('Delete (Del)', deleteSelection, <Trash2Icon />)}
        {btn('Build it in 3D', () => void toThreeD(), <BoxIcon />)}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- legend, info, style

function Legend() {
  const s = useDraw();
  const d = s.doc;
  const used = useMemo(() => [...new Set(d.atoms.map((a) => a.label).filter((l): l is string => !!l && isPlaceholder(l)))], [d.atoms]);
  const missing = used.filter((u) => !d.legend.some((e) => e.key === u));
  const set = (i: number, patch: Partial<{ key: string; meaning: string }>) => setLegend(d.legend.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  return (
    <Section title="Legend" id="draw-legend" right={<span className="text-[11px] text-muted-foreground">what the placeholders mean</span>}>
      {d.legend.map((e, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input className={cn(field, 'w-14 font-semibold')} value={e.key} aria-label="Placeholder" onChange={(x) => set(i, { key: x.target.value })} />
          <span className="text-muted-foreground">=</span>
          <LegendMeaning value={e.meaning} onSet={(v) => set(i, { meaning: v })} />
          <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setLegend(d.legend.filter((_, k) => k !== i))}>
            <XIcon />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-1">
        {missing.map((m) => (
          <Button key={m} size="sm" variant="outline" onClick={() => setLegend([...d.legend, { key: m, meaning: '' }])}>
            <PlusIcon /> {m} = …
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setLegend([...d.legend, { key: '', meaning: '' }])} id="draw-legend-add">
          <PlusIcon /> entry
        </Button>
      </div>
      {!d.legend.length && !used.length && <p className="text-xs text-muted-foreground">Put a placeholder on an atom (D, R¹, X…) with the atom tool, then say here what it stands for. The legend is drawn under the scheme.</p>}
    </Section>
  );
}

function LegendMeaning({ value, onSet }: { value: string; onSet: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input className={cn(field, 'flex-1')} value={v} placeholder="donor, H or alkyl…" aria-label="Meaning" onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSet(v)} onKeyDown={(e) => e.key === 'Enter' && v !== value && onSet(v)} />;
}

function Info() {
  const s = useDraw();
  const d = s.doc;
  const sel = s.selection.length ? movingIds(d, s.selection) : null;
  const atomIds = sel ? d.atoms.filter((a) => sel.has(a.id)).map((a) => a.id) : undefined;
  const f = useMemo(() => formulaOf(d, atomIds), [d, atomIds?.join(',')]);
  if (!d.atoms.length) return null;
  const n = structures(d).length;
  return (
    <Section title={sel ? 'Selected structures' : `Structures (${n})`} id="draw-info">
      <Row label="Formula">
        <span className="font-medium" data-formula>
          {f.formula.replace(/(\d+)/g, (m) => [...m].map((c) => '₀₁₂₃₄₅₆₇₈₉'[Number(c)]).join('')) || '–'}
        </span>
      </Row>
      <Row label="Mass">
        <span>{f.mass !== null ? `${f.mass.toFixed(2)} g/mol` : `– (${f.placeholders.join(', ')} unknown)`}</span>
      </Row>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" onClick={() => void copySmiles()}>
          Copy SMILES
        </Button>
        <Button size="sm" variant="outline" onClick={() => void toThreeD()} id="draw-to-3d-panel">
          <BoxIcon /> Build in 3D
        </Button>
        {d.texts.some((t) => t.number) && (
          <Button size="sm" variant="ghost" onClick={renumberAll}>
            Renumber 1, 2, 3…
          </Button>
        )}
      </div>
    </Section>
  );
}

function StyleSection() {
  const s = useDraw();
  const st = s.doc.style;
  const set = (patch: Partial<DrawStyle>) => edit((ed) => void (ed.d.style = { ...ed.d.style, ...patch, preset: undefined }), 'Changed the drawing style');
  return (
    <Section title="Style of the whole drawing" id="draw-style">
      <Row label="Preset">
        <Seg<string>
          label="Style preset"
          value={st.preset ?? ''}
          options={Object.keys(STYLE_PRESETS).map((k) => [k, k, k === 'ACS 1996' ? 'The ACS document style most journals use: 14.4 pt bonds, 0.6 pt lines, 10 pt Arial' : undefined])}
          onSet={(k) => edit((ed) => void (ed.d.style = { ...STYLE_PRESETS[k], background: ed.d.style.background, stereoLabels: ed.d.style.stereoLabels }), `Style: ${k}`)}
        />
      </Row>
      <Row label="Font">
        <select className={field} value={st.font} onChange={(e) => set({ font: e.target.value })} aria-label="Font" id="draw-font">
          {(FONTS.includes(st.font) ? FONTS : [st.font, ...FONTS]).map((f) => (
            <option key={f} value={f}>
              {fontName(f)}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={st.labelBold} onChange={(e) => set({ labelBold: e.target.checked })} /> bold
        </label>
      </Row>
      <Row label="Font size">
        <NumField value={st.fontSize} min={4} max={72} step={0.5} digits={1} onSet={(v) => set({ fontSize: v })} suffix="pt" />
      </Row>
      <Row label="Bond length">
        <NumField id="draw-style-bond" value={st.bondLength} min={4} max={100} step={0.1} digits={1} onSet={(v) => set({ bondLength: v })} suffix="pt" />
      </Row>
      <Row label="Line width">
        <NumField value={st.lineWidth} min={0.1} max={8} step={0.1} onSet={(v) => set({ lineWidth: v })} suffix="pt" />
      </Row>
      <Row label="Bold width">
        <NumField value={st.boldWidth} min={0.5} max={12} step={0.1} onSet={(v) => set({ boldWidth: v })} suffix="pt" />
      </Row>
      <Row label="Hash spacing">
        <NumField value={st.hashSpacing} min={0.8} max={10} step={0.1} onSet={(v) => set({ hashSpacing: v })} suffix="pt" />
      </Row>
      <Row label="Double gap">
        <NumField value={st.bondSpacing * 100} min={5} max={40} step={1} digits={0} onSet={(v) => set({ bondSpacing: v / 100 })} suffix="% of a bond" />
      </Row>
      <Row label="Label gap">
        <NumField value={st.margin} min={0} max={8} step={0.1} onSet={(v) => set({ margin: v })} suffix="pt" />
      </Row>
      <Row label="Colour">
        <Color label="Drawing colour" value={st.color} onSet={(c) => set({ color: c ?? '#000000' })} />
        <Seg label="Atom colours" value={st.atomColors} options={[['mono', 'one colour'], ['element', 'by element']]} onSet={(v) => set({ atomColors: v })} />
      </Row>
      <Row label="Carbons">
        <Seg label="Carbon labels" value={st.carbons} options={[['none', 'skeletal'], ['terminal', 'CH₃ ends'], ['all', 'all C']]} onSet={(v) => set({ carbons: v })} />
      </Row>
      <Row label="Stereo">
        <label className="flex items-center gap-1.5 text-xs" title="Write (R)/(S) at stereocentres drawn with wedges and (E)/(Z) at double bonds, kept up to date as you draw">
          <input id="draw-stereo-labels" type="checkbox" checked={!!st.stereoLabels} onChange={(e) => void showStereoLabels(e.target.checked)} /> (R)/(S) and (E)/(Z) labels
        </label>
      </Row>
      <Row label="Background">
        <Seg label="Background" value={st.background === 'transparent' ? 't' : 'w'} options={[['t', 'transparent'], ['w', 'white']]} onSet={(v) => set({ background: v === 't' ? 'transparent' : '#ffffff' })} />
      </Row>
      <p className="text-[11px] text-muted-foreground">Sizes are in points, as a journal measures them. Changing the bond length scales the whole drawing.</p>
    </Section>
  );
}

/** Everything selected, sorted by kind. */
export function DrawPanel() {
  const s = useDraw();
  const d = s.doc;
  const sel = new Set(s.selection);
  const atoms = d.atoms.filter((a) => sel.has(a.id));
  const bonds = d.bonds.filter((b) => sel.has(b.id));
  const texts = d.texts.filter((t) => sel.has(t.id));
  const arrows = d.arrows.filter((a) => sel.has(a.id));
  const shapes = d.shapes.filter((x) => sel.has(x.id));
  // a whole structure picked: just the structure-level things, not 20 atom editors
  const many = atoms.length > 4;
  useEffect(() => {
    // keep the legend box in step if entries were typed before any placeholder existed
    if (d.legend.length && !d.texts.some((t) => t.legend)) edit((ed) => syncLegend(ed));
  }, [d.legend.length]);
  return (
    <div className="flex h-full min-h-0 flex-col" data-tour="draw-panel">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="text-sm font-semibold">{s.selection.length ? `${s.selection.length} selected` : '2D drawing'}</span>
        {s.selection.length > 0 && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => s.select([])}>
            Clear
          </Button>
        )}
        <span className={s.selection.length ? '' : 'ml-auto'}>
          <HidePanelButton />
        </span>
      </div>
      <div className="panel min-h-0 flex-1 overflow-y-auto">
        {s.selection.length > 0 && <Arrange />}
        {s.selection.length > 0 && <Geometry />}
        {!many && atoms.length > 0 && <AtomEditor atoms={atoms} />}
        {!many && bonds.length > 0 && <BondEditor bonds={bonds} />}
        {many && (
          <Section title={`${atoms.length} atoms, ${bonds.length} bonds`}>
            <Row label="Colour">
              <Color label="Colour of the selection" value="#000000" onSet={(c) => edit((ed) => (atoms.forEach((a) => ed.updateAtom(a.id, { color: c })), bonds.forEach((b) => ed.updateBond(b.id, { color: c }))))} />
            </Row>
            <p className="text-xs text-muted-foreground">Pick a single atom or bond to change it, or one bond / two bonds / three bonds in a row for the exact geometry.</p>
          </Section>
        )}
        {texts.length === 1 && <TextEditorPanel key={texts[0].id} t={texts[0]} />}
        {arrows.length === 1 && <ArrowEditor key={arrows[0].id} a={arrows[0]} />}
        {shapes.length === 1 && <ShapeEditor key={shapes[0].id} sh={shapes[0]} />}
        <Info />
        <Legend />
        <StyleSection />
        <div className="px-3 py-3 text-[11px] text-muted-foreground">
          Drawings keep between visits like the 3D tabs. Save one as .c2d to edit it again, or export it from the bar above the paper.
        </div>
      </div>
    </div>
  );
}
