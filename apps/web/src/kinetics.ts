/**
 * Rates from a free-energy profile: Eyring's equation for a barrier, and Kozuch and Shaik's energy span model for the
 * turnover frequency of a catalytic cycle (Acc. Chem. Res. 2011, 44, 101).
 */

const KB = 1.380649e-23; // J/K
const H = 6.62607015e-34; // J s
const R_KCAL = 1.98720425864083e-3; // kcal/(mol K)

/** First-order rate constant (s⁻¹) for a free-energy barrier in kcal/mol at T (transmission coefficient 1). */
export function eyring(barrierKcal: number, T = 298.15): number {
  return ((KB * T) / H) * Math.exp(-barrierKcal / (R_KCAL * T));
}

/** "8 s", "3.2 min", "5 h", "12 days", "4×10³ years". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '∞';
  const units: [number, string][] = [[365.25 * 86400, 'years'], [86400, 'days'], [3600, 'h'], [60, 'min'], [1, 's']];
  if (seconds < 1) {
    if (seconds >= 1e-3) return `${+(seconds * 1e3).toPrecision(2)} ms`;
    if (seconds >= 1e-6) return `${+(seconds * 1e6).toPrecision(2)} µs`;
    return `${+(seconds * 1e9).toPrecision(2)} ns`;
  }
  for (const [size, name] of units) {
    if (seconds >= size) {
      const v = seconds / size;
      if (v >= 1e4) {
        const exp = Math.floor(Math.log10(v));
        return `${+(v / 10 ** exp).toFixed(1)}×10${String(exp).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d])} ${name}`;
      }
      return `${+v.toPrecision(2)} ${name}`;
    }
  }
  return `${seconds} s`;
}

/** "0.088 s⁻¹", "1.2×10⁻⁵ s⁻¹". */
export function formatRate(k: number): string {
  if (k >= 0.01 && k < 1e4) return `${+k.toPrecision(2)} s⁻¹`;
  const exp = Math.floor(Math.log10(k));
  const sup = String(exp).replace(/-/g, '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]);
  return `${+(k / 10 ** exp).toFixed(1)}×10${sup} s⁻¹`;
}

export interface Barrier {
  /** kcal/mol */
  barrier: number;
  /** Index of the low state before the transition state. */
  from: number;
  /** Index of the transition state. */
  ts: number;
}

/** The highest climb from any state up to a later transition state (energies in kcal/mol, in reaction order). */
export function highestBarrier(energies: number[], isTs: boolean[]): Barrier | null {
  let best: Barrier | null = null;
  let low = 0;
  for (let j = 1; j < energies.length; j++) {
    if (energies[j - 1] < energies[low]) low = j - 1;
    if (!isTs[j]) continue;
    const b = energies[j] - energies[low];
    if (!best || b > best.barrier) best = { barrier: b, from: low, ts: j };
  }
  return best;
}

export interface EnergySpan {
  /** δE, kcal/mol */
  span: number;
  /** TOF-determining intermediate and transition state (indices). */
  tdi: number;
  tdts: number;
  /** ΔG of the whole cycle (last state − first), kcal/mol. */
  reaction: number;
  /** Turnover frequency, s⁻¹. */
  tof: number;
}

/**
 * Energy span of a catalytic cycle whose last state is the first one again plus the product: δE = T − I when the
 * TDTS comes after the TDI, T − I + ΔGr when it comes before (the next turn of the cycle).
 */
export function energySpan(energies: number[], isTs: boolean[], T = 298.15): EnergySpan | null {
  const n = energies.length;
  if (n < 3) return null;
  const reaction = energies[n - 1] - energies[0];
  const inter = energies.map((_, i) => i).filter((i) => i < n - 1 && !isTs[i]);
  const tss = energies.map((_, i) => i).filter((i) => isTs[i]);
  if (!inter.length || !tss.length) return null;
  let best: Omit<EnergySpan, 'tof' | 'reaction'> | null = null;
  for (const t of tss) {
    for (const i of inter) {
      const span = energies[t] - energies[i] + (t > i ? 0 : reaction);
      if (!best || span > best.span) best = { span, tdi: i, tdts: t };
    }
  }
  if (!best) return null;
  // an endergonic cycle cannot turn over; the span is still the limit of the forward rate
  return { ...best, reaction, tof: eyring(best.span, T) };
}
