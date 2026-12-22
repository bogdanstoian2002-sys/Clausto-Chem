import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ClipboardCopyIcon, FileDownIcon, FlaskConicalIcon, PlusIcon, StickyNoteIcon, XIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { copyText } from '../clipboard';
import { baseName, saveFile } from '../save';
import { useEditor } from '@clausto/viewport';
import { useDraw } from './store';
import { edit, say } from './actions';
import { type DArrow, type Drawing, isCurved } from './model';
import { type RxRole, type RxRow, type RxTable, ROLE_NAMES, computeTable, fmt, tableCsv, tableFor, tableTexts, tableTsv } from './rxtable';

/** The reaction table window: one step's amounts, worked out from the scale and the equivalents. */
export const useRxTable = create<{ arrow: number | null; set: (arrow: number | null) => void }>((set) => ({ arrow: null, set: (arrow) => set({ arrow }) }));

/** The arrow whose step the table is for: the selected one, else the only reaction arrow, else the first. */
export function stepArrow(d: Drawing, selection: number[]): DArrow | undefined {
  const straight = d.arrows.filter((a) => !isCurved(a.kind) && a.kind !== 'resonance');
  return straight.find((a) => selection.includes(a.id)) ?? (straight.length ? [...straight].sort((p, q) => p.y1 - q.y1 || p.x1 - q.x1)[0] : undefined);
}

export function openReactionTable(arrowId?: number) {
  const s = useDraw.getState();
  const a = arrowId !== undefined ? s.doc.arrows.find((x) => x.id === arrowId) : stepArrow(s.doc, s.selection);
  if (!a) return say('Draw a reaction arrow first: the table is for the step it shows');
  useRxTable.getState().set(a.id);
}

const field = 'h-7 w-full rounded border border-border bg-background px-1.5 text-[12px] tabular-nums';
const ROLES: RxRole[] = ['reactant', 'reagent', 'catalyst', 'solvent', 'product'];

function Num({ value, onSet, id, placeholder, title }: { value: number | null | undefined; onSet: (v: number | undefined) => void; id?: string; placeholder?: string; title?: string }) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value));
  useEffect(() => setText(value === null || value === undefined ? '' : String(value)), [value]);
  const done = () => {
    const v = parseFloat(text.replace(',', '.'));
    onSet(Number.isFinite(v) && v >= 0 ? v : undefined);
  };
  return <input id={id} className={field} inputMode="decimal" value={text} placeholder={placeholder} title={title} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} />;
}

export function ReactionTableDialog() {
  const arrowId = useRxTable((s) => s.arrow);
  const doc = useDraw((s) => s.doc);
  const arrow = arrowId !== null ? doc.arrows.find((a) => a.id === arrowId) : undefined;
  const [table, setTable] = useState<RxTable | null>(null);
  useEffect(() => setTable(arrow ? tableFor(doc, arrow) : null), [arrowId]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    if (table && arrow && JSON.stringify(table) !== JSON.stringify(arrow.table))
      edit((ed) => void (ed.d.arrows = ed.d.arrows.map((a) => (a.id === arrow.id ? { ...a, table } : a))), 'Kept the reaction table with the arrow');
    useRxTable.getState().set(null);
  };
  if (!arrow || !table) return null;

  const lines = computeTable(table);
  const limiting = lines.find((l) => l.role === 'reactant');
  const setRow = (i: number, patch: Partial<RxRow>) => setTable({ ...table, rows: table.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const addRow = () => {
    const n = Math.max(0, ...table.rows.filter((r) => r.key.startsWith('u:')).map((r) => Number(r.key.slice(2)))) + 1;
    const at = table.rows.findIndex((r) => r.role === 'product');
    const rows = [...table.rows];
    rows.splice(at < 0 ? rows.length : at, 0, { key: `u:${n}`, name: '', role: 'reagent', mw: null, equiv: 1 });
    setTable({ ...table, rows });
  };
  const stem = baseName(useEditor.getState().fileName || 'scheme').replace(/\.c2d$/i, '');
  const toPage = () => {
    edit(
      (ed) => {
        const ys = [...ed.d.atoms.map((a) => a.y), ...ed.d.texts.map((t) => t.y), ...ed.d.arrows.flatMap((a) => [a.y1, a.y2])];
        const xs = [...ed.d.atoms.map((a) => a.x), ...ed.d.arrows.flatMap((a) => [a.x1, a.x2])];
        const texts = tableTexts(table, ed.d, Math.min(...xs), Math.max(...ys) + 2.2, () => ed.id());
        ed.d.texts.push(...texts);
        ed.d.arrows = ed.d.arrows.map((a) => (a.id === arrow.id ? { ...a, table } : a));
      },
      'Put the reaction table under the scheme: drag it where it should go',
      (ed) => ed.d.texts.slice(-tableTexts(table, ed.d, 0, 0, () => 0).length).map((t) => t.id),
    );
    useRxTable.getState().set(null);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-[1080px] flex-col gap-3" aria-describedby="rx-desc" id="rx-table">
        <DialogTitle className="flex items-center gap-2">
          <FlaskConicalIcon className="size-4 text-primary" /> Reaction table
        </DialogTitle>
        <DialogDescription id="rx-desc" className="text-xs">
          Filled from the step: structures left of the arrow are the reactants (the first is limiting), names and structures over and under it are reagents, catalysts (mol%) and solvents, and the structures after it are the products. Type the scale and the equivalents; masses, volumes and the yield follow. What you type is kept with the arrow.
        </DialogDescription>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span>Scale</span>
          <span className="w-24">
            <Num id="rx-mmol" value={Math.round(table.mmol * 1e4) / 1e4} onSet={(v) => v && setTable({ ...table, mmol: v })} />
          </span>
          <span>mmol of {limiting?.name || 'the limiting reactant'}</span>
          {limiting?.mw ? (
            <>
              <span className="text-muted-foreground">or</span>
              <span className="w-24">
                <Num id="rx-mass" value={Math.round(table.mmol * limiting.mw * 100) / 100} onSet={(v) => v && setTable({ ...table, mmol: v / limiting.mw! })} />
              </span>
              <span>mg of it</span>
            </>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
          <table className="w-full border-collapse text-[12px]" id="rx-grid">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                {['Compound', 'Role', 'MW (g/mol)', 'Equiv', 'mmol', 'Mass (mg)', 'Density (g/mL)', 'Volume', 'Yield', ''].map((h) => (
                  <th key={h} className="px-1.5 py-1 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} className="border-t border-border" data-role={l.role}>
                  <td className="min-w-40 px-1.5 py-1">
                    {l.key.startsWith('u:') ? <input className={field} value={l.name} placeholder="Name" onChange={(e) => setRow(i, { name: e.target.value })} /> : l.name}
                  </td>
                  <td className="px-1.5 py-1">
                    <select className={field} value={l.role} onChange={(e) => setRow(i, { role: e.target.value as RxRole })} aria-label="Role">
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_NAMES[r]}
                          {l === limiting && r === 'reactant' ? ' (limiting)' : ''}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="w-24 px-1.5 py-1">{l.key.startsWith('s:') ? fmt(l.mw, 5) : <Num value={l.mw} placeholder="?" onSet={(v) => setRow(i, { mw: v ?? null })} />}</td>
                  <td className="w-24 px-1.5 py-1">
                    {l.role === 'solvent' ? null : l.role === 'catalyst' ? (
                      <div className="flex items-center gap-1">
                        <Num value={Math.round(l.equiv * 1e4) / 100} onSet={(v) => v !== undefined && setRow(i, { equiv: v / 100 })} />
                        <span>mol%</span>
                      </div>
                    ) : (
                      <Num value={l.equiv} onSet={(v) => v !== undefined && setRow(i, { equiv: v })} />
                    )}
                  </td>
                  <td className="px-1.5 py-1 tabular-nums">{fmt(l.mmol)}</td>
                  <td className="px-1.5 py-1 tabular-nums">
                    {l.role === 'product' ? (
                      <div className="flex items-center gap-1">
                        <span className="w-20">
                          <Num value={l.got} placeholder="isolated" title="What you isolated, mg" onSet={(v) => setRow(i, { got: v })} />
                        </span>
                        <span className="text-muted-foreground">of {fmt(l.mg)}</span>
                      </div>
                    ) : (
                      fmt(l.mg)
                    )}
                  </td>
                  <td className="w-20 px-1.5 py-1">{l.role === 'solvent' || l.role === 'product' ? null : <Num value={l.density} placeholder="solid" onSet={(v) => setRow(i, { density: v || undefined })} />}</td>
                  <td className="px-1.5 py-1 tabular-nums">
                    {l.role === 'solvent' ? (
                      <div className="flex items-center gap-1">
                        <span className="w-16">
                          <Num value={l.volume} placeholder="mL" onSet={(v) => setRow(i, { volume: v })} />
                        </span>
                        <span>mL{l.molar ? ` · ${fmt(l.molar, 2)} M` : ''}</span>
                      </div>
                    ) : l.uL ? (
                      `${fmt(l.uL)} µL`
                    ) : (
                      ''
                    )}
                  </td>
                  <td className="px-1.5 py-1 tabular-nums">{l.yieldPct !== null ? `${fmt(l.yieldPct, 2)}%` : ''}</td>
                  <td className="px-1 py-1">
                    <button type="button" className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent" title="Leave this row out" onClick={() => setTable({ ...table, rows: table.rows.filter((_, k) => k !== i) })}>
                      <XIcon className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lines.some((l) => l.mw === null && l.role !== 'solvent') && <p className="text-[11px] text-amber-600">A row without a molar mass has no mass: type its MW (a structure with a placeholder such as R has none).</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={addRow} id="rx-add">
            <PlusIcon /> Add a row
          </Button>
          <span className="flex-1" />
          <Button size="sm" variant="outline" id="rx-copy" onClick={() => void copyText(tableTsv(table)).then((ok) => say(ok ? 'Copied the table: paste it into Excel or a notebook' : 'Could not copy here'))}>
            <ClipboardCopyIcon /> Copy for Excel
          </Button>
          <Button size="sm" variant="outline" id="rx-csv" onClick={() => void saveFile(`${stem}-reaction-table.csv`, tableCsv(table)).then((m) => m && say(m))}>
            <FileDownIcon /> Save .csv
          </Button>
          <Button size="sm" variant="outline" id="rx-page" onClick={toPage} title="Write the table on the paper under the scheme, as text you can move and restyle">
            <StickyNoteIcon /> Put on the page
          </Button>
          <Button size="sm" id="rx-done" onClick={close}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
