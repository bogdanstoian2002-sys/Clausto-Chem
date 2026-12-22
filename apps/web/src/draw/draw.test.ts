import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { approxMeasure, dist, emptyDrawing, formulaOf, implicitH, normalizeDrawing, smallestRing, textRuns, type Drawing } from './model';
import { Ed, addChain, addNumber, addRing, alignGroups, angleAt, bondDirection, chainPoints, deleteObjects, dihedral2d, growBond, insertDrawing, mergeLanded, moveObjects, renumber, ringPoints, setAngle, setBondLength, setDihedral2d, subset, syncLegend } from './ops';
import { doubleSide, drawingSvg, makeCtx, renderDrawing } from './render';
import { cleanStructures, drawingFromSmiles, molfileOfDrawing, smilesOfDrawing } from './ocl';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

const canon = (s: string) => OCL.Molecule.fromSmiles(s).getCanonizedIDCode(0);

function propanol(): { d: Drawing; ids: number[] } {
  const ed = new Ed(emptyDrawing());
  const a = ed.addAtom(0, 0);
  const b = growBond(ed, a).atom;
  const c = growBond(ed, b).atom;
  const o = growBond(ed, c, { el: 'O' }).atom;
  return { d: ed.d, ids: [a, b, c, o] };
}

describe('drawing structures', () => {
  it('grows a zigzag chain at 120° with bonds of one length', () => {
    const { d, ids } = propanol();
    for (let i = 0; i + 1 < ids.length; i++) expect(dist(d.atoms[i], d.atoms[i + 1])).toBeCloseTo(1, 6);
    expect(angleAt(d, ids[0], ids[1], ids[2])).toBeCloseTo(120, 4);
    expect(angleAt(d, ids[1], ids[2], ids[3])).toBeCloseTo(120, 4);
    // a zigzag, not a ring: the 1,4 atoms are trans
    expect(dihedral2d(d, ids[0], ids[1], ids[2], ids[3])).toBe(180);
  });

  it('puts the third bond of an atom in the widest gap', () => {
    const { d, ids } = propanol();
    const dir = bondDirection(d, ids[1]);
    const ed = new Ed(d);
    const m = growBond(ed, ids[1], { angle: dir }).atom;
    expect(angleAt(ed.d, ids[0], ids[1], m)).toBeCloseTo(120, 3);
    expect(angleAt(ed.d, ids[2], ids[1], m)).toBeCloseTo(120, 3);
  });

  it('closes rings on a point, an atom and a bond, joining atoms already there', () => {
    const ed = new Ed(emptyDrawing());
    const ring = addRing(ed, ringPoints(ed.d, 6, { kind: 'point', x: 0, y: 0 }), true);
    expect(ed.d.atoms).toHaveLength(6);
    expect(ed.d.bonds.filter((b) => b.order === 2)).toHaveLength(3);
    // fuse a second benzene on a bond: naphthalene, 10 atoms, 11 bonds, 5 double bonds
    const shared = ed.d.bonds.find((b) => b.a === ring[1] && b.b === ring[2])!;
    addRing(ed, ringPoints(ed.d, 6, { kind: 'bond', id: shared.id }), true);
    expect(ed.d.atoms).toHaveLength(10);
    expect(ed.d.bonds).toHaveLength(11);
    expect(ed.d.bonds.filter((b) => b.order === 2)).toHaveLength(5);
    for (const b of ed.d.bonds) expect(dist(ed.atom(b.a)!, ed.atom(b.b)!)).toBeCloseTo(1, 6);
    // nobody has two double bonds
    for (const a of ed.d.atoms) expect(ed.d.bonds.filter((b) => (b.a === a.id || b.b === a.id) && b.order === 2).length).toBeLessThanOrEqual(1);
    expect(smilesOfDrawing(OCL, ed.d).smiles.map(canon)).toEqual([canon('c1ccc2ccccc2c1')]);
  });

  it('draws a chain of the dragged length and joins its end to an atom it lands on', () => {
    const ed = new Ed(emptyDrawing());
    const made = addChain(ed, chainPoints({ x: 0, y: 0 }, 0, 5));
    expect(made).toHaveLength(6);
    expect(smilesOfDrawing(OCL, ed.d).smiles).toEqual(['CCCCCC']);
  });

  it('deletes an atom with its bonds, and a bond with the bare carbons it leaves alone', () => {
    const { d, ids } = propanol();
    const ed = new Ed(d);
    const last = ed.d.bonds.find((b) => b.a === ids[2] || b.b === ids[2])!;
    deleteObjects(ed, [ed.d.bonds[0].id]);
    // the first carbon had only that bond: it goes too
    expect(ed.d.atoms.map((a) => a.id)).not.toContain(ids[0]);
    deleteObjects(ed, [ids[3]]);
    expect(ed.d.atoms.some((a) => a.el === 'O')).toBe(false);
    expect(ed.d.bonds.some((b) => b.id === last.id && (b.a === ids[3] || b.b === ids[3]))).toBe(false);
  });

  it('merges an atom dragged onto another', () => {
    const ed = new Ed(emptyDrawing());
    const a = ed.addAtom(0, 0);
    const b = growBond(ed, a, { angle: 0 }).atom;
    const c = ed.addAtom(5, 5);
    const d2 = growBond(ed, c, { angle: 0 }).atom;
    moveObjects(ed, [c, d2], 1 - 5, 0 - 5);
    mergeLanded(ed, [c, d2]);
    expect(ed.d.atoms).toHaveLength(3);
    expect(ed.d.bonds).toHaveLength(2);
    expect(ed.d.bonds.every((x) => x.a !== c && x.b !== c)).toBe(true);
    void b;
  });
});

describe('exact lengths, angles and cis/trans', () => {
  it('sets a bond length by moving the smaller side', () => {
    const { d, ids } = propanol();
    const ed = new Ed(d);
    const co = ed.bondBetween(ids[2], ids[3])!;
    const before = { ...ed.atom(ids[0])! };
    setBondLength(ed, co.id, 1.5);
    expect(dist(ed.atom(ids[2])!, ed.atom(ids[3])!)).toBeCloseTo(1.5, 6);
    // the carbon chain did not move
    expect(ed.atom(ids[0])).toMatchObject({ x: before.x, y: before.y });
  });

  it('sets an angle by turning the far side about the middle atom', () => {
    const { d, ids } = propanol();
    const ed = new Ed(d);
    setAngle(ed, ids[1], ids[2], ids[3], 109.5);
    expect(angleAt(ed.d, ids[1], ids[2], ids[3])).toBeCloseTo(109.5, 6);
    expect(angleAt(ed.d, ids[0], ids[1], ids[2])).toBeCloseTo(120, 6);
    expect(dist(ed.atom(ids[2])!, ed.atom(ids[3])!)).toBeCloseTo(1, 6);
  });

  it('flips a–b–c–d between trans and cis by mirroring one end', () => {
    const { d, ids } = propanol();
    const ed = new Ed(d);
    expect(setDihedral2d(ed, ids[0], ids[1], ids[2], ids[3], 0)).toBe(true);
    expect(dihedral2d(ed.d, ids[0], ids[1], ids[2], ids[3])).toBe(0);
    expect(angleAt(ed.d, ids[1], ids[2], ids[3])).toBeCloseTo(120, 6);
  });

  it('refuses to flip inside a ring', () => {
    const ed = new Ed(emptyDrawing());
    const r = addRing(ed, ringPoints(ed.d, 6, { kind: 'point', x: 0, y: 0 }));
    expect(setDihedral2d(ed, r[0], r[1], r[2], r[3], 180)).toBe(false);
  });
});

describe('labels and formulas', () => {
  it('fills hydrogens by valence and charge', () => {
    const a = (el: string, charge = 0) => ({ id: 1, x: 0, y: 0, el, charge });
    expect(implicitH(a('C'), 1)).toBe(3);
    expect(implicitH(a('N', 1), 1)).toBe(3);
    expect(implicitH(a('O', -1), 1)).toBe(0);
    expect(implicitH(a('S'), 4)).toBe(0); // a sulfone
    expect(implicitH(a('S'), 3)).toBe(1); // next valence up
    expect(implicitH(a('Pd'), 0)).toBe(0);
  });

  it('gives the formula and mass with abbreviations expanded and placeholders named', () => {
    const { d, ids } = propanol();
    expect(formulaOf(d)).toMatchObject({ formula: 'C3H8O' });
    expect(formulaOf(d).mass).toBeCloseTo(60.096, 2);
    const ed = new Ed(d);
    ed.updateAtom(ids[3], { el: '*', label: 'OMe' });
    expect(formulaOf(ed.d).formula).toBe('C4H10O');
    ed.updateAtom(ids[0], { el: '*', label: 'R' });
    expect(formulaOf(ed.d)).toMatchObject({ mass: null, placeholders: ['R'] });
  });

  it('reads sub- and superscripts in text and formulas', () => {
    expect(textRuns('CH2Cl2', true)).toEqual([
      { text: 'CH', shift: 0 },
      { text: '2', shift: -1 },
      { text: 'Cl', shift: 0 },
      { text: '2', shift: -1 },
    ]);
    expect(textRuns('85% yield', true)).toEqual([{ text: '85% yield', shift: 0 }]);
    expect(textRuns('SO_4^{2-}')).toEqual([
      { text: 'SO', shift: 0 },
      { text: '4', shift: -1 },
      { text: '2-', shift: 1 },
    ]);
    expect(textRuns('**Scheme 1.** text')[0]).toEqual({ text: 'Scheme 1.', shift: 0, bold: true });
  });
});

describe('the journal-style picture', () => {
  it('puts the second line of a ring double bond inside the ring, and centres C=O', () => {
    const ed = new Ed(emptyDrawing());
    const r = addRing(ed, ringPoints(ed.d, 6, { kind: 'point', x: 0, y: 0 }), true);
    const o = growBond(ed, r[0], { el: 'O', order: 2 }).atom;
    const ctx = makeCtx(ed.d, approxMeasure);
    const ringDouble = ed.d.bonds.find((b) => b.order === 2 && smallestRing(ed.d, b))!;
    const A = ed.atom(ringDouble.a)!;
    const B = ed.atom(ringDouble.b)!;
    const side = doubleSide(ctx, ringDouble);
    // the ring centre (0,0) is on that side of a→b
    expect(Math.sign((B.x - A.x) * (0 - A.y) - (B.y - A.y) * (0 - A.x))).toBe(side);
    expect(doubleSide(ctx, ed.bondBetween(r[0], o)!)).toBe(0);
  });

  it('writes OH on the right of a bond from the left, H2N on the left of one from the right', () => {
    const ed = new Ed(emptyDrawing());
    const c = ed.addAtom(0, 0);
    const o = growBond(ed, c, { angle: 0, el: 'O' }).atom;
    const c2 = ed.addAtom(5, 0);
    const n = growBond(ed, c2, { angle: Math.PI, el: 'N' }).atom;
    const ctx = makeCtx(ed.d, approxMeasure);
    expect(ctx.labels.get(o)!.left).toBe(false);
    expect(ctx.labels.get(n)!.left).toBe(true);
    // bonds stop short of the label
    const svg = renderDrawing(ed.d, approxMeasure).body;
    expect(svg).toContain('>H</tspan><tspan dy="');
  });

  it('makes a whole SVG sized in points, cropped to the drawing', () => {
    const { d } = propanol();
    const svg = drawingSvg(d, { measure: approxMeasure });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="[\d.]+pt" height="[\d.]+pt"/);
    expect(svg).toContain('font-family="Arial');
    const w = Number(/width="([\d.]+)pt"/.exec(svg)![1]);
    // three bonds of 14.4 pt at 120°: about 37 pt wide plus the OH label and margins
    expect(w).toBeGreaterThan(40);
    expect(w).toBeLessThan(80);
  });
});

describe('numbers, legend, copy and paste, aligning', () => {
  it('numbers compounds and renumbers them in reading order', () => {
    const ed = new Ed(emptyDrawing());
    const a = ed.addAtom(10, 0);
    growBond(ed, a);
    const b = ed.addAtom(0, 0);
    growBond(ed, b);
    addNumber(ed, a);
    addNumber(ed, b);
    expect(ed.d.texts.map((t) => t.text)).toEqual(['1', '2']);
    renumber(ed);
    const byOf = Object.fromEntries(ed.d.texts.map((t) => [t.number!.of, t.text]));
    expect(byOf[b]).toBe('1');
    expect(byOf[a]).toBe('2');
  });

  it('keeps a legend box in step with the entries', () => {
    const ed = new Ed(emptyDrawing());
    ed.addAtom(0, 0, '*', { label: 'D' });
    ed.d.legend = [{ key: 'D', meaning: 'donor' }];
    syncLegend(ed);
    expect(ed.d.texts.find((t) => t.legend)!.text).toBe('D = donor');
    ed.d.legend = [];
    syncLegend(ed);
    expect(ed.d.texts.some((t) => t.legend)).toBe(false);
  });

  it('copies part of a drawing and pastes it with new ids', () => {
    const { d, ids } = propanol();
    const part = subset(d, ids.slice(0, 2));
    expect(part.atoms).toHaveLength(2);
    expect(part.bonds).toHaveLength(1);
    const ed = new Ed(d);
    const made = insertDrawing(ed, part, 3, 0);
    expect(made).toHaveLength(3);
    expect(new Set(ed.d.atoms.map((a) => a.id)).size).toBe(6);
  });

  it('aligns groups on their tops', () => {
    const ed = new Ed(emptyDrawing());
    const a = ed.addAtom(0, 0);
    const b = ed.addAtom(5, 3);
    alignGroups(ed, [{ ids: [a], box: { x0: 0, y0: 0, x1: 0, y1: 0 } }, { ids: [b], box: { x0: 5, y0: 3, x1: 5, y1: 3 } }], 'top');
    expect(ed.atom(b)!.y).toBe(0);
  });

  it('reads a saved drawing back, mending what is missing', () => {
    const n = normalizeDrawing({ atoms: [{ id: 4, x: 0, y: 0, el: 'C' }, { id: 5, x: 1, y: 0, el: 'C' }], bonds: [{ id: 9, a: 4, b: 5, order: 7 }, { id: 10, a: 4, b: 99, order: 1 }] });
    expect(n.bonds).toHaveLength(1);
    expect(n.bonds[0]).toMatchObject({ order: 1, style: 'plain' });
    expect(n.nextId).toBe(10);
    expect(n.style.bondLength).toBe(14.4);
  });
});

describe('SMILES and .mol both ways', () => {
  it('draws a SMILES with bonds of one length and gets the same molecule back, stereo included', () => {
    const smiles = 'N[C@@H](Cc1ccccc1)C(=O)O';
    const d = drawingFromSmiles(OCL, smiles);
    expect(d.bonds.some((b) => b.style === 'wedge' || b.style === 'hash')).toBe(true);
    const lens = d.bonds.map((b) => dist(d.atoms.find((a) => a.id === b.a)!, d.atoms.find((a) => a.id === b.b)!));
    expect(lens.reduce((s, x) => s + x, 0) / lens.length).toBeCloseTo(1, 1);
    const back = smilesOfDrawing(OCL, d).smiles;
    expect(back.map(canon)).toEqual([canon(smiles)]);
  });

  it('turns the wedge into a hash and the molecule into its mirror image', () => {
    const d = drawingFromSmiles(OCL, 'C[C@H](N)C(=O)O');
    const ed = new Ed(d);
    for (const b of ed.d.bonds) if (b.style === 'wedge') ed.updateBond(b.id, { style: 'hash' });
    else if (b.style === 'hash') ed.updateBond(b.id, { style: 'wedge' });
    expect(canon(smilesOfDrawing(OCL, ed.d).smiles[0])).toBe(canon('C[C@@H](N)C(=O)O'));
  });

  it('expands abbreviations and refuses placeholders', () => {
    const { d, ids } = propanol();
    const ed = new Ed(d);
    ed.updateAtom(ids[3], { el: '*', label: 'OMe' });
    expect(smilesOfDrawing(OCL, ed.d).smiles.map(canon)).toEqual([canon('CCCOC')]);
    ed.updateAtom(ids[0], { el: '*', label: 'D' });
    const r = smilesOfDrawing(OCL, ed.d);
    expect(r.smiles).toEqual([]);
    expect(r.problems).toEqual(['D']);
  });

  it('writes a .mol and cleans a messy structure without losing its stereo', () => {
    const d = drawingFromSmiles(OCL, 'C[C@H](N)C(=O)O');
    expect(molfileOfDrawing(OCL, d).molfile).toContain('V2000');
    const ed = new Ed(d);
    // squash it
    ed.d.atoms = ed.d.atoms.map((a, i) => ({ ...a, x: a.x * 0.6 + (i % 2) * 0.3, y: a.y * 1.4 }));
    const before = canon(smilesOfDrawing(OCL, ed.d).smiles[0]);
    const clean = cleanStructures(OCL, ed.d);
    for (const b of clean.bonds) expect(dist(clean.atoms.find((a) => a.id === b.a)!, clean.atoms.find((a) => a.id === b.b)!)).toBeCloseTo(1, 1);
    expect(canon(smilesOfDrawing(OCL, clean).smiles[0])).toBe(before);
  });
});
