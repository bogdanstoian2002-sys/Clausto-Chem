import { useSideViews } from './draw/SideViews';
import { cleanUp, tidyPage, copyPicture, drawFromThreeD, exportCdxml, exportPng, exportSvg, toThreeD } from './draw/actions';
import { openEnsemble } from './EnsembleDialog';
import { openProfile } from './ProfileDialog';
import { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { SearchIcon } from 'lucide-react';
import { openTabs, selectedPart, useDisplay, useEditor, useZone } from '@clausto/viewport';
import { workOnPart } from './PartFocus';
import { requestCloseTab } from './TabBar';
import { openCalcGuide } from './calc/CalcGuide';
import { openCompare } from './CompareDialog';
import { openConformers } from './ConformersDialog';
import { openTsGuess } from './TsGuessDialog';
import { openOrca } from './OrcaDialog';
import { openJobScript } from './JobScriptDialog';
import { openBatch } from './BatchDialog';
import { showRoute } from './retro/engine';
import { EXAMPLE_ROUTE } from './retro/example';
import { useRetro } from './retro/retroStore';
import { openRetrosynthesis } from './retro/start';
import { openPes, surfaceOf } from './pes/surface';
import { openCounterpoise } from './CounterpoiseDialog';
import { openZMatrix } from './ZMatrixDialog';
import { haveCrystal, openCrystal } from './CrystalDialog';
import { openSmiles } from './SmilesDialog';
import { startLesson, startTutorial } from './tutorial/tourStore';
import { LESSONS } from './tutorial/lessons';
import { copyAtoms, pasteAtoms } from './copyPaste';
import { ELEMENTS, ELEMENT_NAMES, FRAGMENTS, atomLabel, centroid, components, extractAtoms, findResidues, formula, isBiomolecule, residueFullName, residueGroups, residueLabel, search, waterAtoms, type Molecule } from '@clausto/core';
import { parseXyz, writeByFormat } from '@clausto/io';
import { copy } from './clipboard';
import { RESULT_SAMPLES, SAMPLES, openResultSample } from './samples';
import { keys } from './lib/utils';
import { useFolder } from './Folder';
import { useTheme } from './theme';

export interface PaletteItem {
  label: string;
  /** Extra words to match on (not shown). */
  keywords?: string;
  hint: string;
  run: () => void;
}

interface Hooks {
  onOpen: () => void;
  onSave: (format: 'gjf' | 'xyz' | 'mol' | 'sdf') => void;
  onHelp: () => void;
  onFolder?: () => void;
  onPicture?: (transparent: boolean) => void;
}

const startTransform = (mode: 'grab' | 'rotate' | 'scale') => window.dispatchEvent(new CustomEvent('clausto:transform', { detail: mode }));

/** Everything the search bar can find: commands, tools, samples, fragments, elements, atoms, groups, molecules and modes. */
export function buildItems(hooks: Hooks): PaletteItem[] {
  const s = useEditor.getState();
  const mol: Molecule = s.mol;
  const items: PaletteItem[] = [];
  const cmd = (label: string, hint: string, run: () => void, keywords = '') => items.push({ label, hint, run, keywords });

  cmd('Open file…', 'Ctrl+O', hooks.onOpen, 'load import xyz gjf com log out');
  if (hooks.onFolder) cmd('Open folder…', 'Command', hooks.onFolder, 'directory workspace batch compare energies');
  cmd('Save as Gaussian input (.gjf)', 'Ctrl+S', () => hooks.onSave('gjf'), 'export write com');
  cmd('Save as .xyz', 'Command', () => hooks.onSave('xyz'), 'export write');
  cmd('Save as .mol (MDL molfile)', 'Command', () => hooks.onSave('mol'), 'export write molfile mdl');
  cmd('Save as .sdf', 'Command', () => hooks.onSave('sdf'), 'export write sd file');
  if (mol.atoms.length) cmd('Copy the Gaussian input (.gjf text)', 'Command', () => copy(writeByFormat(useEditor.getState().mol, 'gjf'), 'the Gaussian input'), 'clipboard paste cluster gjf com input');
  cmd('New molecule (new tab)', 'Command', s.newTab, 'new tab empty blank workspace start');
  cmd(`Close tab (${s.fileName})`, 'Command', () => requestCloseTab(), 'close tab file document');
  for (const t of openTabs(s)) if (t.id !== s.activeTab) cmd(`Go to tab: ${t.fileName}${t.unsaved ? ' (unsaved)' : ''}`, 'Tab', () => useEditor.getState().switchTab(t.id), 'switch tab open molecule file');
  cmd('Tutorials: one feature at a time', 'Command', () => startTutorial(), 'tutorial tutorials tour guide learn help start beginner newbie walkthrough how to introduction lesson course video clip');
  for (const l of LESSONS) cmd(`Tutorial: ${l.title}`, 'Tutorial', () => startLesson(l.id), `tutorial lesson learn how to ${l.about}`);
  cmd('Calculation guide: what should Gaussian run?', 'Command', openCalcGuide, 'gaussian job route opt freq optimization frequency ts transition irc scan td uv nmr nbo method basis level time estimate manual help');
  cmd('Reaction energy profile of the open outputs', 'Command', openProfile, 'energy diagram profile reaction pathway barrier activation delta g gibbs transition state ts intermediate plot figure paper');
  cmd('Conformer ensemble: averaged NMR and spectra of the folder', 'Command', openEnsemble, 'conformer ensemble boltzmann population average weighted nmr shift ir uv vis spectrum folder crest mixture');
  if (mol.atoms.length) cmd(s.selection.length ? `Copy the ${s.selection.length} selected atoms` : 'Copy all atoms', 'Ctrl+C', () => void copyAtoms(), 'copy clipboard xyz duplicate other tab');
  cmd('Paste atoms', 'Ctrl+V', () => void pasteAtoms(), 'paste clipboard xyz import insert other tab');
  if (s.selection.length) cmd('Duplicate the selection', 'Shift+D', () => s.pasteAtoms(extractAtoms(s.mol, s.selection), { message: 'Duplicated beside the molecule (selected: G moves it)' }), 'copy clone duplicate');
  cmd('Undo', 'Ctrl+Z', s.undo);
  cmd('Redo', 'Ctrl+Shift+Z', s.redo);
  cmd(s.selection.length ? 'Mirror the selection' : 'Mirror image (enantiomer)', 'Ctrl+M', () => s.mirror(), 'mirror flip reflect enantiomer chirality invert handedness');
  cmd(`${useDisplay.getState().stereo ? 'Hide' : 'Show'} stereo labels (R/S, E/Z)`, 'View', () => useDisplay.getState().set({ stereo: !useDisplay.getState().stereo }), 'chirality chiral stereocentre stereocenter cip r s e z cis trans configuration');
  if (mol.atoms.length > 1) cmd('Symmetrize (point group)', 'Command', () => s.symmetrize(0.1), 'symmetry point group c2v d3h td symmetric symmetrise gaussview');
  cmd('Clean up geometry (broom)', 'Command', () => void s.runBroom(), 'optimize optimise force field mmff minimize tidy');
  cmd('Add hydrogens', 'Command', () => s.addHydrogens(), 'add h fill valence saturate protonate hydrogen');
  cmd('Remove hydrogens', 'Command', () => s.removeHydrogens(), 'delete strip h hydrogen');
  cmd('Select all atoms', 'A', s.selectAll);
  cmd('Deselect all', 'Alt+A', s.clearSelection, 'clear selection none');
  cmd('Box select', 'B', () => s.setBoxSelecting(true), 'rectangle marquee');
  cmd('Move selection', 'G', () => startTransform('grab'), 'grab translate');
  cmd('Rotate selection', 'R', () => startTransform('rotate'), 'turn spin');
  cmd('Scale selection', 'S', () => startTransform('scale'), 'resize');
  cmd('Delete selected atoms', 'X', s.deleteSelected, 'remove erase');
  cmd('Group selected atoms', 'Ctrl+G', () => s.groupSelected(), 'make group fragment');
  cmd(`Switch to ${s.editMode === 'object' ? 'Edit' : 'Object'} mode`, 'Tab', s.toggleEditMode, 'edit object mode toggle');
  cmd('Select tool', 'Tool', () => s.setTool('select'), 'pointer pick');
  cmd('Add atom tool', 'Tool', () => s.setTool('add'), 'draw build');
  cmd('Bond tool', 'Tool', () => s.setTool('bond'), 'connect link');
  cmd('Ball and stick style', '1', () => s.setStyle('ballstick'), 'view render');
  cmd('Space filling style', '2', () => s.setStyle('spacefill'), 'view render cpk vdw');
  cmd('Tube (licorice) style', '3', () => s.setStyle('tube'), 'view render stick');
  cmd('Wireframe style', '4', () => s.setStyle('wireframe'), 'view render lines');
  cmd('Frame the molecule', 'Home', s.requestFrame, 'zoom fit view center');
  cmd('Freeze selected atoms', 'Command', () => s.freezeSelected(true), 'fix lock constrain');
  cmd('Unfreeze selected atoms', 'Command', () => s.freezeSelected(false), 'unfix unlock');
  cmd('Add dummy atom at centroid', 'Command', () => s.addDummy('centroid'), 'x bq ghost center');
  cmd('Add dummy atom at centre of mass', 'Command', () => s.addDummy('mass'), 'x bq ghost center com');
  cmd('Make single bond', 'Bond', () => s.bondSelected(1), 'bond order');
  cmd('Make double bond', 'Bond', () => s.bondSelected(2), 'bond order');
  cmd('Make triple bond', 'Bond', () => s.bondSelected(3), 'bond order');
  cmd('Make aromatic bond', 'Bond', () => s.bondSelected(1.5), 'bond order');
  cmd('Make dative bond', 'Bond', () => s.bondSelected('dative'), 'bond order coordinate arrow');
  cmd('Remove bond', 'Bond', () => s.bondSelected(null), 'break unbond');
  cmd('Keyboard shortcuts', '?', hooks.onHelp, 'help keys');
  if (hooks.onPicture) {
    cmd('Save picture (.png)', 'Ctrl+P', () => hooks.onPicture!(false), 'screenshot image png export render photo');
    cmd('Save picture with transparent background', 'Ctrl+Shift+P', () => hooks.onPicture!(true), 'screenshot image png transparent alpha slides');
  }
  if (s.tabs.length > 1) cmd('Compare two structures (RMSD)', 'Compare', openCompare, 'rmsd compare superimpose superpose overlay align deviation crystal pose difference fit');
  cmd('New drawing (2D)', 'Ctrl+Alt+N', () => s.newDrawing(), '2d draw drawing structure scheme chemdraw reaction scheme article figure paper sketch skeletal');
  if (s.mol.atoms.length && s.drawing == null) cmd('Draw this molecule in 2D', 'Command', () => void drawFromThreeD(), '2d draw drawing skeletal structure scheme chemdraw figure paper flat');
  if (s.drawing == null) cmd(useSideViews.getState().flat2d ? 'Close the 2D structure beside the 3D view' : 'Show the 2D structure beside the 3D view', 'View', () => useSideViews.getState().set({ flat2d: !useSideViews.getState().flat2d }), '2d flat skeletal side by side structure live');
  if (s.drawing != null) {
    cmd('Add a structure (templates, SMILES)', '2D', () => window.dispatchEvent(new Event('clausto:draw-templates')), 'template ring benzene amino acid smiles add structure library');
    cmd('Build this drawing in 3D', '2D', () => void toThreeD(), '3d build structure geometry gaussian convert');
    cmd('Export the drawing as SVG', '2D', () => void exportSvg(), 'svg vector export figure paper save picture');
    cmd('Export the drawing as PNG (300 dpi)', '2D', () => void exportPng(300), 'png picture image export figure paper save 300 dpi');
    cmd('Export the drawing for ChemDraw (.cdxml)', '2D', () => void exportCdxml(), 'chemdraw cdxml cdx export journal template');
    cmd('Copy the drawing as a picture', '2D', () => void copyPicture(), 'copy picture image clipboard word powerpoint paste');
    cmd('Broom: tidy the page', '2D', () => void tidyPage(), 'clean tidy layout align rows spacing arrows broom page scheme');
    cmd('Redraw the structures only (even bonds and angles)', '2D', () => void cleanUp(), 'clean coordinates even bonds angles');
    cmd('Animate the scheme (video, GIF, slides)', '2D', () => window.dispatchEvent(new Event('clausto:draw-animate')), 'animation movie mp4 gif build up powerpoint slides reveal');
    cmd('Reaction table of a step (masses, equivalents, yield)', '2D', () => window.dispatchEvent(new Event('clausto:draw-rx')), 'reaction table stoichiometry equivalents equiv mmol mass mg yield scale limiting reagent notebook si excel');
    cmd('Show or hide (R)/(S) and (E)/(Z) labels', '2D', () => window.dispatchEvent(new Event('clausto:draw-stereo')), 'stereo cip r s e z configuration chirality label stereocentre');
    cmd('Open a ChemDraw file (.cdxml)', '2D', () => window.dispatchEvent(new Event('clausto:draw-open')), 'chemdraw cdxml open import file scheme');
    cmd('Show the drawing in 3D beside the paper', '2D', () => useSideViews.getState().set({ draw3d: !useSideViews.getState().draw3d }), '3d view side by side preview');
  }
  cmd('Build from a SMILES', 'Build', () => openSmiles(), 'smiles string text build from line notation structure paste draw molecule name formula ethanol aspirin caffeine');
  if (s.mol.atoms.length > 3) cmd('Find the conformers', 'Build', openConformers, 'conformer conformers rotamer shapes torsion rotatable bond search boltzmann population flexible ensemble mmff lowest energy');
  if (s.tabs.length > 1) cmd('Guess a transition state (QST2)', 'Build', openTsGuess, 'transition state ts saddle point qst2 qst3 reactant product barrier reaction path interpolate guess imaginary frequency atom order');
  if (s.mol.atoms.length) cmd('Run this in ORCA instead', 'Command', openOrca, 'orca inp input free academic licence non-gaussian translate convert keywords cpcm smd maxcore pal nprocs port export');
  if (s.mol.atoms.length) cmd('Submit it to a cluster', 'Command', openJobScript, 'submit cluster slurm sbatch pbs qsub torque sge uge batch script queue partition walltime cores memory scheduler module scratch hpc supercomputer');
  if (surfaceOf(s.log)) cmd('Show the energy surface of this scan', 'Command', openPes, 'potential energy surface pes scan relaxed modredundant 2d map contour landscape saddle point transition state minimum energy path barrier reaction coordinate');
  cmd('Retrosynthesis: plan a route with Claude', 'Command', () => void openRetrosynthesis(), 'retrosynthesis synthesis route plan make how to make claude disconnection steps reagents conditions scheme reaction');
  cmd('Show an example synthesis route', 'Command', () => void showRoute(EXAMPLE_ROUTE, useRetro.getState().options), 'retrosynthesis synthesis route scheme reaction scheme claude disconnection steps reagents conditions lidocaine example article figure xyz zip');
  if (s.tabs.length > 1) cmd('Run this job on all open structures', 'Command', openBatch, 'batch array job all tabs every structure conformers many multiple submit sbatch qsub series chk checkpoint jobs.txt zip queue scan analogues');
  if (s.mol.atoms.length) cmd('Measure an interaction energy (counterpoise)', 'Command', openCounterpoise, 'counterpoise bsse basis set superposition error interaction binding energy complexation dimer fragment hydrogen bond stacking non-covalent ghost');
  if (s.mol.atoms.length) cmd('Write it as a Z-matrix', 'Command', openZMatrix, 'zmatrix z-matrix internal coordinates bond length angle dihedral torsion variables constants old input textbook convert cartesian edit by hand scan');
  if (haveCrystal()) cmd('What this crystal file holds', 'Command', openCrystal, 'crystal cif unit cell symmetry space group asymmetric unit packing z formula fractional x-ray structure molecule whole disorder');
  cmd('Display settings', 'View', () => window.dispatchEvent(new Event('clausto:display')), 'background colour color lighting material opacity hide elements');
  {
    const d = useDisplay.getState();
    cmd(d.hbonds ? 'Hide hydrogen bonds' : 'Show hydrogen bonds', 'View', () => d.set({ hbonds: !d.hbonds }), 'hydrogen bond h-bond hbond dashed contacts donor acceptor network');
    if (s.mol.cell) cmd(d.cellBox ? 'Hide the unit cell' : 'Show the unit cell', 'View', () => d.set({ cellBox: !d.cellBox }), 'unit cell box crystal lattice edges a b c axes packing cif');
    cmd(d.highlight ? 'Stop highlighting the selection' : 'Highlight the selection', 'View', () => d.set({ highlight: !d.highlight }), 'selection highlight glow yellow amber dots halo outline selected');
  }
  {
    const part = selectedPart(s.mol, s.selection);
    if (part) cmd(`Only work on ${part.name}`, 'View', () => workOnPart(part), 'isolate focus local view hide the rest others only chain ligand part alone');
  }
  cmd('Light theme', 'Settings', () => useTheme.getState().setChoice('light'), 'theme appearance white bright day mode');
  cmd('Dark theme', 'Settings', () => useTheme.getState().setChoice('dark'), 'theme appearance black night mode');
  cmd('Theme follows the system', 'Settings', () => useTheme.getState().setChoice('system'), 'theme appearance auto system mode');
  cmd('Add animation keyframe', 'I', () => s.addKeyframe(), 'pose key frame animate timeline');
  cmd('Clear keyframes', 'Animate', s.clearKeyframes, 'reset animation');
  cmd('Stop animation preview', 'Animate', () => s.play(null), 'pause');
  cmd('Save animation as GIF', 'Export', () => document.getElementById('export-gif')?.click(), 'gif animated picture slides');
  cmd('Record animation video (.webm)', 'Export', () => document.getElementById('record-video')?.click(), 'movie mp4 film capture screen record');
  cmd('Export animated .glb for PowerPoint', 'Export', () => document.getElementById('export-glb')?.click(), 'gltf 3d model powerpoint ppt animation save');

  for (const sm of SAMPLES) items.push({ label: `Open sample: ${sm.name}`, hint: 'Sample', run: () => s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`) });
  for (const sm of RESULT_SAMPLES) items.push({ label: `Open sample: ${sm.name}`, hint: 'Sample', run: () => openResultSample(sm), keywords: `${sm.file} ${sm.group === 'orbitals' ? 'fchk orbital homo lumo' : 'log output results'} ${sm.what}` });
  for (const f of FRAGMENTS) items.push({ label: `Insert fragment: ${f.name}`, hint: 'Fragment', run: () => s.insertFragment(f.name), keywords: 'add group' });
  for (const e of ELEMENTS) {
    const name = ELEMENT_NAMES[e.z] ?? (e.symbol === 'X' ? 'Dummy atom' : e.symbol);
    items.push({ label: `Add atom: ${name} (${e.symbol})`, hint: 'Element', run: () => s.setAddElement(e.symbol), keywords: `${e.symbol} element` });
  }

  mol.groups.forEach((g, i) => {
    const alias = s.aliases[`group:${g.name}`];
    items.push({ label: `Group: ${alias ?? g.name}`, hint: `${g.atoms.length} atoms`, run: () => s.selectGroup(i), keywords: alias ? g.name : '' });
  });
  const comps = components(mol);
  if (comps.length > 1)
    for (const c of comps) {
      const f = formula(mol, c) || 'X';
      const alias = s.aliases[`mol:${f}@${c[0]}`];
      items.push({ label: `Molecule: ${alias ?? f}`, hint: `${c.length} atoms`, run: () => s.setSelection(c), keywords: alias ? f : '' });
    }
  // the same tools a protein gets, for an ordinary structure: fit one part into the rest, a region around the selection
  if (s.selection.length && s.selection.length < mol.atoms.filter((a) => !a.hidden).length) {
    cmd('Fit the selection into the rest', 'Fit', () => void s.fitSelection(), 'dock docking pose guest host ligand pocket broom fit place surface');
    const z0 = useZone.getState();
    cmd('Show only what is near the selection', 'Region', () => {
      z0.set({ tab: s.activeTab, center: [...s.selection].sort((a, b) => a - b), point: centroid(mol.atoms, s.selection), on: true, grain: isBiomolecule(mol) ? 'auto' : 'atom' });
      s.say(`Showing what is within ${z0.radius} Å of the selection (the ${isBiomolecule(mol) ? 'Protein' : 'Region'} panel changes the radius)`);
    }, 'region zone radius around near pocket site only hide rest');
  }
  if (!isBiomolecule(mol)) {
    const waters = waterAtoms(mol);
    if (waters.length) {
      const hidden = waters.some((i) => mol.atoms[i].hidden);
      cmd(hidden ? 'Show the waters' : 'Hide the waters', 'Region', () => s.setHidden(waters, !hidden), 'water solvent box show hide');
    }
    const z = useZone.getState();
    if (z.tab === s.activeTab && z.center.length) cmd(z.on ? 'Show the whole structure' : 'Show only the region', 'Region', () => z.set({ on: !z.on }), 'region zone radius around near only');
  }
  if (isBiomolecule(mol)) {
    const waters = waterAtoms(mol);
    if (waters.length) {
      const hidden = waters.some((i) => mol.atoms[i].hidden);
      cmd(hidden ? 'Show the waters' : 'Hide the waters', 'Protein', () => s.setHidden(waters, !hidden), 'water hoh solvent crystal show hide');
    }
    const polymer = residueGroups(mol).filter((g) => g.kind === 'protein' || g.kind === 'nucleic').flatMap((g) => g.atoms);
    cmd('Draw the chains as cartoon (helices, sheets, loops)', 'Protein', () => s.setLook(polymer, 'cartoon'), 'cartoon ribbon helix sheet strand secondary structure alpha beta');
    cmd('Draw the chains as balls and sticks', 'Protein', () => s.setLook(polymer, 'ballstick'), 'atoms all ball stick');
    const z = useZone.getState();
    if (z.tab === s.activeTab && z.center.length)
      cmd(z.on ? 'Show the whole protein' : 'Show only the active site', 'Protein', () => z.set({ on: !z.on }), 'pocket active site radius zone around ligand near');
    for (const g of residueGroups(mol)) {
      if (g.kind === 'water') continue;
      items.push({ label: `Residue ${residueLabel(g.res, true)} · ${residueFullName(g.res.name)}`, hint: 'Select', run: () => (s.setSelection(g.atoms), s.requestFrame(g.atoms)), keywords: `${g.res.name} ${g.res.seq}` });
    }
  }
  if (mol.atoms.length <= 3000)
    mol.atoms.forEach((a, i) => {
      const name = ELEMENTS.find((e) => e.symbol === a.element)?.z;
      const label = a.res ? `Atom ${atomLabel(mol, i)} (${a.element}${i + 1})` : `Atom ${a.element}${i + 1}`;
      items.push({ label, hint: 'Select', run: () => s.setSelection([i]), keywords: name ? ELEMENT_NAMES[name] : '' });
    });
  s.log?.modes.forEach((m, i) =>
    items.push({ label: `Vibration ${i + 1}: ${m.frequency.toFixed(1)} cm⁻¹`, hint: m.symmetry || 'Mode', run: () => s.setMode(i), keywords: 'mode frequency animate ir' }),
  );
  const folder = useFolder.getState();
  for (const e of folder.entries) items.push({ label: `Open from folder: ${e.path}`, hint: e.summary?.formula || (e.kind === 'output' ? 'Output' : 'Input'), run: () => void folder.open(e.path), keywords: 'file' });
  return items;
}

/** Ctrl+F search over everything (cmdk), with "did you mean" suggestions for typos. */
export function SearchPalette({ open, onClose, hooks }: { open: boolean; onClose: () => void; hooks: Hooks }) {
  const [query, setQuery] = useState('');
  const mol = useEditor((s) => s.mol);
  const log = useEditor((s) => s.log);
  const aliases = useEditor((s) => s.aliases);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => (open ? buildItems(hooks) : []), [open, mol, log, aliases]);
  const { matches, suggestions } = useMemo(() => search(items, query, (i) => `${i.label} ${i.keywords ?? ''}`, 40, (i) => i.label), [items, query]);
  // "His 57", "histidine 57", "A:Ser195": the residues themselves, ahead of the fuzzy matches
  const residues = useMemo<PaletteItem[]>(() => {
    if (!open || !query.trim() || !isBiomolecule(mol)) return [];
    return findResidues(mol, query)
      .slice(0, 12)
      .map((g) => ({ label: `Residue ${residueLabel(g.res, true)} · ${residueFullName(g.res.name)}`, hint: 'Select', run: () => (useEditor.getState().setSelection(g.atoms), useEditor.getState().requestFrame(g.atoms)) }));
  }, [open, query, mol]);
  const fuzzy = (query.trim() ? matches : matches.slice(0, 12)).map((r) => r.item);
  const list = residues.length ? [...residues, ...fuzzy.filter((i) => !residues.some((r) => r.label === i.label))] : fuzzy;

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const run = (item: PaletteItem) => {
    onClose();
    item.run();
    useEditor.getState().say(`Ran: ${item.label}`);
  };
  const shown = list.length ? list : suggestions.map((r) => r.item);

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      label="Search"
      shouldFilter={false}
      loop
      overlayClassName="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]"
      contentClassName="palette fixed left-1/2 top-[12vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
    >
      <div className="flex items-center gap-2 border-b border-border px-3.5">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <Command.Input
          id="palette-input"
          value={query}
          onValueChange={setQuery}
          placeholder={isBiomolecule(mol) ? 'Search residues (His 57), commands, atoms…' : 'Search commands, tools, fragments, elements, atoms, groups…'}
          className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Esc</kbd>
      </div>
      {!list.length && query.trim() && (
        <div className="note px-4 pt-3 text-xs text-muted-foreground">{suggestions.length ? `Nothing matches “${query}”. Did you mean:` : `Nothing matches “${query}”.`}</div>
      )}
      <Command.List className="max-h-[50vh] overflow-y-auto p-1.5">
        {shown.map((item, i) => (
          <Command.Item
            key={item.label + i}
            value={item.label + i}
            onSelect={() => run(item)}
            className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-[13px] data-[selected=true]:bg-accent"
          >
            <span className="truncate">{item.label}</span>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">{keys(item.hint)}</span>
          </Command.Item>
        ))}
      </Command.List>
      {!query.trim() && <div className="note border-t border-border px-4 py-2 text-xs text-muted-foreground">Type to search. ↑↓ to move, Enter to run, Esc to close.</div>}
    </Command.Dialog>
  );
}
