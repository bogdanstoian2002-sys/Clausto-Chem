import { useEffect, useRef, useState } from 'react';
import { Viewport, useEditor } from '@clausto/viewport';
import { ELEMENTS, FRAGMENTS, angleDeg, dihedralDeg, distance, findBond, bondOrderName, type BondOrder } from '@clausto/core';
import { parseByName, parseXyz, writeByFormat, parseGaussianLog, type WriteFormat } from '@clausto/io';
import { Results } from './Results';
import { Outliner } from './Outliner';
import { SearchPalette } from './SearchPalette';
import { Animator } from './Animator';
import { saveFile } from './save';
import { FolderPanel, useFolder, useFolderPicker } from './Folder';
import { fullAppUrl, parseEmbedOptions } from './embed';
import { useInstall } from './install';

const OPTIONS = parseEmbedOptions(typeof location === 'undefined' ? '' : location.search);
import { SAMPLES } from './samples';

const QUICK_ELEMENTS = ['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'X'];

function download(name: string, text: string) {
  void saveFile(name, text).then((note) => useEditor.getState().say(note));
}

const baseName = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';
const startTransform = (mode: 'grab' | 'rotate' | 'scale') => window.dispatchEvent(new CustomEvent('clausto:transform', { detail: mode }));

function Toolbar({ onOpen, onSearch, onFolder }: { onOpen: () => void; onSearch: () => void; onFolder: () => void }) {
  const s = useEditor();
  const { canInstall, install } = useInstall();
  return (
    <header className="toolbar">
      <div className="brand">Clausto</div>
      {canInstall && (
        <button onClick={install} title="Install Clausto as an app: its own window, works offline, opens .gjf/.log/.xyz/.mol files">
          Install app
        </button>
      )}
      <button className="searchbox" onClick={onSearch} title="Search everything (Ctrl+F)">🔍 Search… <kbd>Ctrl+F</kbd></button>
      <div className="group">
        <button onClick={onOpen} title="Open .xyz, .gjf, .com, or Gaussian .log/.out (Ctrl+O)">Open</button>
        <button onClick={onFolder} title="Open a folder of Gaussian outputs and inputs: see every job's status and relative energies">Open folder</button>
        <select
          aria-label="Load a sample molecule"
          value=""
          onChange={(e) => {
            const sm = SAMPLES.find((x) => x.name === e.target.value);
            if (sm) s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
          }}
        >
          <option value="">Samples…</option>
          {SAMPLES.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
        <button onClick={() => download(`${baseName(s.fileName)}.gjf`, writeByFormat(s.mol, 'gjf'))} disabled={!s.mol.atoms.length} title="Save Gaussian input (Ctrl+S)">
          Save .gjf
        </button>
        <select
          aria-label="Save in another format"
          value=""
          disabled={!s.mol.atoms.length}
          onChange={(e) => {
            const fmt = e.target.value as WriteFormat;
            if (fmt) download(`${baseName(s.fileName)}.${fmt}`, writeByFormat(s.mol, fmt));
          }}
        >
          <option value="">Save as…</option>
          <option value="xyz">.xyz</option>
          <option value="mol">.mol (MDL)</option>
          <option value="sdf">.sdf</option>
        </select>
      </div>
      <div className="group">
        <button onClick={s.undo} disabled={!s.canUndo} title="Undo (Ctrl+Z)">↶</button>
        <button onClick={s.redo} disabled={!s.canRedo} title="Redo (Ctrl+Shift+Z)">↷</button>
      </div>
      <div className="group">
        <button className={s.tool === 'select' ? 'on' : ''} onClick={() => s.setTool('select')} title="Select atoms (Esc)">Select</button>
        <button className={s.boxSelecting ? 'on' : ''} onClick={() => s.setBoxSelecting(!s.boxSelecting)} title="Box select (B)">Box</button>
        <button className={s.tool === 'add' ? 'on' : ''} onClick={() => s.setTool('add')} title="Add atoms: click an atom to bond a new one, or empty space to place one">Add atom</button>
        <button className={s.tool === 'bond' ? 'on' : ''} onClick={() => s.setTool('bond')} title="Bond tool: click two atoms to bond them; F cycles single/double/triple/aromatic/dative/none">Bond</button>
        <span className="elements">
          {QUICK_ELEMENTS.map((el) => (
            <button key={el} className={`el ${s.tool === 'add' && s.addElement === el ? 'on' : ''}`} onClick={() => s.setAddElement(el)} title={el === 'X' ? 'Dummy atom (X)' : el}>
              {el}
            </button>
          ))}
          <select aria-label="Other element" value="" onChange={(e) => e.target.value && s.setAddElement(e.target.value)}>
            <option value="">More…</option>
            {ELEMENTS.filter((e) => !QUICK_ELEMENTS.includes(e.symbol)).map((e) => (
              <option key={e.symbol} value={e.symbol}>
                {e.z} {e.symbol}
              </option>
            ))}
          </select>
        </span>
      </div>
      <div className="group">
        <button className="mode" onClick={s.toggleEditMode} title="Tab: Object mode picks whole groups, Edit mode picks single atoms">
          {s.editMode === 'object' ? 'Object mode' : 'Edit mode'}
        </button>
        <button onClick={() => startTransform('grab')} title="Move (G), then X/Y/Z to lock an axis">Move G</button>
        <button onClick={() => startTransform('rotate')} title="Rotate (R)">Rotate R</button>
        <button onClick={() => startTransform('scale')} title="Scale (S)">Scale S</button>
        <button onClick={s.deleteSelected} disabled={!s.selection.length} title="Delete selected (X or Delete)">Delete</button>
        <button className="broom" onClick={() => s.runBroom()} disabled={s.busy || s.mol.atoms.length < 2} title="Broom: clean up the geometry with a force field (MMFF94s). Frozen atoms stay put.">
          {s.busy ? 'Cleaning…' : 'Clean (broom)'}
        </button>
      </div>
      <div className="group">
        <button className={s.style === 'ballstick' ? 'on' : ''} onClick={() => s.setStyle('ballstick')} title="Ball and stick (1)">Ball & stick</button>
        <button className={s.style === 'spacefill' ? 'on' : ''} onClick={() => s.setStyle('spacefill')} title="Space filling (2)">Space fill</button>
        <button className={s.style === 'tube' ? 'on' : ''} onClick={() => s.setStyle('tube')} title="Tubes / licorice (3)">Tube</button>
        <button className={s.style === 'wireframe' ? 'on' : ''} onClick={() => s.setStyle('wireframe')} title="Wireframe (4)">Wire</button>
        <button onClick={s.requestFrame} title="Frame the molecule (Home or .)">Frame</button>
      </div>
    </header>
  );
}

function Measurements() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const setInternal = useEditor((s) => s.setInternal);
  const p = sel.map((i) => mol.atoms[i]?.position).filter(Boolean);
  const label = (i: number) => `${mol.atoms[i]?.element}${i + 1}`;
  let kind = '';
  let value = NaN;
  if (sel.length === 2 && p.length === 2) [kind, value] = ['Distance', distance(p[0], p[1])];
  if (sel.length === 3 && p.length === 3) [kind, value] = ['Angle', angleDeg(p[0], p[1], p[2])];
  if (sel.length === 4 && p.length === 4) [kind, value] = ['Dihedral', dihedralDeg(p[0], p[1], p[2], p[3])];
  const unit = kind === 'Distance' ? 'Å' : '°';
  const shown = kind ? value.toFixed(kind === 'Distance' ? 4 : 2) : '';
  return (
    <section>
      <h3>Selection</h3>
      <p className="muted">
        {sel.length ? `${sel.length} of ${mol.atoms.length} atoms` : `${mol.atoms.length} atoms, none selected`}
      </p>
      {kind ? (
        <label className="measure-edit">
          {kind} {sel.map(label).join('–')}
          <span className="row-inline">
            <input
              id="internal-coordinate"
              type="number"
              step={kind === 'Distance' ? 0.01 : 1}
              defaultValue={shown}
              key={sel.join() + shown}
              onKeyDown={(e) => e.key === 'Enter' && setInternal(Number.parseFloat((e.target as HTMLInputElement).value))}
              onBlur={(e) => e.target.value !== shown && setInternal(Number.parseFloat(e.target.value))}
            />
            <span>{unit}</span>
          </span>
          <span className="muted small">Type a value and press Enter; the side of the last picked atom moves.</span>
        </label>
      ) : (
        <p className="muted small">Pick 2, 3 or 4 atoms (Shift+click) to measure and set a distance, angle or dihedral.</p>
      )}
      <SelectionActions />
    </section>
  );
}

function FragmentLibrary() {
  const insert = useEditor((s) => s.insertFragment);
  const [choice, setChoice] = useState('Methyl');
  const cats = [...new Set(FRAGMENTS.map((f) => f.category))];
  const frag = FRAGMENTS.find((f) => f.name === choice);
  return (
    <section>
      <h3>Fragment library</h3>
      <div className="row-inline">
        <select id="fragment-choice" aria-label="Fragment" value={choice} onChange={(e) => setChoice(e.target.value)}>
          {cats.map((c) => (
            <optgroup key={c} label={c}>
              {FRAGMENTS.filter((f) => f.category === c).map((f) => (
                <option key={f.name}>{f.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <button onClick={() => insert(choice)}>Insert</button>
      </div>
      <p className="muted small">
        {frag?.capDir ? 'Substituent: select one H first, and it is replaced by this group.' : 'Placed next to the molecule as a new group you can move with G and R.'}
      </p>
    </section>
  );
}

const BOND_BUTTONS: [string, BondOrder | null][] = [
  ['Single', 1],
  ['Double', 2],
  ['Triple', 3],
  ['Aromatic', 1.5],
  ['Dative', 'dative'],
  ['None', null],
];

function SelectionActions() {
  const s = useEditor();
  const sel = s.selection;
  if (!sel.length) return null;
  const k = sel.length === 2 ? findBond(s.mol, sel[0], sel[1]) : -1;
  const current = k >= 0 ? s.mol.bonds[k].order : null;
  return (
    <div className="actions">
      {sel.length === 2 && (
        <div>
          <div className="muted small">Bond ({bondOrderName(current)}) · F cycles</div>
          <div className="chips">
            {BOND_BUTTONS.map(([label, order]) => (
              <button key={label} className={current === order ? 'on' : ''} onClick={() => s.bondSelected(order)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="chips">
        <button onClick={() => s.groupSelected()} title="Ctrl+G">Group</button>
        <button onClick={() => s.addDummy('centroid')} title="Add a dummy atom X at the geometric centre of the selection">Dummy at centroid</button>
        <button onClick={() => s.addDummy('mass')} title="Add a dummy atom X at the centre of mass of the selection">Dummy at centre of mass</button>
        {sel.some((i) => !s.mol.atoms[i]?.frozen) && <button onClick={() => s.freezeSelected(true)} title="The broom will not move frozen atoms; saved as freeze code -1 in .gjf">Freeze</button>}
        {sel.some((i) => s.mol.atoms[i]?.frozen) && <button onClick={() => s.freezeSelected(false)}>Unfreeze</button>}
      </div>
    </div>
  );
}

function JobPanel() {
  const job = useEditor((s) => s.mol.job);
  const setJob = useEditor((s) => s.setJob);
  return (
    <section>
      <h3>Gaussian job</h3>
      <label>
        Link 0
        <textarea rows={2} defaultValue={job.link0.join('\n')} key={'l' + job.link0.join()} onBlur={(e) => setJob({ link0: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean) })} />
      </label>
      <label>
        Route
        <input defaultValue={job.route} key={'r' + job.route} onBlur={(e) => setJob({ route: e.target.value })} />
      </label>
      <label>
        Title
        <input defaultValue={job.title} key={'t' + job.title} onBlur={(e) => setJob({ title: e.target.value })} />
      </label>
      <div className="row">
        <label>
          Charge
          <input type="number" value={job.charge} onChange={(e) => setJob({ charge: Number.parseInt(e.target.value || '0', 10) })} />
        </label>
        <label>
          Multiplicity
          <input type="number" min={1} value={job.multiplicity} onChange={(e) => setJob({ multiplicity: Math.max(1, Number.parseInt(e.target.value || '1', 10)) })} />
        </label>
      </div>
    </section>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Left drag / right drag / wheel', 'Orbit / pan / zoom'],
  ['Click, Shift+click', 'Select, add to selection'],
  ['Ctrl+F', 'Search everything: commands, fragments, elements, atoms, groups'],
  ['I', 'Insert an animation keyframe of the current pose'],
  ['A, Alt+A', 'Select all (toggle), deselect all'],
  ['B then drag', 'Box select'],
  ['G / R / S', 'Move / rotate / scale the selection'],
  ['…then X, Y or Z', 'Lock to that axis (a third press unlocks)'],
  ['…then Shift+X/Y/Z', 'Lock to the plane perpendicular to that axis'],
  ['…press X/Y/Z again', 'Use the selection’s own (local) axis: along the bond for one atom, the ring normal is local Z'],
  ['…then type a number', 'Exact Å, degrees or factor (e.g. G Z 1.5 Enter)'],
  ['Enter or click / Esc or right-click', 'Confirm / cancel'],
  ['X or Delete', 'Delete selected atoms'],
  ['Tab', 'Object mode (pick whole groups) / Edit mode (pick single atoms)'],
  ['Ctrl+G', 'Group the selection'],
  ['F', 'With 2 atoms selected: create a bond, then cycle single, double, triple, aromatic, dative, none'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
  ['1 / 2 / 3 / 4', 'Ball & stick / space fill / tube / wireframe'],
  ['Home or .', 'Frame the molecule'],
];

/** Compact viewer for iframes (?embed): rotate, zoom, pick a sample or style; no editing tools. */
function EmbedApp() {
  const s = useEditor();
  return (
    <div className="embed">
      <Viewport background={OPTIONS.background} autoRotate={OPTIONS.spin} gizmo={false} />
      <div className="embed-bar">
        <select
          aria-label="Molecule"
          value={SAMPLES.find((x) => `${x.name.toLowerCase()}.gjf` === s.fileName)?.name ?? ''}
          onChange={(e) => {
            const sm = SAMPLES.find((x) => x.name === e.target.value);
            if (sm) s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
          }}
        >
          {!SAMPLES.some((x) => `${x.name.toLowerCase()}.gjf` === s.fileName) && <option value="">{s.fileName}</option>}
          {SAMPLES.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
        <select aria-label="Style" value={s.style} onChange={(e) => s.setStyle(e.target.value as typeof s.style)}>
          <option value="ballstick">Ball & stick</option>
          <option value="spacefill">Space fill</option>
          <option value="tube">Tube</option>
          <option value="wireframe">Wireframe</option>
        </select>
        <a className="embed-open" href={fullAppUrl(location.href)} target="_blank" rel="noopener">
          Open in Clausto ↗
        </a>
      </div>
    </div>
  );
}

export function App() {
  if (OPTIONS.embed) return <EmbedShell />;
  return <FullApp />;
}

function EmbedShell() {
  useEffect(() => {
    const st = useEditor.getState();
    const wanted = OPTIONS.sample && SAMPLES.find((x) => x.name.toLowerCase() === OPTIONS.sample!.toLowerCase());
    const sm = wanted || SAMPLES[3];
    if (!st.mol.atoms.length) st.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
    if (OPTIONS.style) st.setStyle(OPTIONS.style);
  }, []);
  return <EmbedApp />;
}

function FullApp() {
  const fileInput = useRef<HTMLInputElement>(null);
  const message = useEditor((s) => s.message);
  const transform = useEditor((s) => s.transform);
  const box = useEditor((s) => s.box);
  const [help, setHelp] = useState(false);
  const [palette, setPalette] = useState(false);
  const folderPicker = useFolderPicker();
  const [dragOver, setDragOver] = useState(false);

  const openFile = async (file: File) => {
    const st = useEditor.getState();
    try {
      const text = await file.text();
      if (/\.(log|out)$/i.test(file.name)) st.loadLog(parseGaussianLog(text), file.name);
      else st.load(parseByName(file.name, text), file.name);
    } catch (err) {
      st.say(`Could not open ${file.name}: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    // Start with a sample so the page is never empty.
    const st = useEditor.getState();
    if (!st.mol.atoms.length) {
      const wanted = OPTIONS.sample && SAMPLES.find((x) => x.name.toLowerCase() === OPTIONS.sample!.toLowerCase());
      const sm = wanted || SAMPLES[3];
      st.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
    }
    if (OPTIONS.style) st.setStyle(OPTIONS.style);
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setPalette(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInput.current?.click();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const s = useEditor.getState();
        download(`${baseName(s.fileName)}.gjf`, writeByFormat(s.mol, 'gjf'));
      }
      if (!typing && e.key === '?') setHelp((h) => !h);
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'i' && !useEditor.getState().transform) useEditor.getState().addKeyframe();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className={`app ${dragOver ? 'drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files);
        // several files dropped at once: treat them as a folder
        if (files.length > 1) void useFolder.getState().setFolder(`${files.length} dropped files`, files);
        else if (files[0]) openFile(files[0]);
      }}
    >
      <Toolbar onOpen={() => fileInput.current?.click()} onSearch={() => setPalette(true)} onFolder={folderPicker.pick} />
      {folderPicker.input}
      <SearchPalette
        open={palette}
        onClose={() => setPalette(false)}
        hooks={{
          onOpen: () => fileInput.current?.click(),
          onSave: (fmt) => {
            const s = useEditor.getState();
            download(`${baseName(s.fileName)}.${fmt}`, writeByFormat(s.mol, fmt));
          },
          onHelp: () => setHelp(true),
          onFolder: folderPicker.pick,
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".xyz,.gjf,.com,.mol,.sdf,.log,.out"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) openFile(f);
          e.target.value = '';
        }}
      />
      <main className="stage">
        <Viewport background={OPTIONS.background} autoRotate={OPTIONS.spin} />
        {box && <div className="box" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />}
        {transform && <div className="hud">{transform.text}<span className="muted"> · type a number · Enter/click confirm · Esc cancel</span></div>}
        {dragOver && <div className="dropzone">Drop a .xyz, .gjf, .com, .mol/.sdf or Gaussian .log file (or several to compare them)</div>}
      </main>
      <aside className="side">
        <FolderPanel />
        <Results />
        <Measurements />
        <FragmentLibrary />
        <Outliner />
        <Animator />
        <JobPanel />
      </aside>
      <footer className="status">
        <span>{message}</span>
        <button className="link" onClick={() => setHelp(true)}>Shortcuts (?)</button>
      </footer>
      {help && (
        <div className="modal" onClick={() => setHelp(false)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard shortcuts</h2>
            <table>
              <tbody>
                {SHORTCUTS.map(([k, v]) => (
                  <tr key={k}>
                    <td><kbd>{k}</kbd></td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button onClick={() => setHelp(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
