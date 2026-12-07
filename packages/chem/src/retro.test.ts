import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as OCL from 'openchemlib';
import { qstPairing } from '@clausto/core';
import { checkRoute, describeRoute, formulaRuns, schemeSvg, wrap, type RetroRoute } from './retro';
import { stepEnds } from './retrots';
import { moleculeFromSmiles, smilesOf } from './smiles';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

/** Lidocaine in three steps, the textbook way. */
export const LIDOCAINE: RetroRoute = {
  target: { smiles: 'CCN(CC)CC(=O)Nc1c(C)cccc1C', name: 'lidocaine' },
  steps: [
    {
      reactants: [{ smiles: 'Cc1cccc(C)c1[N+](=O)[O-]', name: '2,6-dimethylnitrobenzene' }, { smiles: '[H][H]', count: 3, draw: false }],
      products: [{ smiles: 'Cc1cccc(C)c1N', name: '2,6-dimethylaniline' }, { smiles: 'O', count: 2 }],
      reagents: 'H2 (1 atm), Pd/C',
      conditions: 'EtOH, rt',
      name: 'nitro reduction',
    },
    {
      reactants: [{ smiles: 'Nc1c(C)cccc1C' }, { smiles: 'ClCC(=O)Cl', name: 'chloroacetyl chloride' }],
      products: [{ smiles: 'Cc1cccc(C)c1NC(=O)CCl', name: 'chloroacetamide' }, { smiles: 'Cl' }],
      reagents: 'NaOAc, AcOH',
      name: 'amide formation',
      mapped: '[CH3:1][c:2]1[cH:3][cH:4][cH:5][c:6]([CH3:7])[c:8]1[NH2:9].[Cl:10][CH2:11][C:12](=[O:13])[Cl:14]>>[CH3:1][c:2]1[cH:3][cH:4][cH:5][c:6]([CH3:7])[c:8]1[NH:9][C:12](=[O:13])[CH2:11][Cl:10].[ClH:14]',
    },
    {
      reactants: [{ smiles: 'Cc1cccc(C)c1NC(=O)CCl' }, { smiles: 'CCNCC', name: 'diethylamine' }],
      products: [{ smiles: 'CCN(CC)CC(=O)Nc1c(C)cccc1C' }, { smiles: 'Cl' }],
      reagents: 'K2CO3',
      conditions: 'toluene, reflux',
      yield: '80%',
      name: 'SN2 amination',
    },
  ],
};

describe('checkRoute', () => {
  const c = checkRoute(OCL, LIDOCAINE);
  const byName = (n: string) => c.compounds.find((x) => x.name === n)!;

  it('numbers the drawn compounds in the order the synthesis meets them, one number each however they are written', () => {
    expect(['2,6-dimethylnitrobenzene', '2,6-dimethylaniline', 'chloroacetyl chloride', 'chloroacetamide', 'diethylamine', 'lidocaine'].map((n) => byName(n).number)).toEqual([1, 2, 3, 4, 5, 6]);
    // the aniline is written two ways and is still one compound
    expect(c.compounds.filter((x) => x.formula === 'C8H11N')).toHaveLength(1);
    expect(byName('water').number).toBeNull();
    expect(byName('H₂').number).toBeNull();
  });

  it('gives every compound its part in the route', () => {
    expect(byName('lidocaine').role).toBe('target');
    expect(byName('chloroacetamide').role).toBe('intermediate');
    expect(byName('diethylamine').role).toBe('starting material');
    expect(byName('HCl').role).toBe('by-product');
    expect(byName('H₂').role).toBe('reagent');
  });

  it('accepts a balanced route without warnings', () => {
    expect(c.warnings).toEqual([]);
    expect(c.steps.every((s) => s.imbalance === null)).toBe(true);
    expect(describeRoute(c)).toContain('Step 1 (nitro reduction): 1 2,6-dimethylnitrobenzene + 3 H₂ → 2 2,6-dimethylaniline + 2 water');
  });

  it('says what a step that does not balance is missing', () => {
    const r = structuredClone(LIDOCAINE);
    r.steps[2].products = [r.steps[2].products[0]];
    const w = checkRoute(OCL, r).warnings;
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/Step 3 does not balance: the reactants have ClH more \(HCl left out of the products\?\)/);
  });

  it('notices a route that does not end at the target', () => {
    const r = structuredClone(LIDOCAINE);
    r.steps = r.steps.slice(0, 2);
    expect(checkRoute(OCL, r).warnings.join(' ')).toMatch(/No step makes the target/);
  });

  it('lists every SMILES it cannot read, all at once', () => {
    const r = structuredClone(LIDOCAINE);
    r.steps[0].reactants[0].smiles = 'C1CC';
    r.target.smiles = 'not a smiles';
    expect(() => checkRoute(OCL, r)).toThrow(/target: "not a smiles"[\s\S]*step 1, reactant 1: "C1CC"/);
  });

  it('takes the charge and spin from the structure', () => {
    const r: RetroRoute = { target: { smiles: 'C[NH3+]', name: 'methylammonium' }, steps: [{ reactants: [{ smiles: 'CN' }, { smiles: '[H+]', draw: false }], products: [{ smiles: 'C[NH3+]' }] }] };
    const k = checkRoute(OCL, r);
    expect(k.warnings).toEqual([]);
    expect(k.compounds[k.target].charge).toBe(1);
    const o2 = checkRoute(OCL, { target: { smiles: 'O=O' }, steps: [{ reactants: [{ smiles: 'OO' }], products: [{ smiles: 'O=O' }, { smiles: '[H][H]' }] }] });
    expect(o2.compounds[o2.target].multiplicity).toBe(3);
  });
});

describe('the scheme', () => {
  const c = checkRoute(OCL, LIDOCAINE);

  it('draws the synthesis with numbers, reagents over the arrows and a caption', () => {
    const s = schemeSvg(OCL, c, { view: 'synthesis' });
    expect(s.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    for (const n of [1, 2, 3, 4, 5, 6]) expect(s.svg).toContain(`font-weight="bold" text-anchor="middle" font-family="Helvetica, Arial, sans-serif">${n}</text>`);
    expect(s.svg).toContain('Scheme 1.</tspan> Synthesis of lidocaine (6).');
    // K2CO3 gets its subscript; 80% stays as it is
    expect(s.svg).toMatch(/K<tspan dy="[\d.]+" font-size="[\d.]+">2<\/tspan><tspan dy="-[\d.]+">CO<\/tspan><tspan[^>]*>3<\/tspan>/);
    expect(s.svg).toContain('>80%</text>');
    // three forward arrows, filled heads
    expect(s.svg.match(/Z" fill="#000"/g)).toHaveLength(3);
    // atoms black by default, in colour when asked
    expect(s.svg).not.toMatch(/rgb\(255,13,13\)/);
    expect(schemeSvg(OCL, c, { colour: true }).svg).toMatch(/fill="rgb\((?!0,0,0)\d+,\d+,\d+\)"/);
  });

  it('draws the retrosynthesis backwards with open arrows and each disconnection named', () => {
    const s = schemeSvg(OCL, c, { view: 'retro' });
    expect(s.svg).toContain('Retrosynthetic analysis of lidocaine (6).');
    expect(s.svg.match(/stroke-linejoin="miter"/g)).toHaveLength(3);
    expect(s.svg).toContain('font-style="italic">SN2 amination</text>');
  });

  it('wraps to a narrow width rather than running off the side', () => {
    const wide = schemeSvg(OCL, c, { width: 1400 });
    const narrow = schemeSvg(OCL, c, { width: 320 });
    expect(narrow.width).toBeLessThan(wide.width);
    expect(narrow.height).toBeGreaterThan(wide.height);
  });

  it('writes formula subscripts only where they belong', () => {
    const sub = (t: string) => formulaRuns(t).filter((r) => r.sub).map((r) => r.text);
    expect(sub('Pd(PPh3)4, K2CO3')).toEqual(['3', '4', '2', '3']);
    expect(sub('NaBH4, MeOH, 0 °C, 2 h')).toEqual(['4']);
    expect(sub('THF/H2O 4:1, 2 equiv')).toEqual(['2']);
    expect(sub('SN2, 18-crown-6, 1.2 equiv')).toEqual([]);
    expect(wrap('a long line of reagent text that will not fit', 12, 100).length).toBeGreaterThan(2);
  });
});

describe('stepEnds', () => {
  it('builds both ends of a step with the same atoms in the same order, the reactants where they meet', () => {
    const e = stepEnds(OCL, LIDOCAINE.steps[1].mapped!);
    expect(qstPairing(e.reactants, e.products).problem).toBeNull();
    expect(e.formed).toEqual(['N9–C12']);
    expect(e.broken).toEqual(['C12–Cl14']);
    expect(e.reactants.job.charge).toBe(0);
    expect(e.reactants.job.multiplicity).toBe(1);
    // the nitrogen that attacks sits near the carbonyl carbon, not across the box
    // the aniline comes first (9 heavy atoms, then its 11 hydrogens), then the acid chloride (Cl10, C11, C12 …)
    expect(e.reactants.atoms[8].element).toBe('N');
    expect(e.reactants.atoms[22].element).toBe('C');
    const [n, carbonyl] = [e.reactants.atoms[8].position, e.reactants.atoms[22].position];
    const d = Math.hypot(n[0] - carbonyl[0], n[1] - carbonyl[1], n[2] - carbonyl[2]);
    expect(d).toBeGreaterThan(2.5);
    expect(d).toBeLessThan(4.5);
    expect(e.notes.join(' ')).toMatch(/One hydrogen moves/);
  });

  it('handles a Diels-Alder: two bonds made, none broken, no hydrogen moved', () => {
    const e = stepEnds(OCL, '[CH2:1]=[CH:2][CH:3]=[CH2:4].[CH2:5]=[CH2:6]>>[CH2:1]1[CH:2]=[CH:3][CH2:4][CH2:5][CH2:6]1');
    expect(e.formed.sort()).toEqual(['C1–C6', 'C4–C5']);
    expect(e.broken).toEqual([]);
    expect(e.notes).toEqual([]);
    expect(e.reactants.atoms.map((a) => a.element)).toEqual(e.products.atoms.map((a) => a.element));
  });

  it('says why a map cannot be used', () => {
    expect(() => stepEnds(OCL, '[CH3:1][OH:2]>>[CH2:1]=[O:3]')).toThrow(/map number/);
    expect(() => stepEnds(OCL, 'CO>>C=O')).toThrow(/without a map number/);
    expect(() => stepEnds(OCL, '[CH3:1][Cl:2].[OH-:3]>>[CH3:1][OH:3]')).toThrow(/map number 2 \(Cl\) is on the left but not on the right/);
  });
});

describe('smilesOf', () => {
  it('writes back the molecule a SMILES built, stereo and charges included', () => {
    for (const s of ['C[C@H](N)C(=O)O', 'C/C=C\\C', 'Cc1cccc(C)c1[N+](=O)[O-]', 'CC(=O)[O-]', 'C[NH3+]', 'c1ccncc1']) {
      const back = smilesOf(OCL, moleculeFromSmiles(OCL, s).mol)!;
      expect(OCL.Molecule.fromSmiles(back).getIDCode(), `${s} -> ${back}`).toBe(OCL.Molecule.fromSmiles(s).getIDCode());
    }
  });
});

describe('the literature behind each step', () => {
  it('marks a step with no precedent (†) and says so under the scheme', () => {
    const route: RetroRoute = {
      ...LIDOCAINE,
      literature: 'checked',
      steps: LIDOCAINE.steps.map((s, i) => ({ ...s, literature: i === 2 ? { found: false, note: 'nothing on this substrate' } : { found: true, reference: 'Org. Synth. example' } })),
    };
    const checked = checkRoute(OCL, route);
    const svg = schemeSvg(OCL, checked).svg;
    // the dagger follows the reagents over step 3's arrow, once, besides the caption's
    expect(svg.match(/†/g)).toHaveLength(2);
    expect(svg).toMatch(/†No literature precedent found for step 3/);
    expect(describeRoute(checked)).toMatch(/Step 3 .*\[no literature precedent found\]/);
    expect(describeRoute(checked)).toMatch(/Step 1 .*\[literature: Org\. Synth\. example\]/);
  });

  it('captions a quick estimate, and marks nothing', () => {
    const checked = checkRoute(OCL, { ...LIDOCAINE, literature: 'not checked', steps: LIDOCAINE.steps.map((s) => ({ ...s, literature: { found: false } })) });
    const svg = schemeSvg(OCL, checked).svg;
    expect(svg).toMatch(/Quick estimate: the literature was not checked/);
    expect(svg).not.toContain('†');
  });
});
