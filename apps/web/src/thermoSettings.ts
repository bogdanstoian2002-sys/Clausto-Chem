import { create } from 'zustand';
import { thermochemistry, type GaussianLog, type ThermoInput, type ThermoOptions, thermoInput } from '@clausto/io';

/** How free energies are recomputed (Results, folder populations and the reaction profile share these). */
export interface ThermoSettings {
  /** K */
  temperature: number;
  /** Frequency scaling factor. */
  scale: number;
  /** 1 M standard state (solution) instead of 1 atm (gas, what Gaussian prints). */
  molar: boolean;
  /** Head-Gordon's quasi-harmonic enthalpy too, not only Grimme's entropy. */
  qhEnthalpy: boolean;
}

const KEY = 'clausto.thermo';
export const THERMO_DEFAULTS: ThermoSettings = { temperature: 298.15, scale: 1, molar: false, qhEnthalpy: false };

function load(): ThermoSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const s = { ...THERMO_DEFAULTS, ...raw };
      if (s.temperature > 0 && s.scale > 0) return s;
    }
  } catch {
    /* private window or bad data */
  }
  return THERMO_DEFAULTS;
}

export const useThermo = create<ThermoSettings & { set: (p: Partial<ThermoSettings>) => void }>((set, get) => ({
  ...load(),
  set: (p) => {
    set(p);
    try {
      const { temperature, scale, molar, qhEnthalpy } = get();
      localStorage.setItem(KEY, JSON.stringify({ temperature, scale, molar, qhEnthalpy }));
    } catch {
      /* not saved, still works */
    }
  },
}));

export function thermoOptions(s: ThermoSettings): Partial<ThermoOptions> {
  return { temperature: s.temperature, scale: s.scale, concentration: s.molar ? 1 : undefined, qhEnthalpy: s.qhEnthalpy };
}

/** "298.15 K, 1 atm" or "350 K, 1 M, scale 0.98, qh-H". */
export function describeThermo(s: ThermoSettings): string {
  return [`${+s.temperature.toFixed(2)} K`, s.molar ? '1 M' : '1 atm', s.scale !== 1 ? `scale ${s.scale}` : '', s.qhEnthalpy ? 'qh-H' : ''].filter(Boolean).join(', ');
}

/** Quasi-harmonic G (Hartree) of a frequency job with the given settings, or undefined without frequencies. */
export function qhGibbs(input: ThermoInput | null | undefined, s: ThermoSettings): number | undefined {
  return input ? thermochemistry(input, thermoOptions(s)).qhGibbs : undefined;
}

export const qhGibbsOfLog = (log: GaussianLog, s: ThermoSettings) => qhGibbs(thermoInput(log), s);
