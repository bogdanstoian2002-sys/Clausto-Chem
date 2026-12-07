import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as OCL from 'openchemlib';
import { checkRoute, moleculeFromSmiles, stepEnds, type RetroRoute } from '@clausto/chem';
import { parseGaussianInput } from '@clausto/io';
import { DEFAULT_RETRO_OPTIONS, describeOptions, optionsFromArgs, retroFiles, safeName, stems, type RetroOptions } from './files';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

const ROUTE: RetroRoute = {
  target: { smiles: 'CC(=O)NC', name: 'N-methylacetamide' },
  steps: [
    {
      reactants: [{ smiles: 'CC(=O)Cl', name: 'acetyl chloride' }, { smiles: 'CN', name: 'methylamine' }],
      products: [{ smiles: 'CC(=O)NC' }, { smiles: 'Cl' }],
      reagents: 'Et3N',
      conditions: 'CH2Cl2, 0 °C',
      name: 'acylation',
      mapped: '[CH3:1][C:2](=[O:3])[Cl:4].[NH2:5][CH3:6]>>[CH3:1][C:2](=[O:3])[NH:5][CH3:6].[ClH:4]',
    },
  ],
};
const builders = { build: (s: string) => moleculeFromSmiles(OCL, s), ends: (m: string) => stepEnds(OCL, m) };
const files = (o: Partial<RetroOptions>) => retroFiles(checkRoute(OCL, ROUTE), { ...DEFAULT_RETRO_OPTIONS, ...o }, builders, { 'scheme-synthesis.svg': '<svg/>' }, JSON.stringify(ROUTE));
const names = (o: Partial<RetroOptions>) => files(o).files.map((f) => f.name);

describe('the retrosynthesis files', () => {
  it('gives the scheme only, the coordinates only, or both', () => {
    expect(names({ output: 'scheme' })).toEqual(['N-methylacetamide-route/scheme-synthesis.svg', 'N-methylacetamide-route/route.json', 'N-methylacetamide-route/README.md']);
    const xyz = names({ output: 'xyz', ready: false });
    expect(xyz.filter((n) => n.includes('/structures/'))).toEqual(['N-methylacetamide-route/structures/01_acetyl-chloride.xyz', 'N-methylacetamide-route/structures/02_methylamine.xyz', 'N-methylacetamide-route/structures/03_N-methylacetamide.xyz', 'N-methylacetamide-route/structures/HCl.xyz']);
    expect(xyz.some((n) => n.endsWith('.svg') || n.includes('/inputs/') || n.endsWith('.py'))).toBe(false);
    // the two ends of the step still come, as coordinates, for a TS search set up by hand
    expect(xyz).toContain('N-methylacetamide-route/ts/step1_reactants.xyz');
    expect(names({ output: 'both' })).toContain('N-methylacetamide-route/scheme-synthesis.svg');
  });

  it('writes Gaussian inputs ready to run: Link 0, route, charge and multiplicity, and a QST2 with the atoms paired', () => {
    const f = files({ ready: true, level: 'wb97xd', solvent: 'Dichloromethane', cores: 16, memoryGB: 32 }).files;
    const input = f.find((x) => x.name.endsWith('inputs/03_N-methylacetamide.gjf'))!.text;
    expect(input).toMatch(/^%nprocshared=16\n%mem=32GB\n%chk=03_N-methylacetamide.chk\n#p opt freq wB97XD\/def2TZVP SCRF=\(SMD,Solvent=Dichloromethane\)\n/);
    const mol = parseGaussianInput(input);
    expect([mol.job.charge, mol.job.multiplicity, mol.atoms.length]).toEqual([0, 1, 12]);
    const qst2 = f.find((x) => x.name.endsWith('ts/step1_qst2.gjf'))!.text;
    expect(qst2).toContain('#p opt=(qst2,calcfc,noeigentest) freq wB97XD/def2TZVP');
    const blocks = qst2.split(/\n\n/).filter((b) => /^-?\d+ \d+\n/.test(b));
    expect(blocks).toHaveLength(2);
    const els = (b: string) => b.split('\n').slice(1).map((l) => l.trim().split(/\s+/)[0]);
    expect(els(blocks[0])).toEqual(els(blocks[1]));
    const script = f.find((x) => x.name.endsWith('reaction_energies.py'))!.text;
    expect(script).toContain('{"name": "Step 1 (acylation)", "left": [(1, "01_acetyl-chloride"), (1, "02_methylamine")], "right": [(1, "03_N-methylacetamide"), (1, "HCl")], "ts": "step1_qst2", "balanced": True},');
    expect(script).toContain('SOLUTION = True');
  });

  it('writes ORCA inputs, the TS search as NEB-TS between the two ends', () => {
    const f = files({ ready: true, program: 'orca' }).files;
    expect(f.find((x) => x.name.endsWith('inputs/HCl.inp'))!.text).toContain('! B3LYP 6-31G(d) D3BJ Opt Freq');
    const neb = f.find((x) => x.name.endsWith('ts/step1_neb-ts.inp'))!.text;
    expect(neb).toContain('NEB-TS Freq');
    expect(neb).toContain('NEB_End_XYZFile "step1_products.xyz"');
    expect(neb).toContain('* xyzfile 0 1 step1_reactants.xyz');
    expect(neb).not.toMatch(/^\s+C\s+-?\d/m);
  });

  it('says in the README what to run and how to read it, and which steps have no TS search', () => {
    const r = ROUTE.steps[0];
    const unmapped = retroFiles(checkRoute(OCL, { ...ROUTE, steps: [{ ...r, mapped: undefined }] }), { ...DEFAULT_RETRO_OPTIONS, ready: true }, builders, {}, '{}');
    const readme = unmapped.files.find((f) => f.name.endsWith('README.md'))!.text;
    expect(readme).toContain('ΔG = Σ G(products) − Σ G(reactants)');
    expect(readme).toContain('- step 1: no atom-mapped SMILES was given for it');
    expect(unmapped.ts).toEqual([{ step: 1, written: false, why: 'no atom-mapped SMILES was given for it' }]);
  });

  it('reads options from Claude, refusing what it cannot write', () => {
    const o = optionsFromArgs({ output: 'xyz', ready_to_run: true, level: 'M06-2X/6-311+G(2d,p)', solvent: 'water', cores: 4 }, DEFAULT_RETRO_OPTIONS);
    expect([o.output, o.ready, o.level, o.solvent, o.cores]).toEqual(['xyz', true, 'm062x', 'Water', 4]);
    expect(() => optionsFromArgs({ level: 'B3LYP/STO-3G' }, DEFAULT_RETRO_OPTIONS)).toThrow(/level must be one of/);
    expect(() => optionsFromArgs({ solvent: 'lava' }, DEFAULT_RETRO_OPTIONS)).toThrow(/solvent must be/);
    expect(describeOptions({ ...DEFAULT_RETRO_OPTIONS, output: 'scheme' })).toBe('Reaction scheme only; every step checked against the literature');
    expect(describeOptions({ ...DEFAULT_RETRO_OPTIONS, output: 'scheme', literature: false })).toBe('Reaction scheme only; a quick estimate (literature not checked)');
    expect(optionsFromArgs({ check_literature: false }, DEFAULT_RETRO_OPTIONS).literature).toBe(false);
  });

  it('names files safely and never twice the same', () => {
    expect(safeName('2-chloro-N-(2,6-dimethylphenyl)acetamide')).toBe('2-chloro-N-2-6-dimethylphenyl-acetamide');
    expect(safeName('H₂')).toBe('H2');
    expect(safeName('(±)-α-pinene')).toBe('pinene');
    const c = checkRoute(OCL, ROUTE).compounds;
    const twice = stems([...c, { ...c[3], id: 4 }]);
    expect(twice[4]).toBe('HCl-2');
  });
});
