import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@clausto/viewport';
import { ELEMENTS, ELEMENT_NAMES, FRAGMENTS, components, formula, search, type Molecule } from '@clausto/core';
import { parseXyz } from '@clausto/io';
import { SAMPLES } from './samples';
import { useFolder } from './Folder';

export interface PaletteItem {
  label: string;
  /** Extra words to match on (not shown). */
  keywords?: string;
  hint: string;
  run: () => void;
}

interface Hooks {
  onOpen: () => void;
  onSave: (format: 'gjf' | 'xyz' | 'mol' | 'sdf') => void;
  onHelp: () => void;
  onFolder?: () => void;
}

const startTransform = (mode: 'grab' | 'rotate' | 'scale') => window.dispatchEvent(new CustomEvent('clausto:transform', { detail: mode }));

/** Everything the search bar can find: commands, tools, samples, fragments, elements, atoms, groups, molecules and modes. */
export function buildItems(hooks: Hooks): PaletteItem[] {
  const s = useEditor.getState();
  const mol: Molecule = s.mol;
  const items: PaletteItem[] = [];
  const cmd = (label: string, hint: string, run: () => void, keywords = '') => items.push({ label, hint, run, keywords });

  cmd('Open file…', 'Ctrl+O', hooks.onOpen, 'load import xyz gjf com log out');
  if (hooks.onFolder) cmd('Open folder…', 'Command', hooks.onFolder, 'directory workspace batch compare energies');
  cmd('Save as Gaussian input (.gjf)', 'Ctrl+S', () => hooks.onSave('gjf'), 'export write com');
  cmd('Save as .xyz', 'Command', () => hooks.onSave('xyz'), 'export write');
  cmd('Save as .mol (MDL molfile)', 'Command', () => hooks.onSave('mol'), 'export write molfile mdl');
  cmd('Save as .sdf', 'Command', () => hooks.onSave('sdf'), 'export write sd file');
  cmd('Undo', 'Ctrl+Z', s.undo);
  cmd('Redo', 'Ctrl+Shift+Z', s.redo);
  cmd('Clean up geometry (broom)', 'Command', () => void s.runBroom(), 'optimize optimise force field mmff minimize tidy');
  cmd('Select all atoms', 'A', s.selectAll);
  cmd('Deselect all', 'Alt+A', s.clearSelection, 'clear selection none');
  cmd('Box select', 'B', () => s.setBoxSelecting(true), 'rectangle marquee');
  cmd('Move selection', 'G', () => startTransform('grab'), 'grab translate');
  cmd('Rotate selection', 'R', () => startTransform('rotate'), 'turn spin');
  cmd('Scale selection', 'S', () => startTransform('scale'), 'resize');
  cmd('Delete selected atoms', 'X', s.deleteSelected, 'remove erase');
  cmd('Group selected atoms', 'Ctrl+G', () => s.groupSelected(), 'make group fragment');
  cmd(`Switch to ${s.editMode === 'object' ? 'Edit' : 'Object'} mode`, 'Tab', s.toggleEditMode, 'edit object mode toggle');
  cmd('Select tool', 'Tool', () => s.setTool('select'), 'pointer pick');
  cmd('Add atom tool', 'Tool', () => s.setTool('add'), 'draw build');
  cmd('Bond tool', 'Tool', () => s.setTool('bond'), 'connect link');
  cmd('Ball and stick style', '1', () => s.setStyle('ballstick'), 'view render');
  cmd('Space filling style', '2', () => s.setStyle('spacefill'), 'view render cpk vdw');
  cmd('Tube (licorice) style', '3', () => s.setStyle('tube'), 'view render stick');
  cmd('Wireframe style', '4', () => s.setStyle('wireframe'), 'view render lines');
  cmd('Frame the molecule', 'Home', s.requestFrame, 'zoom fit view center');
  cmd('Freeze selected atoms', 'Command', () => s.freezeSelected(true), 'fix lock constrain');
  cmd('Unfreeze selected atoms', 'Command', () => s.freezeSelected(false), 'unfix unlock');
  cmd('Add dummy atom at centroid', 'Command', () => s.addDummy('centroid'), 'x bq ghost center');
  cmd('Add dummy atom at centre of mass', 'Command', () => s.addDummy('mass'), 'x bq ghost center com');
  cmd('Make single bond', 'Bond', () => s.bondSelected(1), 'bond order');
  cmd('Make double bond', 'Bond', () => s.bondSelected(2), 'bond order');
  cmd('Make triple bond', 'Bond', () => s.bondSelected(3), 'bond order');
  cmd('Make aromatic bond', 'Bond', () => s.bondSelected(1.5), 'bond order');
  cmd('Make dative bond', 'Bond', () => s.bondSelected('dative'), 'bond order coordinate arrow');
  cmd('Remove bond', 'Bond', () => s.bondSelected(null), 'break unbond');
  cmd('Keyboard shortcuts', '?', hooks.onHelp, 'help keys');
  cmd('Add animation keyframe', 'I', () => s.addKeyframe(), 'pose key frame animate timeline');
  cmd('Clear keyframes', 'Animate', s.clearKeyframes, 'reset animation');
  cmd('Stop animation preview', 'Animate', () => s.play(null), 'pause');
  cmd('Save animation as GIF', 'Export', () => document.getElementById('export-gif')?.click(), 'gif animated picture slides');
  cmd('Record animation video (.webm)', 'Export', () => document.getElementById('record-video')?.click(), 'movie mp4 film capture screen record');
  cmd('Export animated .glb for PowerPoint', 'Export', () => document.getElementById('export-glb')?.click(), 'gltf 3d model powerpoint ppt animation save');

  for (const sm of SAMPLES) items.push({ label: `Open sample: ${sm.name}`, hint: 'Sample', run: () => s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`) });
  for (const f of FRAGMENTS) items.push({ label: `Insert fragment: ${f.name}`, hint: 'Fragment', run: () => s.insertFragment(f.name), keywords: 'add group' });
  for (const e of ELEMENTS) {
    const name = ELEMENT_NAMES[e.z] ?? (e.symbol === 'X' ? 'Dummy atom' : e.symbol);
    items.push({ label: `Add atom: ${name} (${e.symbol})`, hint: 'Element', run: () => s.setAddElement(e.symbol), keywords: `${e.symbol} element` });
  }

  mol.groups.forEach((g, i) => {
    const alias = s.aliases[`group:${g.name}`];
    items.push({ label: `Group: ${alias ?? g.name}`, hint: `${g.atoms.length} atoms`, run: () => s.selectGroup(i), keywords: alias ? g.name : '' });
  });
  const comps = components(mol);
  if (comps.length > 1)
    for (const c of comps) {
      const f = formula(mol, c) || 'X';
      const alias = s.aliases[`mol:${f}@${c[0]}`];
      items.push({ label: `Molecule: ${alias ?? f}`, hint: `${c.length} atoms`, run: () => s.setSelection(c), keywords: alias ? f : '' });
    }
  mol.atoms.forEach((a, i) => {
    const name = ELEMENTS.find((e) => e.symbol === a.element)?.z;
    items.push({ label: `Atom ${a.element}${i + 1}`, hint: 'Select', run: () => s.setSelection([i]), keywords: name ? ELEMENT_NAMES[name] : '' });
  });
  s.log?.modes.forEach((m, i) =>
    items.push({ label: `Vibration ${i + 1}: ${m.frequency.toFixed(1)} cm⁻¹`, hint: m.symmetry || 'Mode', run: () => s.setMode(i), keywords: 'mode frequency animate ir' }),
  );
  const folder = useFolder.getState();
  for (const e of folder.entries) items.push({ label: `Open from folder: ${e.path}`, hint: e.summary?.formula || (e.kind === 'output' ? 'Output' : 'Input'), run: () => void folder.open(e.path), keywords: 'file' });
  return items;
}

/** Ctrl+F search over everything, with "did you mean" suggestions for typos. */
export function SearchPalette({ open, onClose, hooks }: { open: boolean; onClose: () => void; hooks: Hooks }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const mol = useEditor((s) => s.mol);
  const log = useEditor((s) => s.log);
  const aliases = useEditor((s) => s.aliases);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => (open ? buildItems(hooks) : []), [open, mol, log, aliases]);
  const { matches, suggestions } = useMemo(() => search(items, query, (i) => `${i.label} ${i.keywords ?? ''}`, 40), [items, query]);
  const list = (query.trim() ? matches : matches.slice(0, 12)).map((r) => r.item);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);
  useEffect(() => setActive(0), [query]);

  if (!open) return null;
  const run = (item: PaletteItem) => {
    onClose();
    item.run();
    useEditor.getState().say(`Ran: ${item.label}`);
  };
  const shown = list.length ? list : suggestions.map((r) => r.item);

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <input
          id="palette-input"
          ref={input}
          placeholder="Search commands, tools, fragments, elements, atoms, groups…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && shown[active]) run(shown[active]);
          }}
        />
        {!list.length && query.trim() && (
          <div className="note">{suggestions.length ? `Nothing matches “${query}”. Did you mean:` : `Nothing matches “${query}”.`}</div>
        )}
        <ul>
          {shown.map((item, i) => (
            <li key={item.label + i} className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => run(item)}>
              <span>{item.label}</span>
              <span className="hint">{item.hint}</span>
            </li>
          ))}
        </ul>
        {!query.trim() && <div className="note">Type to search. ↑↓ to move, Enter to run, Esc to close.</div>}
      </div>
    </div>
  );
}
