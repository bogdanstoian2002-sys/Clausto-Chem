import { chemistryModules, partsOf, useAnnotations, useDisplay, useEditor, useVolumes, useZone } from '@clausto/viewport';
import type { Molecule } from '@clausto/core';
import { openCalcGuide } from '../calc/CalcGuide';
import { openCompare } from '../CompareDialog';
import { openConformers } from '../ConformersDialog';
import { openTsGuess } from '../TsGuessDialog';
import { openOrca } from '../OrcaDialog';
import { openJobScript } from '../JobScriptDialog';
import { openBatch } from '../BatchDialog';
import { openCounterpoise } from '../CounterpoiseDialog';
import { openZMatrix } from '../ZMatrixDialog';
import { openSmiles } from '../SmilesDialog';
import { RESULT_SAMPLES, SAMPLES, openResultSample } from '../samples';
import { parseXyz } from '@clausto/io';
import { showRoute } from '../retro/engine';
import { EXAMPLE_ROUTE } from '../retro/example';
import { useRetro } from '../retro/retroStore';
import { openPes, usePes } from '../pes/surface';
import { choose, press, showSample, showSideTab, visible, waitFor } from './tourStore';
import { useDraw } from '../draw/store';
import { rad } from '../draw/model';
import { addNumber, addRing, growBond, ringPoints, syncLegend } from '../draw/ops';
import { addSmiles, edit, openDrawingFile, routeToDrawing, selectAll, showStereoLabels, tidyPage } from '../draw/actions';
import { emptyDrawing, isCurved } from '../draw/model';
import { Ed, insertDrawing } from '../draw/ops';
import { drawingFromSmiles } from '../draw/ocl';
import { tidyLayout } from '../draw/tidy';
import { newDrawingTab } from '../draw/store';
import { useSideViews } from '../draw/SideViews';
import { openAnimate, useAnimate } from '../draw/AnimateDialog';
import { drawSchemeTool } from '../draw/claude';
import { withPick } from '../draw/labels';
import { openReactionTable, useRxTable } from '../draw/ReactionTable';
import { valenceProblems } from '../draw/model';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A small ChemDraw-shaped file for the "open a .cdxml" lesson: two structures, an arrow with its text, a caption. */
const CDXML_EXAMPLE = `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd" >
<CDXML CreationProgram="ChemDraw 21.0" BondLength="30" LineWidth="1" BoldWidth="4" HashSpacing="2.7" BondSpacing="12" MarginWidth="2" LabelFont="3" LabelSize="10">
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1">
<fragment id="10">
<n id="11" p="60 160"/><n id="12" p="86 145"/><n id="13" p="112 160"/><n id="14" p="138 145"/>
<n id="15" p="112 190" Element="8" NumHydrogens="0"><t p="108 194"><s font="3" size="10" face="96">O</s></t></n>
<b id="16" B="11" E="12"/><b id="17" B="12" E="13"/><b id="18" B="13" E="14"/><b id="19" B="13" E="15" Order="2"/>
</fragment>
<fragment id="20">
<n id="21" p="300 160"/><n id="22" p="326 145"/><n id="23" p="352 160"/><n id="24" p="378 145"/>
<n id="25" p="352 190" Element="8" NumHydrogens="1"><t p="348 194"><s font="3" size="10" face="96">OH</s></t></n>
<b id="26" B="21" E="22"/><b id="27" B="22" E="23"/><b id="28" B="23" E="24"/><b id="29" B="23" E="25" Display="WedgeBegin"/>
</fragment>
<arrow id="30" Head3D="270 160 0" Tail3D="190 160 0" ArrowheadHead="Full" ArrowheadType="Solid"/>
<t id="31" p="230 150" Justification="Center"><s font="3" size="10" face="96">NaBH4</s></t>
<t id="32" p="230 178" Justification="Center"><s font="3" size="10" face="0">MeOH, 0 °C</s></t>
<t id="33" p="60 240"><s font="3" size="10" face="1">Scheme 1.</s><s font="3" size="10" face="0"> Reduction of a ketone.</s></t>
</page></CDXML>`;


/**
 * The tutorial, step by step. Each step points at one thing on the screen (`target`, a CSS selector), explains it,
 * and may ask for one action (`task`, finished when `done()` is true) that **Do it for me** can also do (`doIt`).
 *
 * Keep it up to date: a new feature gets a step (or a line in a step), and the step goes into a lesson in lessons.ts
 * (a lesson of its own for a feature of its own).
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
  /** Which page of the Tutorials window it is on: the 3D molecules (default) or the 2D drawings. */
  page?: '2d';
  title: string;
  /** One line about the section. */
  about: string;
}

export const CHAPTERS: TourChapter[] = [
  { id: 'build', title: 'Build a molecule', about: 'An empty sheet, the builder, a benzene ring, looking around' },
  { id: 'clean', title: 'Clean it up', about: 'The broom: a quick force-field tidy-up before the real optimization, and the conformers a flexible molecule folds into' },
  { id: 'calc', title: 'Set up a calculation', about: 'The Gaussian input, the calculation guide, methods and basis sets' },
  { id: 'opt', title: 'Read an optimization', about: 'Energies, steps, the energy graph, convergence, frequencies, free energy' },
  { id: 'ts', title: 'A transition state', about: 'One imaginary frequency, watching it, checking where it leads' },
  { id: 'failed', title: 'A job that failed', about: 'What Gaussian’s error message means, and the fixed input written from the last geometry' },
  { id: 'profile', title: 'Reaction profile', about: 'The barrier ΔG‡, the energy diagram, rate and half-life' },
  { id: 'charges', title: 'Atomic charges', about: 'Natural and Mulliken charges, colouring the atoms' },
  { id: 'uv', title: 'UV-Vis spectrum', about: 'Excited states, what H→L means, the orbitals behind a band' },
  { id: 'orbitals', title: 'Orbitals and surfaces', about: 'The orbital list, densities, the isovalue' },
  { id: 'animate', title: 'Animate', about: 'An optimization from first to last step, vibrations, videos' },
  { id: 'protein', title: 'Proteins from the PDB', about: 'Cartoon, waters, the active site, residue search, docking the ligand with the broom, pocket calculations' },
  { id: 'region', title: 'A region of any structure', about: 'The pocket tools on ordinary molecules: a radius, fitting one part into the rest, cluster models and ONIOM' },
  { id: 'more', title: 'Handy extras', about: 'Side by side, comparing two structures, the panel, shortcuts, where to find this again' },
  // ---------- the 2D drawing page ----------
  { id: 'draw-start', page: '2d', title: 'Start a drawing', about: 'A 2D tab next to the 3D ones, and the tools down its side' },
  { id: 'draw-structures', page: '2d', title: 'Draw structures', about: 'Rings, bonds, atoms, labels, ready-made structures and a clean-up' },
  { id: 'draw-geometry', page: '2d', title: 'Exact geometry', about: 'A bond length, an angle, cis or trans, typed in' },
  { id: 'draw-scheme', page: '2d', title: 'Build a scheme', about: 'Arrows with reagents and conditions, text, compound numbers, placeholders and their legend, brackets' },
  { id: 'draw-look', page: '2d', title: 'Make it look like the journal', about: 'The ACS style, fonts, line widths, colours' },
  { id: 'draw-out', page: '2d', title: 'Export, 3D and Claude', about: 'SVG, PNG and ChemDraw files, 2D to 3D and back, a Claude route as a drawing' },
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
  // ---------- build ----------
  {
    id: 'new-tab',
    chapter: 'build',
    title: 'Start with an empty sheet',
    text: 'Every molecule lives in its own **tab**, like documents in a text editor, so you can keep several open and copy atoms between them.\n\nOpen a new, empty one with the **+** next to the tabs and **New molecule (3D)** (or File › New molecule). The same **+** also offers **New drawing (2D)**, for structures and schemes on paper: that part has its own page of tutorials.',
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
    doIt: {
      label: 'Pick it for me',
      // the way a user would (Fragments, Rings, Benzene), so the builder closes and the view is free again
      run: async () => {
        const pop = visible('[aria-label="Builder: elements, geometries and fragments"]');
        if (!pop) return ed().setAddType('frag:Benzene');
        const tab = [...pop.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.includes('Fragments'));
        if (tab?.getAttribute('aria-selected') !== 'true') tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await pause(400);
        [...pop.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === 'Rings')?.click();
        await pause(400);
        const card = pop.querySelector<HTMLElement>('button[title^="Benzene:"]');
        if (card) card.click();
        else ed().setAddType('frag:Benzene');
      },
    },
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
    text: 'On the right, **Build** shows what you made:\n• **Outliner**: molecules, groups and atoms. The eye hides one, and Ctrl+G groups the selected atoms.\n• **Selection**: click a bond, or Shift+click three or four atoms, to read and type a bond length, angle or dihedral, and pick which side moves.\n• **Gaussian job**: what Gaussian will compute. The tutorial *Write a Gaussian input* is about it.',
    target: '[data-tour="side-panel"]',
    side: 'left',
    enter: () => showSideTab('build'),
  },
  {
    id: 'smiles',
    chapter: 'build',
    title: 'Or just type what it is',
    text: 'Drawing a molecule atom by atom is the slowest way to start, and most of the time the structure already exists as a line of text: in the paper, in the supplementary information, in the catalogue entry.\n\n**File \u203a Build from a SMILES\u2026** (or Ctrl+F) takes that line. `CC(=O)Oc1ccccc1C(=O)O` is aspirin. Clausto adds the hydrogens SMILES leaves out, finds a 3D shape for it and cleans that with MMFF94s, in a new tab. A charge written into the SMILES, as in `CC(=O)[O-]`, becomes the job charge.\n\nYou can also just **paste** a SMILES onto the view with Ctrl+V and it is built.\n\nSMILES is a graph: it says what is bonded to what and nothing about where anything is. What you get is a sensible place for an optimization to start, never a geometry to quote a number from.',
    target: '#smiles-body',
    side: 'left',
    enter: () => {
      if (!visible('#smiles-body')) openSmiles();
    },
    leave: () => {
      if (visible('#smiles-body')) closeDialog();
    },
    task: 'Build aspirin from its SMILES',
    done: () => !visible('#smiles-body') && formulaIs(ed().mol, { C: 9, H: 8, O: 4 }),
    doIt: {
      label: 'Build it for me',
      run: async () => {
        openSmiles('CC(=O)Oc1ccccc1C(=O)O');
        await waitFor(() => (visible('#smiles-input') as HTMLInputElement | null)?.value === 'CC(=O)Oc1ccccc1C(=O)O' && !!visible('#smiles-build:not([disabled])'), 3000);
        press('#smiles-build');
        await waitFor(() => !visible('#smiles-body'), 20000);
      },
    },
  },
  // ---------- clean ----------
  {
    id: 'broom',
    chapter: 'clean',
    title: 'The broom: a quick clean-up',
    text: 'Structures built by hand have uneven bonds and angles. The **broom** runs a fast **force field** (MMFF94s, or UFF for atoms it does not know) that pulls everything into a sensible shape in about a second.\n\nThis is not a quantum-chemical optimization. It gives Gaussian a good starting guess, so the real optimization (with DFT: the tutorial *Write a Gaussian input*) needs fewer steps and is less likely to wander off.',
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
    id: 'crystal',
    chapter: 'build',
    title: 'Open the crystal structure',
    text: 'The other way to get a molecule is to have had it measured. A `.cif` from a structure determination is how most compounds are actually known — and it is not a molecule. It is a box, a list of symmetry operations, and the few atoms the rest are generated from.\n\nOpen one and Clausto builds the molecule out of it. Two things have to happen first, and both are the usual case rather than a corner one: the **symmetry** has to be applied, because a molecule sitting on an inversion centre is in the file as *half* a molecule, and the bonds have to be followed **out through the walls of the box**, because a molecule does not care where the box is and is usually cut by it.\n\nThe panel then offers the **unit cell** with every molecule whole, or **exactly what the file lists**, and says what it had to do: the sites left out because disorder is written as two half-occupied atoms, the hydrogens an X-ray structure does not have (with a button to add them), and whether the cell it built adds up to the Z × formula the file states — which is the check that the symmetry was applied the way the file meant it.\n\nA salt, a framework or a coordination polymer never stops connecting, so there is no one molecule in it, and it says so rather than handing you a lump of whatever it reached first.\n\nThe **box** is drawn around the structure with a, b and c labelled, and **2 × 2 × 2** or **3 × 3 × 3 cells** side by side show how the molecules pack: the stacks, the hydrogen-bonded chains, the layers. Turn the hydrogen bonds on with it and you are looking at the network that holds the crystal together.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
  },
  {
    id: 'hydrogens',
    chapter: 'clean',
    title: 'Hydrogens: +H and −H',
    text: '**+H** adds the hydrogens each atom is missing (after you turn a carbon into a nitrogen, say) and **−H** removes them. A quick way to sketch a bigger molecule: place the heavy atoms, press +H, then the broom.\n\nFrozen atoms (right-click an atom in the Outliner) stay where they are when the broom runs.',
    target: 'nav[aria-label="Tools"] button[aria-label="Add missing hydrogens"], nav[aria-label="Tools"] button[aria-label="Add hydrogens to the selected atoms"]',
    side: 'right',
  },
  {
    id: 'conformers',
    chapter: 'clean',
    title: 'The shapes it folds into',
    text: 'A molecule with single bonds to turn is not one structure but a **mixture of conformers**, and the one you happened to draw is rarely the one that matters. Right-click the view (or search for it) and **Find the conformers**: Clausto turns the rotatable bonds, cleans each shape with MMFF94s, and ranks them by energy and by how much of the real mixture each one is.\n\nClick a row to see that shape (nothing is changed until you keep one), **Keep** the one you want, or **Open all as tabs** to optimize the lot. Run those in Gaussian and File › Open folder on the outputs averages their spectra by population.',
    target: '#conformers-body',
    side: 'left',
    enter: () => {
      if (!visible('#conformers-body')) openConformers();
    },
    leave: () => closeDialog(),
    task: 'Run the search',
    done: () => !!visible('#conf-table') || !!visible('#conf-none'),
    doIt: { label: 'Search for me', run: () => press('#conf-search') },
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
    id: 'precheck',
    chapter: 'calc',
    title: 'Look it over before you run it',
    text: 'Under the charge and multiplicity, Clausto reads your input the way Gaussian will and says what is wrong with it. This is the other half of reading a job that failed: the same mistakes, caught a day earlier instead of after a night in the queue.\n\nSome it refuses outright, because Gaussian will too: two atoms on top of each other (a paste gone wrong), a multiplicity the electron count cannot make, a structure with no hydrogens at all, a Pople basis set on an element past krypton, scan lines the route never tells Gaussian to read.\n\nOthers are worth a look: an anion with no diffuse functions, a transition-state search with no force constants to start from, atoms frozen in a job where nothing moves, a fragment left 40 Å from everything else.\n\nEach one says what to do. **Show the atoms** selects what it is about, and where a route line is the whole fix, **Put it right** makes it \u2014 undoable, like every other edit.',
    target: '#precheck',
    side: 'left',
    enter: () => {
      showSideTab('build');
      setTimeout(() => visible('#precheck')?.scrollIntoView({ block: 'center' }), 150);
    },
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
  {
    id: 'orca',
    chapter: 'calc',
    title: 'Or run it in ORCA',
    text: 'Gaussian costs money. **ORCA** is free for academics and does most of the same chemistry, so plenty of groups run both \u2014 and spend afternoons translating one input into the other.\n\n**ORCA\u2026** next to Copy input writes the job you have set up as an ORCA `.inp`: the functional and basis set under their ORCA names, the job type, the solvent as CPCM or SMD, the cores, and `%maxcore`, which is memory **per core** where Gaussian\u2019s `%mem` is for the whole job.\n\nThe one that quietly ruins a run: **ORCA counts atoms from 0 and Gaussian from 1**, so every frozen atom, constraint and scanned bond is shifted by one here. A scan is turned from Gaussian\u2019s \u201cstart here, step by this much\u201d into ORCA\u2019s \u201cfrom here to there in this many points\u201d.\n\nWhatever cannot be carried across is listed under the file rather than dropped in silence \u2014 ONIOM, NBO, Gen basis sets and Raman all need something of ORCA\u2019s own.',
    target: '#orca-body',
    side: 'left',
    enter: () => {
      if (!visible('#orca-body')) openOrca();
    },
    leave: () => closeDialog(),
  },
  {
    id: 'jobscript',
    chapter: 'calc',
    title: 'The script that puts it on the queue',
    text: 'Writing the input is half of starting a calculation. The other half is a shell script full of `#SBATCH` lines whose syntax nobody remembers, and which has to agree with the input it runs.\n\n**Submit\u2026** writes that script for SLURM, PBS or SGE. The cores and memory come out of the molecule\u2019s own Link 0, so the script and the input cannot disagree \u2014 ask the scheduler for 4 cores and Gaussian for 8 and the job runs at half speed on an oversubscribed node.\n\nIt asks the scheduler for **a quarter more memory than the job does**, because a job given exactly what it asks for is usually killed part-way through: the program\u2019s own count never includes everything the process really uses.\n\nThe one that catches almost everybody: Gaussian\u2019s `%nprocshared` is **shared memory** (one task, N cores) and ORCA\u2019s `%pal` is **MPI** (N tasks, one core each). Write it the wrong way round and ORCA runs N copies of a serial job: the answer is right and took N times longer than it should.\n\nQueue and module names differ at every site, so this is a template to edit once and keep, not something to submit unread.',
    target: '#jobscript-body',
    side: 'left',
    enter: () => {
      if (!visible('#jobscript-body')) openJobScript();
    },
    leave: () => closeDialog(),
  },
  {
    id: 'batch',
    chapter: 'calc',
    title: 'The same job on all of them',
    text: 'A conformer search gives you twelve shapes, and all twelve want the same job. **All tabs\u2026** writes one input per open structure, the list the scheduler reads, and one array script that runs the lot \u2014 twelve jobs, one `sbatch`.\n\nIt fixes the two mistakes everybody makes by hand. **Each input gets its own `%chk`**: share one name and Gaussian writes every checkpoint over the last, so at the end you have twelve logs and one checkpoint belonging to whichever job finished last. And the `#SBATCH` lines are what **one** job needs, not the whole set \u2014 an array task is scheduled on its own, so multiplying by twelve is why an array sits in the queue for days.\n\nIt runs the pre-run checks on every structure first and says which ones will not start, because finding out from the queue takes two days. Untick those, or fix them in their own tabs.\n\nThe lot comes down as one `.zip`: unzip it on the cluster, keep the files together, submit once.',
    target: '#batch-body',
    side: 'left',
    enter: () => {
      if (!visible('#batch-body')) openBatch();
    },
    leave: () => closeDialog(),
  },
  {
    id: 'trajectory',
    chapter: 'calc',
    title: 'Results from ORCA, or from anything else',
    text: 'Clausto reads Gaussian output. ORCA writes its own, and its `.out` is not a Gaussian `.out` \u2014 open one and Clausto says so, and says where to look instead.\n\nWhat it reads from any program is **XYZ**. ORCA leaves `job.xyz` (the final geometry) and `job_trj.xyz` (every step of the optimization) next to its output; xtb, CP2K and most MD codes write the same kind of file. Open one and the whole path lands on the step slider, with the energies off the comment lines plotted, exactly like a Gaussian optimization.\n\nAn XYZ file can hold one molecule moving or a pile of different molecules, and nothing in the file says which, so Clausto reads it as a path and offers the other reading: **Open N tabs instead** puts each frame in its own tab, which is how a conformer set from another program becomes a batch.\n\nWhat an XYZ cannot carry is frequencies, thermochemistry and orbitals, and the panel says so rather than leaving you to wonder where they went.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
  },
  {
    id: 'zmatrix',
    chapter: 'calc',
    title: 'Inputs written the old way',
    text: 'A **Z-matrix** is the other way a molecule can be written: not coordinates, but each atom placed from three atoms above it by a bond length, an angle and a dihedral. Every input in a textbook, a 1990s supplementary table and half the Gaussian examples on the internet is written that way, and Clausto used to refuse all of them.\n\nNow one just opens — the **variables** block under the coordinates with it (`r1`, `a1`, `-d1`; the same name used twice is how two bond lengths come to be optimized as one), and the **dummy atoms** (`X`) that are there because a Z-matrix cannot write a 180° angle. A Z-matrix pasted on its own, with no route line around it, is read as well.\n\nOne thing to expect: the first atom goes to the origin and the second along an axis, so the molecule arrives in an orientation of its own and not the one the same structure in a Cartesian file would have. The same molecule, different numbers — worth knowing before you compare two files by their coordinates.\n\nWhen a line cannot be read, the message says which line and what is wrong with it: a reference to an atom further down, a variable with no value, or three reference atoms in a straight line, which is what a dummy atom is for.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
  },
  {
    id: 'zmatrix-write',
    chapter: 'calc',
    title: 'The same molecule as a Z-matrix',
    text: 'The other direction, and the harder one. **Z-matrix…** writes the structure you have as bond lengths, angles and dihedrals.\n\nFor every atom it needs three atoms already written down that are **not in a straight line**, and choosing them is the whole job: Clausto takes the atoms each one is bonded to, so the numbers in the file are the bond lengths and angles of the molecule rather than arbitrary distances, and among those the ones furthest from straight, because an angle measured on three nearly collinear atoms has no digits left that mean anything.\n\n**Named values** gives every length, angle and dihedral a name with its number in a block at the bottom, which is the form to use when a coordinate is going to be changed by hand, scanned, or held fixed by moving it under `Constants:`. **Plain numbers** is the shorter form to read.\n\nA straight-line molecule — CO₂, acetylene — cannot be written as a Z-matrix at all without a dummy atom. Clausto does not invent atoms, so it says so and names the atom it got stuck on.',
    target: '#zmat-body',
    side: 'left',
    enter: () => {
      if (!visible('#zmat-body')) openZMatrix();
    },
    leave: () => closeDialog(),
  },
  {
    id: 'counterpoise',
    chapter: 'calc',
    title: 'How strong is that hydrogen bond?',
    text: 'Subtract the two molecules from the dimer and you have the interaction energy. Everybody does it, and it is wrong in a direction you can predict: the dimer has more basis functions than either molecule on its own, so each one is described *better* inside the complex, and that improvement turns up in your answer as binding. With 6-31G(d) it is worth a few kcal/mol on a hydrogen bond \u2014 which is most of a hydrogen bond.\n\n**Interaction\u2026** sets up the job that does it properly. Clausto finds the separate pieces, writes `Fragment=1` and `Fragment=2` on their atoms and puts `counterpoise=2` in the route; Gaussian then works out the complex, each fragment in its own basis, and each fragment again **in the whole complex\u2019s basis**, and prints the corrected energy next to the raw one.\n\nThe fragment charges have to add up to the complex\u2019s charge, and the dialog will not let you submit a set that does not \u2014 Gaussian refuses that input, and the pre-run checks catch it too, along with a counterpoise route whose fragments were never assigned.\n\nIt costs about three times a single-point for two fragments, because it is five energies instead of one.',
    target: '#counterpoise-body',
    side: 'left',
    enter: () => {
      if (!visible('#counterpoise-body')) openCounterpoise();
    },
    leave: () => closeDialog(),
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
    id: 'follow-path',
    chapter: 'opt',
    title: 'What actually changed',
    text: 'The energy graph says how far the optimization got. It does not say **what happened**, and that is geometric: which bond stretched, which one broke, how far the torsion turned.\n\nClausto looks for it without being asked. On a reaction path — an IRC, a scan, a trajectory — it lists the bonds that **break and form**, including one that forms and breaks again on the way, which is a stepwise mechanism hiding inside a path whose two ends look concerted. On an ordinary optimization nothing breaks, so it lists the bonds that **moved most** instead and opens on the top two.\n\nSelect atoms in the view to follow anything else: two for a bond length, three for an angle, four for a dihedral. A dihedral is unwound as it turns, so a torsion drive reads 0 → 350° instead of falling off a cliff at 180°. Click the chart to jump to that step, and **Copy** gives a column per measurement for Excel.',
    target: '#follow-panel',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('#follow-panel')?.scrollIntoView({ block: 'center' }), 150);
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
    id: 'what-each-band-is',
    chapter: 'opt',
    title: 'What each band is',
    text: 'A frequency job prints a wavenumber and an intensity and leaves the chemistry to you: which band is the carbonyl, which one is the O\u2013H, which one says how the ring is substituted. Working that out by hand means playing all 3N\u22126 animations and watching each one.\n\nThe **Motion** column says it. Clausto pushes the molecule a little way along each mode and sees which bond lengths, angles, torsions and out-of-plane angles change \u2014 so this molecule reads as **N\u2013H stretch** at 3518, the **aromatic C\u2013H** stretches just over 3100 and the methyl\u2019s below 3060, the **ring stretches** at 1596 and 1625, **CH\u2083 bends** near 1500, the **CH\u2083 rock** at 1129, and the **out-of-plane C\u2013H bends** between 790 and 940, which is the region a substitution pattern is read from.\n\nClick a row and the line underneath names the coordinates that change most, biggest first, and where in the molecule the movement is. Click one of those to select its atoms.\n\nTwo honest limits. The sizes are given **next to the biggest change in that mode**, not as shares of a whole, because the coordinates overlap. And how much of a mode each coordinate is depends on force constants, which a `.log` does not print \u2014 standard ones are used instead, which is why a label is a good first answer and not a potential energy distribution.',
    target: '.mode-table',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('.mode-table')?.scrollIntoView({ block: 'center' }), 150);
    },
  },
  {
    id: 'other-spectra',
    chapter: 'opt',
    title: 'Raman, VCD and ECD',
    text: 'A frequency job knows more than the IR spectrum, if you asked for it:\n\n\u2022 **freq=raman** also gives the **Raman** spectrum. A band strong in the IR is often weak in the Raman and the other way round, so the two together say much more than either alone. Clausto turns the activity Gaussian prints into what a spectrometer at your **laser** wavelength would see, which lifts the low-wavenumber bands a long way.\n\u2022 **freq=vcd** gives **VCD**, where each band points up or down. A TD-DFT job gives the same thing for the electronic spectrum, **ECD**.\n\nFor those two the signs are the content: lay your measurement over the calculation and Clausto says whether the bands point the same way (the enantiomer you built) or all the other way (the mirror image). That is how an absolute configuration is assigned.\n\nA chooser appears above this chart when the output has them; this sample is IR only.',
    target: '.ir',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('.ir')?.scrollIntoView({ block: 'center' }), 150);
    },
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
  {
    id: 'ts-guess',
    chapter: 'ts',
    title: 'Guess one from the two ends',
    text: 'That was a transition state somebody already found. Finding your own is the step people give up on, because it has to be guessed before it can be optimized.\n\nGaussian\u2019s **QST2** guesses for you: give it the reactant and the product and it looks for the saddle point between them. The catch is that it reads the two lists of atoms position by position, so both files must hold **the same atoms in the same order** \u2014 and nothing tells you when they do not, except a job that dies an hour later.\n\nOpen the two ends as two tabs, then **Guess a transition state** (right-click the view, or Ctrl+F). It checks the pairing, puts the second structure into the first one\u2019s order when they are shuffled, and lists the bonds that break and form. The slider walks between the two ends in the view without changing anything, and the geometry you stop on is the third structure a **QST3** takes \u2014 usually a better start than anything drawn by hand.\n\nThree buttons write the input: **QST2** (both ends), **QST3** (both ends and your guess) or **opt=ts** from the guess alone.',
    target: '#tsguess-body',
    side: 'left',
    enter: () => {
      if (!visible('#tsguess-body')) openTsGuess();
    },
    leave: () => closeDialog(),
  },
  // ---------- a job that failed ----------
  {
    id: 'failed-open',
    chapter: 'failed',
    title: 'When Gaussian stops with an error',
    text: 'Sooner or later a job dies, and Gaussian explains itself in one line of Fortran: *FormBX had a problem*, *Error termination request processed by link 9999*. The manual does not say what to do about either.\n\nOpen the sample **A job that failed: optimization out of steps** and Clausto reads the output anyway: every step it did manage is here, and so is the reason it stopped.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    task: 'Open the failed job',
    done: () => ed().fileName === 'butanediol-opt-failed.log',
    doIt: { label: 'Open it for me', run: () => showSample('butanediol-opt-failed.log') },
  },
  {
    id: 'diagnosis',
    chapter: 'failed',
    title: 'What went wrong, and what to do',
    text: 'Under the red **Error termination** pill, Clausto says what the message means and what to change. Here the optimization simply ran out of steps: the run was healthy, the molecule is floppy, and the default number of steps was not enough.\n\nClick the line to open it. The grey box is what Gaussian printed; the coloured one is the route line with the fix in it.',
    target: '#what-went-wrong',
    side: 'left',
    enter: async () => {
      await showSample('butanediol-opt-failed.log');
      showSideTab('results');
      setTimeout(() => visible('#what-went-wrong')?.scrollIntoView({ block: 'nearest' }), 200);
    },
    task: 'Open the explanation',
    done: () => !!visible('.diag-body'),
    doIt: { label: 'Open it for me', run: () => press('.diag-head') },
  },
  {
    id: 'write-the-fix',
    chapter: 'failed',
    title: 'The fixed input, written for you',
    text: '**Write the fixed input** opens a new tab holding the last geometry this run reached, the same method, basis set and solvent, and the one keyword that fixes it (here `opt=(maxcycles=200)`). That is the half hour of finding the last *Standard orientation* in a 100 MB file and pasting it, done for you. Check it, save it with **Ctrl+S**, and run it.\n\nThe same block catches the quiet failures too: an optimization that stopped on a saddle point instead of a minimum, a transition state with no imaginary frequency, a spin that is contaminated. Those print no error at all, and they are the ones that cost weeks.',
    target: '.diag-fix',
    side: 'left',
    enter: async () => {
      await showSample('butanediol-opt-failed.log');
      showSideTab('results');
      if (!visible('.diag-body')) press('.diag-head');
      setTimeout(() => visible('.diag-fix')?.scrollIntoView({ block: 'nearest' }), 200);
    },
    task: 'Write the fixed input',
    done: () => ed().fileName.endsWith('-moresteps.gjf'),
    doIt: { label: 'Write it for me', run: () => press('.diag-fix') },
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
    id: 'pes-open',
    chapter: 'profile',
    title: 'A potential energy surface',
    text: 'A **scan** of one or two coordinates (a Gaussian relaxed scan, opt=modredundant, or an .xyz scan from ORCA or xtb with the energy on each comment line) opens with an **Energy surface** button in Results. Open the sample **H + H₂ → H₂ + H: energy surface**: the two H–H distances of three hydrogens in a line, 37 × 37 points.',
    target: '[data-tour="file-menu"]',
    side: 'bottom',
    enter: () => ed().setMode(null),
    task: 'Open the energy surface sample',
    done: () => !!visible('#pes-window .pes-chart'),
    doIt: {
      label: 'Open it for me',
      run: async () => {
        await showSample('h-h2-surface.xyz');
        openPes();
        return waitFor(() => !!visible('#pes-window .pes-chart'), 15000);
      },
    },
  },
  {
    id: 'pes-map',
    chapter: 'profile',
    title: 'Valleys, passes and the path between',
    text: 'The colour is the energy above the lowest point, light in the valleys and dark up the walls, with a contour line every few kcal/mol.\n\n• **A** and **B** are the two valleys: H₂ with the third H far away, on either side. **TS1** is the saddle point between them, the transition state, placed between the grid points by fitting the points around it.\n• The orange line is the **lowest path** from A to B; below it, the energy along it and the barrier.\n• **Click** any point to see that geometry in the 3D view, or **Play along it**. **3D** shows the same surface as a landscape you can turn.\n• **TS search** writes a new input from the saddle point: opt=(ts,calcfc,noeigentest) freq, with the method the scan used.',
    target: '#pes-map-chart',
    side: 'left',
    enter: async () => {
      if (!(await showSample('h-h2-surface.xyz'))) return false;
      if (!usePes.getState().open) openPes();
      usePes.getState().set({ view: 'map' });
      return waitFor(() => !!visible('#pes-map-chart'), 15000);
    },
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
  {
    id: 'measured',
    chapter: 'uv',
    title: 'Your own measured spectrum',
    text: 'A calculation is only worth something if it agrees with the experiment. **Compare with a measured spectrum\u2026** opens the file your instrument wrote \u2014 a **.jdx** (JCAMP-DX) from any FT-IR, UV-Vis or NMR, or two columns of numbers from anything else \u2014 and lays it over the calculated curve as a dashed line.\n\nIt says where each curve is highest, how far apart the two are, and how much of one lies under the other. A transmittance spectrum is turned over so its dips line up with the calculated peaks.\n\nOn the **IR** spectrum it does more: it fits the **frequency scale factor** to your own measurement instead of a table value, and **fit: 0.962** sets it.',
    target: '#uv-measured',
    side: 'left',
    enter: () => {
      showSideTab('results');
      setTimeout(() => visible('#uv-measured')?.scrollIntoView({ block: 'center' }), 150);
    },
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
  {
    id: 'nci',
    chapter: 'orbitals',
    title: 'Weak contacts: the interactions with no bond',
    text: 'A hydrogen bond, a π stack and a steric clash leave no bond in the file and no number in the output, but they all leave the same mark on the density: a patch of space where it is **low and flat**. **Weak contacts** draws that patch.\n\nThe quantity is the reduced density gradient, s = |∇ρ| / (2(3π²)^⅓ ρ⁴ᐟ³). It is small wherever the density is flat, which is between the molecules and inside the covalent bonds; the bonds are thrown out by their density, so what is left is the weak interactions and nothing else.\n\nThe colours say which kind each one is, from the curvature of the density across the contact (the middle eigenvalue λ₂ of its Hessian): **blue** where it binds, a hydrogen bond; **green** where it is van der Waals contact; **red** where atoms are pushed together, inside a ring or a cage. Benzene shows a small yellow-green disc in the middle of the ring, which is exactly that.\n\nIt needs a finer grid than an orbital does, because the surface is a thin skin between atoms.',
    target: '#nci-pick',
    side: 'left',
  },
  {
    id: 'weak-contacts',
    chapter: 'orbitals',
    title: 'The same picture without a calculation',
    text: 'Most structures have no wavefunction and never will: a protein from the PDB, a crystal from a `.cif`, a dimer you drew two minutes ago. **View › Weak contacts (NCI)** draws the same surface for any of them.\n\nThe density it uses is **promolecular**: the free atoms’ own densities laid on top of one another, with no bonds and no relaxation. That sounds too crude to be worth anything, and for a bond it is — but a weak interaction is weak precisely because it hardly changes the density, so the flat patch between two molecules lands in the same place either way. It is how NCIplot handles proteins, where a wavefunction is out of the question.\n\nSelect something first and it asks about that: a ligand selected in its pocket gives the contacts holding it there, instead of every contact in the protein. The numbers are indicative — the colours say which kind of interaction, not how many kcal/mol.',
    target: '#view-weak',
    side: 'bottom',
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
  // ---------- proteins ----------
  {
    id: 'protein-open',
    chapter: 'protein',
    title: 'Open a structure from the PDB',
    text: 'Clausto reads **.pdb**, **.ent** and **.cif** files straight from the Protein Data Bank: drop one in, or use **Open**. No separate mode and nothing to set up, it just sees that the file holds a protein.\n\nWe will use **trypsin (1GBT)**, a digestive enzyme caught with a substrate bound to it.\n\nWhat Clausto works out while reading: the chains, every residue with the author\u2019s own numbering (His57, Ser195\u2026), helices and sheets, which groups are ligands, ions or waters, and the bond orders of the amino acids and the ligand.',
    enter: () => showSideTab('build'),
    task: 'Open the trypsin sample',
    done: () => ed().fileName === 'trypsin-1gbt.cif',
    doIt: { label: 'Open it for me', run: () => showSample('trypsin-1gbt.cif') },
  },
  {
    id: 'protein-cartoon',
    chapter: 'protein',
    title: 'The cartoon: helices, sheets and loops',
    text: 'A protein opens the way a biochemist expects it: the chains as a **cartoon** (spiral ribbons for \u03b1-helices, flat arrows for \u03b2-sheets, thin tubes for loops), ligands and ions as balls and sticks, waters hidden.\n\n**Cartoon** sits in the style bar with Ball & stick, Space fill, Tube and Wire, so it is simply another way of looking. In the Protein panel you can colour it by **helix/sheet/loop**, by **chain** (for a structure with several) or as a **rainbow** from one end of the chain to the other.\n\nClicking a ribbon selects that residue.',
    target: '#style-cartoon',
    side: 'top',
    enter: async () => {
      await showSample('trypsin-1gbt.cif');
      showSideTab('build');
    },
  },
  {
    id: 'protein-panel',
    chapter: 'protein',
    title: 'The Protein panel',
    text: 'This panel appears by itself for a protein or nucleic acid; an ordinary molecule gets the lighter **Region** panel instead (it has a tutorial of its own).\n\nAt the top: the chains and their first and last residue, how many residues are in helices and sheets, and the **charge at pH 7** (Asp and Glu negative, Lys and Arg positive, His neutral, plus the chain ends).\n\n**Show** switches whole classes on and off: the crystal **waters** (hidden to start with, because they are usually in the way), the **ligands**, the **ions**.',
    target: '#bio-panel',
    side: 'left',
    enter: () => showSideTab('build'),
    task: 'Show the waters',
    done: () => !ed().mol.atoms.some((a, i) => a.hidden && a.res?.name === 'HOH' && i < ed().mol.atoms.length),
    doIt: { label: 'Show them for me', run: () => press('#toggle-waters') },
  },
  {
    id: 'protein-focus',
    chapter: 'protein',
    title: 'Select a chain, then work on it alone',
    text: 'Click **Chain A** in the Outliner. A chain drawn as cartoon is outlined in amber along its ribbon (a dot on each of its atoms would only hide the view).\n\nNow click an empty part of the view. With a whole chain, ligand or molecule selected, Clausto asks instead of just dropping it:\n\n\u2022 **Only work on Chain A** hides everything that is not chain A (its ligand, ions and waters stay, since the PDB file lists them under its letter) and keeps the chain selected **without the outline**, since it is all there is to see. A bar at the top left says so: **Highlight** brings the outline back, **Show everything** ends it (Alt+H too).\n\u2022 **Deselect** drops the selection. A second click on the empty view does the same, and Esc keeps it.\n\n**View \u203a Selection highlight** (right-click the view) switches every highlight off and on, for when you want to see the structure itself.',
    target: '.ol-tree',
    side: 'left',
    enter: () => showSideTab('build'),
    task: 'Select Chain A',
    done: () => {
      const m = ed().mol;
      const sel = new Set(ed().selection);
      const chain = m.atoms.flatMap((a, i) => (a.res?.chain === 'A' && a.look === 'cartoon' ? [i] : []));
      return chain.length > 0 && chain.every((i) => sel.has(i));
    },
    doIt: {
      label: 'Select it for me',
      run: () => {
        const m = ed().mol;
        ed().setSelection(m.atoms.flatMap((a, i) => (a.res?.chain === 'A' && a.look === 'cartoon' ? [i] : [])));
      },
    },
  },
  {
    id: 'protein-search',
    chapter: 'protein',
    title: 'Finding a residue by name and number',
    text: 'Biochemists name the parts of a protein by residue, not by atom number. **Ctrl+F** takes any of these and selects the residue, with the view zoomed onto it:\n\n\u2022 `His 57`, `HIS57`, `histidine 57` or `H57`\n\u2022 `Ser195`, `A:Asp102`, `Tyr184A` (an insertion code)\n\u2022 `chain A`, or just `Trp` for every tryptophan\n\nThe numbering is the one in the file, so **His57** here really is the His57 of the chymotrypsin numbering everyone quotes.\n\nMeasurements name their atoms the same way: pick two atoms and you read *His57 NE2 \u2013 Ser195 OG*, not *N23 \u2013 O41*.',
    target: '#palette-input, [cmdk-input]',
    side: 'bottom',
    enter: () => {
      before = ed().mol;
      press('.searchbox, button[aria-label="Search"]');
    },
    task: 'Search for histidine 57',
    done: () => ed().selection.length > 0 && ed().selection.every((i) => ed().mol.atoms[i]?.res?.seq === 57),
    doIt: {
      label: 'Find it for me',
      run: () => {
        const g = ed().mol.atoms.flatMap((a, i) => (a.res?.seq === 57 && a.res?.name === 'HIS' ? [i] : []));
        ed().setSelection(g);
        ed().requestFrame(g);
      },
    },
  },
  {
    id: 'protein-site',
    chapter: 'protein',
    title: 'The active site: everything within a radius',
    text: 'Most of a protein is scaffolding. **Active site** keeps only what is near the part you care about.\n\n**Around** picks the centre: a ligand, something you built by hand, or the selection. **Radius** takes a slider or a typed number, and the site grows to **whole residues**, the way a computational biochemist cuts a pocket.\n\nThe list under it is every residue within that radius, nearest first; click one to select and frame it. **Show only the site** hides the rest, and **Keep the cartoon of the rest** leaves the ribbon around it so you still see where you are.',
    target: '[data-tour="active-site"]',
    side: 'left',
    task: 'Switch on “Show only the site”',
    done: () => !!visible('#site-only:checked'),
    doIt: { label: 'Show it for me', run: () => press('#site-only') },
  },
  {
    id: 'protein-mixed',
    chapter: 'protein',
    title: 'A different look for each part',
    text: 'The ten residues you care about can be balls and sticks while the other two hundred stay a cartoon, in the same window.\n\n\u2022 **Balls & sticks for the site** does exactly that for the pocket.\n\u2022 Select anything (an atom, a residue, a chain) and right-click the view: **Draw the selection as** \u2192 balls and sticks, space fill, tube, wire, cartoon, or back to the view\u2019s own style.\n\u2022 **Residue labels** writes His57, Ser195, GBS 704 on the parts drawn as atoms.\n\nThe style bar still sets the style for everything that has no look of its own.',
    target: '#site-ballstick',
    side: 'left',
    doIt: { label: 'Do it for me', run: () => press('#site-ballstick') },
  },
  {
    id: 'protein-hbonds',
    chapter: 'protein',
    title: 'Hydrogen bonds',
    text: 'The dashed lines that explain why a ligand sits where it does. **Hydrogen bonds** is in the **View** menu, in Display settings and here in the panel, and it works on any molecule, not only a protein.\n\nWhat counts as one: a donor N, O or S carrying a hydrogen, an acceptor with a lone pair, a donor\u2013acceptor distance under 3.5 \u00c5 and a D\u2013H\u00b7\u00b7\u00b7A angle of at least 120\u00b0. A crystal structure has no hydrogens at all, so there you get the heavy-atom contacts (N\u00b7\u00b7\u00b7O 2.8 \u00c5), which is what papers quote anyway, and the panel says so.\n\nOnly the bonds with an end that is drawn as an atom appear, which is what makes this usable on a protein: with the chains as a cartoon you see the ones holding the ligand, and **Draw the chains as balls and sticks** gives you the whole network.\n\nThe list gives each distance (and the angle when there is a hydrogen); click a row to select both atoms and zoom to them.',
    target: '[data-tour="hbonds"]',
    side: 'left',
    enter: () => showSideTab('build'),
    task: 'Switch the hydrogen bonds on',
    done: () => useDisplay.getState().hbonds,
    doIt: { label: 'Show them for me', run: () => press('#show-hbonds') },
  },
  {
    id: 'protein-broom',
    chapter: 'protein',
    title: 'The broom fits the ligand into the pocket',
    text: 'On a protein the broom does not try to clean up all four thousand atoms, which would take far too long and wreck the crystal structure. It **fits the ligand into the pocket and holds the protein still**.\n\nWhat moves: the selection if you made one, otherwise a molecule you placed by hand, otherwise the ligand. The pocket atoms stay where they are but take full part, so the answer has to make sense with the residues around it.\n\nThe score is an **empirical docking score** in the style of AutoDock Vina (shape, repulsion, hydrophobic contact, hydrogen bonds) together with **UFF** for the ligand\u2019s own shape. A badly placed molecule is searched into the pocket first; one already sitting in it is only tidied.\n\nThe message afterwards gives the score before and after, the hydrogen bonds it made (with the residues named) and how far the molecule moved.\n\n**Let the side chains around it move too** frees the side chains within 4.5 \u00c5, for induced fit.',
    target: 'button[aria-label="Clean (broom)"]',
    side: 'right',
    enter: async () => {
      await showSample('bromodomain-4cup.cif');
      showSideTab('build');
      ed().clearSelection();
      before = ed().mol;
    },
    task: 'Press the broom',
    done: () => !ed().busy && !!before && ed().mol !== before && /pocket|score/i.test(ed().message),
    doIt: { label: 'Fit it for me', run: () => ed().runBroom() },
  },
  {
    id: 'protein-calc',
    chapter: 'protein',
    title: 'Setting up a calculation on the pocket',
    text: 'You rarely run a whole protein through Gaussian. Two usual ways out, both set up from here:\n\n\u2022 **Cut out a cluster model**: the site is cut out of the protein and every bond that was cut is capped with a hydrogen along the same direction. The atoms at the cuts are frozen, so the model keeps the shape the protein gave it. It opens in a new tab as a .gjf with a sensible route (B3LYP-D3/6-31G(d,p), CPCM with \u03b5 \u2248 4 for the protein interior) and the charge worked out from the charged groups that were kept.\n\n\u2022 **Set up ONIOM**: the pocket stays at the high level (DFT) and the rest of the protein at a low one (PM6, PM7 or UFF), with link atoms written for you and everything beyond a radius frozen. Gaussian gets the layers, both charges and the residue names.\n\nAlso here: **Add hydrogens (pH 7)**, which crystal structures need, and **Freeze all but the site**, so an optimization moves only the pocket.\n\nHidden atoms are left out, so what you see is what gets calculated.',
    target: '[data-tour="site-calc"]',
    side: 'left',
    enter: () => showSideTab('build'),
  },
  // ---------- a region of an ordinary structure ----------
  {
    id: 'region-panel',
    chapter: 'region',
    title: 'The Region panel',
    text: 'Nothing here is only for proteins. Open any structure of about thirty atoms or more — a solvated cluster, a crystal fragment, a host with a guest, two reactants — and you get the **Region** panel, the Protein panel’s tools without the parts that only mean something for a protein.\n\nThis is the proline aminoxylation transition state: two molecules, the enamine and nitrosobenzene.\n\n• **Around** picks what the region sits around: one of the molecules, or the selection.\n• **Radius** takes a slider or a typed number, as for an active site.\n• **Whole molecules** decides whether a molecule reaching into the radius comes whole or is cut at it. A protein does the same with whole residues.\n• **Waters** hides or shows the water molecules, wherever they came from.\n\nUnder it: the molecules the region touches with their distances, **Select the region**, **Balls & sticks for the region** (a different look for part of the same structure) and **Frame it**.',
    target: '#region-panel',
    side: 'left',
    enter: async () => {
      await showSample('proline-aminoxylation-ts.log');
      showSideTab('build');
    },
    task: 'Put the region around nitrosobenzene',
    done: () => useZone.getState().tab === ed().activeTab && useZone.getState().center.length > 0,
    doIt: { label: 'Do it for me', run: () => choose('#region-center', '1') },
  },
  {
    id: 'region-fit',
    chapter: 'region',
    title: 'Fit one part into the rest',
    text: 'The pocket fit is not only for pockets. Select one molecule and **Fit the selection into the rest**: it is moved, turned and, when it starts badly, searched into place, while everything else holds still but takes full part — a guest in a host, a molecule on a surface, a ligand in a pocket.\n\nThe score is the same empirical docking score (shape, repulsion, hydrophobic contact, hydrogen bonds) with UFF for the moving part’s own shape, and the message gives it before and after, the hydrogen bonds made and how far the part moved. **Ctrl+Z** takes it back.\n\nIt is also in the right-click menu, and under **Ctrl+F**, together with **Show only what is near the selection**.\n\nOn a structure of more than a few hundred atoms the broom itself does this when you have a selection, instead of trying to clean every atom.\n\nFurther down, **Calculation on the region** gives the region the same treatment a pocket gets: hydrogens where they are missing, **Freeze all but the region**, a **cluster model** cut out with hydrogen caps, or **ONIOM** with the region high and the rest low.',
    target: '#region-fit',
    side: 'left',
    enter: () => {
      showSideTab('build');
      before = ed().mol;
    },
    task: 'Fit nitrosobenzene against the enamine',
    done: () => !ed().busy && !!before && ed().mol !== before && /score/i.test(ed().message),
    doIt: {
      label: 'Fit it for me',
      run: async () => {
        const mol = ed().mol;
        const parts = partsOf(mol);
        ed().setSelection(parts[parts.length - 1]?.atoms ?? []);
        await ed().fitSelection();
      },
    },
  },
  // ---------- extras ----------
  {
    id: 'move-menu',
    chapter: 'more',
    title: 'Move a right-click menu',
    text: 'Right-click the view (without dragging) to open its menu, or right-click a row of the outliner.\n\n\u2022 Drag the menu by its **top bar** to move it out of the way of what you are looking at.\n\u2022 Or hold the **right button** anywhere on it and drag; letting go does not pick an item.\n\nThe menu stays where you put it while you tick its options, and opens at the pointer again next time.',
    target: '.stage',
    side: 'left',
  },
  {
    id: 'side-by-side',
    chapter: 'more',
    title: 'Two structures side by side',
    text: 'Right-click the view (without dragging) and choose **Show side by side with…** to put another open tab next to this one, for example a reactant beside its transition state. ⇄ swaps them.',
    target: '.stage',
    side: 'left',
  },
  {
    id: 'compare',
    chapter: 'more',
    title: 'Compare two structures',
    text: 'Right-click the view \u2192 **Compare with another tab\u2026** (or Ctrl+F, \u201ccompare\u201d) puts the structure you are looking at on any other open tab and says how far apart they are.\n\n\u2022 The **RMSD** in \u00c5 over the atoms it could match, and how it matched them: by residue and atom name for a protein (so a missing loop does not matter), otherwise atom by atom in file order. Hydrogens are left out unless you ask, and a protein can be compared on its **backbone alone** \u2014 the fold, not the side chains.\n\u2022 **Put this one on it** moves and turns this structure onto the other (one undo step), so they overlay in space.\n\u2022 **Colour by deviation** paints each atom by how far it ended from its partner, and the lists give the atoms and residues that moved most; click one to select and frame it.\n\nThis is the answer to \u201chow close is my optimized geometry to the crystal structure?\u201d and \u201chow far is the pose the broom found from the measured one?\u201d',
    target: '#compare-body',
    side: 'left',
    enter: () => {
      if (!visible('#compare-body')) openCompare();
    },
    leave: () => {
      if (visible('#compare-body')) closeDialog();
    },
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
    id: 'phone-layout',
    chapter: 'more',
    title: 'On a phone',
    text: 'Clausto spots a phone by itself, upright or on its side, and switches to the phone layout: the tools in a row (down the left when the phone is on its side), the 3D view as big as it can be, and the Build, Results and Animate panel coming up from the bottom (the panel button at the top right).\n\n• One finger turns the molecule, two fingers pinch to zoom and slide it, a tap selects an atom.\n• **Settings › Layout** chooses for you: **Phone** or **Computer** whatever the device, or **Automatic** again.',
    target: '#layout-choice',
    side: 'bottom',
    enter: () => {
      if (!visible('#layout-choice')) press('#settings-button');
    },
    leave: () => {
      if (visible('#layout-choice')) press('#settings-button');
    },
  },
  {
    id: 'retro-route',
    chapter: 'more',
    title: 'A synthesis route from Claude',
    text: 'Draw or open any molecule, then **File › Retrosynthesis** (or **Retrosynthesis** in the top bar): pick what you need, press **Ask Claude**, and a new chat opens in the Claude app with the request written in. You can also just ask Claude in the chat. Either way it settles what you need: the **scheme**, the **XYZ files** or **both**, and whether the files should be **ready to run** (method, solvent, cores, a transition-state search per step). Then the route opens in this window, shown here with an example (lidocaine):\n\n• **Synthesis** draws it as a paper does: structures, bold numbers, reagents over the arrows, conditions under them. **Retrosynthesis** draws it backwards from the target, one disconnection per arrow.\n• A step that does not balance is flagged: its reaction energy cannot be worked out until it does.\n• **Save all (.zip)**: both schemes (SVG and PNG), an .xyz of every compound, the inputs, the transition-state searches, a script that prints ΔG and ΔG‡ for each step, and a README that says how to read them.',
    target: '#retro-view',
    side: 'bottom',
    enter: async () => {
      if (!visible('#retro-window')) await showRoute(EXAMPLE_ROUTE, { ...useRetro.getState().options, output: 'both' });
      return waitFor(() => !!visible('#retro-scheme svg'), 15000);
    },
    leave: () => useRetro.getState().show(null),
  },
  // ---------- 2D: start ----------
  {
    id: 'draw-new',
    chapter: 'draw-start',
    title: 'A 2D drawing, in a tab',
    text: 'Clausto has two sides. The **3D** side builds molecules and reads calculations; the **2D** side draws structures and reaction schemes the way a paper prints them.\n\nThe **+** next to the tabs offers both: **New molecule (3D)** or **New drawing (2D)** (Ctrl+Alt+N). Each tab remembers which kind it is, so a scheme and the molecules in it can sit side by side, and switching tabs switches the whole workspace.',
    target: '#new-tab',
    side: 'bottom',
    task: 'Open a new drawing',
    done: () => ed().drawing != null,
    doIt: { label: 'Open one for me', run: () => ed().newDrawing() },
  },
  {
    id: 'draw-rail',
    chapter: 'draw-start',
    title: 'The drawing tools',
    text: 'Down the left side:\n\n• **Select** (V): pick, box-select, move, turn with the round handle.\n• **Bond** (B): single, double, triple, wedge, hash, wavy, bold, dashed.\n• **Chain** (K), **Ring** (R), **Atom** (A, with the periodic table, placeholders and groups) and **Charge**.\n• **Arrows** (W), **plus signs and brackets**, **Text** (T), **compound numbers** and the **Eraser** (E).\n\nA tool with a small corner has choices: click it again to open them. Ctrl+Z undoes, Del deletes, the mouse wheel scrolls and Ctrl+wheel zooms.',
    target: '[data-tour=draw-rail]',
    side: 'right',
    enter: () => showDrawing(),
  },
  // ---------- 2D: structures ----------
  {
    id: 'draw-ring',
    chapter: 'draw-structures',
    title: 'Rings',
    text: 'Pick the **Ring** tool and click the paper: a benzene ring, drawn the usual way up. Click the tool again for cyclopropane to cyclooctane.\n\nClick a ring **atom** to hang a new ring from it, or a ring **bond** to fuse one on (naphthalene is two clicks). A dashed outline shows where the ring will go before you click.',
    target: '#draw-tool-ring',
    side: 'right',
    enter: () => showDrawing(),
    task: 'Put a benzene ring on the paper',
    done: () => useDraw.getState().doc.atoms.length >= 6,
    doIt: {
      label: 'Draw one for me',
      run: () => {
        useDraw.getState().setTool('ring', { ringSize: 6, aromatic: true });
        edit((e) => void addRing(e, ringPoints(e.d, 6, { kind: 'point', x: 0, y: 0 }), true), 'Added a benzene ring');
        window.dispatchEvent(new Event('clausto:draw-fit'));
      },
    },
  },
  {
    id: 'draw-bond',
    chapter: 'draw-structures',
    title: 'Bonds and chains',
    text: 'With the **Bond** tool, click an atom to grow a bond in the free direction (a dashed line shows it first), or drag from it to aim: bonds snap to 30° steps, Shift lets them go free. Click a **bond** to make it double, then triple; with the wedge tool, click a wedge again to turn it round.\n\nHover any atom and type its element: **N**, **O**, **S**, **F**, **P**, **I**, **L** for Cl, **B** for Br, **+** and **−** for a charge. Hover a bond and type **1**, **2**, **3**, **W** (wedge) or **H** (hash).\n\nThe **Chain** tool draws a zigzag as long as you drag, counting the bonds as you go.',
    target: '#draw-tool-bond',
    side: 'right',
    enter: () => showDrawing(),
    task: 'Grow a bond off the ring',
    done: () => useDraw.getState().doc.atoms.length >= 7,
    doIt: {
      label: 'Add one for me',
      run: () => {
        const d = useDraw.getState().doc;
        if (!d.atoms.length) edit((e) => void addRing(e, ringPoints(e.d, 6, { kind: 'point', x: 0, y: 0 }), true));
        const first = useDraw.getState().doc.atoms[0].id;
        useDraw.getState().setTool('bond', { order: 1, bondStyle: 'plain' });
        edit((e) => void growBond(e, first, { el: 'O' }), 'Added a bond to an O');
      },
    },
  },
  {
    id: 'draw-atoms',
    chapter: 'draw-structures',
    title: 'Atoms, placeholders and groups',
    text: 'The **Atom** tool opens the whole **periodic table**, then:\n\n• **Placeholders**: R, R¹, X, **D** (a donor), A, Nu, E, LG, PG… They stand for anything: say what they mean in the **legend**.\n• **Groups**: Me, Ph, OMe, Boc, Ts, CO₂Me, CF₃… These are real atoms underneath: they count in the formula and go to 3D. OMe reads MeO when its bond comes from the right.\n\nOr **double-click any atom** and type what it should be: `N`, `OMe`, `R1`.',
    target: '#draw-tool-atom',
    side: 'right',
    enter: () => showDrawing(),
  },
  {
    id: 'draw-templates',
    chapter: 'draw-structures',
    title: 'Ready-made structures and SMILES',
    text: '**Structures** in the bar above the paper opens rings, heterocycles, amino acids, nucleobases, sugars, ligands, reagents and solvents, and a box for a **SMILES**. You can also paste a SMILES or a .mol straight onto the paper with Ctrl+V.\n\nWedges in the SMILES come out as wedges, and wedges you draw go back into the SMILES, so stereo survives the round trip.',
    target: '#draw-templates-button',
    side: 'bottom',
    enter: () => showDrawing(),
    task: 'Add aspirin from its SMILES',
    done: () => useDraw.getState().doc.atoms.some((a) => a.el === 'O') && useDraw.getState().doc.atoms.length >= 13,
    doIt: { label: 'Add it for me', run: () => addSmiles('CC(=O)Oc1ccccc1C(=O)O').then(() => window.dispatchEvent(new Event('clausto:draw-fit'))) },
  },
  {
    id: 'draw-clean',
    chapter: 'draw-structures',
    title: 'The broom: tidy the page',
    text: 'The **broom** in the bar does for a drawing what it does for a molecule: it makes it clean. Every structure is redrawn with even bonds and angles (the same molecule, the same stereo), each reaction row is put on one straight line with even gaps, each arrow is made long enough for its reagents and conditions, rows start at the same left edge, and the caption and legend go underneath.\n\nSelect a few things first to tidy only those. Ctrl+Z puts it back.',
    target: '#draw-clean',
    side: 'bottom',
    enter: () => messyScheme(),
    task: 'Sweep the page',
    done: () => {
      const d = useDraw.getState().doc;
      const a = d.arrows[0];
      return !!a && Math.abs(a.y1 - a.y2) < 1e-6 && Math.abs(a.x2 - a.x1) > 2.5;
    },
    doIt: { label: 'Sweep it for me', run: () => tidyPage() },
  },
  {
    id: 'draw-valence',
    chapter: 'draw-structures',
    title: 'Bonds that cannot be',
    text: 'An atom that makes more bonds than it can gets a **red box** round it, the way ChemDraw marks one: a carbon with five bonds, a neutral oxygen with three, a nitrogen with four and no charge. Hover it to read what is wrong.\n\nIt is only on the screen: the box is never in the SVG, the PNG or the ChemDraw file. Give the atom its charge (N⁺, O⁺) and the box goes.',
    target: '[data-tour="draw-canvas"]',
    side: 'right',
    enter: async () => {
      await showDrawing('CC(=O)c1ccccc1');
      const d = useDraw.getState().doc;
      const o = d.atoms.find((a) => a.el === 'O');
      if (o && !valenceProblems(d).size) {
        edit((e) => {
          const c = e.addAtom(o.x + 1, o.y + 0.4);
          e.d.bonds.push({ id: e.id(), a: o.id, b: c, order: 1, style: 'plain' });
        }, 'A bond too many, to show the warning');
        window.dispatchEvent(new Event('clausto:draw-fit'));
      }
    },
    task: 'Take the extra bond away (Ctrl+Z)',
    done: () => !valenceProblems(useDraw.getState().doc).size,
    doIt: { label: 'Undo it for me', run: () => useDraw.getState().undo() },
  },
  {
    id: 'draw-stereo',
    chapter: 'draw-structures',
    title: '(R), (S), (E) and (Z)',
    text: 'In **Style of the whole drawing**, tick **(R)/(S) and (E)/(Z) labels**: every stereocentre that a wedge or a hash gives a configuration, and every double bond whose groups are fixed, gets its italic descriptor in brackets beside it, worked out by the CIP rules.\n\nThey are kept right as you draw: swap a wedge for a hash and the label changes with it. A centre with no wedge has no configuration, so it gets no label, and a structure with a placeholder (R, X) gets none either, because what it stands for decides the priorities.',
    target: '#draw-stereo-labels',
    side: 'left',
    enter: async () => {
      await showDrawing('C[C@H](N)C(=O)O');
      useDraw.getState().select([]);
    },
    task: 'Switch the labels on',
    done: () => !!useDraw.getState().doc.style.stereoLabels,
    doIt: { label: 'Switch them on for me', run: () => showStereoLabels(true) },
    leave: () => void showStereoLabels(false),
  },
  // ---------- 2D: geometry ----------
  {
    id: 'draw-geometry',
    chapter: 'draw-geometry',
    title: 'Exact lengths, angles and cis/trans',
    text: 'With the **Select** tool:\n\n• pick **one bond** to type its **length** (in standard bonds; 1.5 makes it half as long again),\n• pick **two bonds that meet** (or three atoms) to type the **angle**,\n• pick **three bonds in a row** (or four atoms) for the **dihedral**.\n\nThe smaller side moves; inside a ring, only the end atom does. A flat drawing has only two dihedrals, **0° (cis)** and **180° (trans)**: the buttons mirror one end across the middle bond. The exact 3D value comes once it is built in 3D.',
    target: '#draw-geometry',
    side: 'left',
    enter: async () => {
      await showDrawing('CC(=O)Oc1ccccc1C(=O)O');
      const st = useDraw.getState();
      st.setTool('select');
      const b = st.doc.bonds.find((x) => x.order === 1);
      if (b && !st.selection.length) st.select([b.id]);
    },
  },
  // ---------- 2D: scheme ----------
  {
    id: 'draw-arrow',
    chapter: 'draw-scheme',
    title: 'Arrows, reagents and conditions',
    text: 'The **Arrow** tool draws a reaction arrow where you drag; click it again for an **equilibrium**, a **retrosynthetic** ⇒, **resonance**, a **dashed** or a crossed-out arrow, and **curved** arrows (an electron pair) and **fishhooks** (one electron) for mechanisms. Drag the square on a curved arrow to bend it.\n\nA new reaction arrow opens a box on the paper for what goes **over** it (reagents, catalysts) and **under** it (solvent, medium, temperature, time, yield); **double-click** any arrow to open it again. Formulas are subscripted for you: K2CO3 prints as K₂CO₃.',
    target: '#draw-tool-arrow',
    side: 'right',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
    task: 'Add an arrow with reagents',
    done: () => useDraw.getState().doc.arrows.some((a) => !!a.above),
    doIt: {
      label: 'Add one for me',
      run: () => {
        const d = useDraw.getState().doc;
        const x = d.atoms.length ? Math.max(...d.atoms.map((a) => a.x)) + 1 : 0;
        const y = d.atoms.length ? (Math.min(...d.atoms.map((a) => a.y)) + Math.max(...d.atoms.map((a) => a.y))) / 2 : 0;
        let id = 0;
        edit((e) => void e.d.arrows.push({ id: (id = e.id()), x1: x, y1: y, x2: x + 4, y2: y, kind: 'forward', above: 'NaOH, H2O', below: 'reflux, 2 h\n92%' }), 'Added an arrow', () => [id]);
        useDraw.getState().setTool('select');
        window.dispatchEvent(new Event('clausto:draw-fit'));
      },
    },
  },
  {
    id: 'draw-conditions',
    chapter: 'draw-scheme',
    title: 'Conditions with one click',
    text: 'Under the text boxes of an arrow are the usual picks, each sent where it belongs: **reagents** over the arrow (NaBH₄, Pd/C, mCPBA, K₂CO₃…); the **medium** (acidic, basic, aq.), the **solvent**, the **temperature** (rt, 0 °C, −78 °C, reflux, Δ, hν), the **time** and the **atmosphere** under it, joined with commas the way papers write them. Type your own temperature or a **yield** (it goes on a line of its own). **(1) (2)** numbers the lines for operations done one after the other.\n\nThe **B I x² x₂** buttons format the selected letters.',
    target: '#draw-conditions',
    side: 'left',
    enter: async () => {
      await showDrawing('CC(=O)c1ccccc1');
      const st = useDraw.getState();
      let ar = st.doc.arrows.find((a) => !isCurved(a.kind));
      if (!ar) {
        const d = st.doc;
        const x = Math.max(...d.atoms.map((a) => a.x)) + 1.2;
        const y = (Math.min(...d.atoms.map((a) => a.y)) + Math.max(...d.atoms.map((a) => a.y))) / 2;
        let id = 0;
        edit((e) => void e.d.arrows.push({ id: (id = e.id()), x1: x, y1: y, x2: x + 3, y2: y, kind: 'forward', above: 'NaBH4' }), 'Added an arrow');
        ar = useDraw.getState().doc.arrows.find((a) => a.id === id);
        window.dispatchEvent(new Event('clausto:draw-fit'));
      }
      st.setTool('select');
      if (ar) useDraw.getState().select([ar.id]);
      await waitFor(() => !!visible('#draw-conditions'), 3000);
    },
    task: 'Put MeOH and 0 °C under the arrow',
    done: () => useDraw.getState().doc.arrows.some((a) => /MeOH/.test(a.below ?? '') && /0 °C/.test(a.below ?? '')),
    doIt: {
      label: 'Pick them for me',
      run: () => {
        const ar = useDraw.getState().doc.arrows.find((a) => !isCurved(a.kind));
        if (ar) edit((e) => void (e.d.arrows = e.d.arrows.map((x) => (x.id === ar.id ? { ...x, below: withPick(withPick(x.below ?? '', 'MeOH'), '0 °C') } : x))), 'Picked MeOH and 0 °C');
      },
    },
  },
  {
    id: 'draw-rxtable',
    chapter: 'draw-scheme',
    title: 'The reaction table of a step',
    text: '**Table** in the bar works out the amounts of the step an arrow shows, for the notebook or the SI: the structures to its left are the **reactants** (the first is the limiting one), what is written or drawn over and under it becomes **reagents**, **catalysts** (anything in mol%) and **solvents**, and the structures after it are the **products**.\n\nType the **scale** in mmol (or the mass of the limiting reactant) and the **equivalents**; the molar masses come from the structures, from a formula such as K₂CO₃, or from a list of the usual reagents and solvents, and the masses, the volumes of the liquids, the molarity of the solvent and the **yield** follow. Copy it into Excel, save a .csv, or put it on the paper under the scheme.',
    target: '#draw-rx-button',
    side: 'bottom',
    enter: () => messyScheme(true),
    task: 'Open the table',
    done: () => useRxTable.getState().arrow !== null,
    doIt: { label: 'Open it for me', run: () => openReactionTable() },
    leave: () => useRxTable.getState().set(null),
  },
  {
    id: 'draw-text',
    chapter: 'draw-scheme',
    title: 'Text and captions',
    text: 'The **Text** tool writes wherever you click; double-click any text to change it. Select letters and press **B**, ***I***, **x²** or **x₂** above the box (or Ctrl+B, Ctrl+I, Ctrl+. and Ctrl+,); the symbols schemes need (°, Δ, hν, ‡, ⇌, α, β…) are one click away. Typed by hand it is `**bold**`, `*italic*`, `^+` up and `_2` down.\n\nIn the panel each text has its own **font**, size, **weight** (thin to black), colour and alignment. Tick **Caption** and the first words print in bold, as in **Scheme 1.**',
    target: '#draw-tool-text',
    side: 'right',
    enter: () => showDrawing(),
  },
  {
    id: 'draw-numbers',
    chapter: 'draw-scheme',
    title: 'Compound numbers',
    text: 'The **#** tool puts the next bold number under the structure you click (1, 2, 3…). The number moves with its structure and goes when it does. **Renumber 1, 2, 3…** in the panel puts them in reading order after you have moved things around.',
    target: '#draw-tool-number',
    side: 'right',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
    task: 'Number the structure',
    done: () => useDraw.getState().doc.texts.some((t) => !!t.number),
    doIt: {
      label: 'Number it for me',
      run: () => {
        const a = useDraw.getState().doc.atoms[0];
        if (a) edit((e) => void addNumber(e, a.id), 'Numbered the compound');
      },
    },
  },
  {
    id: 'draw-legend',
    chapter: 'draw-scheme',
    title: 'Placeholders and their legend',
    text: 'Put a placeholder on an atom (D, R¹, X…) and the **Legend** in the panel offers it: type what it stands for, such as **D = donor**. The legend is drawn under the scheme as ordinary text, so you can move it, and it is rewritten whenever you change an entry.\n\nPlaceholders are not atoms: the formula says so, and a structure with one cannot be built in 3D until it is swapped for an element or a group.',
    target: '#draw-legend',
    side: 'left',
    enter: () => showDrawing(),
    task: 'Add a placeholder D and say what it is',
    done: () => useDraw.getState().doc.legend.some((e) => e.key === 'D' && !!e.meaning),
    doIt: {
      label: 'Do it for me',
      run: () => {
        edit((e) => {
          const at = e.d.atoms.length ? Math.max(...e.d.atoms.map((a) => a.x)) + 2 : 0;
          const c = e.addAtom(at, 0);
          growBond(e, c, { angle: rad(-30) });
          const d = e.addAtom(at - Math.cos(rad(30)), 0.5, '*', { label: 'D' });
          e.addBond(c, d);
          e.d.legend = [...e.d.legend.filter((x) => x.key !== 'D'), { key: 'D', meaning: 'donor' }];
          syncLegend(e);
        }, 'Added D and its legend');
        window.dispatchEvent(new Event('clausto:draw-fit'));
      },
    },
  },
  {
    id: 'draw-brackets',
    chapter: 'draw-scheme',
    title: 'Plus signs and brackets',
    text: 'The shape tool puts down **plus signs** between reactants, and **brackets**: click a structure and they close round it, or drag a box. Square, round, braces, and **transition-state brackets** with their **‡**; the panel adds a charge or an *n* at the corners. Drag the square at the bottom right to resize them.',
    target: '#draw-tool-shape',
    side: 'right',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
  },
  {
    id: 'draw-arrange',
    chapter: 'draw-scheme',
    title: 'Line things up',
    text: 'Select several things and **Arrange** in the panel lines them up: left, centre or right edges, tops, middles (a scheme on one line) or bottoms, or spaces them evenly. It also flips, turns by 15°, duplicates (Ctrl+D) and deletes.\n\nTurn freely with the **round handle** above the selection (15° steps; Shift for any angle). **G** shows a grid that new things snap to.',
    target: '#draw-arrange',
    side: 'left',
    enter: async () => {
      await showDrawing('CC(=O)Oc1ccccc1C(=O)O');
      useDraw.getState().setTool('select');
      selectAll();
    },
  },
  // ---------- 2D: look ----------
  {
    id: 'draw-style',
    chapter: 'draw-look',
    title: 'The journal style',
    text: 'With nothing selected, the panel shows the **style of the whole drawing**. It starts in the **ACS 1996** document style that most chemistry journals ask for: 14.4 pt bonds, 0.6 pt lines, 10 pt Arial. **Slides** doubles it for a projector; **Colour** colours atoms by element.\n\nChange the **font** and its size, the **bond length** (the whole drawing scales), line and wedge widths, the gap between double-bond lines, carbon labels (skeletal, CH₃ ends or every C), and the background. Any atom, bond, text or arrow can also take a colour of its own.',
    target: '#draw-style',
    side: 'left',
    enter: async () => {
      await showDrawing('CC(=O)Oc1ccccc1C(=O)O');
      useDraw.getState().select([]);
      document.querySelector('#draw-style')?.scrollIntoView({ block: 'start' });
    },
  },
  // ---------- 2D: out ----------
  {
    id: 'draw-export',
    chapter: 'draw-out',
    title: 'Export for the paper',
    text: '**Export** gives:\n\n• **SVG**: vector, sharp at any size, sized in points like the page.\n• **PNG** at 300 dpi (Ctrl+P), or 600 dpi with a transparent background.\n• **ChemDraw (.cdxml)**, for a journal template or a co-author who uses ChemDraw.\n• a **.mol** of the structures, or their **SMILES**.\n\n**Copy as a picture** (Ctrl+Shift+C) puts it straight into Word or PowerPoint. The save button keeps the drawing itself as a **.c2d** to edit again.',
    target: '#draw-export',
    side: 'bottom',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
  },
  {
    id: 'draw-cdxml',
    chapter: 'draw-out',
    title: 'Open a ChemDraw file',
    text: 'The open button takes a **ChemDraw .cdxml** as well as a .c2d: structures, wedges and hashes, charges, labels such as OMe or R¹, every kind of arrow with the text over and under it, plus signs, brackets and captions all come across, in the file\'s own bond length so the page keeps its size. What Clausto cannot draw (orbitals, TLC plates, freehand) is left out and named in the message.\n\nChemDraw\'s binary **.cdx** is not read: in ChemDraw use File › Save As › CDXML first.',
    target: '[data-tour="draw-workspace"]',
    side: 'right',
    enter: () => showDrawing(),
    task: 'Open the example ChemDraw file',
    done: () => /chemdraw-example/.test(ed().fileName),
    doIt: { label: 'Open one for me', run: () => openDrawingFile('chemdraw-example.cdxml', CDXML_EXAMPLE) },
  },
  {
    id: 'draw-3d',
    chapter: 'draw-out',
    title: 'From 2D to 3D and back',
    text: '**To 3D** builds the selected structures (or all of them) as a 3D molecule in a new tab: hydrogens added, a force-field shape, the wedges kept. From there it is an ordinary 3D molecule, ready for a Gaussian input.\n\nThe other way: in a 3D tab, **File › Draw this molecule in 2D** draws it as a structure in a new drawing tab.',
    target: '#draw-to-3d',
    side: 'bottom',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
  },
  {
    id: 'draw-3d-view',
    chapter: 'draw-out',
    title: '2D and 3D in the same place',
    text: '**3D view** in the bar opens the molecule you are drawing in 3D beside the paper, rebuilt as you draw: add a bond and it turns up there a moment later. Select a structure to see that one. Turn and zoom it with the mouse; the cube opens it in a 3D tab of its own.',
    target: '#draw-3d-view',
    side: 'bottom',
    enter: () => showDrawing('CC(=O)Oc1ccccc1C(=O)O'),
    task: 'Open the 3D view',
    done: () => useSideViews.getState().draw3d,
    doIt: { label: 'Open it for me', run: () => useSideViews.getState().set({ draw3d: true }) },
    leave: () => useSideViews.getState().set({ draw3d: false }),
  },
  {
    id: 'flat-2d',
    chapter: 'draw-out',
    title: 'And 2D beside a 3D molecule',
    text: 'The other way round: in a molecule tab, **View › Show the 2D structure beside it** draws the molecule as a journal structure next to the 3D view, redrawn as you build. The pen in its corner opens it as a drawing to put in a scheme.',
    target: '[data-tour="view-menu"]',
    side: 'bottom',
    enter: () => {
      const st = ed();
      if (st.drawing == null && st.mol.atoms.length) return;
      const mol = st.tabs.find((t) => !t.drawing);
      if (mol) return st.switchTab(mol.id);
      const aspirin = SAMPLES.find((x) => x.name === 'Aspirin');
      if (aspirin) st.load(parseXyz(aspirin.xyz), 'aspirin.gjf');
    },
    task: 'Show the 2D structure',
    done: () => useSideViews.getState().flat2d,
    doIt: { label: 'Show it for me', run: () => useSideViews.getState().set({ flat2d: true }) },
    leave: () => useSideViews.getState().set({ flat2d: false }),
  },
  {
    id: 'draw-animate',
    chapter: 'draw-out',
    title: 'Animate a scheme',
    text: '**Animate** plays the scheme building itself up the way it is read: row by row, left to right, every arrow with its reagents and conditions, mechanism arrows one at a time, then the caption. Pick how each piece comes in (fade, wipe, appear) and how long it stays, then save a **video** for PowerPoint, a **GIF**, or **one PNG per step** for a slide-by-slide build.',
    target: '#draw-animate-button',
    side: 'bottom',
    enter: () => messyScheme(true),
    task: 'Open the animation',
    done: () => useAnimate.getState().open,
    doIt: { label: 'Open it for me', run: () => openAnimate() },
    leave: () => useAnimate.getState().set(false),
  },
  {
    id: 'draw-claude',
    chapter: 'draw-out',
    title: 'Ask Claude to draw it',
    text: 'With the Clausto connector on (the **Claude** button at the top), Claude can draw on this side too: ask it for "the Suzuki coupling of 4-bromoanisole with phenylboronic acid as a scheme" and it opens a drawing with the structures, the arrow, the reagents over it and the conditions under it, numbered, with a caption. It can read the drawing back, change the text on an arrow, tidy the page, build a structure in 3D and export the picture, the ChemDraw file or the animation.\n\n"Do it for me" draws what such a request gives.',
    target: '[data-tour="draw-workspace"]',
    side: 'right',
    enter: () => showDrawing(),
    task: 'Draw the example',
    done: () => ed().fileName === 'suzuki-coupling.c2d',
    doIt: {
      label: 'Draw it for me',
      run: () =>
        drawSchemeTool({
          name: 'suzuki-coupling',
          items: [
            { type: 'structure', smiles: 'COc1ccc(Br)cc1', number: '1' },
            { type: 'plus' },
            { type: 'structure', smiles: 'OB(O)c1ccccc1', number: '2' },
            { type: 'arrow', above: 'Pd(PPh3)4 (5 mol%)', below: 'K2CO3, dioxane/H2O\n90 °C, 12 h\n85%' },
            { type: 'structure', smiles: 'COc1ccc(cc1)-c1ccccc1', number: '3' },
          ],
          caption: 'Scheme 1. Suzuki coupling.',
        }),
    },
  },
  {
    id: 'draw-route',
    chapter: 'draw-out',
    title: 'A Claude route as a drawing',
    text: 'When Claude plans a synthesis route, the route window has **Edit as a drawing**: the whole scheme opens as a 2D drawing, with every structure, bold number, reagent and condition editable. Move things, restyle it, add a caption, then export it for the paper.',
    target: '[data-tour=draw-canvas]',
    side: 'right',
    enter: async () => {
      const st = ed();
      if (st.drawing != null && st.fileName.endsWith('-scheme.c2d')) return;
      const open = st.tabs.find((t) => t.drawing && t.fileName.endsWith('-scheme.c2d'));
      if (open) return st.switchTab(open.id);
      const { OCL, chem } = await chemistryModules();
      await routeToDrawing(chem.checkRoute(OCL, EXAMPLE_ROUTE));
    },
  },
];

/** The reaction profile sample opens three outputs and the profile dialog; resolves when the diagram is drawn. */
function openProfileSample() {
  const s = RESULT_SAMPLES.find((x) => x.file === 'proline-aminoxylation-profile');
  if (s) openResultSample(s);
  return waitFor(() => !!visible('#profile-chart'), 20000);
}

/** A small reduction scheme put down carelessly (the product too high, the arrow short and tilted), for the broom; tidy for the animation. */
async function messyScheme(tidy = false) {
  const st = ed();
  const name = tidy ? 'reduction-scheme.c2d' : 'messy-scheme.c2d';
  if (st.fileName === name) return;
  const open = st.tabs.find((t) => t.drawing && t.fileName === name);
  if (open) return st.switchTab(open.id);
  const { OCL } = await chemistryModules();
  const e = new Ed(emptyDrawing());
  const a = insertDrawing(e, drawingFromSmiles(OCL, 'CC(=O)c1ccccc1'), 0, 0);
  addNumber(e, a[0], '1');
  const b = insertDrawing(e, drawingFromSmiles(OCL, 'CC(O)c1ccccc1'), 9.5, -1.6);
  addNumber(e, b[0], '2');
  e.d.arrows.push({ id: e.id(), x1: 4.2, y1: 0.9, x2: 5.8, y2: 0.5, kind: 'forward', above: 'NaBH4', below: 'MeOH, 0 °C → rt\n92%' });
  e.d.texts.push({ id: e.id(), x: 0.5, y: -5, text: 'Scheme 1. Reduction of acetophenone.', caption: true });
  newDrawingTab(tidy ? tidyLayout(e.d) : e.d, name);
  window.dispatchEvent(new Event('clausto:draw-fit'));
}

/** A drawing tab to work in: the shown one, one already open, or a new one; `seed` is drawn into it when it is empty. */
async function showDrawing(seed?: string) {
  const st = ed();
  if (st.drawing == null) {
    const open = st.tabs.find((t) => t.drawing);
    if (open) st.switchTab(open.id);
    else st.newDrawing();
  }
  if (seed && !useDraw.getState().doc.atoms.length) {
    await addSmiles(seed);
    useDraw.getState().select([]);
    window.dispatchEvent(new Event('clausto:draw-fit'));
  }
}
