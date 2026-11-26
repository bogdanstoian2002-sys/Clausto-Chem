import { useEffect, useRef, useState } from 'react';
import { Viewport, useEditor } from '@clausto/viewport';
import { ELEMENTS, angleDeg, dihedralDeg, distance } from '@clausto/core';
import { parseByName, parseXyz, writeByFormat } from '@clausto/io';
import { SAMPLES } from './samples';

const QUICK_ELEMENTS = ['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'X'];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const baseName = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';
const startTransform = (mode: 'grab' | 'rotate' | 'scale') => window.dispatchEvent(new CustomEvent('clausto:transform', { detail: mode }));

function Toolbar({ onOpen }: { onOpen: () => void }) {
  const s = useEditor();
  return (
    <header className="toolbar">
      <div className="brand">Clausto</div>
      <div className="group">
        <button onClick={onOpen} title="Open .xyz, .gjf or .com (Ctrl+O)">Open</button>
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
        <button onClick={() => download(`${baseName(s.fileName)}.xyz`, writeByFormat(s.mol, 'xyz'))} disabled={!s.mol.atoms.length}>
          Save .xyz
        </button>
      </div>
      <div className="group">
        <button onClick={s.undo} disabled={!s.canUndo} title="Undo (Ctrl+Z)">↶</button>
        <button onClick={s.redo} disabled={!s.canRedo} title="Redo (Ctrl+Shift+Z)">↷</button>
      </div>
      <div className="group">
        <button className={s.tool === 'select' ? 'on' : ''} onClick={() => s.setTool('select')} title="Select atoms (Esc)">Select</button>
        <button className={s.boxSelecting ? 'on' : ''} onClick={() => s.setBoxSelecting(!s.boxSelecting)} title="Box select (B)">Box</button>
        <button className={s.tool === 'add' ? 'on' : ''} onClick={() => s.setTool('add')} title="Add atoms: click an atom to bond a new one, or empty space to place one">Add atom</button>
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
        <button onClick={() => startTransform('grab')} title="Move (G), then X/Y/Z to lock an axis">Move G</button>
        <button onClick={() => startTransform('rotate')} title="Rotate (R)">Rotate R</button>
        <button onClick={() => startTransform('scale')} title="Scale (S)">Scale S</button>
        <button onClick={s.deleteSelected} disabled={!s.selection.length} title="Delete selected (X or Delete)">Delete</button>
      </div>
      <div className="group">
        <button className={s.style === 'ballstick' ? 'on' : ''} onClick={() => s.setStyle('ballstick')} title="Ball and stick (1)">Ball & stick</button>
        <button className={s.style === 'spacefill' ? 'on' : ''} onClick={() => s.setStyle('spacefill')} title="Space filling (2)">Space fill</button>
        <button onClick={s.requestFrame} title="Frame the molecule (F or Home)">Frame</button>
      </div>
    </header>
  );
}

function Measurements() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const p = sel.map((i) => mol.atoms[i]?.position).filter(Boolean);
  const label = (i: number) => `${mol.atoms[i]?.element}${i + 1}`;
  let text = '';
  if (sel.length === 2 && p.length === 2) text = `Distance ${sel.map(label).join('–')}: ${distance(p[0], p[1]).toFixed(4)} Å`;
  if (sel.length === 3 && p.length === 3) text = `Angle ${sel.map(label).join('–')}: ${angleDeg(p[0], p[1], p[2]).toFixed(2)}°`;
  if (sel.length === 4 && p.length === 4) text = `Dihedral ${sel.map(label).join('–')}: ${dihedralDeg(p[0], p[1], p[2], p[3]).toFixed(2)}°`;
  return (
    <section>
      <h3>Selection</h3>
      <p className="muted">
        {sel.length ? `${sel.length} of ${mol.atoms.length} atoms` : `${mol.atoms.length} atoms, none selected`}
      </p>
      {text ? <p className="measure">{text}</p> : <p className="muted small">Pick 2, 3 or 4 atoms (Shift+click) to measure a distance, angle or dihedral.</p>}
    </section>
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
  ['A, Alt+A', 'Select all (toggle), deselect all'],
  ['B then drag', 'Box select'],
  ['G / R / S', 'Move / rotate / scale the selection'],
  ['…then X, Y or Z', 'Lock to that axis (press again to unlock)'],
  ['…then Shift+X/Y/Z', 'Lock to the plane perpendicular to that axis'],
  ['…then type a number', 'Exact Å, degrees or factor (e.g. G Z 1.5 Enter)'],
  ['Enter or click / Esc or right-click', 'Confirm / cancel'],
  ['X or Delete', 'Delete selected atoms'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
  ['1 / 2', 'Ball & stick / space fill'],
  ['F or Home', 'Frame the molecule'],
];

export function App() {
  const fileInput = useRef<HTMLInputElement>(null);
  const message = useEditor((s) => s.message);
  const transform = useEditor((s) => s.transform);
  const box = useEditor((s) => s.box);
  const [help, setHelp] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const openFile = async (file: File) => {
    const st = useEditor.getState();
    try {
      st.load(parseByName(file.name, await file.text()), file.name);
    } catch (err) {
      st.say(`Could not open ${file.name}: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    // Start with a sample so the page is never empty.
    const st = useEditor.getState();
    if (!st.mol.atoms.length) st.load(parseXyz(SAMPLES[3].xyz), 'aspirin.gjf');
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select');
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
        const f = e.dataTransfer.files[0];
        if (f) openFile(f);
      }}
    >
      <Toolbar onOpen={() => fileInput.current?.click()} />
      <input
        ref={fileInput}
        type="file"
        accept=".xyz,.gjf,.com"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) openFile(f);
          e.target.value = '';
        }}
      />
      <main className="stage">
        <Viewport />
        {box && <div className="box" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />}
        {transform && <div className="hud">{transform.text}<span className="muted"> · type a number · Enter/click confirm · Esc cancel</span></div>}
        {dragOver && <div className="dropzone">Drop a .xyz, .gjf or .com file</div>}
      </main>
      <aside className="side">
        <Measurements />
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
