import { END_MODES, END_MODE_LABEL, type EndMode, type Molecule, endAtoms, groupOf } from '@clausto/core';
import { useEffect } from 'react';
import { useMoveOptions } from '@clausto/viewport';

interface Choice {
  label: string;
  ends: [EndMode, EndMode];
}

/**
 * GaussView's question when a distance, angle or dihedral changes: which end moves, and what it takes along.
 * The common answers first (one side, the other, both half each, a single atom, a group), then each end on its own.
 */
export function moveChoices(mol: Molecule, sel: number[]): Choice[] {
  const name = (i: number) => `${mol.atoms[i]?.element}${i + 1}`;
  const F = name(sel[0]);
  const L = name(sel[sel.length - 1]);
  const out: Choice[] = [
    { label: `${L} and everything attached to it`, ends: ['fixed', 'attached'] },
    { label: `${F} and everything attached to it`, ends: ['attached', 'fixed'] },
    { label: 'Both sides, half each', ends: ['attached', 'attached'] },
    { label: `Only ${L}`, ends: ['fixed', 'atom'] },
    { label: `Only ${F}`, ends: ['atom', 'fixed'] },
  ];
  const gl = groupOf(mol, sel[sel.length - 1]);
  const gf = groupOf(mol, sel[0]);
  if (gl >= 0) out.push({ label: `${L} with its group (${mol.groups[gl].name})`, ends: ['fixed', 'group'] });
  if (gf >= 0 && gf !== gl) out.push({ label: `${F} with its group (${mol.groups[gf].name})`, ends: ['group', 'fixed'] });
  return out;
}

/** Which atoms stay as the pivot: the corner of an angle, the middle bond of a dihedral. */
function pivotNote(mol: Molecule, sel: number[]): string {
  const name = (i: number) => `${mol.atoms[i]?.element}${i + 1}`;
  if (sel.length === 3) return `${name(sel[1])}, the corner, stays where it is.`;
  if (sel.length === 4) return `The ${name(sel[1])}–${name(sel[2])} bond stays; the ends turn about it.`;
  return '';
}

/** "What moves when you change it?": the choices, with the atoms each would move lit up in the view while pointed at. */
export function WhatMoves({ mol, sel }: { mol: Molecule; sel: number[] }) {
  const ends = useMoveOptions((o) => o.ends);
  const setEnd = useMoveOptions((o) => o.setEnd);
  const setHighlight = useMoveOptions((o) => o.setHighlight);
  const label = (i: number) => `${mol.atoms[i]?.element}${i + 1}`;
  // a new pick of atoms (or leaving the panel) clears the lit-up atoms
  const key = sel.join();
  useEffect(() => () => setHighlight(null), [key, setHighlight]);
  const choices = moveChoices(mol, sel);
  const count = (e: [EndMode, EndMode]) => {
    const [a, b] = endAtoms(mol, sel, e);
    return a.length + b.length;
  };
  const show = (e: [EndMode, EndMode]) => {
    const [a, b] = endAtoms(mol, sel, e);
    setHighlight([...a, ...b]);
  };
  const pick = (e: [EndMode, EndMode]) => {
    setEnd(0, e[0]);
    setEnd(1, e[1]);
  };
  const moving = endAtoms(mol, sel, ends);
  const none = !moving[0].length && !moving[1].length;
  const verb = sel.length === 2 ? 'moves' : 'turns';
  const current = choices.findIndex((c) => c.ends[0] === ends[0] && c.ends[1] === ends[1]);
  return (
    <div className="grid gap-1.5" onMouseLeave={() => setHighlight(null)}>
      <span className="text-xs font-medium text-foreground">What {verb} when you change it?</span>
      <div
        role="radiogroup"
        aria-label={`What ${verb}`}
        id="what-moves"
        className="grid gap-0.5"
        onKeyDown={(e) => {
          // arrow keys walk through the choices, as in any radio group
          const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const k = (Math.max(0, current) + step + choices.length) % choices.length;
          pick(choices[k].ends);
          (e.currentTarget.children[k] as HTMLElement | undefined)?.focus();
        }}
      >
        {choices.map((c, k) => {
          const on = k === current;
          const n = count(c.ends);
          return (
            <button
              key={c.label}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={k === Math.max(0, current) ? 0 : -1}
              data-slot="choice"
              onClick={() => pick(c.ends)}
              onMouseEnter={() => show(c.ends)}
              onFocus={() => show(c.ends)}
              onBlur={() => setHighlight(null)}
              className={`flex w-full cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-left text-xs transition-colors ${on ? 'border-primary/50 bg-primary/12 text-foreground' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            >
              <span aria-hidden className={`grid size-3 shrink-0 place-items-center rounded-full border ${on ? 'border-primary' : 'border-muted-foreground/60'}`}>
                {on && <span className="size-1.5 rounded-full bg-primary" />}
              </span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                {n} atom{n === 1 ? '' : 's'}
              </span>
            </button>
          );
        })}
      </div>
      <span className="mt-1 text-[11px] text-muted-foreground">Or set each end yourself:</span>
      {[0, 1].map((w) => {
        const atom = sel[w === 0 ? 0 : sel.length - 1];
        const n = moving[w].length;
        return (
          <span key={w} className="grid grid-cols-[3.2rem_1fr] items-center gap-2">
            <span className="font-mono text-xs text-foreground">{label(atom)}</span>
            <select
              id={`end-${w}`}
              aria-label={`What ${label(atom)} does`}
              value={ends[w]}
              onChange={(e) => setEnd(w as 0 | 1, e.target.value as EndMode)}
              className="m-0! h-7!"
              title={n > 1 ? `${n} atoms move on this side` : undefined}
            >
              {END_MODES.map((m) => (
                <option key={m} value={m}>
                  {END_MODE_LABEL[m]}
                  {m === 'group' && groupOf(mol, atom) < 0 ? ' (not in a group)' : ''}
                </option>
              ))}
            </select>
          </span>
        );
      })}
      <span className="muted small">
        {none
          ? 'Both ends stay put: set one of them to move.'
          : moving[0].length && moving[1].length
            ? `Both ends ${sel.length === 2 ? 'move' : 'turn'}, half each (${moving[0].length + moving[1].length} atoms).`
            : `${label(moving[0].length ? sel[0] : sel[sel.length - 1])}'s side ${verb} (${moving[0].length || moving[1].length} atom${(moving[0].length || moving[1].length) === 1 ? '' : 's'}).`}{' '}
        {pivotNote(mol, sel)}
        {sel.length === 2 && ' Or press G then B to drag it.'}
      </span>
    </div>
  );
}
