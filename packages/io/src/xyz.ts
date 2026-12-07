import { type Atom, type Molecule, moleculeFromAtoms, normalizeSymbol, element } from '@clausto/core';

export interface XyzFrame {
  comment: string;
  atoms: Atom[];
}

/** Parse a (possibly multi-frame) XYZ file. */
export function parseXyzFrames(text: string): XyzFrame[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const frames: XyzFrame[] = [];
  let i = 0;
  while (i < lines.length) {
    const head = lines[i].trim();
    // ORCA's .allxyz (every step of a relaxed scan) puts a line holding only ">" between the frames
    if (head === '' || head === '>') {
      i++;
      continue;
    }
    const n = Number.parseInt(head, 10);
    if (!Number.isFinite(n) || String(n) !== head.split(/\s+/)[0]) {
      throw new Error(`XYZ line ${i + 1}: expected an atom count, got "${head}"`);
    }
    const comment = lines[i + 1] ?? '';
    const atoms: Atom[] = [];
    for (let k = 0; k < n; k++) {
      const ln = lines[i + 2 + k];
      if (ln === undefined) throw new Error(`XYZ: file ends before all ${n} atoms of a frame were read`);
      const parts = ln.trim().split(/\s+/);
      if (parts.length < 4) throw new Error(`XYZ line ${i + 3 + k}: expected "Element x y z"`);
      atoms.push({ element: symbolFromToken(parts[0]), position: [+parts[1], +parts[2], +parts[3]] });
      if (atoms[k].position.some((v) => !Number.isFinite(v))) {
        throw new Error(`XYZ line ${i + 3 + k}: bad coordinates`);
      }
    }
    frames.push({ comment, atoms });
    i += n + 2;
  }
  if (!frames.length) throw new Error('XYZ: no atoms found');
  return frames;
}

/** Parse an XYZ file into a molecule (first frame). */
export function parseXyz(text: string): Molecule {
  const [frame] = parseXyzFrames(text);
  return moleculeFromAtoms(frame.atoms, { title: frame.comment.trim() || 'Imported from XYZ' });
}

export function writeXyz(mol: Molecule, comment = mol.job.title): string {
  const lines = [String(mol.atoms.length), comment.replace(/\n/g, ' ')];
  for (const a of mol.atoms) lines.push(`${a.element.padEnd(3)} ${fmt(a.position[0])} ${fmt(a.position[1])} ${fmt(a.position[2])}`);
  return lines.join('\n') + '\n';
}

/** Accepts "C", "c", "C1", "6" (atomic number). */
export function symbolFromToken(token: string): string {
  if (/^\d+$/.test(token)) {
    const el = element(Number(token));
    if (!el) throw new Error(`Unknown atomic number ${token}`);
    return el.symbol;
  }
  const m = /^([A-Za-z]{1,2})/.exec(token);
  if (!m) throw new Error(`Cannot read an element from "${token}"`);
  let sym = normalizeSymbol(m[1]);
  if (m[1].length === 2 && !element(sym)) sym = normalizeSymbol(m[1][0]); // e.g. "C1" handled, "Ca"? kept; "Hx" -> "H"
  if (!element(sym)) throw new Error(`Unknown element "${token}"`);
  return sym;
}

export const fmt = (v: number) => v.toFixed(8).padStart(14);
