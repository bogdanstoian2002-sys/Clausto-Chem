import { useEditor } from '@clausto/viewport';
import { openText } from './install';
import { parseGaussianLog } from '@clausto/io';
import { openProfile, presetProfile } from './ProfileDialog';
import { openPes } from './pes/surface';

// Sample structures, pre-optimised with MMFF94s (OpenChemLib) and centred at the origin.
export const SAMPLES: { name: string; xyz: string }[] = [
  { name: "Water", xyz: "3\nWater\nO -0.0073 -0.2794 0.2831\nH 0.7622 0.1906 -0.0717\nH -0.7549 0.0888 -0.2114\n" },
  { name: "Ethanol", xyz: "9\nEthanol\nC -0.5014 0.2939 0.8441\nC 0.4158 -0.2572 -0.2265\nO -0.0938 0.1021 -1.5020\nH -0.1370 0.0345 1.8420\nH -0.5739 1.3838 0.7666\nH -1.5156 -0.1014 0.7244\nH 1.4228 0.1571 -0.1199\nH 0.4685 -1.3482 -0.1627\nH 0.5145 -0.2647 -2.1660\n" },
  { name: "Benzene", xyz: "12\nBenzene\nC 0.1439 0.5270 -1.2834\nC 0.2410 1.3631 -0.1712\nC 0.0971 0.8362 1.1122\nC -0.1439 -0.5270 1.2834\nC -0.2410 -1.3631 0.1712\nC -0.0971 -0.8362 -1.1122\nH 0.2560 0.9375 -2.2833\nH 0.4288 2.4252 -0.3046\nH 0.1728 1.4876 1.9787\nH -0.2560 -0.9375 2.2833\nH -0.4288 -2.4252 0.3046\nH -0.1728 -1.4876 -1.9787\n" },
  { name: "Aspirin", xyz: "21\nAspirin\nC -3.2327 -0.8784 0.8202\nC -1.7473 -0.9648 0.6347\nO -1.0001 -1.6362 1.3346\nO -1.3849 -0.1881 -0.4603\nC -0.0007 -0.1396 -0.6498\nC 0.5303 -0.9839 -1.6304\nC 1.8994 -0.9644 -1.8894\nC 2.7300 -0.0971 -1.1805\nC 2.1929 0.7594 -0.2138\nC 0.8159 0.7535 0.0589\nC 0.2342 1.6815 1.0642\nO -0.9439 1.8296 1.3324\nO 1.1736 2.4054 1.7031\nH -3.5302 0.1643 0.9570\nH -3.7394 -1.3138 -0.0445\nH -3.5185 -1.4390 1.7149\nH -0.1178 -1.6585 -2.1827\nH 2.3199 -1.6265 -2.6425\nH 3.7990 -0.0841 -1.3810\nH 2.8617 1.4314 0.3194\nH 0.6585 2.9493 2.3352\n" },
  { name: "Caffeine", xyz: "24\nCaffeine\nC -2.6397 1.9548 -0.5640\nN -1.2688 1.5658 -0.7766\nC -0.3746 2.1781 -1.6146\nN 0.8022 1.5844 -1.5874\nC 0.6455 0.5617 -0.7015\nC -0.6145 0.5230 -0.1862\nC -1.0393 -0.4477 0.7608\nO -2.1776 -0.4738 1.2192\nN -0.0276 -1.3506 1.1010\nC 1.2874 -1.3435 0.5900\nO 2.1134 -2.1864 0.9532\nN 1.6065 -0.3492 -0.3353\nC 2.9376 -0.2722 -0.9090\nC -0.3364 -2.3925 2.0608\nH -2.8707 2.8277 -1.1800\nH -3.2864 1.1214 -0.8493\nH -2.7710 2.2042 0.4919\nH -0.6280 3.0428 -2.2153\nH 3.3770 0.6997 -0.6628\nH 2.8647 -0.3768 -1.9961\nH 3.5931 -1.0586 -0.5259\nH 0.3416 -2.3001 2.9158\nH -0.1666 -3.3680 1.5931\nH -1.3678 -2.3443 2.4182\n" },
];

const PYSCF = 'Computed with PySCF for Clausto, in the layout of a Gaussian file (not a Gaussian run).';
const GOODVIBES = 'A real Gaussian output from the GoodVibes examples (MIT licence, © 2017 Robert Paton).';
const PDB = (id: string) => `From the Protein Data Bank, entry ${id} (wwPDB data are free to use, CC0).`;
const SYNTHETIC = 'Written for Clausto to show a failure being read (not a real run); the file says so inside.';

/**
 * Finished calculations to explore, fetched only when opened (docs/samples/README.md says where each comes from).
 * The orbitals and the p-nitroaniline logs were computed with PySCF and say so inside; the optimization and the
 * transition state are real Gaussian outputs from the GoodVibes examples (MIT). `credit` is shown when one opens.
 */
export interface ResultSample {
  name: string;
  file: string;
  group: 'orbitals' | 'results' | 'proteins';
  what: string;
  credit: string;
  load: () => Promise<string>;
  /** What to show once it has opened (the window the sample is there for). */
  then?: () => void;
  /** A sample made of several files: opens them all (instead of `load`). */
  open?: () => Promise<void>;
  /** Its checkpoint (.fchk), loaded on request: the orbitals behind its excited states. */
  orbitals?: { file: string; load: () => Promise<string> };
}

export const RESULT_SAMPLES: ResultSample[] = [
  { name: 'Formaldehyde orbitals', file: 'formaldehyde.fchk', group: 'orbitals', what: 'Oxygen lone pair (HOMO) and C=O π* (LUMO)', credit: PYSCF, load: () => import('./sample-files/formaldehyde.fchk?raw').then((m) => m.default) },
  { name: 'Ethylene orbitals', file: 'ethylene.fchk', group: 'orbitals', what: 'The simplest π and π* pair', credit: PYSCF, load: () => import('./sample-files/ethylene.fchk?raw').then((m) => m.default) },
  { name: 'Butadiene orbitals', file: 'butadiene.fchk', group: 'orbitals', what: 'Conjugated π orbitals spread over four carbons', credit: PYSCF, load: () => import('./sample-files/butadiene.fchk?raw').then((m) => m.default) },
  { name: 'Benzene orbitals', file: 'benzene.fchk', group: 'orbitals', what: 'Two π orbitals with the same energy (HOMO and HOMO−1)', credit: PYSCF, load: () => import('./sample-files/benzene.fchk?raw').then((m) => m.default) },
  { name: 'H + H₂ → H₂ + H: energy surface', file: 'h-h2-surface.xyz', group: 'results', what: 'A 2D scan of the two H–H distances: two valleys and the pass between them', credit: 'Computed with PySCF for Clausto (CCSD(T)/cc-pVTZ, 1,369 points), written as an .xyz scan with the energy on each comment line.', load: () => import('./sample-files/h-h2-surface.xyz?raw').then((m) => m.default), then: openPes },
  { name: 'N-Methylaniline: optimization + frequencies', file: 'n-methylaniline-opt-freq.log', group: 'results', what: 'Real Gaussian 09 run: energy of every step, IR spectrum, vibrations, free energy', credit: GOODVIBES, load: () => import('./sample-files/n-methylaniline-opt-freq.log?raw').then((m) => m.default) },
  { name: 'Transition state: proline aminoxylation', file: 'proline-aminoxylation-ts.log', group: 'results', what: 'Real Gaussian 16 run: one imaginary frequency to animate, 14 days of CPU time', credit: GOODVIBES, load: () => import('./sample-files/proline-aminoxylation-ts.log?raw').then((m) => m.default) },
  {
    name: 'Reaction profile: proline aminoxylation',
    file: 'proline-aminoxylation-profile',
    group: 'results',
    what: 'Enamine + nitrosobenzene → transition state: the barrier ΔG‡ in an energy diagram',
    credit: GOODVIBES,
    load: () => Promise.reject(new Error('opens several files')),
    open: openProfileSample,
  },
  {
    name: 'A job that failed: optimization out of steps',
    file: 'butanediol-opt-failed.log',
    group: 'results',
    what: 'Error termination at link 9999: what it means, and the fixed input written from the last geometry',
    credit: SYNTHETIC,
    load: () => import('./sample-files/butanediol-opt-failed.log?raw').then((m) => m.default),
  },
  { name: 'p-Nitroaniline: charges', file: 'p-nitroaniline-charges.log', group: 'results', what: 'Natural (NPA) and Mulliken charges, dipole', credit: PYSCF, load: () => import('./sample-files/p-nitroaniline-charges.log?raw').then((m) => m.default) },
  {
    name: 'p-Nitroaniline: UV-Vis',
    file: 'p-nitroaniline-uv-vis.log',
    group: 'results',
    what: 'Excited states and the push-pull absorption band; click a state to see its orbitals',
    credit: PYSCF,
    load: () => import('./sample-files/p-nitroaniline-uv-vis.log?raw').then((m) => m.default),
    orbitals: { file: 'p-nitroaniline-uv-vis.fchk', load: () => import('./sample-files/p-nitroaniline-uv-vis.fchk?raw').then((m) => m.default) },
  },
  {
    name: 'Trypsin caught mid-reaction (1GBT)',
    file: 'trypsin-1gbt.cif',
    group: 'proteins',
    what: 'The catalytic triad His57, Asp102, Ser195 with the substrate bound to Ser195; helices, sheets, a Ca²⁺ ion and 117 waters',
    credit: PDB('1GBT'),
    load: () => import('./sample-files/trypsin-1gbt.cif?raw').then((m) => m.default),
  },
  {
    name: 'Bromodomain with a fragment in its pocket (4CUP)',
    file: 'bromodomain-4cup.cif',
    group: 'proteins',
    what: 'A small molecule (ZYB) sitting in the pocket of the BAZ2B bromodomain, a bundle of α-helices',
    credit: PDB('4CUP'),
    load: () => import('./sample-files/bromodomain-4cup.cif?raw').then((m) => m.default),
  },
];

/** The bundled checkpoint of a sample output, by the output's file name. */
export const sampleOrbitals = (fileName: string) => RESULT_SAMPLES.find((r) => r.file === fileName)?.orbitals;

export const SAMPLE_GROUPS = [
  { group: 'orbitals', label: 'Orbitals to explore (.fchk)' },
  { group: 'results', label: 'Results to explore (.log)' },
  { group: 'proteins', label: 'Proteins from the PDB (.cif)' },
] as const;

/** Open one of the finished calculations in a new tab, as if the file had been opened. */
/**
 * Three real outputs of the same reaction at the same level (M06-2X-D3/def2-TZVPP, SMD chloroform): the proline
 * enamine of propanal, nitrosobenzene and the C–O bond forming transition state, opened with the energy profile
 * set up as reactants → TS.
 */
async function openProfileSample() {
  const [enamine, nitroso, ts] = await Promise.all([
    import('./sample-files/proline-enamine.log?raw').then((m) => m.default),
    import('./sample-files/nitrosobenzene.log?raw').then((m) => m.default),
    import('./sample-files/proline-aminoxylation-ts.log?raw').then((m) => m.default),
  ]);
  const files: [string, string][] = [['proline-enamine.log', enamine], ['nitrosobenzene.log', nitroso], ['proline-aminoxylation-ts.log', ts]];
  const ids: number[] = [];
  files.forEach(([name, text], k) => {
    useEditor.getState().loadLog(parseGaussianLog(text), name, k ? { replace: false } : undefined);
    ids.push(useEditor.getState().activeTab);
  });
  presetProfile(
    [
      { label: 'Enamine + PhNO', parts: [`tab:${ids[0]}`, `tab:${ids[1]}`] },
      { label: 'C–O bond TS', parts: [`tab:${ids[2]}`] },
    ],
    'G',
  );
  useEditor.getState().say(`Opened the enamine, nitrosobenzene and the transition state. ${GOODVIBES}`);
  openProfile();
}

export function openResultSample(x: ResultSample) {
  if (x.open) {
    x.open().catch((e: Error) => useEditor.getState().say(`Could not open the ${x.name} sample: ${e.message}`));
    return;
  }
  x.load().then(
    (text) => {
      if (!openText(x.file, text)) return;
      // keep the "Opened …" line and add where the sample comes from
      const st = useEditor.getState();
      st.say(/^Opened /.test(st.message) ? `${st.message}. ${x.credit}` : x.credit);
      x.then?.();
    },
    (e: Error) => useEditor.getState().say(`Could not open the ${x.name} sample: ${e.message}`),
  );
}
