import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromCdxml, parseXml } from './cdxml';
import { toCdxml } from './files';
import { type Drawing, emptyDrawing, formulaOf, structures } from './model';
import { Ed, addNumber, addRing, growBond, ringPoints } from './ops';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const formulas = (d: Drawing) => structures(d).map((ids) => formulaOf(d, ids).formula);

describe('reading XML', () => {
  it('reads attributes over several lines, entities, self-closing tags and skips the DOCTYPE', () => {
    const x = parseXml('<?xml version="1.0"?>\n<!DOCTYPE CDXML SYSTEM "x.dtd" >\n<!-- hi -->\n<a\n  k="1 &amp; 2"\n  q=\'x\'><b/><s face="1">CH&#8322; &lt;</s></a>');
    const a = x.children[0];
    expect(a.attrs).toEqual({ k: '1 & 2', q: 'x' });
    expect(a.children.map((c) => c.tag)).toEqual(['b', 's']);
    expect(a.children[1].text).toBe('CH₂ <');
  });
});

describe('opening ChemDraw files', () => {
  it('opens a real ChemDraw 21 reaction: three structures, the plus, the arrow', () => {
    const { drawing: d } = fromCdxml(fixture('rxn1.cdxml'));
    expect(formulas(d)).toEqual(['C6H5Cl', 'C7H9BO2', 'C12H10']);
    expect(d.arrows).toHaveLength(1);
    expect(d.arrows[0]).toMatchObject({ kind: 'forward' });
    expect(d.arrows[0].x2).toBeGreaterThan(d.arrows[0].x1); // head on the right, as drawn
    expect(d.shapes.filter((s) => s.kind === 'plus')).toHaveLength(1);
    // a 30 pt ChemDraw bond is one bond here, and the style keeps the 30 pt so the page is the same size
    expect(d.style.bondLength).toBe(30);
    const b = d.bonds[0];
    const [p, q] = [d.atoms.find((a) => a.id === b.a)!, d.atoms.find((a) => a.id === b.b)!];
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(1, 1);
  });

  it('keeps nicknames (Et) and stereo bonds of real files', () => {
    expect(formulas(fromCdxml(fixture('protecting-groups.cdxml')).drawing)).toContain('C7H18Si');
    const { drawing: d } = fromCdxml(fixture('beta-cypermethrin.cdxml'));
    expect(formulas(d)).toEqual(['C22H19Cl2NO3']);
    expect(d.bonds.some((b) => b.style === 'wedge' || b.style === 'hash')).toBe(true);
  });

  it('reads the modern <arrow> kinds and puts text over and under an arrow onto it', () => {
    const arrow = (id: number, y: number, extra: string) => `<arrow id="${id}" Head3D="200 ${y} 0" Tail3D="100 ${y} 0" ${extra}/>`;
    const src = `<?xml version="1.0"?><CDXML BondLength="14.4"><fonttable><font id="3" name="Arial"/></fonttable><page id="1">
      ${arrow(1, 50, 'ArrowheadHead="Full" ArrowheadType="Solid"')}
      ${arrow(2, 150, 'ArrowheadHead="HalfLeft" ArrowheadTail="HalfLeft" ArrowShaftSpacing="4"')}
      ${arrow(3, 250, 'ArrowheadHead="Full" ArrowheadType="Angle" ArrowShaftSpacing="4"')}
      ${arrow(4, 350, 'ArrowheadHead="Full" ArrowheadTail="Full"')}
      ${arrow(5, 450, 'ArrowheadHead="Full" NoGo="Cross"')}
      ${arrow(6, 550, 'ArrowheadHead="Full" AngularSize="120"')}
      <t p="150 44" Justification="Center"><s font="3" size="10" face="96">Pd(PPh3)4</s></t>
      <t p="150 62" Justification="Center"><s font="3" size="10" face="0">THF, 60 °C</s></t>
      <t p="150 74" Justification="Center"><s font="3" size="10" face="0">85%</s></t>
      <t p="300 300"><s font="3" size="10" face="1">Scheme 1.</s><s font="3" size="10" face="0"> A test, x</s><s font="3" size="10" face="64">2</s></t>
    </page></CDXML>`;
    const { drawing: d } = fromCdxml(src);
    expect(d.arrows.map((a) => a.kind)).toEqual(['forward', 'equilibrium', 'retro', 'resonance', 'failed', 'curved']);
    expect(d.arrows[0].above).toBe('Pd(PPh_{3})_{4}');
    expect(d.arrows[0].below).toBe('THF, 60 °C\n85%');
    expect(d.arrows[5].bend).toBeGreaterThan(0);
    expect(d.texts.map((t) => t.text)).toEqual(['**Scheme 1.** A test, x^{2}']);
  });

  it('opens what Clausto writes: structures, labels, charges, arrows with conditions, numbers', () => {
    const ed = new Ed(emptyDrawing());
    const ring = addRing(ed, ringPoints(ed.d, 6, { kind: 'point', x: 0, y: 0 }), true);
    const o = growBond(ed, ring[0], { el: 'O' }).atom;
    const me = growBond(ed, o).atom;
    ed.d.atoms.find((a) => a.id === me)!.el = '*';
    ed.d.atoms.find((a) => a.id === me)!.label = 'R¹';
    const n = growBond(ed, ring[3], { el: 'N' }).atom;
    ed.d.atoms.find((a) => a.id === n)!.charge = 1;
    addNumber(ed, ring[0], '3');
    ed.d.arrows.push({ id: ed.id(), x1: 5, y1: 0, x2: 8, y2: 0, kind: 'forward', above: 'NaBH_{4}', below: 'MeOH, 0 °C' });
    ed.d.shapes.push({ id: ed.id(), kind: 'plus', x: 4, y: 0, w: 0.55, h: 0.55 });
    const back = fromCdxml(toCdxml(ed.d)).drawing;
    expect(formulas(back)).toEqual(formulas(ed.d));
    expect(back.atoms.find((a) => a.label)?.label).toBe('R¹');
    expect(back.atoms.find((a) => a.el === 'N')?.charge).toBe(1);
    expect(back.arrows[0]).toMatchObject({ kind: 'forward', above: 'NaBH_{4}', below: 'MeOH, 0 °C' });
    expect(back.texts.find((t) => t.number)?.text).toBe('3');
    expect(back.shapes[0]).toMatchObject({ kind: 'plus' });
    expect(back.shapes[0].w).toBeCloseTo(0.55, 2);
  });

  it('refuses what is not CDXML', () => {
    expect(() => fromCdxml('{"a": 1}')).toThrow(/not a ChemDraw/);
  });
});
