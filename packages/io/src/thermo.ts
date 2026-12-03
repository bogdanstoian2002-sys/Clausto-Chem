/**
 * Thermochemistry recomputed from a frequency job, as GoodVibes does it (Luchini, Alegre-Requena, Funes-Ardoiz, Paton,
 * F1000Research 2020, 9, 291; MIT): any temperature, a frequency scaling factor, a 1 M standard state, and
 * quasi-harmonic corrections for the low modes that the harmonic oscillator treats badly:
 * - entropy: Grimme's quasi-RRHO (Chem. Eur. J. 2012, 18, 9955), modes below ~100 cm⁻¹ blend into free rotors;
 * - enthalpy (optional): Head-Gordon's (J. Phys. Chem. C 2015, 119, 1840), low modes blend into ½RT.
 * The constants are GoodVibes' own, so the numbers agree with it to the printed microhartree.
 */
import type { GaussianLog } from './gaussian-log';

const R = 8.3144621; // J/(K·mol)
const H = 6.62606957e-34; // J·s
const KB = 1.3806488e-23; // J/K
const C = 2.99792458e10; // cm/s
const NA = 6.0221415e23;
const AMU = 1.66053886e-27; // kg
const J_TO_AU = 4.184 * 627.509541 * 1000; // J/mol per Hartree
const ATM_KPA = 101.325;
const BAV = 1e-44; // kg·m², Grimme's average moment of inertia for the free-rotor limit
/** θ = (h c / k) · (h / 8π² c I) in K for I in amu·Å², as GoodVibes computes it. */
const THETA_PER_INV_I = 1.4387768775 * 16.857629;

export interface ThermoInput {
  /** Electronic energy, Hartree (the one Gaussian's thermochemistry adds the corrections to). */
  energy: number;
  /** Real frequencies, cm⁻¹ (imaginary ones are left out, as for a transition state). */
  frequencies: number[];
  multiplicity: number;
  /** amu */
  mass: number;
  symmetryNumber: number;
  /** K: three for a non-linear molecule, one for a linear one, none for an atom. */
  rotationalTemperatures: number[];
  linear: boolean;
  /** The temperature the file's own thermochemistry was printed at. */
  fileTemperature?: number;
}

export interface ThermoOptions {
  /** K */
  temperature: number;
  /** Frequencies (and the zero-point energy) are multiplied by this. */
  scale: number;
  /** Standard state concentration, mol/L; omitted means an ideal gas at 1 atm (Gaussian's default). */
  concentration?: number;
  /** cm⁻¹ where the quasi-RRHO entropy is half harmonic, half free rotor (GoodVibes' -f, 100). */
  entropyCutoff: number;
  /** Also correct the enthalpy (GoodVibes' --qh). */
  qhEnthalpy: boolean;
  /** cm⁻¹ for the enthalpy correction (GoodVibes' --fh, 100). */
  enthalpyCutoff: number;
}

export const DEFAULT_THERMO: ThermoOptions = { temperature: 298.15, scale: 1, entropyCutoff: 100, qhEnthalpy: false, enthalpyCutoff: 100 };

export interface ThermoResult {
  /** All in Hartree. */
  energy: number;
  zpe: number;
  enthalpy: number;
  /** T·S, harmonic. */
  ts: number;
  /** T·S with the quasi-harmonic entropy. */
  qhTs: number;
  /** H − T·S, harmonic (what Gaussian prints, at its temperature). */
  gibbs: number;
  /** Quasi-harmonic enthalpy, when asked for; otherwise the harmonic one. */
  qhEnthalpy: number;
  /** H(qh) − T·S(qh): the number to use for floppy molecules. */
  qhGibbs: number;
  /** The concentration used, mol/L. */
  concentration: number;
  temperature: number;
}

/** Principal-moment product from the geometry (amu·Å²)³: the determinant of the inertia tensor. */
function inertiaDeterminant(coords: [number, number, number][], masses: number[]): number {
  const M = masses.reduce((a, b) => a + b, 0);
  const com = [0, 1, 2].map((k) => coords.reduce((s, c, i) => s + masses[i] * c[k], 0) / M);
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
  coords.forEach((c, i) => {
    const [x, y, z] = [c[0] - com[0], c[1] - com[1], c[2] - com[2]];
    const m = masses[i];
    xx += m * (y * y + z * z);
    yy += m * (x * x + z * z);
    zz += m * (x * x + y * y);
    xy -= m * x * y;
    xz -= m * x * z;
    yz -= m * y * z;
  });
  return xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz);
}

/** What the recomputation needs from a frequency job, or null when the file has no frequencies. */
export function thermoInput(log: GaussianLog): ThermoInput | null {
  const t = log.thermo;
  if (t.zeroPointCorrection === undefined || t.molecularMass === undefined) return null;
  // Gaussian's own E: E+ZPE minus the ZPE (the SCF energy for DFT, the MP2 one for an MP2 frequency job)
  const energy = t.electronicPlusZPE !== undefined ? t.electronicPlusZPE - t.zeroPointCorrection : log.frames.map((f) => f.energy).filter((e) => e !== undefined).at(-1);
  if (energy === undefined) return null;
  let rot = t.rotationalTemperatures ?? [];
  const linear = !!t.linear;
  // the printed rotational temperatures have 3-5 digits: recompute their product from the geometry, as GoodVibes does
  const atoms = log.frames.at(-1)?.atoms;
  if (!linear && rot.length === 3 && atoms && t.atomMasses?.length === atoms.length) {
    const det = inertiaDeterminant(atoms.map((a) => [a.position[0], a.position[1], a.position[2]]), t.atomMasses);
    if (det > 1e-9) {
      const product = THETA_PER_INV_I ** 3 / det;
      // keep three numbers whose product is right (only the product enters the entropy)
      const printed = rot[0] * rot[1] * rot[2];
      if (printed > 0) rot = rot.map((r) => r * Math.cbrt(product / printed));
    }
  }
  return {
    energy,
    frequencies: log.modes.map((m) => m.frequency).filter((f) => f > 0),
    multiplicity: log.multiplicity || 1,
    mass: t.molecularMass,
    symmetryNumber: t.symmetryNumber ?? 1,
    rotationalTemperatures: rot,
    linear,
    fileTemperature: t.temperature,
  };
}

/** The thermochemistry of one molecule under `options` (GoodVibes' equations). */
export function thermochemistry(input: ThermoInput, options: Partial<ThermoOptions> = {}): ThermoResult {
  const o = { ...DEFAULT_THERMO, ...options };
  const T = o.temperature;
  const RT = R * T;
  const conc = o.concentration ?? ATM_KPA / RT;
  const monatomic = input.frequencies.length === 0;

  const uTrans = 1.5 * RT;
  const lambda = Math.sqrt(2 * Math.PI * input.mass * AMU * KB * T) / H;
  const sTrans = R * (2.5 + Math.log(lambda ** 3 / (conc * 1000 * NA)));
  const sElec = R * Math.log(input.multiplicity);

  let uRot = 0;
  let sRot = 0;
  const rt = input.rotationalTemperatures;
  if (!monatomic && rt.length) {
    if (input.linear) {
      uRot = RT;
      sRot = R * (Math.log(T / rt[0] / input.symmetryNumber) + 1);
    } else if (rt.length >= 3) {
      uRot = 1.5 * RT;
      sRot = R * (Math.log(Math.sqrt((Math.PI * T ** 3) / (rt[0] * rt[1] * rt[2])) / input.symmetryNumber) + 1.5);
    }
  }

  let zpe = 0, uVib = 0, sVib = 0, qhSVib = 0, qhUVib = 0;
  for (const nu of input.frequencies) {
    const e = H * nu * C * o.scale; // J per molecule
    const x = e / (KB * T);
    const ex = Math.exp(x);
    zpe += 0.5 * x * RT;
    const u = x * RT * (0.5 + 1 / (ex - 1));
    uVib += u;
    const sHo = (R * x) / (ex - 1) - R * Math.log(1 - Math.exp(-x));
    sVib += sHo;
    // free-rotor entropy of a mode with this frequency, its moment capped by Bav
    const mu = H / (8 * Math.PI ** 2 * nu * C * o.scale);
    const muP = (mu * BAV) / (mu + BAV);
    const sFr = R * (0.5 + Math.log(Math.sqrt((8 * Math.PI ** 3 * muP * KB * T) / H ** 2)));
    const wS = 1 / (1 + (o.entropyCutoff / nu) ** 4);
    qhSVib += wS * sHo + (1 - wS) * sFr;
    const wH = 1 / (1 + (o.enthalpyCutoff / nu) ** 4);
    qhUVib += wH * (0.5 * NA * e + RT * x * Math.exp(-x) / (1 - Math.exp(-x))) + (1 - wH) * 0.5 * RT;
  }

  const enthalpy = input.energy + (uTrans + uRot + uVib + RT) / J_TO_AU;
  const qhEnthalpy = o.qhEnthalpy ? input.energy + (uTrans + uRot + qhUVib + RT) / J_TO_AU : enthalpy;
  const s = (sTrans + sRot + sVib + sElec) / J_TO_AU;
  const qhS = (sTrans + sRot + qhSVib + sElec) / J_TO_AU;
  return {
    energy: input.energy,
    zpe: zpe / J_TO_AU,
    enthalpy,
    ts: T * s,
    qhTs: T * qhS,
    gibbs: enthalpy - T * s,
    qhEnthalpy,
    qhGibbs: qhEnthalpy - T * qhS,
    concentration: conc,
    temperature: T,
  };
}

/** RT·ln(c°(1 M) / c°(1 atm)), Hartree: what moving one molecule from 1 atm gas to 1 M solution adds to G. */
export function standardStateCorrection(T = 298.15): number {
  return (R * T * Math.log(1 / (ATM_KPA / (R * T)))) / J_TO_AU;
}
