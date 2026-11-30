import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseByName, parseCif, parseGaussianInput, parsePdb, parsePdbFile, writeByFormat, writeGaussianInput, writePdb } from './index';
import { bioSummary, computeSecondaryStructure, cutCluster, estimateCharge, findResidues, isBiomolecule, oniomLayers, pocketAtoms, protonate, residueGroups, residueLabel } from '@clausto/core';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const trypsin = () => parseCif(read('../../apps/web/src/sample-files/trypsin-1gbt.cif'));
const bromodomain = () => parseCif(read('../../apps/web/src/sample-files/bromodomain-4cup.cif'));
const hivCapsid = () => parsePdb(read('fixtures/1a8o.pdb'));

describe('PDB files', () => {
  it('reads atoms, residues, chains and waters', () => {
    const mol = hivCapsid();
    expect(mol.atoms.length).toBe(644);
    expect(isBiomolecule(mol)).toBe(true);
    const s = bioSummary(mol);
    expect(s.chains).toHaveLength(1);
    expect(s.chains[0].residues).toHaveLength(70);
    expect(residueLabel(s.chains[0].residues[0].res)).toBe('Mse151'); // selenomethionine, a modified residue
    expect(s.waters).toBe(88);
    // the author's numbering is kept, not a count from 1
    expect(mol.atoms.find((a) => a.name === 'CA' && a.res?.seq === 220)?.res?.name).toBe('GLY');
  });

  it('reads the title and the helices the file lists', () => {
    const { mol, info } = parsePdbFile(read('fixtures/1a8o.pdb'));
    expect(info.id).toBe('1A8O');
    expect(info.title).toMatch(/HIV CAPSID/i);
    expect(info.ssFromFile).toBe(true);
    expect(mol.job.title).toMatch(/HIV CAPSID/i);
    const helix = residueGroups(mol).filter((g) => g.res.ss === 'H').length;
    expect(helix).toBeGreaterThan(30);
  });

  it('writes a PDB file that reads back the same', () => {
    const mol = hivCapsid();
    const again = parsePdb(writePdb(mol));
    expect(again.atoms.length).toBe(mol.atoms.length);
    expect(again.atoms[10].name).toBe(mol.atoms[10].name);
    expect(residueLabel(again.atoms[10].res!, true)).toBe(residueLabel(mol.atoms[10].res!, true));
    expect(again.atoms[10].position[0]).toBeCloseTo(mol.atoms[10].position[0], 3);
    expect(writeByFormat(mol, 'pdb')).toBe(writePdb(mol));
  });

  it('opens .pdb, .ent and .cif by file name', () => {
    expect(parseByName('x.pdb', read('fixtures/1a8o.pdb')).atoms.length).toBe(644);
    expect(parseByName('x.ent', read('fixtures/1a8o.pdb')).atoms.length).toBe(644);
    expect(() => parseByName('x.cif', 'data_x\n_cell_length_a 5.0\n')).toThrow(/small-molecule|atom_site/i);
  });
});

describe('mmCIF files', () => {
  it('reads trypsin: chain, ligands, ion, waters', () => {
    const mol = trypsin();
    expect(mol.atoms.length).toBe(1761);
    const s = bioSummary(mol);
    expect(s.chains[0].residues).toHaveLength(223);
    expect(residueLabel(s.chains[0].residues[0].res)).toBe('Ile16');
    expect(s.ligands.map((g) => g.res.name).sort()).toEqual(['GBS', 'SO4', 'SO4']);
    expect(s.ions.map((g) => g.res.name)).toEqual(['CA']);
    expect(s.waters).toBe(117);
    expect(s.helix).toBeGreaterThan(10);
    expect(s.strand).toBeGreaterThan(40);
  });

  it('keeps the covalent bond from the file: the substrate on Ser195 OG', () => {
    const mol = trypsin();
    const og = mol.atoms.findIndex((a) => a.name === 'OG' && a.res?.seq === 195);
    const partners = mol.bonds.filter((b) => b.a === og || b.b === og).map((b) => mol.atoms[b.a === og ? b.b : b.a].res?.name);
    expect(partners).toContain('GBS');
  });

  it('finds the secondary structure itself when the file has none', () => {
    const mol = trypsin();
    const fromFile = residueGroups(mol).filter((g) => g.res.ss === 'E').length;
    const computed = [...computeSecondaryStructure(mol).values()].filter((v) => v === 'E').length;
    // the DSSP-style search should land within a few residues of the file's own sheet records
    expect(Math.abs(computed - fromFile)).toBeLessThan(20);
  });

  it('gives aromatic rings and carbonyls their bond orders', () => {
    const mol = bromodomain();
    const phe = residueGroups(mol).find((g) => g.res.name === 'PHE')!;
    const ring = new Set(phe.atoms.filter((i) => ['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ'].includes(mol.atoms[i].name ?? '')));
    const aromatic = mol.bonds.filter((b) => ring.has(b.a) && ring.has(b.b) && b.order === 1.5);
    expect(aromatic).toHaveLength(6);
    const backboneDouble = mol.bonds.some((b) => b.order === 2 && [b.a, b.b].every((i) => ['C', 'O'].includes(mol.atoms[i].name ?? '')));
    expect(backboneDouble).toBe(true);
  });
});

describe('finding residues the way biochemists name them', () => {
  const found = (mol: ReturnType<typeof trypsin>, q: string) => findResidues(mol, q).map((g) => residueLabel(g.res, true));
  it('takes a name and a number in any usual form', () => {
    const mol = trypsin();
    for (const q of ['His 57', 'his57', 'HIS57', 'histidine 57', 'H57', 'A:His57', 'His57 (A)']) expect(found(mol, q)).toEqual(['His57 (A)']);
    expect(found(mol, 'Ser195')).toEqual(['Ser195 (A)']);
    expect(found(mol, 'Asp102')).toEqual(['Asp102 (A)']);
  });
  it('takes an insertion code, a bare number and a name on its own', () => {
    const mol = trypsin();
    expect(found(mol, '184A')).toEqual(['Tyr184A (A)']);
    expect(found(mol, '57')).toEqual(['His57 (A)']);
    expect(found(mol, 'Trp').length).toBeGreaterThan(2);
    expect(found(mol, 'Trp').every((l) => l.startsWith('Trp'))).toBe(true);
  });
  it('takes a whole chain, and finds nothing for nonsense', () => {
    const mol = trypsin();
    // the whole chain: its amino acids and everything else the file puts in chain A (ligands, the ion, waters)
    expect(found(mol, 'chain A').length).toBe(residueGroups(mol).filter((g) => g.res.chain === 'A').length);
    expect(found(mol, 'zzz 999')).toEqual([]);
  });
});

describe('setting up a calculation on the pocket', () => {
  it('estimates the charge at pH 7 from the charged groups', () => {
    const mol = trypsin();
    expect(estimateCharge(mol)).toBe(8); // trypsin is a basic protein
    const site = pocketAtoms(mol, residueGroups(mol).find((g) => g.res.name === 'GBS')!.atoms, 6);
    expect(estimateCharge(mol, site)).toBeLessThanOrEqual(0); // Asp189 at the bottom of the S1 pocket
  });

  it('cuts a cluster model with hydrogen caps on the cut bonds', () => {
    const mol = protonate(trypsin()).mol;
    const site = pocketAtoms(mol, residueGroups(mol).find((g) => g.res.name === 'GBS')!.atoms, 5);
    const r = cutCluster(mol, site, { freezeCut: true });
    expect(r.mol.atoms.length).toBe(site.length + r.caps);
    expect(r.caps).toBeGreaterThan(0);
    expect(r.mol.atoms.filter((a) => a.frozen).length).toBe(r.frozen);
    // every cap is a hydrogen at a sensible bond length from the atom it caps
    const caps = r.mol.atoms.flatMap((a, i) => (a.name?.startsWith('HL') ? [i] : []));
    expect(caps.length).toBe(r.caps);
    for (const i of caps) {
      const b = r.mol.bonds.find((x) => x.a === i || x.b === i)!;
      const j = b.a === i ? b.b : b.a;
      const d = Math.hypot(...([0, 1, 2].map((k) => r.mol.atoms[i].position[k] - r.mol.atoms[j].position[k]) as [number, number, number]));
      expect(d).toBeGreaterThan(0.9);
      expect(d).toBeLessThan(1.5);
    }
    // a capped residue has no free terminus, so it must not be counted as a charged chain end
    expect(r.charged.some((g) => /terminus/.test(g.label))).toBe(false);
  });

  it('puts the pocket in the high ONIOM layer and freezes what is far away', () => {
    const mol = trypsin();
    const ligand = residueGroups(mol).find((g) => g.res.name === 'GBS')!.atoms;
    const r = oniomLayers(mol, pocketAtoms(mol, ligand, 5), { freezeBeyond: 10, center: ligand });
    expect(r.high).toBeGreaterThan(50);
    expect(r.low).toBe(mol.atoms.length - r.high);
    expect(r.frozen).toBeGreaterThan(r.high);
    expect(r.links).toBeGreaterThan(0);
    expect(r.mol.job.modelCharge).toBe(r.modelCharge);
    // the layers and the link atoms survive a .gjf round trip
    const text = writeGaussianInput(r.mol);
    expect(text).toMatch(/ L H \d+$/m); // a low-layer atom bonded to the high layer carries its link atom
    expect(text).toMatch(/PDBName=CA,ResName=/);
    const again = parseGaussianInput(text);
    expect(again.job.charge).toBe(r.charge);
    expect(again.job.modelCharge).toBe(r.modelCharge);
    expect(again.atoms.filter((a) => a.layer === 'H').length).toBe(r.high);
    expect(again.atoms.filter((a) => a.frozen).length).toBe(r.frozen);
    expect(again.atoms[0].res?.name).toBe(mol.atoms[0].res?.name);
  });

  it('freezes whole residues at the edge, or cuts at the radius when asked', () => {
    const mol = trypsin();
    const ligand = residueGroups(mol).find((g) => g.res.name === 'GBS')!.atoms;
    const high = pocketAtoms(mol, ligand, 5);
    const whole = oniomLayers(mol, high, { freezeBeyond: 10, center: ligand });
    const cut = oniomLayers(mol, high, { freezeBeyond: 10, center: ligand, whole: 'atom' });
    // cutting at the radius leaves fewer atoms free to move: a residue reaching in no longer comes whole
    expect(cut.frozen).toBeGreaterThan(whole.frozen);
    expect(cut.high).toBe(whole.high);
  });

  it('adds hydrogens at pH 7: Asp and Glu charged, Lys protonated, His neutral', () => {
    const mol = trypsin();
    const h = protonate(mol).mol;
    expect(h.atoms.length).toBeGreaterThan(mol.atoms.length * 1.7);
    const hydrogensOn = (seq: number, name: string) => {
      const i = h.atoms.findIndex((a) => a.res?.seq === seq && a.name === name);
      return h.bonds.filter((b) => (b.a === i || b.b === i) && h.atoms[b.a === i ? b.b : b.a].element === 'H').length;
    };
    const asp = residueGroups(h).find((g) => g.res.name === 'ASP')!.res.seq;
    expect(hydrogensOn(asp, 'OD1')).toBe(0); // carboxylate, not acid
    expect(hydrogensOn(asp, 'OD2')).toBe(0);
    const lys = residueGroups(h).find((g) => g.res.name === 'LYS')!.res.seq;
    expect(hydrogensOn(lys, 'NZ')).toBe(3); // NH3+
    expect(hydrogensOn(57, 'ND1')).toBe(0); // neutral His, the H sits on NE2
    expect(hydrogensOn(57, 'NE2')).toBe(1);
  });

  it('writes a connectivity block when the route asks for one (ONIOM with UFF)', () => {
    const mol = hivCapsid();
    const text = writeGaussianInput({ ...mol, job: { ...mol.job, route: '#p oniom(b3lyp/6-31g(d):uff) opt geom=connectivity' } });
    const lines = text.split('\n');
    const first = lines.findIndex((l) => /^ 1( |$)/.test(l));
    expect(first).toBeGreaterThan(0);
    expect(lines[first]).toMatch(/^ 1( \d+ \d\.\d)+$/);
  });
});
