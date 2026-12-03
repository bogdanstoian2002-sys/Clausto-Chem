import { parseXyz } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { SAMPLES } from '../samples';
import { CHAPTERS } from './steps';
import { showSample, showSideTab } from './tourStore';

/**
 * The tutorial as separate lessons, one feature each, so a newcomer can learn just the part they need. A lesson plays
 * a few of the steps in steps.ts and gets the app ready for them first (a sample opened, a panel shown), so it starts
 * from wherever the user is. Each lesson has a short clip in public/tutorials/<id>.mp4, recorded from the app itself
 * by apps/web/e2e/record-tutorials.mjs.
 *
 * Keep it up to date: a new feature gets a step in steps.ts, that step goes into a lesson here (a new one for a new
 * feature), and the recorder makes its clip.
 */
export interface Lesson {
  id: string;
  /** The section it is listed under (a chapter id of steps.ts). */
  chapter: string;
  title: string;
  /** One line on its card. */
  about: string;
  /** The steps, by id, in order. */
  steps: string[];
  /** Get the app ready before the first step: open a sample, show a panel. */
  setup?: () => unknown;
  /** The steps the clip shows (default: those with "Do it for me", else all of them). */
  clip?: string[];
}

const ed = () => useEditor.getState();

/** A small molecule of its own to work on: the sample in a tab of its own (opened once), unless one is shown already. */
export function showMolecule(name = 'Aspirin') {
  const st = ed();
  if (st.mol.atoms.length && !st.log && !st.mol.atoms.some((a) => a.res)) return;
  const file = `${name.toLowerCase()}.gjf`;
  const open = st.tabs.find((t) => t.fileName === file);
  if (open) return st.switchTab(open.id);
  const sm = SAMPLES.find((x) => x.name === name);
  if (sm) st.load(parseXyz(sm.xyz), file);
}

const results = (file: string, tab: 'results' | 'animate' | 'build' = 'results') => async () => {
  await showSample(file);
  showSideTab(tab);
};
const OPT = 'n-methylaniline-opt-freq.log';
const TRYPSIN = 'trypsin-1gbt.cif';

export const SECTIONS = CHAPTERS.filter((c) => c.id !== 'start');

export const LESSONS: Lesson[] = [
  // ---------- build ----------
  {
    id: 'build-benzene',
    chapter: 'build',
    title: 'Build a molecule',
    about: 'An empty tab, the builder, a benzene ring, turning it round, a methyl group on it',
    steps: ['new-tab', 'builder', 'pick-benzene', 'place-benzene', 'look-around', 'substituent'],
    clip: ['builder', 'pick-benzene', 'place-benzene', 'substituent'],
  },
  { id: 'build-panel', chapter: 'build', title: 'The Build panel', about: 'The outliner, the selection, the Gaussian job', steps: ['build-panel'], setup: () => showMolecule() },
  { id: 'smiles', chapter: 'build', title: 'Build from a SMILES', about: 'Type or paste a line like CC(=O)Oc1ccccc1C(=O)O and get the 3D structure', steps: ['smiles'] },
  { id: 'crystal', chapter: 'build', title: 'Open a crystal structure', about: 'A .cif from an X-ray structure: symmetry applied, molecules made whole', steps: ['crystal'] },
  // ---------- clean ----------
  { id: 'broom', chapter: 'clean', title: 'Clean it with the broom', about: 'A quick force-field tidy-up, and adding or removing hydrogens', steps: ['broom', 'hydrogens'], setup: () => showMolecule(), clip: ['broom'] },
  { id: 'conformers', chapter: 'clean', title: 'Find the conformers', about: 'The shapes a flexible molecule folds into, ranked by energy', steps: ['conformers'], setup: () => showMolecule() },
  // ---------- calculation ----------
  {
    id: 'calc-guide',
    chapter: 'calc',
    title: 'Write a Gaussian input',
    about: 'The job panel and the calculation guide: what to run, the method and the basis set',
    steps: ['job-panel', 'calc-guide', 'calc-kinds', 'calc-level', 'calc-use'],
    setup: () => showMolecule(),
    clip: ['job-panel', 'calc-guide', 'calc-level', 'calc-use'],
  },
  { id: 'precheck', chapter: 'calc', title: 'Check it, save it, run it', about: 'What Gaussian would refuse, caught before the queue; then save the .gjf', steps: ['precheck', 'save-run'], setup: () => showMolecule() },
  { id: 'orca', chapter: 'calc', title: 'Run it in ORCA instead', about: 'The same job as an ORCA input, atom numbers shifted for you', steps: ['orca'], setup: () => showMolecule() },
  { id: 'cluster', chapter: 'calc', title: 'Submit it to a cluster', about: 'The SLURM, PBS or SGE script, and one job on many structures', steps: ['jobscript', 'batch'], setup: () => showMolecule() },
  { id: 'zmatrix', chapter: 'calc', title: 'Z-matrix inputs', about: 'Reading the old way of writing a molecule, and writing one', steps: ['zmatrix', 'zmatrix-write'], setup: () => showMolecule(), clip: ['zmatrix-write'] },
  { id: 'counterpoise', chapter: 'calc', title: 'Interaction energy', about: 'How strong a hydrogen bond is, with the counterpoise correction', steps: ['counterpoise'], setup: () => showMolecule() },
  { id: 'trajectory', chapter: 'calc', title: 'Results from ORCA and XYZ files', about: 'A trajectory from ORCA, xtb or MD on the step slider', steps: ['trajectory'] },
  // ---------- optimization ----------
  {
    id: 'read-opt',
    chapter: 'opt',
    title: 'Read an optimization',
    about: 'The energies, walking through the steps, the energy graph, convergence',
    steps: ['open-results', 'results-energies', 'results-steps', 'results-graph', 'results-converged'],
    clip: ['open-results', 'results-steps', 'results-graph'],
  },
  { id: 'follow-path', chapter: 'opt', title: 'What changed along the way', about: 'The bonds that moved most, or broke and formed, step by step', steps: ['follow-path'], setup: results(OPT) },
  { id: 'frequencies', chapter: 'opt', title: 'Frequencies and free energy', about: 'Is it a real minimum? Play a vibration, then G at your temperature', steps: ['results-freq', 'results-thermo'], setup: results(OPT), clip: ['results-freq'] },
  { id: 'bands', chapter: 'opt', title: 'What each band is', about: 'The vibrations named for you: C=O stretch, CH₃ rock, ring breathing', steps: ['what-each-band-is'], setup: results(OPT) },
  { id: 'other-spectra', chapter: 'opt', title: 'Raman, VCD and ECD', about: 'The other spectra a frequency or TD-DFT job carries', steps: ['other-spectra'], setup: results(OPT) },
  // ---------- transition state ----------
  { id: 'ts', chapter: 'ts', title: 'A transition state', about: 'One imaginary frequency, watching it, checking where it leads', steps: ['ts-open', 'ts-imaginary', 'ts-check'], clip: ['ts-open', 'ts-imaginary'] },
  { id: 'ts-guess', chapter: 'ts', title: 'Guess a transition state', about: 'QST2 or QST3 from the two ends of a reaction, atoms paired for you', steps: ['ts-guess'] },
  // ---------- failed ----------
  { id: 'failed', chapter: 'failed', title: 'Why a job failed', about: 'Gaussian’s error in plain words, and the fixed input written for you', steps: ['failed-open', 'diagnosis', 'write-the-fix'] },
  // ---------- profile ----------
  { id: 'profile', chapter: 'profile', title: 'Reaction profile and rate', about: 'The barrier ΔG‡ on an energy diagram, then the rate and half-life', steps: ['profile-open', 'profile-chart', 'profile-rate'], clip: ['profile-open', 'profile-chart'] },
  { id: 'energy-surface', chapter: 'profile', title: 'Potential energy surface', about: 'A scan as a map or a landscape: the minima, the saddle points and the lowest path between them', steps: ['pes-open', 'pes-map'], clip: ['pes-map'] },
  // ---------- charges, UV-Vis, orbitals ----------
  { id: 'charges', chapter: 'charges', title: 'Atomic charges', about: 'Natural and Mulliken charges, coloured on the atoms', steps: ['charges'] },
  { id: 'uv', chapter: 'uv', title: 'UV-Vis spectrum', about: 'Excited states, the strong band, and the orbitals behind it', steps: ['uv-spectrum', 'uv-pick', 'uv-orbitals'] },
  { id: 'measured', chapter: 'uv', title: 'Compare with a measured spectrum', about: 'Lay your instrument’s .jdx or two columns over the calculation', steps: ['measured'], setup: results('p-nitroaniline-uv-vis.log') },
  { id: 'orbitals', chapter: 'orbitals', title: 'Orbitals and surfaces', about: 'The orbital window, HOMO and LUMO, the isovalue', steps: ['orbital-list', 'isovalue'] },
  { id: 'nci', chapter: 'orbitals', title: 'Weak contacts (NCI)', about: 'Hydrogen bonds, π stacks and clashes drawn as surfaces', steps: ['nci', 'weak-contacts'], setup: results('benzene.fchk') },
  // ---------- animate ----------
  { id: 'anim-opt', chapter: 'animate', title: 'Animate an optimization', about: 'From the first step to the last, as a movie for your slides', steps: ['anim-opt', 'anim-steps', 'anim-export'], clip: ['anim-opt', 'anim-steps'] },
  { id: 'anim-vibration', chapter: 'animate', title: 'Animate a vibration', about: 'Any normal mode as a looping movie', steps: ['anim-vibration'], setup: results(OPT, 'animate') },
  {
    id: 'anim-keyframes',
    chapter: 'animate',
    title: 'Your own animation',
    about: 'Keyframes: poses you record, played one into the next',
    steps: ['anim-keyframes'],
    setup: () => {
      showMolecule();
      showSideTab('animate');
    },
  },
  // ---------- proteins ----------
  { id: 'protein-open', chapter: 'protein', title: 'Open a protein', about: 'A file from the PDB as a cartoon, and the Protein panel', steps: ['protein-open', 'protein-cartoon', 'protein-panel'], clip: ['protein-open', 'protein-panel'] },
  { id: 'protein-focus', chapter: 'protein', title: 'Work on one chain', about: 'Select a chain, see it outlined, then work on it alone', steps: ['protein-focus'], setup: results(TRYPSIN, 'build') },
  { id: 'protein-search', chapter: 'protein', title: 'Find a residue', about: 'His 57, histidine 57, A:Ser195: search by name and number', steps: ['protein-search'], setup: results(TRYPSIN, 'build') },
  { id: 'protein-site', chapter: 'protein', title: 'The active site', about: 'Everything within a radius, and balls and sticks for the pocket only', steps: ['protein-site', 'protein-mixed'], setup: results(TRYPSIN, 'build') },
  { id: 'protein-hbonds', chapter: 'protein', title: 'Hydrogen bonds', about: 'The dashed lines that hold a ligand in place, listed with their lengths', steps: ['protein-hbonds'], setup: results(TRYPSIN, 'build') },
  { id: 'protein-broom', chapter: 'protein', title: 'Dock the ligand', about: 'The broom fits the ligand into the pocket while the protein holds still', steps: ['protein-broom'] },
  { id: 'protein-calc', chapter: 'protein', title: 'A calculation on the pocket', about: 'A cluster model with hydrogen caps, or ONIOM layers', steps: ['protein-calc'], setup: results(TRYPSIN, 'build') },
  // ---------- region ----------
  { id: 'region', chapter: 'region', title: 'A region of any structure', about: 'A radius around one molecule, and fitting one part into the rest', steps: ['region-panel', 'region-fit'] },
  // ---------- extras ----------
  { id: 'move-menu', chapter: 'more', title: 'Move a right-click menu', about: 'Drag it by its top bar so it never covers what you are looking at', steps: ['move-menu'], setup: () => showMolecule() },
  { id: 'side-by-side', chapter: 'more', title: 'Two structures side by side', about: 'A reactant beside its transition state, in one window', steps: ['side-by-side'] },
  { id: 'compare', chapter: 'more', title: 'Compare two structures', about: 'RMSD, what moved most, and one laid over the other', steps: ['compare'] },
  { id: 'panel', chapter: 'more', title: 'Make room', about: 'Widen, narrow or hide the side panel', steps: ['panel'] },
  { id: 'phone', chapter: 'more', title: 'On a phone', about: 'The phone layout, switched on by itself, and choosing it yourself', steps: ['phone-layout'] },
  { id: 'retrosynthesis', chapter: 'more', title: 'A synthesis route from Claude', about: 'Claude plans the route; Clausto draws the scheme and writes the files to check each step', steps: ['retro-route'] },
];

/** The lesson a step belongs to. */
export const lessonOfStep = (stepId: string) => LESSONS.find((l) => l.steps.includes(stepId));
