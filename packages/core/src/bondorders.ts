import type { Bond, BondOrder, Molecule } from './molecule';

/** Typical neutral valences used to guess bond orders. Elements not listed (metals, dummies) are left alone. */
const VALENCE: Record<string, number> = { H: 1, B: 3, C: 4, N: 3, O: 2, F: 1, Si: 4, P: 3, S: 2, Cl: 1, Br: 1, I: 1, Se: 2 };

const weight = (o: BondOrder) => (o === 'dative' ? 0 : o === 1.5 ? 1 : o);

/**
 * Guess double and triple bonds from valence: atoms with free valence are paired along single bonds
 * (a Kekulé structure for aromatic rings). Bonds that are already double, triple or dative are kept.
 * Works for neutral organic molecules; charged or hypervalent centres may need manual fixing.
 */
export function assignBondOrders(mol: Molecule, opts: { keepAromatic?: boolean } = {}): Molecule {
  const n = mol.atoms.length;
  const deficit = new Array<number>(n).fill(0);
  const known = mol.atoms.map((a) => VALENCE[a.element] !== undefined);
  mol.atoms.forEach((a, i) => (deficit[i] = VALENCE[a.element] ?? 0));
  for (const b of mol.bonds) {
    deficit[b.a] -= weight(b.order);
    deficit[b.b] -= weight(b.order);
  }
  // N with 4 bonds / O with 3 bonds etc. are cations; never go negative
  for (let i = 0; i < n; i++) if (!known[i] || deficit[i] < 0) deficit[i] = 0;

  const bonds: Bond[] = mol.bonds.map((b) => ({ ...b, order: b.order === 1.5 ? 1 : b.order }));
  const candidates = () =>
    bonds.map((b, k) => ({ b, k })).filter(({ b }) => (b.order === 1 || b.order === 2) && deficit[b.a] > 0 && deficit[b.b] > 0);

  for (let round = 0; round < 2; round++) {
    const cand = candidates();
    if (!cand.length) break;
    const adj = new Map<number, { k: number; other: number }[]>();
    for (const { b, k } of cand) {
      (adj.get(b.a) ?? adj.set(b.a, []).get(b.a)!).push({ k, other: b.b });
      (adj.get(b.b) ?? adj.set(b.b, []).get(b.b)!).push({ k, other: b.a });
    }
    const mate = new Map<number, number>(); // atom -> bond index
    // greedy: atoms with the fewest options first
    const atoms = [...adj.keys()].sort((x, y) => adj.get(x)!.length - adj.get(y)!.length);
    for (const i of atoms) {
      if (mate.has(i)) continue;
      const opts = adj.get(i)!.filter((e) => !mate.has(e.other)).sort((p, q) => adj.get(p.other)!.length - adj.get(q.other)!.length);
      if (opts.length) {
        mate.set(i, opts[0].k);
        mate.set(opts[0].other, opts[0].k);
      }
    }
    // augmenting paths fix most greedy dead ends (exact for bipartite systems such as benzenoids)
    const augment = (start: number) => {
      const visited = new Set<number>([start]);
      const dfs = (u: number): boolean => {
        for (const { k, other: v } of adj.get(u)!) {
          if (visited.has(v)) continue;
          visited.add(v);
          const kv = mate.get(v);
          if (kv === undefined) {
            mate.set(u, k);
            mate.set(v, k);
            return true;
          }
          const w = bonds[kv].a === v ? bonds[kv].b : bonds[kv].a;
          if (visited.has(w)) continue;
          visited.add(w);
          mate.delete(w);
          if (dfs(w)) {
            mate.set(u, k);
            mate.set(v, k);
            return true;
          }
          mate.set(w, kv);
        }
        return false;
      };
      return dfs(start);
    };
    for (const i of atoms) if (!mate.has(i)) augment(i);
    const used = new Set(mate.values());
    if (!used.size) break;
    for (const k of used) {
      const b = bonds[k];
      b.order = (b.order === 1 ? 2 : 3) as BondOrder;
      deficit[b.a]--;
      deficit[b.b]--;
    }
  }
  // keep bonds the user marked aromatic as aromatic (unless a Kekulé structure is wanted, e.g. for a force field)
  if (opts.keepAromatic !== false)
    mol.bonds.forEach((b, k) => {
      if (b.order === 1.5) bonds[k].order = 1.5;
    });
  return { ...mol, bonds };
}
