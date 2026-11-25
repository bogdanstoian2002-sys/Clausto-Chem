import type { Molecule } from '@clausto/core';
import { parseXyz, writeXyz } from './xyz';
import { parseGaussianInput, writeGaussianInput } from './gaussian-input';

export * from './xyz';
export * from './gaussian-input';

export const SUPPORTED_EXTENSIONS = ['.xyz', '.gjf', '.com'] as const;

/** Parse by file name extension. */
export function parseByName(name: string, text: string): Molecule {
  const ext = name.toLowerCase().slice(name.lastIndexOf('.'));
  if (ext === '.xyz') return parseXyz(text);
  if (ext === '.gjf' || ext === '.com') return parseGaussianInput(text);
  throw new Error(`Unsupported file type "${ext}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
}

export function writeByFormat(mol: Molecule, format: 'xyz' | 'gjf'): string {
  return format === 'xyz' ? writeXyz(mol) : writeGaussianInput(mol);
}
export * from './gaussian-log';
