import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { drawingFromSmiles } from './ocl';
import { Ed, addNumber, insertDrawing } from './ops';
import { emptyDrawing } from './model';
import { computeTable, draftRows, fmt, formulaMass, readReagent, tableCells, tableFor, tableTsv } from './rxtable';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

describe('reaction table', () => {
  it('weighs formulas, hydrates and brackets', () => {
    expect(formulaMass('K2CO3')).toBeCloseTo(138.2, 1);
    expect(formulaMass('Ca(OH)2')).toBeCloseTo(74.09, 1);
    expect(formulaMass('CuSO4·5H2O')).toBeCloseTo(249.68, 1);
    expect(formulaMass('NaBH4')).toBeCloseTo(37.83, 1);
    expect(formulaMass('Et3N')).toBeNull();
    expect(formulaMass('Ph')).toBeNull();
  });

  it('reads amounts and leaves conditions out', () => {
    expect(readReagent('NaBH4 (1.5 equiv)')).toEqual({ name: 'NaBH4', equiv: 1.5 });
    expect(readReagent('Pd(PPh3)4 (5 mol%)')).toEqual({ name: 'Pd(PPh3)4', molPercent: 5 });
    expect(readReagent('2.0 eq. Et3N')).toEqual({ name: 'Et3N', equiv: 2 });
    expect(readReagent('then 1 M HCl')).toEqual({ name: 'HCl' });
    expect(readReagent('sat. aq. NaHCO3')).toEqual({ name: 'NaHCO3' });
    for (const c of ['0 °C', 'rt', '12 h', '85%', 'reflux', 'overnight', '(1)']) expect(readReagent(c)).toBeNull();
  });

  it('fills a Suzuki step from the drawing and does the arithmetic', () => {
    const ed = new Ed(emptyDrawing());
    const a = insertDrawing(ed, drawingFromSmiles(OCL, 'Brc1ccccc1'), 0, 0);
    const b = insertDrawing(ed, drawingFromSmiles(OCL, 'OB(O)c1ccccc1'), 4, 0);
    insertDrawing(ed, drawingFromSmiles(OCL, 'c1ccc(cc1)-c1ccccc1'), 14, 0);
    addNumber(ed, a[0], '1');
    const ys = ed.d.atoms.map((x) => x.y);
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    ed.d.arrows.push({ id: ed.id(), x1: 9, y1: mid, x2: 12.5, y2: mid, kind: 'forward', above: 'Pd(PPh_{3})_{4} (5 mol%)\nK_{2}CO_{3} (2 equiv)', below: 'toluene/H_{2}O, 90 °C, 12 h' });
    const ar = ed.d.arrows[0];
    const rows = draftRows(ed.d, ar);
    expect(rows.map((r) => [r.role, r.name])).toEqual([
      ['reactant', '1 (C6H5Br)'],
      ['reactant', 'C6H7BO2'],
      ['catalyst', 'Pd(PPh3)4'],
      ['reagent', 'K2CO3'],
      ['solvent', 'toluene/H2O'],
      ['product', 'C12H10'],
    ]);
    expect(b.length).toBeGreaterThan(0);
    const t = tableFor(ed.d, ar);
    t.mmol = 2;
    t.rows[1].equiv = 1.2;
    t.rows.find((r) => r.role === 'product')!.got = 247;
    const lines = computeTable(t);
    expect(lines[0].mg).toBeCloseTo(2 * 157.01, 0); // bromobenzene
    expect(lines[1].mmol).toBeCloseTo(2.4, 5);
    expect(lines[2].mmol).toBeCloseTo(0.1, 5); // 5 mol%
    expect(lines[2].mg).toBeCloseTo(115.6, 0);
    expect(lines[3].mg).toBeCloseTo(4 * 138.2, 0);
    const prod = lines.find((l) => l.role === 'product')!;
    expect(prod.mg).toBeCloseTo(2 * 154.21, 0);
    expect(prod.yieldPct).toBeCloseTo((247 / (2 * 154.21)) * 100, 1);
    // what was typed stays when the drawing changes
    ar.table = t;
    expect(tableFor(ed.d, ar).rows[1].equiv).toBe(1.2);
    const cells = tableCells(t);
    expect(cells[0]).toContain('Yield');
    expect(cells[1][1]).toBe('Reactant (limiting)');
    expect(tableTsv(t).split('\n')).toHaveLength(7);
  });

  it('gives volumes of liquids and the molarity of the solvent', () => {
    const lines = computeTable({ mmol: 5, rows: [{ key: 't:Et3N', name: 'Et3N', role: 'reagent', mw: 101.19, equiv: 1.5, density: 0.726 }, { key: 't:DCM', name: 'DCM', role: 'solvent', mw: 84.93, equiv: 1, volume: 25 }] });
    expect(lines[0].uL).toBeCloseTo((7.5 * 101.19) / 0.726, 0);
    expect(lines[1].molar).toBeCloseTo(0.2, 5);
    expect(fmt(1045.3)).toBe('1045');
    expect(fmt(0.12345)).toBe('0.123');
  });
});
