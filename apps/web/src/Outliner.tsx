import { useEffect, useMemo, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { components, formula, fuzzyScore } from '@clausto/core';

interface Row {
  key: string;
  kind: 'group' | 'molecule';
  name: string;
  atoms: number[];
  groupIndex?: number;
}

/** Groups and separate molecules, with type-to-filter and right-click to give a display-only name. */
export function Outliner() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const aliases = useEditor((s) => s.aliases);
  const { setSelection, ungroup, renameGroupAt, setAlias } = useEditor.getState();
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<{ key: string; kind: 'alias' | 'name' } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (!(e.target as HTMLElement)?.closest?.('.context-menu')) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const rows = useMemo<Row[]>(() => {
    const groups: Row[] = mol.groups.map((g, i) => ({ key: `group:${g.name}`, kind: 'group', name: g.name, atoms: g.atoms, groupIndex: i }));
    const comps = components(mol);
    const mols: Row[] =
      comps.length > 1
        ? comps.map((c) => {
            const f = formula(mol, c) || 'X';
            return { key: `mol:${f}@${c[0]}`, kind: 'molecule', name: `${f}`, atoms: c };
          })
        : [];
    return [...groups, ...mols];
  }, [mol]);

  const label = (r: Row) => aliases[r.key] ?? r.name;
  const shown = filter.trim() ? rows.filter((r) => fuzzyScore(filter, `${label(r)} ${r.name}`) !== null) : rows;
  const commit = (r: Row, value: string, kind: 'alias' | 'name') => {
    if (kind === 'alias') setAlias(r.key, value === r.name ? null : value);
    else if (r.groupIndex !== undefined) renameGroupAt(r.groupIndex, value);
    setEditing(null);
  };

  return (
    <section onClick={() => setMenu(null)}>
      <h3>Outliner</h3>
      {rows.length === 0 ? (
        <p className="muted small">No groups yet. Select atoms and press Ctrl+G to make one; in Object mode it then moves as one piece. Separate molecules (for example an added water or ion) also show up here.</p>
      ) : (
        <input id="outliner-filter" className="filter" placeholder="Type to find a molecule or group…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      <ul className="outliner">
        {shown.map((r) => {
          const active = r.atoms.length > 0 && r.atoms.every((a) => sel.includes(a));
          const isEditing = editing?.key === r.key;
          return (
            <li
              key={r.key}
              className={active ? 'active' : ''}
              onClick={(e) => setSelection(r.atoms, e.shiftKey)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenu({ key: r.key, x: e.clientX, y: e.clientY });
              }}
              title={`${r.kind === 'group' ? 'Group' : 'Molecule'} ${r.name}${aliases[r.key] ? ` (shown as ${aliases[r.key]})` : ''}. Click to select, right-click to rename.`}
            >
              <span className={`kind ${r.kind}`}>{r.kind === 'group' ? 'G' : 'M'}</span>
              {isEditing ? (
                <input
                  autoFocus
                  aria-label="New name"
                  defaultValue={editing!.kind === 'alias' ? label(r) : r.name}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => commit(r, e.target.value, editing!.kind)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <span className="name">
                  {label(r)}
                  {aliases[r.key] && <span className="muted small"> · {r.name}</span>}
                </span>
              )}
              <span className="muted small">{r.atoms.length}</span>
            </li>
          );
        })}
      </ul>
      {filter && shown.length === 0 && <p className="muted small">Nothing called “{filter}”.</p>}
      {menu &&
        (() => {
          const r = rows.find((x) => x.key === menu.key);
          if (!r) return null;
          return (
            <div className="context-menu" style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 220)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 160)) }} role="menu" onClick={(e) => e.stopPropagation()}>
              <button role="menuitem" onClick={() => (setEditing({ key: r.key, kind: 'alias' }), setMenu(null))}>Rename (only for me)</button>
              {aliases[r.key] && <button role="menuitem" onClick={() => (setAlias(r.key, null), setMenu(null))}>Show original name</button>}
              {r.kind === 'group' && <button role="menuitem" onClick={() => (setEditing({ key: r.key, kind: 'name' }), setMenu(null))}>Rename group in the file</button>}
              {r.kind === 'group' && <button role="menuitem" onClick={() => (ungroup(r.groupIndex!), setMenu(null))}>Ungroup</button>}
            </div>
          );
        })()}
    </section>
  );
}
