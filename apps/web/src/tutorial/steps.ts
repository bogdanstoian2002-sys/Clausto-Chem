import { useAnnotations, useEditor, useVolumes } from '@clausto/viewport';
import type { Molecule } from '@clausto/core';
import { openCalcGuide } from '../calc/CalcGuide';
import { RESULT_SAMPLES, openResultSample } from '../samples';
import { choose, press, showSample, showSideTab, visible, waitFor } from './tourStore';

/**
 * The tutorial, step by step. Each step points at one thing on the screen (`target`, a CSS selector), explains it,
 * and may ask for one action (`task`, finished when `done()` is true) that **Do it for me** can also do (`doIt`).
 *
 * Keep it up to date: a new feature gets a step (or a line in a step) in the chapter where a newcomer meets it.
 * Text: paragraphs split by a blank line, "• " starts a list item, **bold**, `code`.
 */
export interface TourStep {
  id: string;
  chapter: string;
  title: string;
  text: string;
  /** What to point at; the card sits next to it. Without one the card is in the middle. */
  target?: string;
  /** Preferred side of the target for the card. */
  side?: 'right' | 'left' | 'top' | 'bottom';
  /** Get the app ready for this step (open a sample, show a panel…). */
  enter?: () => unknown;
  /** Leaving the step (Next, Back, ✕): undo what only this step needed, such as a dialog. */
  leave?: () => void;
  /** One thing to do, said in a few words. */
  task?: string;
  done?: () => boolean;
  doIt?: { label: string; run: () => unknown };
}

export interface TourChapter {
  id: string;
  title: string;
  /** One line for the chapter list. */
  about: string;
}

export const CHAPTERS: TourChapter[] = [
  { id: 'start', title: 'Welcome', about: 'How this tutorial works' },
  { id: 'build', title: 'Build a molecule', about: 'An empty sheet, the builder, a benzene ring, looking around' },
  { id: 'clean', title: 'Clean it up', about: 'The broom: a quick force-field tidy-up before the real optimization' },
  { id: 'calc', title: 'Set up a calculation', about: 'The Gaussian input, the calculation guide, methods and basis sets' },
  { id: 'opt', title: 'Read an optimization', about: 'Energies, steps, the energy graph, convergence, frequencies, free energy' },
  { id: 'ts', title: 'A transition state', about: 'One imaginary frequency, watching it, checking where it leads' },
  { id: 'profile', title: 'Reaction profile', about: 'The barrier ΔG‡, the energy diagram, rate and half-life' },
  { id: 'charges', title: 'Atomic charges', about: 'Natural and Mulliken charges, colouring the atoms' },
  { id: 'uv', title: 'UV-Vis spectrum', about: 'Excited states, what H→L means, the orbitals behind a band' },
  { id: 'orbitals', title: 'Orbitals and surfaces', about: 'The orbital list, densities, the isovalue' },
  { id: 'animate', title: 'Animate', about: 'An optimization from first to last step, vibrations, videos' },
  { id: 'more', title: 'Handy extras', about: 'Side by side, the panel, shortcuts, where to find this again' },
];

const ed = () => useEditor.getState();
/** The molecule when a step opened, to see that an action changed it. */
let before: Molecule | null = null;
const formulaIs = (mol: Molecule, counts: Record<string, number>) => {
  const n: Record<string, number> = {};
  for (const a of mol.atoms) n[a.element] = (n[a.element] ?? 0) + 1;
  return Object.keys(counts).every((k) => n[k] === counts[k]) && Object.keys(n).every((k) => k in counts);
};
const closeDialog = () => {
  const close = document.querySelector('[role=dialog] button[aria-label="Close"]') as HTMLElement | null;
  close?.click();
};

export const STEPS: TourStep[] = [
  // ---------- welcome ----------
  {
    id: 'welcome',
    chapter: 'start',
    title: 'Welcome to Clausto',
    text: 'This tutorial walks through a whole computational chemistry project: **build** a molecule, **tidy** it, **set up** a Gaussian calculation, **read** the results and **animate** them. No experience needed.\n\nWhat to press is lit up in orange. Press it yourself, or use **Do it for me**. **Next** and **Back** move between steps, and **Chapters** jumps to any part, so skip what you know.\n\nLeave at any time with ✕; **Tutorial** in the top bar (or File › Tutorial) brings you back where you were.',
  },
  // ---------- build ----------
  {
    id: 'new-tab',
    chapter: 'build',
    title: 'Start with an empty sheet',
    text: 'Every molecule lives in its own **tab**, like documents in a text editor, so you can keep several open and copy atoms between them.\n\nOpen a new, empty one with the **+** next to the tabs (or File › New molecule).',
    target: 'button[aria-label="New tab"]',
    side: 'bottom',
    task: 'Open a new empty tab',
    done: () => ed().mol.atoms.length === 0,
    doIt: { label: 'Open one for me', run: () => ed().newTab() },
  },
  {
    id: 'builder',
    chapter: 'build',
    title: 'Open the builder',
    text: 'The button with an element on the left is the **builder**, as in GaussView. It has the periodic table, with the shape each atom takes (tetrahedral sp³ carbon, flat sp² carbon, linear sp…), and ready-made **fragments**: rings, groups, ions, ligands and solvents.',
    target: 'button[aria-label="Element and fragment builder"]',
    side: 'right',
    task: 'Open the builder',
    done: () => !!visible('[aria-label="Builder: elements, geometries and fragments"]'),
    doIt: { label: 'Open it for me', run: () => window.dispatchEvent(new Event('clausto:builder')) },
  },
  {
    id: 'pick-benzene',
    chapter: 'build',
    title: 'Pick the benzene ring',
    text: 'Go to **Fragments**, then **Rings**, and click **Benzene**. Its card turns orange: it is now the **current fragment**, also shown at the top left of the view.',
    target: '[aria-label="Builder: elements, geometries and fragments"]',
    side: 'right',
    task: 'Choose Benzene',
    done: () => ed().addType === 'frag:Benzene',
    doIt: { label: 'Pick it for me', run: () => ed().setAddType('frag:Benzene') },
  },
  {
    id: 'place-benzene',
    chapter: 'build',
    title: 'Put it in the view',
    text: 'Click anywhere in the empty space of the 3D view. Clausto places a whole benzene ring: six carbons and six hydrogens joined by aromatic bonds.',
    target: '.stage-main',
    side: 'left',
    task: 'Click in the view to place benzene',
    done: () => ed().mol.atoms.length >= 12 && ed().mol.atoms.filter((a) => a.element === 'C').length >= 6,
    doIt: {
      label: 'Place it for me',
      run: () => {
        if (ed().addType !== 'frag:Benzene') ed().setAddType('frag:Benzene');
        ed().addAtomAt([0, 0, 0]);
        ed().requestFrame();
      },
    },
  },
  {
    id: 'look-around',
    chapter: 'build',
    title: 'Look at it from every side',
    text: '• **Left drag** turns the molecule, **right drag** slides it, the **wheel** zooms.\n• The bar at the bottom changes the look: ball & stick, space filling, tubes or wireframe (keys 1 to 4).\n• **Home** frames the molecule if you lose it.\n• Click an atom to select it; Shift+click adds more.',
    target: '[aria-label="Display style"]',
    side: 'top',
  },
  {
    id: 'substituent',
    chapter: 'build',
    title: 'Grow it (optional)',
    text: 'Fragments with a dashed open bond are **substituents**: they replace the hydrogen you click. In the builder, **Substituents › Methyl** and a click on one H makes toluene. Elements work the same way: pick O and click an H to get phenol.\n\nOr press Next and keep benzene: everything that follows works with either.',
    target: 'button[aria-label="Element and fragment builder"]',
    side: 'right',
    doIt: {
      label: 'Make toluene for me',
      run: () => {
        const h = ed().mol.atoms.findIndex((a) => a.element === 'H');
        if (h >= 0) ed().fragmentAt('Methyl', h);
      },
    },
  },
  {
    id: 'build-panel',
    chapter: 'build',
    title: 'The Build panel',
    text: 'On the right, **Build** shows what you made:\n• **Outliner**: molecules, groups and atoms. The eye hides one, and Ctrl+G groups the selected atoms.\n• **Selection**: click a bond, or Shift+click three or four atoms, to read and type a bond length, angle or dihedral, and pick which side moves.\n• **Gaussian job**: what Gaussian will compute. That is chapter 3.',
    target: '[data-tour="side-panel"]',
    side: 'left',
    enter: () => showSideTab('build'),
  },
  // ---------- clean ----------
  {
    id: 'broom',
    chapter: 'clean',
    title: 'The broom: a quick clean-up',
    text: 'Structures built by hand have uneven bonds and angles. The **broom** runs a fast **force field** (MMFF94s, or UFF for atoms it does not know) that pulls everything into a sensible shape in about a second.\n\nThis is not a quantum-chemical optimization. It gives Gaussian a good starting guess, so the real optimization (with DFT, next chapter) needs fewer steps and is less likely to wander off.',
    target: 'button[aria-label="Clean (broom)"]',
    side: 'right',
    enter: () => {
      before = ed().mol;
    },
    task: 'Press the broom',
    done: () => !ed().busy && !!before && ed().mol !== before && /clean|MMFF|UFF/i.test(ed().message),
    doIt: { label: 'Clean it for me', run: () => ed().runBroom() },
  },
  {
    id: 'hydrogens',
    chapter: 'clean',
    title: 'Hydrogens: +H and −H',
    text: '**+H** adds the hydrogens each atom is missing (after you turn a carbon into a nitrogen, say) and **−H** removes them. A quick way to sketch a bigger molecule: place the heavy atoms, press +H, then the broom.\n\nFrozen atoms (right-click an atom in the Outliner) stay where they are when the broom runs.',
    target: 'nav[aria-label="Tools"] button[aria-label="Add missing hydrogens"], nav[aria-label="Tools"] button[aria-label="Add hydrogens to the selected atoms"]',
    side: 'right',
  },
  // ---------- calculation ----------
  {
    id: 'job-panel',
    chapter: 'calc',
    title: 'The Gaussian input',
    text: 'Gaussian reads a text file, the **.gjf**. Its parts are here:\n• **Link 0** (lines starting with %): the checkpoint file, memory and processor cores.\n• **Route** (the line starting with #): what to compute and how, meaning the job type, the method and the basis set.\n• **Title**: any note for yourself.\n• **Charge** and **multiplicity**: 0 and 1 for a neutral molecule with all electrons paired. A radical has multiplicity 2.',
    target: '[data-tour="job-panel"]',
    side: 'left',
    enter: () => {
      showSideTab('build');
      setTimeout(() => visible('[data-tour="job-panel"]')?.scrollIntoView({ block: 'nearest' }), 150);
    },
  },
  {
    id: 'calc-guide',
    chapter: 'calc',
    title: 'The calculation guide',
    text: 'Not sure what to put in the route? The guide picks it with you: it explains each kind of job, writes the line for you, and estimates how long it will take for this molecule.',
    target: '#open-calc-guide',
    side: 'left',
    enter: () => showSideTab('build'),
    task: 'Open the calculation guide',
    done: () => !!visible('#calc-guide-desc'),
    doIt: { label: 'Open it for me', run: () => openCalcGuide() },
  },
  {
    id: 'calc-kinds',
    chapter: 'calc',
    title: 'What each calculation does',
    text: '• **Optimize + frequencies**: the usual first job. It finds the most stable shape, then checks it is a real minimum and gives the IR spectrum and the free energy.\n• **Single point**: the energy of the shape as it is, for example with a better method on an optimized geometry.\n• **Transition state**: the top of the barrier between reactant and product.\n• **Reaction path (IRC)**: walks down from a transition state to both sides.\n• **Scan**: steps a bond or angle and records the energy.\n• **UV-Vis**: excited states, the absorption spectrum.\n• **NMR**: chemical shifts.',
    target: '[role=radiogroup][aria-label="Calculation"]',
    side: 'right',
    enter: () => {
      if (!visible('#calc-guide-desc')) openCalcGuide();
    },
  },
  {
    id: 'calc-level',
    chapter: 'calc',
    title: 'Method and basis set',
    text: 'The **method** (B3LYP, M06-2X, ωB97X-D…) decides how the electrons interact. The **basis set** (6-31G(d), def2-TZVP…) decides how finely their orbitals are drawn. Bigger is more accurate and much slower; the bars compare the times.\n\nFor organic molecules **B3LYP-D3(BJ)/6-31G(d)** is a safe start (D3 adds dispersion: stacking and weak contacts). For UV-Vis take a range-separated one such as **CAM-B3LYP**; for metals, **def2** basis sets.',
    target: '[role=radiogroup][aria-label="Method and basis set"]',
    side: 'left',
    enter: () => {
      if (!visible('#calc-guide-desc')) openCalcGuide();
      setTimeout(() => visible('[role=radiogroup][aria-label="Method and basis set"]')?.scrollIntoView({ block: 'nearest' }), 150);
    },
  },
  {
    id: 'calc-use',
    chapter: 'calc',
    title: 'Put it in the input',
    text: 'At the bottom is the **route line** Gaussian will read, and a rough time for this molecule on the cores you give it. **Use for this molecule** writes it into the job.\n\nBenzene with optimize + frequencies at B3LYP/6-31G(d) takes about a minute.',
    target: '[data-tour="calc-use"]',
    side: 'top',
    enter: () => {
      if (!visible('#calc-guide-desc')) openCalcGuide();
    },
    task: 'Press Use for this molecule',
    done: () => !visible('#calc-guide-desc'),
    doIt: { label: 'Use it for me', run: () => press('[data-tour="calc-use"]') },
  },
  {
    id: 'save-run',
    chapter: 'calc',
    title: 'Save it and run Gaussian',
    text: 'Save the input with **Ctrl+S** (File › Save Gaussian input). Run it with Gaussian, for example `g16 benzene.gjf` on a cluster: you get **benzene.log** with the results, which Clausto opens.\n\nKeep `%chk=benzene.chk` in Link 0. After the run, `formchk benzene.chk` makes **benzene.fchk**, which Clausto opens to draw the orbitals and the electron density.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    enter: () => {
      if (visible('#calc-guide-desc')) closeDialog();
    },
  },
  // ---------- optimization ----------
  {
    id: 'open-results',
    chapter: 'opt',
    title: 'Open a finished calculation',
    text: 'Open your own **.log** with File › Open, or drag it onto the window. Several .log files at once become a folder view that compares them.\n\nTo learn, use the **Samples** in the File menu: real Gaussian outputs. Open **N-Methylaniline: optimization + frequencies**.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    task: 'Open the N-methylaniline sample',
    done: () => ed().fileName === 'n-methylaniline-opt-freq.log',
    doIt: { label: 'Open it for me', run: () => showSample('n-methylaniline-opt-freq.log') },
  },
  {
    id: 'results-energies',
    chapter: 'opt',
    title: 'The energies',
    text: '**Normal termination** means Gaussian finished without errors (with an error, the reason is in red underneath). Below it is the route it ran.\n• **SCF energy**: the electronic energy in Hartree (1 Hartree = 627.5 kcal/mol). Only differences between energies mean something.\n• **E + ZPE**: plus the zero-point energy of the vibrations.\n• **Enthalpy H** and **Gibbs G**: with heat and entropy at 298 K. Compare stabilities and barriers with **G**.\n• **HOMO / LUMO**: the highest filled and lowest empty orbitals. A small gap often means a coloured, reactive molecule.',
    target: '.results dl.kv',
    side: 'left',
    enter: async () => {
      await showSample('n-methylaniline-opt-freq.log');
      showSideTab('results');
    },
  },
  {
    id: 'results-steps',
    chapter: 'opt',
    title: 'Walk through the steps',
    text: 'An optimization walks downhill: Gaussian moves the atoms a little at each step until the forces on them vanish. Clausto opens on the **last, optimized** step.\n\nPress **←** to go back through the steps and **→** to go forward (Shift jumps 10), or type a step number here.',
    target: '#step-counter',
    side: 'bottom',
    enter: () => showSample('n-methylaniline-opt-freq.log'),
    task: 'Press ← a few times',
    done: () => !!ed().log && ed().frame < ed().log!.frames.length - 2,
    doIt: { label: 'Go back 3 steps', run: () => ed().setFrame(Math.max(0, ed().frame - 3)) },
  },
  {
    id: 'results-graph',
    chapter: 'opt',
    title: 'The energy graph',
    text: 'Each dot is the energy of a step relative to the last one, in kcal/mol. It should fall and level off; a graph that keeps jumping means a hard optimization.\n\nHover for the value, click a dot to show that step, **drag across** a part to zoom in (handy with 150 steps), and double-click to see it all again.',
    target: '.energy-chart',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('.energy-chart')?.scrollIntoView({ block: 'nearest' }), 150);
    },
  },
  {
    id: 'results-converged',
    chapter: 'opt',
    title: 'When is it converged?',
    text: 'Gaussian stops when four numbers are below their thresholds: the largest and the average **force** on the atoms, and the largest and the average **displacement** in the last step. Green means below the threshold. Hover one for its value.',
    target: '.results .crit',
    side: 'left',
  },
  {
    id: 'results-freq',
    chapter: 'opt',
    title: 'Frequencies: is it a real minimum?',
    text: 'The frequency job checks the optimized shape:\n• **No imaginary frequencies**: a true minimum, a stable structure.\n• **One imaginary frequency** (written like 450i): a transition state. More than one: something went wrong, push along it and optimize again.\n\nThe IR spectrum shows where the molecule absorbs. Click a row or a peak to **watch that vibration**.',
    target: '.results .modes',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('.results .modes')?.scrollIntoView({ block: 'nearest' }), 150);
    },
    task: 'Click a vibration',
    done: () => ed().mode !== null,
    doIt: { label: 'Play one for me', run: () => ed().setMode(Math.min(ed().log?.modes.length ? ed().log!.modes.length - 1 : 0, 30)) },
  },
  {
    id: 'results-thermo',
    chapter: 'opt',
    title: 'Free energy at your conditions',
    text: 'Gaussian prints G at 298 K and 1 atm. Here you can recompute it at another **temperature**, with a frequency **scale** factor, for a **1 M** solution, and as **quasi-harmonic G** (qh-G, as the GoodVibes program does), which stops very soft vibrations from distorting the entropy.\n\nUse qh-G when you compare flexible molecules or conformers.',
    target: '#thermo',
    side: 'left',
    enter: () => {
      ed().setMode(null);
      showSideTab('results');
      setTimeout(() => visible('#thermo')?.scrollIntoView({ block: 'nearest' }), 150);
    },
  },
  // ---------- transition state ----------
  {
    id: 'ts-open',
    chapter: 'ts',
    title: 'A transition state',
    text: 'A transition state is the highest point on the lowest path from reactant to product: the top of the barrier. Open the sample **Transition state: proline aminoxylation**, a real Gaussian 16 job of the step where a C–O bond forms.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    task: 'Open the transition state sample',
    done: () => ed().fileName === 'proline-aminoxylation-ts.log',
    doIt: { label: 'Open it for me', run: () => showSample('proline-aminoxylation-ts.log') },
  },
  {
    id: 'ts-imaginary',
    chapter: 'ts',
    title: 'One imaginary frequency',
    text: 'A true transition state has exactly **one imaginary frequency** (shown with an i, at the top of the list). Its vibration is the motion over the barrier.\n\nClick it and watch: the carbon and the oxygen swing towards each other and apart, the bond forming and breaking.',
    target: '.results .modes .mode-table',
    side: 'left',
    enter: async () => {
      await showSample('proline-aminoxylation-ts.log');
      showSideTab('results');
      setTimeout(() => visible('.results .modes')?.scrollIntoView({ block: 'nearest' }), 200);
    },
    task: 'Click the imaginary frequency',
    done: () => ed().mode !== null && (ed().log?.modes[ed().mode!]?.frequency ?? 0) < 0,
    doIt: { label: 'Play it for me', run: () => ed().setMode(Math.max(0, ed().log?.modes.findIndex((m) => m.frequency < 0) ?? 0)) },
  },
  {
    id: 'ts-check',
    chapter: 'ts',
    title: 'Where does it lead?',
    text: 'The green line confirms one imaginary frequency. To be sure this transition state joins the reactant and product you think, follow the vibration both ways:\n• **Both ways** pushes the structure a little each way and opens two optimization inputs, one for each side.\n• **IRC input** sets up the exact reaction path.\nOptimize them, and you meet the minima on either side.',
    target: '#mode-tools',
    side: 'left',
  },
  // ---------- reaction profile ----------
  {
    id: 'profile-open',
    chapter: 'profile',
    title: 'A reaction energy profile',
    text: 'Open the sample **Reaction profile: proline aminoxylation**: the enamine, nitrosobenzene and the transition state, all at the same level of theory, set up as reactants → transition state.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    enter: () => ed().setMode(null),
    task: 'Open the reaction profile sample',
    done: () => !!visible('#profile-chart'),
    doIt: { label: 'Open it for me', run: () => openProfileSample() },
  },
  {
    id: 'profile-chart',
    chapter: 'profile',
    title: 'The barrier',
    text: 'Each level is a state: the reactants at 0, the transition state ‡ above them. Its height is the **barrier ΔG‡**, here about 18.9 kcal/mol.\n\nAdd states with the outputs you have open, and switch between E, H, G and qh-G at the top. Only compare outputs computed with the same method, basis set and solvent.',
    target: '#profile-chart',
    side: 'right',
    enter: async () => {
      if (!visible('#profile-chart')) await openProfileSample();
    },
  },
  {
    id: 'profile-rate',
    chapter: 'profile',
    title: 'From a barrier to a rate',
    text: '**Eyring\'s equation** turns the highest barrier into a rate constant k and a half-life at this temperature.\n\nRule of thumb at room temperature: about 21 kcal/mol takes hours, and every 1.4 kcal/mol less makes it 10 times faster. For a catalytic cycle, tick the cycle box: the **energy span** finds the turnover-limiting states.',
    target: '#profile-kinetics',
    side: 'right',
    leave: () => {
      if (visible('#profile-chart')) closeDialog();
    },
  },
  // ---------- charges ----------
  {
    id: 'charges',
    chapter: 'charges',
    title: 'Atomic charges',
    text: 'Charges show where the electrons pile up. **Natural (NPA)** charges, from Gaussian\'s pop=nbo, are the most reliable; **Mulliken** charges are quick but change a lot with the basis set.\n\nTick **Colour atoms by charge**: red atoms are negative (electron rich), blue ones positive. In p-nitroaniline the nitro oxygens are strongly negative and the amino hydrogens positive.',
    target: '.charges',
    side: 'left',
    enter: async () => {
      await showSample('p-nitroaniline-charges.log');
      showSideTab('results');
      setTimeout(() => visible('.charges')?.scrollIntoView({ block: 'nearest' }), 200);
    },
    task: 'Tick Colour atoms by charge',
    done: () => !!useAnnotations.getState().current,
    doIt: { label: 'Colour them for me', run: () => press('.charges .ir-controls input[type=checkbox]') },
  },
  // ---------- UV-Vis ----------
  {
    id: 'uv-spectrum',
    chapter: 'uv',
    title: 'Excited states',
    text: 'A TD-DFT job gives **excited states**. Each line is one: the wavelength it absorbs (nm), its energy (eV) and its **oscillator strength f**, how strongly it absorbs (0 means it is invisible). The curve spreads the lines into bands, as a measured spectrum looks.\n\n**H→L 95%** means 95% of that band is one electron jumping from the HOMO (H, the highest filled orbital) to the LUMO (L, the lowest empty one). H−1 is the orbital below the HOMO, L+1 the one above the LUMO.',
    target: '.uvvis',
    side: 'left',
    enter: async () => {
      useAnnotations.getState().show(null);
      await showSample('p-nitroaniline-uv-vis.log');
      showSideTab('results');
      setTimeout(() => visible('.uvvis')?.scrollIntoView({ block: 'start' }), 200);
    },
  },
  {
    id: 'uv-pick',
    chapter: 'uv',
    title: 'Pick the strong band',
    text: 'Click the strong state at about **291 nm** (f ≈ 0.40), in the table or on the spectrum.',
    target: '.uvvis .mode-table',
    side: 'left',
    task: 'Click the state at 291 nm',
    done: () => !!visible('#uv-orbitals'),
    doIt: { label: 'Pick it for me', run: () => press('.uvvis .mode-table tbody tr:nth-child(2)') },
  },
  {
    id: 'uv-orbitals',
    chapter: 'uv',
    title: 'What gives the band',
    text: 'The orbitals are in the job\'s **.fchk** file. Press **Load this sample\'s orbitals** (for your own jobs, open the .fchk while the .log is shown).\n\nThen click **HOMO** and **LUMO** to draw them. The electron leaves the amino end and lands on the nitro group: a **charge-transfer** band. That is why p-nitroaniline absorbs so strongly and why its colour changes with the solvent.',
    target: '#uv-orbitals',
    side: 'left',
    task: 'Load the orbitals',
    done: () => !!visible('#uv-story'),
    doIt: { label: 'Load them for me', run: () => press('#uv-load-orbitals') },
  },
  // ---------- orbitals ----------
  {
    id: 'orbital-list',
    chapter: 'orbitals',
    title: 'The orbital window',
    text: 'Every orbital, by energy: the filled ones have ↑↓, the frontier ones are at the middle. Click one to draw it; blue and red are the two signs of the wavefunction. **Density** draws all the electrons instead, and can be coloured by the electrostatic potential (MEP).\n\nDrag the window by its title bar to move it out of the way.',
    target: '.volume-panel',
    side: 'left',
    enter: async () => {
      if (useVolumes.getState().waves[ed().activeTab]) return;
      await showSample('p-nitroaniline-uv-vis.log');
      showSideTab('results');
      if (!visible('#uv-orbitals')) press('.uvvis .mode-table tbody tr:nth-child(2)');
      setTimeout(() => press('#uv-load-orbitals'), 200);
    },
  },
  {
    id: 'isovalue',
    chapter: 'orbitals',
    title: 'The isovalue',
    text: 'A surface is drawn where the orbital (or density) has one value, the **isovalue**. Smaller values give bigger, rounder lobes.\n\nDrag the slider, type an exact value such as 0.02 or 1e-4 and press Enter, or press ↺ for the usual one (±0.02 for orbitals, 0.0004 for a density).',
    target: '.iso-controls',
    side: 'left',
  },
  // ---------- animate ----------
  {
    id: 'anim-opt',
    chapter: 'animate',
    title: 'Animate an optimization',
    text: 'The **Animate** tab turns results into movies. With an optimization open, choose **Optimisation steps**: the structure moves from the first step to the last.',
    target: '#anim-source',
    side: 'left',
    enter: async () => {
      await showSample('n-methylaniline-opt-freq.log');
      showSideTab('animate');
    },
    task: 'Choose Optimisation steps',
    done: () => (visible('#anim-source') as HTMLSelectElement | null)?.value === 'optimisation',
    doIt: { label: 'Choose it for me', run: () => choose('#anim-source', 'optimisation') },
  },
  {
    id: 'anim-steps',
    chapter: 'animate',
    title: 'Pick the steps, preview',
    text: 'Untick steps to leave them out, or **First + last** for a quick before and after. **Preview** plays it in the view.',
    target: '#anim-play',
    side: 'left',
    task: 'Press Preview',
    done: () => !!ed().playing,
    doIt: { label: 'Play it for me', run: () => press('#anim-play') },
  },
  {
    id: 'anim-export',
    chapter: 'animate',
    title: 'Save the movie',
    text: '• **.mp4**: for PowerPoint, Keynote and Google Slides.\n• **.gif**: plays everywhere, even in old presentations.\n• **.glb**: a 3D model with the motion in it. PowerPoint lets you turn it while it plays.\nSize and frames per second are just above.',
    target: '#export-mp4',
    side: 'left',
  },
  {
    id: 'anim-vibration',
    chapter: 'animate',
    title: 'Animate a vibration',
    text: 'Choose **Vibration** and pick a mode in the table: the atoms swing as they do in that vibration. **Amplitude** sets how far. The same buttons save it as a movie, for example the imaginary frequency of a transition state for a talk.',
    target: '#anim-source',
    side: 'left',
    enter: () => {
      if (ed().playing) press('#anim-play');
    },
    task: 'Choose Vibration',
    done: () => (visible('#anim-source') as HTMLSelectElement | null)?.value === 'vibration',
    doIt: { label: 'Choose it for me', run: () => choose('#anim-source', 'vibration') },
  },
  {
    id: 'anim-keyframes',
    chapter: 'animate',
    title: 'Your own animation',
    text: '**My keyframes** records poses: press **I** to add a keyframe, move or rotate atoms or molecules (G, R), press I again. Clausto moves smoothly between them, for example a reactant approaching another.\n\n**Orbital show** (once an orbital is drawn) turns the molecule and grows the orbital out of it.',
    target: '#anim-source',
    side: 'left',
    enter: () => ed().setMode(null),
  },
  // ---------- extras ----------
  {
    id: 'side-by-side',
    chapter: 'more',
    title: 'Two structures side by side',
    text: 'Right-click the view (without dragging) and choose **Show side by side with…** to put another open tab next to this one, for example a reactant beside its transition state. ⇄ swaps them.',
    target: '.stage',
    side: 'left',
  },
  {
    id: 'panel',
    chapter: 'more',
    title: 'Make room',
    text: 'Drag the left edge of this panel to make it wider (bigger graphs and tables), or hide it with this button; the **Panel** tab on the right edge of the view brings it back.',
    target: '#hide-panel',
    side: 'left',
  },
  {
    id: 'finish',
    chapter: 'more',
    title: 'That\'s the tour',
    text: 'You built a molecule, set up a calculation and read optimizations, transition states, profiles, charges, spectra and orbitals.\n\n• **Tutorial** in the top bar (or File › Tutorial) opens this again; **Chapters** jumps to any part.\n• **?** lists every keyboard shortcut.\n• **Ctrl+F** searches every command, fragment and atom.',
    target: '[data-tour="tutorial-button"]',
    side: 'bottom',
  },
];

/** The reaction profile sample opens three outputs and the profile dialog; resolves when the diagram is drawn. */
function openProfileSample() {
  const s = RESULT_SAMPLES.find((x) => x.file === 'proline-aminoxylation-profile');
  if (s) openResultSample(s);
  return waitFor(() => !!visible('#profile-chart'), 20000);
}
