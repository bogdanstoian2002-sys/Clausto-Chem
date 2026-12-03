import type { Molecule } from '@clausto/core';
import { parseXyz, writeXyz } from './xyz';
import { parseGaussianInput, writeGaussianInput } from './gaussian-input';
import { parseMolfile, writeMolfile, writeSdf } from './molfile';
import { parseCif, parsePdb, writePdb } from './pdb';
import { looksLikeCrystalCif, readCrystal } from './crystal';

export * from './xyz';
export * from './gaussian-input';
export * from './orca-input';
export * from './jobscript';
export * from './batch';
export * from './trajectory';
export * from './zmatrix';
export * from './crystal';
export * from './molfile';
export * from './paste';
export * from './pdb';

export const SUPPORTED_EXTENSIONS = ['.xyz', '.trj', '.allxyz', '.gjf', '.com', '.mol', '.sdf', '.pdb', '.ent', '.cif'] as const;

/** Parse by file name extension. */
export function parseByName(name: string, text: string): Molecule {
  const ext = name.toLowerCase().slice(name.lastIndexOf('.'));
  // .trj is a plain concatenation of XYZ frames, which several programs write for a path; ORCA's .allxyz the same
  // with a ">" line between the frames
  if (ext === '.xyz' || ext === '.trj' || ext === '.allxyz') return parseXyz(text);
  if (ext === '.gjf' || ext === '.com') return parseGaussianInput(text);
  if (ext === '.mol' || ext === '.sdf' || ext === '.mdl') return parseMolfile(text);
  if (ext === '.pdb' || ext === '.ent' || ext === '.pqr') return parsePdb(text);
  // two unrelated formats share the extension: the PDB's mmCIF holds coordinates, a crystal file holds a box,
  // its symmetry, and the few atoms the rest are generated from
  if (ext === '.cif' || ext === '.mmcif') return looksLikeCrystalCif(text) ? readCrystal(text).molecule : parseCif(text);
  throw new Error(`Unsupported file type "${ext}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
}

export type WriteFormat = 'xyz' | 'gjf' | 'mol' | 'sdf' | 'pdb';

export function writeByFormat(mol: Molecule, format: WriteFormat): string {
  if (format === 'mol') return writeMolfile(mol);
  if (format === 'sdf') return writeSdf(mol);
  if (format === 'pdb') return writePdb(mol);
  return format === 'xyz' ? writeXyz(mol) : writeGaussianInput(mol);
}
export * from './gaussian-log';
export * from './nbo';
export * from './cube';
export * from './fchk';
export * from './thermo';
export * from './diagnose';
export * from './spectrumfile';
