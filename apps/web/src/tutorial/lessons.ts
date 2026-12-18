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
  // ---------- 2D drawings (the second page) ----------
  { id: 'draw-start', chapter: 'draw-start', title: 'Start a 2D drawing', about: 'A drawing tab beside the 3D ones, and the tools down its side', steps: ['draw-new', 'draw-rail'], clip: ['draw-new', 'draw-rail'] },
  { id: 'draw-rings', chapter: 'draw-structures', title: 'Rings and bonds', about: 'A benzene ring, fused rings, bonds and chains in 30° steps, double bonds and wedges', steps: ['draw-ring', 'draw-bond'] },
  { id: 'draw-atoms', chapter: 'draw-structures', title: 'Atoms, placeholders and groups', about: 'The periodic table, R, X or D for a donor, and groups like OMe or Boc', steps: ['draw-atoms'] },
  { id: 'draw-templates', chapter: 'draw-structures', title: 'Ready-made structures', about: 'Rings, heterocycles, amino acids, sugars, reagents, or any SMILES', steps: ['draw-templates'] },
  { id: 'draw-broom', chapter: 'draw-structures', title: 'Tidy the page with the broom', about: 'Even bonds and angles, each reaction on one line, arrows fitted to their text', steps: ['draw-clean'] },
  { id: 'draw-valence', chapter: 'draw-structures', title: 'Bonds that cannot be', about: 'A red box round an atom with more bonds than it can make', steps: ['draw-valence'] },
  { id: 'draw-stereo', chapter: 'draw-structures', title: '(R), (S), (E) and (Z) labels', about: 'The CIP descriptors beside the centres, kept right as you draw', steps: ['draw-stereo'] },
  { id: 'draw-geometry', chapter: 'draw-geometry', title: 'Lengths, angles and cis/trans', about: 'Type a bond length, an angle or a dihedral', steps: ['draw-geometry'] },
  { id: 'draw-arrows', chapter: 'draw-scheme', title: 'Arrows and conditions', about: 'Reaction, equilibrium, retrosynthetic and curved arrows, with reagents over and conditions under', steps: ['draw-arrow'] },
  { id: 'draw-conditions', chapter: 'draw-scheme', title: 'Conditions with one click', about: 'Reagents, solvent, acidic or basic, temperature, time, yield, picked for the arrow', steps: ['draw-conditions'] },
  { id: 'draw-text', chapter: 'draw-scheme', title: 'Text, captions and numbers', about: 'Subscripts, a bold “Scheme 1.”, and compound numbers that follow their structure', steps: ['draw-text', 'draw-numbers'], clip: ['draw-text', 'draw-numbers'] },
  { id: 'draw-legend', chapter: 'draw-scheme', title: 'Say what D stands for', about: 'A placeholder on the structure and its legend under the scheme', steps: ['draw-legend'] },
  { id: 'draw-brackets', chapter: 'draw-scheme', title: 'Plus signs, brackets, lining up', about: 'Brackets with ‡ or a charge, plus signs, aligning and turning', steps: ['draw-brackets', 'draw-arrange'] },
  { id: 'draw-style', chapter: 'draw-look', title: 'The journal style', about: 'ACS 1996 by default; fonts, bond length, line widths, colours', steps: ['draw-style'] },
  { id: 'draw-export', chapter: 'draw-out', title: 'Export for the paper', about: 'SVG, PNG at 300 dpi, ChemDraw .cdxml, a picture for Word or PowerPoint', steps: ['draw-export'] },
  { id: 'draw-3d', chapter: 'draw-out', title: 'From 2D to 3D and back', about: 'Build a drawing in 3D, or draw a 3D molecule in 2D', steps: ['draw-3d'] },
  { id: 'draw-side-by-side', chapter: 'draw-out', title: '2D and 3D side by side', about: 'The drawing in 3D beside the paper, and a molecule in 2D beside its 3D view', steps: ['draw-3d-view', 'flat-2d'] },
  { id: 'draw-rxtable', chapter: 'draw-scheme', title: 'The reaction table of a step', about: 'Equivalents, mmol, masses, volumes and the yield, for the notebook', steps: ['draw-rxtable'] },
  { id: 'draw-cdxml', chapter: 'draw-out', title: 'Open a ChemDraw file', about: 'A .cdxml opens as a drawing: structures, arrows, text and all', steps: ['draw-cdxml'] },
  { id: 'draw-animate', chapter: 'draw-out', title: 'Animate a scheme', about: 'It builds itself up as it is read: video, GIF or one picture per step', steps: ['draw-animate'] },
  { id: 'draw-claude', chapter: 'draw-out', title: 'Ask Claude to draw it', about: 'Claude draws the scheme, reads it back, changes it and exports it', steps: ['draw-claude'] },
  { id: 'draw-route', chapter: 'draw-out', title: 'A Claude route as a drawing', about: 'Claude’s synthesis scheme opened as an editable drawing', steps: ['draw-route'] },
];

/** Which page of the Tutorials window a lesson is on: the 3D molecules or the 2D drawings. */
export const pageOf = (l: Lesson): '3d' | '2d' => (CHAPTERS.find((c) => c.id === l.chapter)?.page === '2d' ? '2d' : '3d');

/** Before a 3D lesson: if a drawing tab is shown, go to a molecule tab (one open already, or a new one). */
export function leaveDrawing() {
  const st = ed();
  if (st.drawing == null) return;
  const mol = st.tabs.find((t) => !t.drawing);
  if (mol) st.switchTab(mol.id);
  else st.newTab();
}

/** The lesson a step belongs to. */
export const lessonOfStep = (stepId: string) => LESSONS.find((l) => l.steps.includes(stepId));
