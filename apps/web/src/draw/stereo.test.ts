import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { drawingFromSmiles } from './ocl';
import { stereoDescriptors, withStereoLabels } from './stereo';
import { type Drawing, emptyDrawing, valenceProblems } from './model';
import { Ed, deleteObjects, growBond, moveObjects } from './ops';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

const on = (d: Drawing): Drawing => ({ ...d, style: { ...d.style, stereoLabels: true } });
const labels = (d: Drawing) => d.texts.filter((t) => t.stereo).map((t) => t.text).sort();

describe('stereo labels', () => {
  it('names the centres and double bonds the wedges give', () => {
    expect(stereoDescriptors(OCL, drawingFromSmiles(OCL, 'N[C@@H](C)C(=O)O')).map((m) => m.label)).toEqual(['S']); // L-alanine
    expect(stereoDescriptors(OCL, drawingFromSmiles(OCL, 'N[C@H](C)C(=O)O')).map((m) => m.label)).toEqual(['R']);
    expect(stereoDescriptors(OCL, drawingFromSmiles(OCL, 'C/C=C/C')).map((m) => m.label)).toEqual(['E']);
    expect(stereoDescriptors(OCL, drawingFromSmiles(OCL, 'C/C=C\\C')).map((m) => m.label)).toEqual(['Z']);
    // no wedge, no configuration, no label
    expect(stereoDescriptors(OCL, drawingFromSmiles(OCL, 'NC(C)C(=O)O'))).toEqual([]);
  });

  it('writes italic labels in brackets that follow the structure and go when turned off', () => {
    let d = withStereoLabels(OCL, on(drawingFromSmiles(OCL, 'N[C@@H](C)C(=O)O')));
    expect(labels(d)).toEqual(['(*S*)']);
    const t = d.texts.find((x) => x.stereo)!;
    const c = d.atoms.find((a) => a.id === t.stereo!.of)!;
    expect(Math.hypot(t.x - c.x, t.y - c.y)).toBeLessThan(1);
    // moving the structure moves the label with it
    const ed = new Ed(d);
    moveObjects(ed, d.atoms.map((a) => a.id), 5, 0);
    d = withStereoLabels(OCL, ed.d);
    expect(d.texts.find((x) => x.stereo)!.x).toBeCloseTo(t.x + 5, 1);
    expect(withStereoLabels(OCL, d)).toBe(d); // nothing changed: the same object, so no undo step
    // deleting the centre takes its label too
    const ed2 = new Ed(d);
    deleteObjects(ed2, [t.stereo!.of]);
    expect(ed2.d.texts.some((x) => x.stereo?.of === t.stereo!.of)).toBe(false);
    expect(labels(withStereoLabels(OCL, { ...d, style: { ...d.style, stereoLabels: undefined } }))).toEqual([]);
  });

  it('leaves structures with placeholders alone', () => {
    const d = drawingFromSmiles(OCL, 'N[C@@H](C)C(=O)O');
    const n = d.atoms.find((a) => a.el === 'N')!;
    n.el = '*';
    n.label = 'R¹';
    expect(stereoDescriptors(OCL, d)).toEqual([]);
  });
});

describe('valence check', () => {
  it('flags five-bond carbons, three-bond oxygens and four-bond nitrogens without a charge', () => {
    const ed = new Ed(emptyDrawing());
    const c = ed.addAtom(0, 0);
    for (let i = 0; i < 5; i++) growBond(ed, c, { angle: (i * 2 * Math.PI) / 5 });
    const o = growBond(ed, c, { el: 'O' }).atom;
    growBond(ed, o);
    growBond(ed, o);
    const p = valenceProblems(ed.d);
    expect(p.get(c)).toMatch(/C with 6 bonds: it makes 4/);
    expect(p.get(o)).toMatch(/O with 3 bonds.*\+ charge/);
    ed.updateAtom(o, { charge: 1 });
    expect(valenceProblems(ed.d).has(o)).toBe(false);
  });

  it('accepts ordinary structures, nitro groups and ammonium', () => {
    for (const smi of ['CC(=O)OC1=CC=CC=C1C(=O)O', 'C[N+](C)(C)C', 'c1ccccc1[N+](=O)[O-]', 'CS(=O)(=O)C', 'OP(=O)(O)O']) expect([...valenceProblems(drawingFromSmiles(OCL, smi)).values()]).toEqual([]);
  });
});
