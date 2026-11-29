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
}

export interface Population {
  /** Fraction 0-1, or undefined when the output is alone in its group or has no energy. */
  fraction?: number;
  /** Which energy the group was weighed by: G when every member has it, else the electronic energy. */
  from?: 'G' | 'E';
  /** How many outputs share the group. */
  group: number;
}

/** Boltzmann populations among conformers: outputs grouped by formula and method (minima and transition states apart). */
export function conformerPopulations(items: PopulationInput[], T = ROOM_T): Population[] {
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (!it.ok || !it.formula || it.energy === undefined) return;
    const key = `${it.formula}|${it.method ?? ''}|${it.ts ? 'ts' : 'min'}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const out: Population[] = items.map(() => ({ group: 0 }));
  for (const members of groups.values()) {
    const useG = members.every((i) => items[i].gibbs !== undefined);
    const fr = boltzmann(members.map((i) => (useG ? items[i].gibbs : items[i].energy)), T);
    members.forEach((i, k) => {
      out[i] = members.length > 1 ? { fraction: fr[k], from: useG ? 'G' : 'E', group: members.length } : { group: 1 };
    });
  }
  return out;
}
