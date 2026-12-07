import { create } from 'zustand';
import { emptyMolecule, type BondOrder, type Molecule } from '@clausto/core';
import { useAnnotations, useEditor } from '@clausto/viewport';

/**
 * Lets the page around an embedded viewer (?embed) drive it, so a website can keep its own buttons and legend
 * and use Clausto only to draw. Messages are plain objects posted to the iframe's window; only the page that
 * holds the iframe, on the same site, is listened to.
 *
 *   { clausto: 'show', name, atoms: [[el, x, y, z], ...], bonds?: [[a, b, order?], ...], colors?, labels? }
 *       Replace the molecule (bonds as given, none guessed) and frame it.
 *   { clausto: 'paint', colors?, labels? }   Recolour / relabel the atoms without moving the camera (highlights).
 *   { clausto: 'background', color }         Change the background (e.g. when the site switches light/dark).
 *
 * colors and labels have one entry per atom (null: the element colour / no label). When ready the viewer posts
 * { clausto: 'ready' } to the page.
 */
export interface EmbedShow {
  clausto: 'show';
  name?: string;
  atoms: [string, number, number, number][];
  bonds?: ([number, number] | [number, number, BondOrder])[];
  colors?: (string | null)[];
  labels?: (string | null)[];
}

export const useEmbedBackground = create<{ color?: string }>(() => ({}));

const ORDERS = new Set<unknown>([1, 1.5, 2, 3, 'dative']);
const isColor = (c: unknown) => typeof c === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c);

/** The molecule a 'show' message describes, or null when it is malformed. */
export function moleculeFromMessage(m: EmbedShow): Molecule | null {
  if (!Array.isArray(m.atoms) || !m.atoms.length || m.atoms.length > 5000) return null;
  const mol = emptyMolecule();
  for (const a of m.atoms) {
    if (!Array.isArray(a) || typeof a[0] !== 'string' || ![a[1], a[2], a[3]].every((v) => Number.isFinite(v))) return null;
    mol.atoms.push({ element: a[0], position: [a[1], a[2], a[3]] });
  }
  const n = mol.atoms.length;
  for (const b of m.bonds ?? []) {
    const [i, j, o] = b as [number, number, BondOrder?];
    if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= n || j >= n || i === j) continue;
    mol.bonds.push({ a: i, b: j, order: ORDERS.has(o) ? (o as BondOrder) : 1 });
  }
  mol.job.title = m.name || 'Molecule';
  return mol;
}

function paint(colors: unknown, labels: unknown) {
  const n = useEditor.getState().mol.atoms.length;
  const list = <T,>(v: unknown, ok: (x: unknown) => boolean): (T | null)[] | undefined =>
    Array.isArray(v) && v.length === n ? v.map((x) => (ok(x) ? (x as T) : null)) : undefined;
  const c = list<string>(colors, isColor);
  const t = list<string>(labels, (x) => typeof x === 'string' && x.length <= 12) ?? Array<string | null>(n).fill(null);
  useAnnotations.getState().show(c || t.some((x) => x !== null) ? { title: 'Page', log: null, text: t, colors: c } : null);
}

/** Start listening to the page around the embedded viewer. */
export function listenToHost() {
  if (typeof window === 'undefined' || window.parent === window) return;
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    const m = e.data as { clausto?: string; [k: string]: unknown };
    if (!m || typeof m !== 'object') return;
    if (m.clausto === 'show') {
      const mol = moleculeFromMessage(m as unknown as EmbedShow);
      if (!mol) return;
      useEditor.getState().load(mol, `${String(m.name || 'molecule').slice(0, 60)}.xyz`, { replace: true });
      paint(m.colors, m.labels);
    } else if (m.clausto === 'paint') {
      paint(m.colors, m.labels);
    } else if (m.clausto === 'background' && isColor(m.color)) {
      useEmbedBackground.setState({ color: m.color as string });
    }
  });
  window.parent.postMessage({ clausto: 'ready' }, location.origin);
}
