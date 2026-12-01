import { useEffect, useMemo, useRef, useState } from 'react';
import { atomColor, useDisplay, useEditor } from '@clausto/viewport';
import { bioSummary, components, createGroup, formula, fuzzyScore, groupOf, residueFullName, residueLabel, type Molecule } from '@clausto/core';
import { ChevronRightIcon, DropletsIcon, EyeIcon, EyeOffIcon, FolderPlusIcon, HexagonIcon, LayersIcon, LinkIcon, PackageIcon, PencilIcon, Trash2Icon, UngroupIcon, MousePointer2Icon } from 'lucide-react';
import { cn } from './lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGrip,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu';

/**
 * Blender-style outliner: the scene, its collections (groups, saved in the file) and every atom,
 * numbered per element (H1, H2… C1…). Click to select, the eye hides, drag atoms into a collection,
 * double-click a collection to rename it, right-click for more.
 */

type Kind = 'scene' | 'group' | 'molecule' | 'atom';
interface Node {
  kind: Kind;
  key: string;
  name: string;
  /** Atoms under this node (the atom itself for an atom row). */
  atoms: number[];
  children: Node[];
  groupIndex?: number;
  atom?: number;
  /** Rows of a structure from the PDB: a chain, a residue, the waters, the ions. */
  bio?: 'chain' | 'residue' | 'waters' | 'ions';
  /** Shown after the name, dimmed (the residue's full name, how many residues…). */
  note?: string;
}

/** H1, H2, C1…: atoms numbered per element in file order. */
function elementNames(mol: Molecule): string[] {
  const count = new Map<string, number>();
  return mol.atoms.map((a) => {
    const n = (count.get(a.element) ?? 0) + 1;
    count.set(a.element, n);
    return `${a.element}${n}`;
  });
}

function buildTree(mol: Molecule, fileName: string): { root: Node; names: string[] } {
  const names = elementNames(mol);
  const atomNode = (i: number): Node => ({ kind: 'atom', key: `atom:${i}`, name: names[i], atoms: [i], children: [], atom: i });
  const groups: Node[] = mol.groups.map((g, gi) => ({
    kind: 'group',
    key: `group:${g.name}`,
    name: g.name,
    atoms: g.atoms,
    groupIndex: gi,
    children: [...g.atoms].sort((a, b) => a - b).map(atomNode),
  }));
  const loose = mol.atoms.flatMap((_, i) => (groupOf(mol, i) < 0 ? [i] : []));
  const looseSet = new Set(loose);
  if (mol.atoms.some((a) => a.res)) {
    // a structure from the PDB: chains of residues, ligands, ions, waters (atoms named CA, NE2…)
    const bioAtom = (i: number): Node => ({ kind: 'atom', key: `atom:${i}`, name: mol.atoms[i].name ?? names[i], atoms: [i], children: [], atom: i });
    const residueNode = (g: { key: string; res: Parameters<typeof residueLabel>[0]; atoms: number[] }, note?: string): Node => {
      const own = g.atoms.filter((i) => looseSet.has(i));
      return { kind: 'molecule', key: `res:${g.key}`, name: residueLabel(g.res), note: note ?? residueFullName(g.res.name), atoms: own, children: own.map(bioAtom), bio: 'residue' };
    };
    const sum = bioSummary(mol);
    const out: Node[] = [];
    for (const c of sum.chains) {
      const residues = c.residues.map((g) => residueNode(g)).filter((n) => n.atoms.length);
      if (!residues.length) continue;
      out.push({ kind: 'molecule', key: `chain:${c.id}`, name: `Chain ${c.id}`, note: `${c.residues.length} ${c.kind === 'nucleic' ? 'nucleotides' : 'residues'}`, atoms: residues.flatMap((r) => r.atoms), children: residues, bio: 'chain' });
    }
    for (const g of sum.ligands) {
      const n = residueNode(g, 'ligand');
      if (n.atoms.length) out.push(n);
    }
    const ions = sum.ions.map((g) => residueNode(g, 'ion')).filter((n) => n.atoms.length);
    if (ions.length) out.push({ kind: 'molecule', key: 'ions', name: 'Ions', note: `${ions.length}`, atoms: ions.flatMap((n) => n.atoms), children: ions, bio: 'ions' });
    const waterAtoms: number[] = [];
    for (const c of components(mol)) if (c.every((i) => mol.atoms[i].res && /^(HOH|WAT|H2O|DOD|SOL|TIP3?|SPC)$/i.test(mol.atoms[i].res!.name))) waterAtoms.push(...c.filter((i) => looseSet.has(i)));
    if (waterAtoms.length) {
      const waterRes = new Map<string, number[]>();
      for (const i of waterAtoms) {
        const r = mol.atoms[i].res!;
        const k = `${r.chain}|${r.seq}`;
        (waterRes.get(k) ?? waterRes.set(k, []).get(k)!).push(i);
      }
      out.push({
        kind: 'molecule',
        key: 'waters',
        name: 'Waters',
        note: `${waterRes.size}`,
        atoms: waterAtoms,
        children: [...waterRes.values()].map((atoms) => {
          const r = mol.atoms[atoms[0]].res!;
          return atoms.length === 1 ? { ...bioAtom(atoms[0]), name: `${residueLabel(r)} ${mol.atoms[atoms[0]].name ?? 'O'}` } : { kind: 'molecule' as const, key: `res:${r.chain}|${r.seq}|water`, name: residueLabel(r), atoms, children: atoms.map(bioAtom), bio: 'residue' as const };
        }),
        bio: 'waters',
      });
    }
    // atoms without residue (built or added by hand): one entry per molecule, as for other files
    const handMade = components(mol).map((c) => c.filter((i) => looseSet.has(i) && !mol.atoms[i].res)).filter((c) => c.length);
    for (const c of handMade) {
      const f = formula(mol, c) || 'X';
      out.push({ kind: 'molecule', key: `mol:${f}@${c[0]}`, name: f, note: 'added', atoms: c, children: c.map(atomNode) });
    }
    const root: Node = { kind: 'scene', key: 'scene', name: fileName, atoms: mol.atoms.map((_, i) => i), children: [...groups, ...out] };
    return { root, names: mol.atoms.map((a, i) => (a.res ? `${residueLabel(a.res)} ${a.name ?? names[i]}` : names[i])) };
  }
  // several separate molecules: their ungrouped atoms get one (automatic) entry each
  const pieces = components(mol)
    .map((c) => ({ c, own: c.filter((i) => looseSet.has(i)) }))
    .filter((p) => p.own.length);
  const rest: Node[] =
    pieces.length > 1
      ? pieces.map(({ c, own }) => {
          const f = formula(mol, c) || 'X';
          return { kind: 'molecule' as const, key: `mol:${f}@${c[0]}`, name: f, atoms: own, children: own.map(atomNode) };
        })
      : loose.map(atomNode);
  const root: Node = { kind: 'scene', key: 'scene', name: fileName, atoms: mol.atoms.map((_, i) => i), children: [...groups, ...rest] };
  return { root, names };
}

interface Row {
  node: Node;
  depth: number;
  /** "… N more" placeholder under a long list. */
  more?: { parent: string; count: number };
}

const PAGE = 300;
const DRAG_TYPE = 'application/x-clausto-atoms';

export function Outliner() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const fileName = useEditor((s) => s.fileName);
  const aliases = useEditor((s) => s.aliases);
  const hiddenElements = useDisplay((d) => d.hidden);
  const { root, names } = useMemo(() => buildTree(mol, fileName), [mol, fileName]);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ node: Node; x: number; y: number } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const selSet = useMemo(() => new Set(sel), [sel]);
  const active = sel[sel.length - 1];

  const isOpen = (n: Node) => open[n.key] ?? (n.kind === 'scene' || n.children.length <= 40);
  const label = (n: Node) => (n.kind === 'group' || n.kind === 'molecule' ? (aliases[n.key] ?? n.name) : n.name);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (filter.trim()) {
      const walk = (n: Node) => {
        if (n.kind !== 'scene' && fuzzyScore(filter, n.kind === 'atom' ? `${n.name} ${n.atom! + 1}` : `${label(n)} ${n.name}`) !== null) out.push({ node: n, depth: 0 });
        n.children.forEach(walk);
      };
      walk(root);
      return out.slice(0, 500);
    }
    const walk = (n: Node, depth: number) => {
      out.push({ node: n, depth });
      if (!n.children.length || !isOpen(n)) return;
      const shown = all[n.key] ? n.children : n.children.slice(0, PAGE);
      shown.forEach((c) => walk(c, depth + 1));
      if (shown.length < n.children.length) out.push({ node: n, depth: depth + 1, more: { parent: n.key, count: n.children.length - shown.length } });
    };
    walk(root, 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, filter, open, all, aliases]);

  // keep the last picked atom in sight when it is picked in the 3D view
  useEffect(() => {
    const box = tree.current;
    if (active === undefined || !box) return;
    const row = box.querySelector<HTMLElement>(`[data-atom="${active}"]`);
    if (!row) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top - 4;
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight + 4;
  }, [active]);

  const st = useEditor.getState;
  const pick = (n: Node, extend: boolean) => {
    const atoms = n.kind === 'scene' ? n.atoms.filter((i) => !mol.atoms[i].hidden) : n.atoms;
    const cur = st().selection;
    if (!extend) return useEditor.setState({ selection: atoms });
    // Ctrl/Shift+click: add, or take out when all of it is already picked
    const allIn = atoms.every((i) => selSet.has(i));
    useEditor.setState({ selection: allIn ? cur.filter((i) => !atoms.includes(i)) : [...cur, ...atoms.filter((i) => !selSet.has(i))] });
  };
  const allHidden = (n: Node) => n.atoms.length > 0 && n.atoms.every((i) => mol.atoms[i]?.hidden);
  const someHidden = (n: Node) => n.atoms.some((i) => mol.atoms[i]?.hidden);
  const toggleEye = (n: Node) => st().setHidden(n.atoms, !allHidden(n) && !(n.kind === 'atom' && mol.atoms[n.atom!].hidden));
  const rename = (n: Node, value: string) => {
    setEditing(null);
    const v = value.trim();
    if (!v || v === label(n)) return;
    if (n.kind === 'group') {
      st().renameGroupAt(n.groupIndex!, v);
      if (aliases[n.key]) st().setAlias(n.key, null);
    } else if (n.kind === 'molecule') st().setAlias(n.key, v === n.name ? null : v);
  };
  const dragAtoms = (n: Node) => (n.kind === 'atom' && selSet.has(n.atom!) ? sel : n.atoms);
  const dropTarget = (n: Node) => n.kind === 'group' || n.kind === 'scene' || n.kind === 'molecule';
  const drop = (n: Node, atoms: number[]) => st().moveToGroup(atoms, n.kind === 'group' ? n.groupIndex! : -1);
  const newCollection = () => {
    if (!sel.length) return st().say('Select the atoms for the new collection first (or drag atoms onto a collection)');
    st().groupSelected();
  };

  const icon = (n: Node) => {
    if (n.kind === 'scene') return <LayersIcon className="size-3.5 text-muted-foreground" />;
    if (n.kind === 'group') return <PackageIcon className="size-3.5 text-foreground/80" />;
    if (n.bio === 'chain') return <LinkIcon className="size-3.5 text-primary/80" />;
    if (n.bio === 'waters') return <DropletsIcon className="size-3.5 text-sky-400/80" />;
    if (n.kind === 'molecule') return <HexagonIcon className="size-3.5 text-muted-foreground" />;
    const e = mol.atoms[n.atom!].element;
    return <span className="ol-dot" style={{ background: atomColor(e) }} />;
  };

  return (
    <section>
      <h2>
        Outliner
        <span className="ml-auto flex items-center gap-1">
          <button type="button" data-slot="ol" className="ol-tool" onClick={newCollection} title="New collection from the selected atoms (Ctrl+G)" aria-label="New collection from the selection">
            <FolderPlusIcon className="size-3.5" />
          </button>
        </span>
      </h2>
      {mol.atoms.length > 0 && (
        <input id="outliner-filter" className="filter" placeholder="Find atoms or collections…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter the outliner" />
      )}
      <div ref={tree} className="ol-tree" role="tree" aria-label="Atoms and collections">
        {rows.map(({ node: n, depth, more }) => {
          if (more)
            return (
              <div key={`more:${more.parent}`} className="ol-row" style={{ paddingLeft: depth * 14 + 4 }}>
                <button type="button" data-slot="ol" className="ol-more" onClick={() => setAll((a) => ({ ...a, [more.parent]: true }))}>
                  Show {more.count} more atoms
                </button>
              </div>
            );
          const isAtom = n.kind === 'atom';
          const picked = isAtom ? selSet.has(n.atom!) : n.kind !== 'scene' && n.atoms.length > 0 && n.atoms.every((i) => selSet.has(i));
          const hidden = isAtom ? !!mol.atoms[n.atom!].hidden : allHidden(n);
          const partly = !isAtom && !hidden && someHidden(n);
          const elementOff = isAtom && hiddenElements.includes(mol.atoms[n.atom!].element);
          const expandable = n.children.length > 0;
          const expanded = expandable && isOpen(n) && !filter.trim();
          return (
            <div
              key={n.kind === 'group' ? `${n.key}#${n.groupIndex}` : n.key}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={picked}
              aria-expanded={expandable && !filter.trim() ? expanded : undefined}
              tabIndex={0}
              data-atom={isAtom ? n.atom : undefined}
              data-kind={n.kind}
              className={cn('ol-row', picked && 'sel', isAtom && n.atom === active && 'active', (hidden || elementOff) && 'dim', dropOn === n.key && 'drop')}
              onClick={(e) => pick(n, e.ctrlKey || e.metaKey || e.shiftKey)}
              onDoubleClick={() => (n.kind === 'group' || n.kind === 'molecule') && setEditing(n.key)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ node: n, x: e.clientX, y: e.clientY });
              }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), pick(n, e.ctrlKey || e.metaKey || e.shiftKey));
                if (e.key === 'ArrowRight' && expandable) setOpen((o) => ({ ...o, [n.key]: true }));
                if (e.key === 'ArrowLeft' && expandable) setOpen((o) => ({ ...o, [n.key]: false }));
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const next = (e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null;
                  next?.focus();
                }
                if (e.key === 'F2' && (n.kind === 'group' || n.kind === 'molecule')) setEditing(n.key);
              }}
              draggable={isAtom}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragAtoms(n)));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!dropTarget(n) || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropOn !== n.key) setDropOn(n.key);
              }}
              onDragLeave={() => dropOn === n.key && setDropOn(null)}
              onDrop={(e) => {
                setDropOn(null);
                const raw = e.dataTransfer.getData(DRAG_TYPE);
                if (!raw || !dropTarget(n)) return;
                e.preventDefault();
                drop(n, JSON.parse(raw) as number[]);
              }}
              style={{ paddingLeft: 4 }}
              title={isAtom ? `${n.name}: atom ${n.atom! + 1} in the file${hidden ? ' (hidden)' : ''}` : n.kind === 'group' ? 'Collection: double-click to rename, drop atoms here to add them' : undefined}
            >
              {Array.from({ length: depth }, (_, k) => (
                <span key={k} className="ol-indent" aria-hidden />
              ))}
              {expandable && !filter.trim() ? (
                <button
                  type="button"
                  data-slot="ol"
                  tabIndex={-1}
                  className={cn('ol-twisty', expanded && 'open')}
                  aria-label={expanded ? 'Collapse' : 'Expand'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen((o) => ({ ...o, [n.key]: !expanded }));
                  }}
                >
                  <ChevronRightIcon className="size-3" />
                </button>
              ) : (
                <span className="ol-twisty" aria-hidden />
              )}
              {icon(n)}
              {editing === n.key ? (
                <input
                  autoFocus
                  aria-label="New name"
                  className="ol-rename"
                  defaultValue={label(n)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => rename(n, e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <span className={cn('ol-name', n.kind === 'scene' && 'font-medium')}>
                  {label(n)}
                  {n.kind === 'molecule' && aliases[n.key] && <span className="text-muted-foreground"> · {n.name}</span>}
                  {n.note && <span className="text-muted-foreground"> · {n.note}</span>}
                </span>
              )}
              <span className="ol-meta">{isAtom ? n.atom! + 1 : n.atoms.length}</span>
              <button
                type="button"
                data-slot="ol"
                tabIndex={-1}
                className={cn('ol-eye', (hidden || partly) && 'off')}
                aria-label={hidden ? `Show ${label(n)}` : `Hide ${label(n)}`}
                title={hidden ? 'Show (Alt+H shows everything)' : 'Hide (H hides the selection)'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleEye(n);
                }}
              >
                {hidden ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className={cn('size-3.5', partly && 'opacity-50')} />}
              </button>
            </div>
          );
        })}
        {rows.length === 0 && <p className="muted small px-2 py-1.5">{filter ? `Nothing called “${filter}”.` : 'No atoms yet.'}</p>}
      </div>
      <p className="muted small mt-1.5">
        {mol.groups.length ? 'Drag atoms onto a collection to move them into it.' : 'Select atoms and press Ctrl+G (or the folder button) to make a collection; in Object mode it moves as one piece.'}
      </p>
      {/* rename once the menu is gone: while it is open it keeps the keyboard focus to itself */}
      <OutlinerMenu menu={menu} onClose={() => setMenu(null)} onRename={(n) => setTimeout(() => setEditing(n.key), 60)} names={names} />
    </section>
  );
}

function OutlinerMenu({ menu, onClose, onRename, names }: { menu: { node: Node; x: number; y: number } | null; onClose: () => void; onRename: (n: Node) => void; names: string[] }) {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const aliases = useEditor((s) => s.aliases);
  const st = useEditor.getState;
  const n = menu?.node;
  const atoms = n ? (n.kind === 'atom' && sel.includes(n.atom!) ? sel : n.atoms) : [];
  const hidden = atoms.length > 0 && atoms.every((i) => mol.atoms[i]?.hidden);
  const what = n?.kind === 'atom' ? (atoms.length > 1 ? `${atoms.length} atoms` : names[n.atom!]) : (n && (aliases[n.key] ?? n.name)) || '';
  return (
    <DropdownMenu open={!!menu} onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
      </DropdownMenuTrigger>
      {/* no focus hand-back on close: Rename puts the cursor in the name box */}
      <DropdownMenuContent className="w-60" aria-label="Outliner menu" movable onCloseAutoFocus={(e) => e.preventDefault()}>
        {n && (
          <>
            <DropdownMenuGrip>
              <span className="truncate">{what}</span>
            </DropdownMenuGrip>
            <DropdownMenuItem onSelect={() => useEditor.setState({ selection: atoms.filter((i) => n.kind !== 'scene' || !mol.atoms[i].hidden) })}>
              <MousePointer2Icon /> Select
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => st().setHidden(atoms, !hidden)}>
              {hidden ? <EyeIcon /> : <EyeOffIcon />} {hidden ? 'Show' : 'Hide'}
            </DropdownMenuItem>
            {n.kind !== 'scene' && (
              <DropdownMenuItem onSelect={() => st().setHidden(mol.atoms.flatMap((_, i) => (atoms.includes(i) ? [] : [i])), true)}>
                <EyeOffIcon /> Hide everything else
              </DropdownMenuItem>
            )}
            {(n.kind === 'group' || n.kind === 'molecule') && (
              <DropdownMenuItem onSelect={() => onRename(n)}>
                <PencilIcon /> {n.kind === 'group' ? 'Rename' : 'Rename (only for me)'}
              </DropdownMenuItem>
            )}
            {n.kind === 'molecule' && aliases[n.key] && <DropdownMenuItem onSelect={() => st().setAlias(n.key, null)}>Show the formula again</DropdownMenuItem>}
            <DropdownMenuSeparator />
            {n.kind === 'molecule' && (
              <DropdownMenuItem onSelect={() => st().commit(createGroup(mol, n.atoms, aliases[n.key] ?? n.name), `Made a collection of ${aliases[n.key] ?? n.name}`)}>
                <FolderPlusIcon /> Make it a collection
              </DropdownMenuItem>
            )}
            {(n.kind === 'atom' || n.kind === 'scene') && (
              <DropdownMenuItem
                disabled={!sel.length}
                onSelect={() => st().groupSelected()}
              >
                <FolderPlusIcon /> New collection from the selection
              </DropdownMenuItem>
            )}
            {n.kind === 'atom' && mol.groups.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <PackageIcon className="size-4 text-muted-foreground" /> Move to collection
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {mol.groups.map((g, gi) => (
                    <DropdownMenuItem key={g.name} onSelect={() => st().moveToGroup(atoms, gi)}>
                      {g.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {n.kind === 'atom' && atoms.some((i) => groupOf(mol, i) >= 0) && (
              <DropdownMenuItem onSelect={() => st().moveToGroup(atoms, -1)}>
                <UngroupIcon /> Take out of its collection
              </DropdownMenuItem>
            )}
            {n.kind === 'group' && (
              <DropdownMenuItem onSelect={() => st().ungroup(n.groupIndex!)}>
                <UngroupIcon /> Remove the collection (keep the atoms)
              </DropdownMenuItem>
            )}
            {n.kind !== 'scene' && (
              <DropdownMenuItem
                className="text-destructive data-[highlighted]:text-destructive [&_svg]:text-destructive!"
                onSelect={() => {
                  useEditor.setState({ selection: atoms });
                  st().deleteSelected();
                }}
              >
                <Trash2Icon /> Delete {n.kind === 'atom' ? (atoms.length > 1 ? `${atoms.length} atoms` : 'atom') : `its ${atoms.length} atoms`}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
