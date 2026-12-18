import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { approxMeasure, emptyDrawing, type Drawing } from './model';
import { Ed, addNumber, insertDrawing } from './ops';
import { makeCtx } from './render';
import { boxOf } from './hit';
import { drawingFromSmiles } from './ocl';
import { tidyLayout } from './tidy';
import { DEFAULT_ANIM, animLength, revealSteps, stepAt } from './reveal';
import { addTo, toggleSteps, withPick } from './labels';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

/** Acetophenone → 1-phenylethanol, put down carelessly: the product too high, the arrow short and tilted, the caption on top. */
function messy(): { d: Drawing; a: number[]; b: number[]; arrow: number; caption: number } {
  const ed = new Ed(emptyDrawing());
  const a = insertDrawing(ed, drawingFromSmiles(OCL, 'CC(=O)c1ccccc1'), 0, 0);
  addNumber(ed, a[0], '1');
  const b = insertDrawing(ed, drawingFromSmiles(OCL, 'CC(O)c1ccccc1'), 9, -2.2);
  addNumber(ed, b[0], '2');
  const arrow = ed.id();
  ed.d.arrows.push({ id: arrow, x1: 4.2, y1: 0.9, x2: 5.6, y2: 0.6, kind: 'forward', above: 'NaBH4, MeOH', below: '0 °C → rt, 2 h\n92%' });
  const caption = ed.id();
  ed.d.texts.push({ id: caption, x: 2, y: -6, text: 'Scheme 1. Reduction of acetophenone.', caption: true });
  return { d: ed.d, a, b, arrow, caption };
}

const box = (d: Drawing, ids: number[]) => {
  const ctx = makeCtx(d, approxMeasure);
  const b = boxOf(ctx, ids)!;
  return { x0: b.x0 / ctx.L, x1: b.x1 / ctx.L, y0: b.y0 / ctx.L, y1: b.y1 / ctx.L, cy: (b.y0 + b.y1) / 2 / ctx.L };
};

describe('the broom: tidying the page', () => {
  it('puts a reaction on one straight line, left to right, with the arrow long enough for its text', () => {
    const m = messy();
    const d = tidyLayout(m.d, approxMeasure);
    const ar = d.arrows[0];
    expect(ar.y2).toBeCloseTo(ar.y1, 9);
    const A = box(d, m.a);
    const B = box(d, m.b);
    expect(A.cy).toBeCloseTo(ar.y1, 6);
    expect(B.cy).toBeCloseTo(ar.y1, 6);
    expect(A.x1).toBeLessThan(Math.min(ar.x1, ar.x2));
    expect(Math.max(ar.x1, ar.x2)).toBeLessThan(B.x0);
    // "0 °C → rt, 2 h" is wider than the 1.4 bond lengths it had
    const L = d.style.bondLength;
    expect(Math.abs(ar.x2 - ar.x1)).toBeGreaterThan(approxMeasure('0 °C → rt, 2 h', d.style.fontSize, d.style.font) / L);
    // the gaps either side of the arrow are the same
    expect(Math.min(ar.x1, ar.x2) - A.x1).toBeCloseTo(B.x0 - Math.max(ar.x1, ar.x2), 1);
  });

  it('moves the caption under the scheme, numbers with their structures', () => {
    const m = messy();
    const d = tidyLayout(m.d, approxMeasure);
    const cap = d.texts.find((t) => t.id === m.caption)!;
    const atomsY = d.atoms.map((a) => a.y);
    expect(cap.y).toBeGreaterThan(Math.max(...atomsY));
    for (const t of d.texts.filter((x) => x.number)) {
      const owner = d.atoms.find((a) => a.id === t.number!.of)!;
      expect(t.y).toBeGreaterThan(owner.y - 5);
    }
  });

  it('stacks two rows, both starting at the same left edge', () => {
    const ed = new Ed(emptyDrawing());
    const a = insertDrawing(ed, drawingFromSmiles(OCL, 'c1ccccc1'), 0, 0);
    const b = insertDrawing(ed, drawingFromSmiles(OCL, 'Brc1ccccc1'), 2.3, 7);
    const d = tidyLayout(ed.d, approxMeasure);
    const A = box(d, a);
    const B = box(d, b);
    expect(A.x0).toBeCloseTo(B.x0, 6);
    expect(B.y0).toBeGreaterThan(A.y1);
  });
});

describe('the scheme building itself up', () => {
  it('comes in as it is read: reactant, plus with the next reactant, arrow, product, caption last', () => {
    const ed = new Ed(emptyDrawing());
    const a = insertDrawing(ed, drawingFromSmiles(OCL, 'c1ccccc1Br'), 0, 0);
    const plus = ed.id();
    ed.d.shapes.push({ id: plus, kind: 'plus', x: 3.3, y: 0, w: 0.55, h: 0.55 });
    const b = insertDrawing(ed, drawingFromSmiles(OCL, 'OB(O)c1ccccc1'), 5.5, 0);
    const arrow = ed.id();
    ed.d.arrows.push({ id: arrow, x1: 9, y1: 0, x2: 12, y2: 0, kind: 'forward', above: 'Pd(PPh3)4' });
    const c = insertDrawing(ed, drawingFromSmiles(OCL, 'c1ccccc1-c1ccccc1'), 15, 0);
    const cap = ed.id();
    ed.d.texts.push({ id: cap, x: 0, y: -4, text: 'Scheme 1. Suzuki coupling.', caption: true });
    const steps = revealSteps(ed.d);
    expect(steps.length).toBe(5);
    expect(steps[0].ids).toContain(a[0]);
    expect(steps[1].ids).toContain(plus);
    expect(steps[1].ids).toContain(b[0]);
    expect(steps[2].ids).toEqual([arrow]);
    expect(steps[3].ids).toContain(c[0]);
    expect(steps[4].ids).toEqual([cap]);
  });

  it('brings a curved arrow in right after the structure it starts on', () => {
    const ed = new Ed(emptyDrawing());
    const a = insertDrawing(ed, drawingFromSmiles(OCL, 'C=O'), 0, 0);
    const b = insertDrawing(ed, drawingFromSmiles(OCL, 'CCO'), 8, 0);
    const first = ed.d.atoms.find((x) => x.id === a[0])!;
    const curved = ed.id();
    ed.d.arrows.push({ id: curved, x1: first.x, y1: first.y - 0.3, x2: first.x + 0.8, y2: first.y - 0.3, kind: 'curved', bend: 0.4 });
    const steps = revealSteps(ed.d);
    expect(steps.map((s) => (s.ids.includes(curved) ? 'curved' : s.ids.includes(a[0]) ? 'a' : s.ids.includes(b[0]) ? 'b' : '?'))).toEqual(['a', 'curved', 'b']);
  });

  it('times the steps: each comes in, stays, and the whole scheme holds at the end', () => {
    const o = { ...DEFAULT_ANIM, enter: 0.5, hold: 0.5, end: 2 };
    expect(animLength(3, o)).toBeCloseTo(5, 9);
    expect(stepAt(0.25, 3, o)).toEqual({ k: 0, p: 0.5 });
    expect(stepAt(1.75, 3, o)).toEqual({ k: 1, p: 1 });
    expect(stepAt(4, 3, o)).toEqual({ k: 3, p: 1 });
    expect(stepAt(0.1, 3, { ...o, effect: 'appear' }).p).toBe(1);
  });
});

describe('reagents and conditions picked for an arrow', () => {
  it('adds picks with commas, a yield on its own line, and numbers the lines as steps', () => {
    expect(addTo('', 'THF')).toBe('THF');
    expect(addTo('THF', '0 °C')).toBe('THF, 0 °C');
    expect(withPick('THF, 0 °C', '\n85%')).toBe('THF, 0 °C\n85%');
    expect(withPick('', '\n85%')).toBe('85%');
    expect(toggleSteps('NaH, THF\nMeI')).toBe('(1) NaH, THF\n(2) MeI');
    expect(toggleSteps('(1) NaH, THF\n(2) MeI')).toBe('NaH, THF\nMeI');
  });
});
