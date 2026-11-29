import type { Molecule } from '@clausto/core';
import { parseXyz, writeXyz } from './xyz';
import { parseGaussianInput, writeGaussianInput } from './gaussian-input';
import { parseMolfile, writeMolfile, writeSdf } from './molfile';

export * from './xyz';
export * from './gaussian-input';
export * from './molfile';
export * from './paste';

export const SUPPORTED_EXTENSIONS = ['.xyz', '.gjf', '.com', '.mol', '.sdf'] as const;

/** Parse by file name extension. */
export function parseByName(name: string, text: string): Molecule {
  const ext = name.toLowerCase().slice(name.lastIndexOf('.'));
  if (ext === '.xyz') return parseXyz(text);
  if (ext === '.gjf' || ext === '.com') return parseGaussianInput(text);
  if (ext === '.mol' || ext === '.sdf' || ext === '.mdl') return parseMolfile(text);
  throw new Error(`Unsupported file type "${ext}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
}

export type WriteFormat = 'xyz' | 'gjf' | 'mol' | 'sdf';

export function writeByFormat(mol: Molecule, format: WriteFormat): string {
  if (format === 'mol') return writeMolfile(mol);
  if (format === 'sdf') return writeSdf(mol);
  return format === 'xyz' ? writeXyz(mol) : writeGaussianInput(mol);
}
export * from './gaussian-log';
export * from './nbo';
export * from './cube';
export * from './fchk';
export * from './thermo';
