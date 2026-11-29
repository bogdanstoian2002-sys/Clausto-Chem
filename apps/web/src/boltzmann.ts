import { HARTREE_TO_KCAL } from '@clausto/io';
import { rmsd, type Vec3 } from '@clausto/core';

/** Boltzmann constant in Hartree per kelvin. */
export const KB_HARTREE = 3.166811563e-6;
export const ROOM_T = 298.15;

/** Fractions (0-1) of each state at temperature T from energies in Hartree; missing energies stay missing. */
export function boltzmann(energies: (number | undefined)[], T = ROOM_T): (number | undefined)[] {
  const present = energies.filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (!present.length || T <= 0) return energies.map(() => undefined);
  const min = Math.min(...present);
  const kT = KB_HARTREE * T;
  const w = energies.map((v) => (v === undefined || !Number.isFinite(v) ? undefined : Math.exp(-(v - min) / kT)));
  const sum = w.reduce<number>((s, x) => s + (x ?? 0), 0);
  return w.map((x) => (x === undefined ? undefined : x / sum));
}

export interface PopulationInput {
  /** Conformers share a formula; anything else is a different molecule. */
  formula: string;
  /** Only outputs at the same level of theory are compared. */
  method?: string;
  energy?: number;
  gibbs?: number;
  /** Transition states are weighed among themselves, not with minima. */
  ts?: boolean;
  /** Only finished jobs count. */
  ok: boolean;
  /** Final geometry, to spot the same conformer computed twice. */
  geometry?: { elements: string[]; positions: Vec3[] };
}

/** Same conformer twice: heavy-atom RMSD below this (Å, CREST's 0.125) and energies closer than this (kcal/mol). */
export const DUPLICATE_RMSD = 0.125;
export const DUPLICATE_KCAL = 0.1;

export interface Duplicate {
  /** Index of the lower-energy copy that is kept. */
  of: number;
  rmsd: number;
  /** kcal/mol above the kept copy. */
  dE: number;
}

const groupKey = (it: PopulationInput) => `${it.formula}|${it.method ?? ''}|${it.ts ? 'ts' : 'min'}`;
const usable = (it: PopulationInput) => it.ok && !!it.formula && it.energy !== undefined;

/** Outputs that are another output again (same formula, method, atom order and shape, same energy), else undefined. */
export function findDuplicates(items: PopulationInput[], maxRmsd = DUPLICATE_RMSD, maxKcal = DUPLICATE_KCAL): (Duplicate | undefined)[] {
  const out: (Duplicate | undefined)[] = items.map(() => undefined);
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (usable(it) && it.geometry?.positions.length) groups.set(groupKey(it), [...(groups.get(groupKey(it)) ?? []), i]);
  });
  for (const members of groups.values()) {
    const sorted = [...members].sort((x, y) => items[x].energy! - items[y].energy!);
    const kept: number[] = [];
    for (const i of sorted) {
      const gi = items[i].geometry!;
      const heavy = gi.elements.map((e, k) => (e === 'H' ? -1 : k)).filter((k) => k >= 0);
      const idx = heavy.length >= 2 ? heavy : gi.elements.map((_, k) => k);
      let found: Duplicate | undefined;
      for (const j of kept) {
        const gj = items[j].geometry!;
        const dE = (items[i].energy! - items[j].energy!) * HARTREE_TO_KCAL;
        if (dE > maxKcal || gj.elements.length !== gi.elements.length || gj.elements.some((e, k) => e !== gi.elements[k])) continue;
        const r = rmsd(idx.map((k) => gi.positions[k]), idx.map((k) => gj.positions[k]));
        if (r < maxRmsd) {
          found = { of: j, rmsd: r, dE };
          break;
        }
      }
      if (found) out[i] = found;
      else kept.push(i);
    }
  }
  return out;
}

export interface Population {
  /** Fraction 0-1, or undefined when the output is alone in its group or has no energy. */
  fraction?: number;
  /** Which energy the group was weighed by: G when every member has it, else the electronic energy. */
  from?: 'G' | 'E';
  /** How many outputs share the group. */
  group: number;
  /** The same conformer as another output, so left out of the populations. */
  duplicate?: Duplicate;
}

/** Boltzmann populations among conformers: outputs grouped by formula and method (minima and transition states apart), duplicates left out. */
export function conformerPopulations(items: PopulationInput[], T = ROOM_T): Population[] {
  const dup = findDuplicates(items);
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (!usable(it) || dup[i]) return;
    groups.set(groupKey(it), [...(groups.get(groupKey(it)) ?? []), i]);
  });
  const out: Population[] = items.map((_, i) => (dup[i] ? { group: 0, duplicate: dup[i] } : { group: 0 }));
  for (const members of groups.values()) {
    const useG = members.every((i) => items[i].gibbs !== undefined);
    const fr = boltzmann(members.map((i) => (useG ? items[i].gibbs : items[i].energy)), T);
    members.forEach((i, k) => {
      out[i] = members.length > 1 ? { fraction: fr[k], from: useG ? 'G' : 'E', group: members.length } : { group: 1 };
    });
  }
  return out;
}
