import { useMemo, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { ELEMENT_NAMES, FRAGMENTS, atomType, atomTypesFor, element, siteVectors, type Fragment, type Vec3 } from '@clausto/core';
import { AtomIcon, HexagonIcon } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs';
import { Button } from './components/ui/button';
import { cn } from './lib/utils';

// ---------------------------------------------------------------- periodic table layout

export const ROWS: string[][] = [
  ['H', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'He'],
  ['Li', 'Be', '', '', '', '', '', '', '', '', '', '', 'B', 'C', 'N', 'O', 'F', 'Ne'],
  ['Na', 'Mg', '', '', '', '', '', '', '', '', '', '', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar'],
  ['K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr'],
  ['Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe'],
  ['Cs', 'Ba', 'La', 'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn'],
  ['Fr', 'Ra', 'Ac', 'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og'],
];

export const KIND: Record<string, string> = {};
const put = (k: string, list: string) => list.split(' ').forEach((s) => (KIND[s] = k));
put('alkali', 'Li Na K Rb Cs Fr');
put('alkaline', 'Be Mg Ca Sr Ba Ra');
put('nonmetal', 'H C N O P S Se');
put('halogen', 'F Cl Br I At Ts');
put('noble', 'He Ne Ar Kr Xe Rn Og');
put('metalloid', 'B Si Ge As Sb Te');
put('post', 'Al Ga In Sn Tl Pb Bi Po Nh Fl Mc Lv');

export const KIND_STYLE: Record<string, string> = {
  alkali: 'bg-rose-500/12 hover:bg-rose-500/25',
  alkaline: 'bg-orange-500/12 hover:bg-orange-500/25',
  nonmetal: 'bg-emerald-500/12 hover:bg-emerald-500/25',
  halogen: 'bg-lime-500/12 hover:bg-lime-500/25',
  noble: 'bg-violet-500/12 hover:bg-violet-500/25',
  metalloid: 'bg-teal-500/12 hover:bg-teal-500/25',
  post: 'bg-sky-500/12 hover:bg-sky-500/25',
  transition: 'bg-amber-500/10 hover:bg-amber-500/22',
};

// ---------------------------------------------------------------- tiny 3D-to-SVG previews

type P3 = { el: string; p: Vec3 };

/** Two strongest principal axes, so a flat ring is seen face-on. */
function bestView(pts: Vec3[]): [Vec3, Vec3, Vec3] {
  const n = pts.length || 1;
  const c = pts.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n] as Vec3, [0, 0, 0] as Vec3);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += d[i] * d[j];
  }
  const mul = (v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  let a: Vec3 = [1, 0.31, 0.17];
  for (let k = 0; k < 40; k++) a = norm(mul(a));
  let b: Vec3 = [0.2, 1, 0.4];
  for (let k = 0; k < 40; k++) {
    b = mul(b);
    const d = b[0] * a[0] + b[1] * a[1] + b[2] * a[2];
    b = norm([b[0] - d * a[0], b[1] - d * a[1], b[2] - d * a[2]]);
  }
  const z: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return [a, b, z];
}

export function MoleculeSvg({ atoms, bonds, size = 72, tilt = 0.35, className }: { atoms: P3[]; bonds: [number, number, number][]; size?: number; tilt?: number; className?: string }) {
  const proj = useMemo(() => {
    if (!atoms.length) return [];
    const [ax, ay, az] = atoms.length > 2 ? bestView(atoms.map((a) => a.p)) : ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [Vec3, Vec3, Vec3]);
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    const pts = atoms.map(({ el, p }) => {
      const x = p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2];
      const y0 = p[0] * ay[0] + p[1] * ay[1] + p[2] * ay[2];
      const z0 = p[0] * az[0] + p[1] * az[1] + p[2] * az[2];
      return { el, x, y: y0 * ct - z0 * st, z: y0 * st + z0 * ct };
    });
    return pts;
  }, [atoms, tilt]);
  if (!proj.length) return null;
  const xs = proj.map((p) => p.x);
  const ys = proj.map((p) => p.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1.2);
  const k = (size - 18) / span;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const X = (x: number) => size / 2 + (x - cx) * k;
  const Y = (y: number) => size / 2 - (y - cy) * k;
  const r = (el: string) => (el === 'H' ? Math.max(2.2, Math.min(4.5, 0.5 * k * 0.42)) : Math.max(3, Math.min(8, (0.85 + (element(el)?.covalentRadius ?? 0.7) * 0.5) * k * 0.42)));
  const order = proj.map((_, i) => i).sort((a, b) => proj[a].z - proj[b].z);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className={className} aria-hidden>
      {bonds.map(([a, b, o], i) => (
        <line key={i} x1={X(proj[a].x)} y1={Y(proj[a].y)} x2={X(proj[b].x)} y2={Y(proj[b].y)} stroke="currentColor" strokeOpacity={0.55} strokeWidth={o >= 2 ? 2.6 : 1.6} strokeDasharray={o === 1.5 ? '3 1.5' : undefined} />
      ))}
      {order.map((i) => {
        const p = proj[i];
        if (p.el === 'X') return <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={3} fill="none" stroke="var(--primary)" strokeWidth={1.4} strokeDasharray="2 1.5" />;
        return <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={r(p.el)} fill={element(p.el)?.color ?? '#ccc'} stroke="rgba(0,0,0,.45)" strokeWidth={0.8} />;
      })}
    </svg>
  );
}

function typePreview(id: string): { atoms: P3[]; bonds: [number, number, number][] } {
  const t = atomType(id);
  const sites = siteVectors(t.geometry);
  // turn the first site off the screen axis so 3D shapes read as 3D
  const rot = (v: Vec3): Vec3 => {
    const a = 0.5;
    const b = 0.35;
    const x1 = v[0] * Math.cos(a) - v[2] * Math.sin(a);
    const z1 = v[0] * Math.sin(a) + v[2] * Math.cos(a);
    return [x1, v[1] * Math.cos(b) - z1 * Math.sin(b), v[1] * Math.sin(b) + z1 * Math.cos(b)];
  };
  const atoms: P3[] = [{ el: t.element, p: [0, 0, 0] }, ...sites.map((v) => ({ el: 'H', p: rot(v) }))];
  return { atoms, bonds: sites.map((_, i) => [0, i + 1, 1]) };
}

// ---------------------------------------------------------------- the picker

/** GaussView-style builder: periodic table with bonding geometries along the bottom, and a fragment library with previews. */
export function BuilderPanel({ onPicked }: { onPicked?: () => void }) {
  const addType = useEditor((s) => s.addType);
  const setAddType = useEditor((s) => s.setAddType);
  const isFrag = addType.startsWith('frag:');
  const current = isFrag ? null : atomType(addType);
  const [el, setEl] = useState(current?.element ?? 'C');
  const types = atomTypesFor(el);
  const cats = [...new Set(FRAGMENTS.map((f) => f.category))];
  const [cat, setCat] = useState(cats[0]);
  const [tab, setTab] = useState(isFrag ? 'fragments' : 'elements');

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-[min(640px,calc(100vw-2rem))]">
      <div className="flex items-center justify-between gap-3">
        <TabsList className="w-64">
          <TabsTrigger value="elements">
            <AtomIcon /> Elements
          </TabsTrigger>
          <TabsTrigger value="fragments">
            <HexagonIcon /> Fragments
          </TabsTrigger>
        </TabsList>
        <span className="truncate text-xs text-muted-foreground">Click space to place · click an H to grow · drag from an atom</span>
      </div>

      <TabsContent value="elements" className="space-y-3">
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: 'repeat(18, minmax(0, 1fr))' }} role="grid" aria-label="Periodic table">
          {ROWS.flatMap((row, r) =>
            row.map((sym, c) => {
              if (!sym) return <div key={`${r}-${c}`} />;
              const has = !!element(sym) && !!ELEMENT_NAMES[element(sym)!.z];
              const kind = KIND[sym] ?? 'transition';
              return (
                <button
                  key={sym}
                  type="button"
                  disabled={!has}
                  aria-label={has ? ELEMENT_NAMES[element(sym)!.z] : sym}
                  title={has ? `${ELEMENT_NAMES[element(sym)!.z]} (${element(sym)!.z})` : `${sym}: no data yet`}
                  onClick={() => {
                    setEl(sym);
                    setAddType(atomTypesFor(sym)[0].id);
                  }}
                  className={cn(
                    'relative flex aspect-square min-w-0 cursor-pointer flex-col items-center justify-center rounded-[5px] text-[12px] font-semibold leading-none transition-colors disabled:cursor-default disabled:opacity-25',
                    KIND_STYLE[kind],
                    el === sym && 'bg-primary! text-primary-foreground ring-2 ring-primary/40',
                  )}
                >
                  <span className="absolute left-[3px] top-[2px] text-[7.5px] font-normal opacity-60">{element(sym)?.z ?? ''}</span>
                  {sym}
                </button>
              );
            }),
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Button variant={addType === 'X:atom' ? 'active' : 'outline'} size="sm" onClick={() => (setEl('X'), setAddType('X:atom'))}>
            X dummy atom
          </Button>
          <span className="ml-auto">
            <span className="font-medium text-foreground">{ELEMENT_NAMES[element(el)?.z ?? 0] ?? (el === 'X' ? 'Dummy atom' : el)}</span> · pick a bonding geometry
          </span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label="Bonding geometry">
          {types.map((t) => {
            const pv = typePreview(t.id);
            const on = addType === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => {
                  setAddType(t.id);
                  onPicked?.();
                }}
                className={cn(
                  'flex w-[92px] shrink-0 cursor-pointer flex-col items-center gap-1 rounded-lg border border-border bg-background/60 p-1.5 text-center transition-colors hover:border-primary/60',
                  on && 'border-primary bg-primary/10',
                )}
              >
                <MoleculeSvg {...pv} size={60} tilt={0} className="text-foreground" />
                <span className="text-[11px] font-medium leading-tight">{t.label}</span>
                <span className="text-[10px] text-muted-foreground">{t.hint}</span>
              </button>
            );
          })}
        </div>
      </TabsContent>

      <TabsContent value="fragments" className="space-y-3">
        <div className="flex flex-wrap gap-1">
          {cats.map((c) => (
            <Button key={c} size="sm" variant={c === cat ? 'active' : 'ghost'} onClick={() => setCat(c)}>
              {c}
            </Button>
          ))}
        </div>
        <div className="grid max-h-[340px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
          {FRAGMENTS.filter((f) => f.category === cat).map((f) => (
            <FragmentCard key={f.name} frag={f} on={addType === `frag:${f.name}`} onPick={() => (setAddType(`frag:${f.name}`), onPicked?.())} />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Substituents (with a dashed open bond) replace the H you click. Whole molecules, ions and solvents are placed where you click, as their own group.
        </p>
      </TabsContent>
    </Tabs>
  );
}

function FragmentCard({ frag, on, onPick }: { frag: Fragment; on: boolean; onPick: () => void }) {
  const atoms = useMemo<P3[]>(() => {
    const list = frag.atoms.map(([el, x, y, z]) => ({ el, p: [x, y, z] as Vec3 }));
    // show the open valence as a small ghost atom so substituents read like GaussView's R-groups
    if (frag.capDir && frag.attach !== undefined) {
      const a = list[frag.attach].p;
      list.push({ el: 'X', p: [a[0] + frag.capDir[0] * 1.1, a[1] + frag.capDir[1] * 1.1, a[2] + frag.capDir[2] * 1.1] });
    }
    return list;
  }, [frag]);
  const bonds = useMemo<[number, number, number][]>(
    () => (frag.capDir && frag.attach !== undefined ? [...frag.bonds, [frag.attach, frag.atoms.length, 1.5]] : frag.bonds),
    [frag],
  );
  return (
    <button
      type="button"
      onClick={onPick}
      title={frag.capDir ? `${frag.name}: click an H to replace it` : `${frag.name}: click in space to place it`}
      className={cn(
        'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-border bg-background/60 p-2 text-foreground transition-colors hover:border-primary/60',
        on && 'border-primary bg-primary/10',
      )}
    >
      <MoleculeSvg atoms={atoms} bonds={bonds} size={78} tilt={0.25} />
      <span className="w-full truncate text-[11px] font-medium">{frag.name}</span>
    </button>
  );
}

/** "Carbon · Tetrahedral" / "Phenyl", shown on the tool rail and in the viewport like GaussView's Current Fragment. */
export function currentFragmentLabel(id: string): { symbol: string; name: string; detail: string } {
  if (id.startsWith('frag:')) return { symbol: '⬡', name: id.slice(5), detail: FRAGMENTS.find((f) => f.name === id.slice(5))?.category ?? 'Fragment' };
  const t = atomType(id);
  const z = element(t.element)?.z ?? 0;
  return { symbol: t.element, name: ELEMENT_NAMES[z] ?? (t.element === 'X' ? 'Dummy' : t.element), detail: t.label };
}
