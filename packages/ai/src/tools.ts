/**
 * The tools Claude can use in Clausto. The connector advertises these to Claude; the app runs them
 * (apps/web/src/ai/tools.ts). Atom numbers are 1-based, as in Clausto's labels (C1, H14) and Gaussian files.
 */
export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  /** Only reads; changes nothing in Clausto. */
  readOnly?: boolean;
  /** May take minutes (videos, force field). */
  slow?: boolean;
  /** Answered by the connector itself, so it works before Clausto is connected. */
  local?: boolean;
}

const atoms = (description: string) => ({ type: 'array', items: { type: 'integer', minimum: 1 }, description });
const species = {
  type: 'object',
  properties: {
    smiles: { type: 'string', description: 'SMILES (stereochemistry with @/@@ and / \\ where it matters)' },
    name: { type: 'string', description: 'Name as in a paper, e.g. "4-bromobenzaldehyde"' },
    count: { type: 'integer', minimum: 1, description: 'Stoichiometric number in the balanced step (default 1)' },
    draw: { type: 'boolean', description: 'Draw it as a structure (default: true for reactants and the main product, false for by-products)' },
  },
  required: ['smiles'],
};
const vec3 = (description: string) => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description });

export const GEOMETRIES = ['tetrahedral', 'trigonal', 'linear', 'bent', 'pyramidal', 'square', 'tbp', 'octahedral', 'single', 'atom'] as const;
export const BOND_ORDERS = ['single', 'double', 'triple', 'aromatic', 'dative', 'none'] as const;
export const ANIMATION_SOURCES = ['keyframes', 'vibration', 'optimisation', 'orbital'] as const;
export const EXPORT_KINDS = ['gjf', 'xyz', 'mol', 'sdf', 'png', 'png_transparent', 'glb', 'mp4', 'gif', 'obj', 'stl'] as const;

const animationProps = {
  source: { type: 'string', enum: ANIMATION_SOURCES, description: 'keyframes = your poses; vibration = a normal mode of the open .log; optimisation = the geometry steps (or IRC path) of the open .log; orbital = an orbital show (the molecule turns a full circle, the shown orbital or density grows out of every atom, then it turns again; show_surface first)' },
  spin_seconds: { type: 'number', minimum: 1, maximum: 30, description: 'For source "orbital": seconds per full turn (default 4)' },
  grow_seconds: { type: 'number', minimum: 0.5, maximum: 20, description: 'For source "orbital": seconds for the surface to grow (default 2.5)' },
  mode: { type: 'integer', minimum: 1, description: 'Vibration number (1 = lowest frequency), for source "vibration"' },
  amplitude: { type: 'number', minimum: 0.05, maximum: 3, description: 'Vibration amplitude (default 1)' },
  seconds_per_step: { type: 'number', minimum: 0.02, maximum: 5, description: 'For source "optimisation" (default 0.25)' },
  skip_steps: atoms('Optimisation steps to leave out (1-based)'),
};

export const TOOLS: ToolDef[] = [
  {
    name: 'get_guide',
    title: 'Read the Clausto guide',
    description: 'Worked recipes for Clausto: building molecules, Gaussian jobs, the three kinds of animation, exports for PowerPoint and making pictures look good. Read it once before a bigger build, an animation or an export.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    local: true,
  },
  {
    name: 'get_scene',
    title: 'Read the scene',
    description:
      'What is open in Clausto: file name, formula, charge and multiplicity, every atom (number, element, x y z in Å), bonds, groups, selection, display settings, keyframes and a summary of an open Gaussian output. Call this first, and again after edits when you need coordinates.',
    inputSchema: { type: 'object', properties: { include_atoms: { type: 'boolean', description: 'List atoms and bonds (default true; long molecules are cut at 400 atoms)' } } },
    readOnly: true,
  },
  {
    name: 'view_image',
    title: 'Look at the view',
    description: 'A PNG of the 3D view as the user sees it, to check your work. Optionally turn the camera first.',
    inputSchema: {
      type: 'object',
      properties: {
        width: { type: 'integer', minimum: 320, maximum: 1600, description: 'Pixels wide (default 800)' },
        view: { type: 'string', enum: ['current', 'front', 'back', 'top', 'bottom', 'left', 'right'], description: 'Camera direction (default current)' },
      },
    },
    readOnly: true,
  },
  {
    name: 'new_molecule',
    title: 'Start an empty molecule',
    description: 'Open an empty molecule in a new tab to build something from scratch. The molecules already open stay in their own tabs (see switch_tab).',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'File name to use when saving, e.g. "ethanol"' } } },
  },
  {
    name: 'switch_tab',
    title: 'Show another open molecule',
    description: 'Show another tab. Each open molecule has its own tab, with its own undo history, selection, keyframes and Gaussian output; every other tool acts on the shown tab. get_scene lists the tabs, numbered from 1.',
    inputSchema: { type: 'object', properties: { tab: { type: 'integer', minimum: 1, description: 'Tab number, from the Tabs line of get_scene' } }, required: ['tab'] },
  },
  {
    name: 'load_structure',
    title: 'Open a structure from text',
    description:
      'Open a molecule from file text: xyz, Gaussian input (gjf/com), MOL/SDF, or a Gaussian output (log/out, opens results, steps and vibrations). Good for molecules you know the geometry of; for anything else build it with add_atom and add_fragment. Opens in a new tab (an empty tab or the untouched startup sample is reused); the molecules already open stay in their tabs.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The whole file' },
        format: { type: 'string', enum: ['xyz', 'gjf', 'com', 'mol', 'sdf', 'log', 'out'] },
        name: { type: 'string', description: 'File name without extension (default "molecule")' },
      },
      required: ['text', 'format'],
    },
  },
  {
    name: 'load_sample',
    title: 'Open a sample',
    description: 'Open one of the built-in samples, in a new tab (an empty tab or the untouched startup sample is reused).',
    inputSchema: { type: 'object', properties: { name: { type: 'string', enum: ['Water', 'Ethanol', 'Benzene', 'Aspirin', 'Caffeine'] } }, required: ['name'] },
  },
  {
    name: 'add_atom',
    title: 'Add an atom',
    description:
      'Add an atom with a bonding geometry; its free valences are filled with H (so C tetrahedral alone is CH4). With attach_to, it bonds to that atom: if attach_to is an H (or other one-bond atom) the new atom replaces it, which is how chains grow (attach to one of the last carbon\'s H atoms). Without attach_to it starts a new separate piece. Returns the new atom number.',
    inputSchema: {
      type: 'object',
      properties: {
        element: { type: 'string', description: 'Element symbol, e.g. C, N, O, Pt' },
        geometry: { type: 'string', enum: GEOMETRIES, description: 'Default: the most common for the element (C tetrahedral, N pyramidal, O bent, Pt square)' },
        attach_to: { type: 'integer', minimum: 1, description: 'Atom to bond to (an H is replaced)' },
        position: vec3('Where to put it, in Å (default: beside the molecule, or at the bond length from attach_to)'),
      },
      required: ['element'],
    },
  },
  {
    name: 'add_fragment',
    title: 'Add a fragment',
    description:
      'Add a ready-made fragment. Substituents (Methyl, Ethyl, tert-Butyl, Trifluoromethyl, Phenyl, Hydroxyl, Methoxy, Amino, Formyl, Acetyl, Carboxyl, Cyano, Fluoro, Chloro, Bromo) replace the H or end atom given as attach_to. Whole molecules (solvents, rings, ligands, ions, e.g. Water, Benzene, Pyridine, Cyclohexane) are placed beside the molecule as a group. Unknown names return the full list.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, attach_to: { type: 'integer', minimum: 1, description: 'For substituents: the H (or end atom) to replace' } }, required: ['name'] },
  },
  {
    name: 'delete_atoms',
    title: 'Delete atoms',
    description: 'Delete atoms (and their bonds). Later atoms are renumbered.',
    inputSchema: { type: 'object', properties: { atoms: atoms('Atoms to delete') }, required: ['atoms'] },
  },
  {
    name: 'set_bond',
    title: 'Set a bond',
    description: 'Create, change or remove the bond between two atoms. Hydrogens are not adjusted: call hydrogens afterwards if valences changed.',
    inputSchema: {
      type: 'object',
      properties: { atoms: { ...atoms('The two atoms, e.g. [1, 2]'), minItems: 2, maxItems: 2 }, order: { type: 'string', enum: BOND_ORDERS } },
      required: ['atoms', 'order'],
    },
  },
  {
    name: 'set_geometry',
    title: 'Set a distance, angle or dihedral',
    description:
      '2 atoms: distance in Å; 3 atoms: angle in degrees; 4 atoms: dihedral in degrees. The side of the last atom moves (everything bonded to it beyond the others).',
    inputSchema: { type: 'object', properties: { atoms: atoms('2, 3 or 4 atoms in order'), value: { type: 'number' } }, required: ['atoms', 'value'] },
  },
  {
    name: 'measure',
    title: 'Measure',
    description: 'Distance (2 atoms, Å), angle (3, degrees) or dihedral (4, degrees).',
    inputSchema: { type: 'object', properties: { atoms: atoms('2, 3 or 4 atoms in order') }, required: ['atoms'] },
    readOnly: true,
  },
  {
    name: 'transform_atoms',
    title: 'Move or rotate atoms',
    description: 'Translate, rotate and/or mirror atoms (all atoms when none are given). Rotation and mirroring are about the centre of those atoms unless a center is given. Mirroring the whole molecule makes its mirror image (the other enantiomer). Use it to pose molecules between keyframes.',
    inputSchema: {
      type: 'object',
      properties: {
        atoms: atoms('Atoms to move (default all)'),
        translate: vec3('Shift in Å'),
        rotate_axis: vec3('Rotation axis, e.g. [0, 1, 0]'),
        rotate_degrees: { type: 'number' },
        mirror_normal: vec3('Reflect through the plane with this normal, e.g. [1, 0, 0] (done before any rotation or shift)'),
        center: vec3('Rotation / mirror centre in Å (default: centroid of the atoms)'),
      },
    },
  },
  {
    name: 'hydrogens',
    title: 'Add or remove hydrogens',
    description: 'add: fill every atom to its usual valence with H (counting double/triple/aromatic bonds). remove: delete H atoms. Only the given atoms (and H on them) when atoms is set.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'remove'] }, atoms: atoms('Limit to these atoms') }, required: ['action'] },
  },
  {
    name: 'clean_geometry',
    title: 'Clean up the geometry',
    description: "Relax the structure with a force field (MMFF94s, or UFF for metals), like GaussView's Clean. Frozen atoms stay. Use after building. With symmetrize, then make it exactly symmetric in the point group it nearly has (GaussView's Symmetrize), which helps Gaussian use symmetry.",
    inputSchema: {
      type: 'object',
      properties: {
        freeze: atoms('Atoms to hold in place for this and later clean-ups'),
        unfreeze: atoms('Atoms to release'),
        symmetrize: { type: 'boolean', description: 'Symmetrize after cleaning (or alone, with skip_clean)' },
        skip_clean: { type: 'boolean', description: 'Only symmetrize, without the force field' },
        tolerance: { type: 'number', description: 'Symmetrize tolerance in Å (default 0.1)' },
      },
    },
    slow: true,
  },
  {
    name: 'select_atoms',
    title: 'Select atoms',
    description: 'Highlight atoms for the user (empty list clears the selection). The in-view distance/angle readout shows for 2 to 4 atoms.',
    inputSchema: { type: 'object', properties: { atoms: atoms('Atoms to select') }, required: ['atoms'] },
  },
  {
    name: 'group_atoms',
    title: 'Group atoms',
    description: 'Make a named group. Groups move as one rigid piece in keyframe animations and in Object mode.',
    inputSchema: { type: 'object', properties: { atoms: atoms('Atoms in the group'), name: { type: 'string' } }, required: ['atoms'] },
  },
  {
    name: 'set_display',
    title: 'Change how it looks',
    description:
      'Rendering settings, used by the view, pictures, videos and the .glb. Only the fields you give change.',
    inputSchema: {
      type: 'object',
      properties: {
        style: { type: 'string', enum: ['ballstick', 'spacefill', 'tube', 'wireframe'] },
        background: { type: 'string', description: 'CSS colour, e.g. #ffffff' },
        lighting: { type: 'string', enum: ['studio', 'soft', 'dramatic', 'flat'] },
        material: { type: 'string', enum: ['standard', 'glossy', 'matte', 'metallic', 'toon'] },
        quality: { type: 'string', enum: ['draft', 'standard', 'high', 'ultra'] },
        opacity: { type: 'number', minimum: 0.1, maximum: 1 },
        atom_scale: { type: 'number', minimum: 0.4, maximum: 2 },
        bond_scale: { type: 'number', minimum: 0.3, maximum: 2.5 },
        labels: { type: 'string', enum: ['none', 'element', 'number', 'both'] },
        show_measurement: { type: 'boolean', description: 'Draw the distance/angle of the selected atoms in the view' },
        hidden_elements: { type: 'array', items: { type: 'string' }, description: 'Elements to hide (replaces the list; [] shows all)' },
        colors: { type: 'object', additionalProperties: { type: ['string', 'null'] }, description: 'Element -> colour, e.g. {"C": "#444444"}; null restores the standard colour' },
        frame: { type: 'boolean', description: 'Zoom to fit the molecule' },
        reset: { type: 'boolean', description: 'Back to the defaults first' },
      },
    },
  },
  {
    name: 'gaussian_job',
    title: 'Set up the Gaussian job',
    description: 'Set the Gaussian route, title, charge, multiplicity and Link 0 lines, then return the .gjf text. Warns when the multiplicity cannot match the electron count.',
    inputSchema: {
      type: 'object',
      properties: {
        route: { type: 'string', description: 'e.g. "#p B3LYP/6-31G(d) opt freq"' },
        title: { type: 'string' },
        charge: { type: 'integer' },
        multiplicity: { type: 'integer', minimum: 1 },
        link0: { type: 'array', items: { type: 'string' }, description: 'e.g. ["%nprocshared=8", "%mem=16GB"]' },
      },
    },
  },
  {
    name: 'get_file',
    title: 'Get the file text',
    description: 'The current molecule as file text (Gaussian input, xyz, MOL or SDF), without saving it.',
    inputSchema: { type: 'object', properties: { format: { type: 'string', enum: ['gjf', 'xyz', 'mol', 'sdf'] } }, required: ['format'] },
    readOnly: true,
  },
  {
    name: 'get_results',
    title: 'Read the Gaussian results',
    description: 'Summary of the open Gaussian output: termination, route, energies (SCF, ZPE, H, G, and quasi-harmonic G recomputed like GoodVibes), HOMO/LUMO, dipole, every step energy, and every vibration (frequency, symmetry, IR intensity), excited states (TD-DFT: nm, eV, f, orbital excitations), NMR shifts, atomic charges and the strongest NBO donor → acceptor interactions (E(2)) when the job printed them.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
  },
  {
    name: 'show_step',
    title: 'Show an optimisation step',
    description: 'Show geometry step N of the open Gaussian output (1 = first; default the last).',
    inputSchema: { type: 'object', properties: { step: { type: 'integer', minimum: 1 } } },
  },
  {
    name: 'push_along_vibration',
    title: 'New input pushed along a vibration',
    description:
      'From the open Gaussian freq output, open new tab(s) with the final geometry pushed along vibration N, set up to optimize again (opt freq) with the same method, basis and solvent, like GaussView\'s manual displacement. Use it to leave a saddle point (an imaginary frequency in a minimum search: push and re-optimize) or, on a transition state, direction "both" gives two optimizations that show which minima it joins. irc true instead sets up the reaction path (IRC) from the transition state. The user saves and runs the new inputs.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'integer', minimum: 1, description: 'Vibration number, 1 = lowest (imaginary ones come first); default the first imaginary one' },
        distance: { type: 'number', minimum: 0.01, maximum: 0.5, description: 'How far the atom that moves most is moved, in Å (default 0.15)' },
        direction: { type: 'string', enum: ['forward', 'back', 'both'], description: 'Default both for the imaginary vibration of a transition state, forward otherwise' },
        irc: { type: 'boolean', description: 'Set up an IRC from the transition state instead of pushing' },
      },
    },
  },
  {
    name: 'show_surface',
    title: 'Show an orbital or density surface',
    description:
      'For a .fchk (formatted checkpoint) opened on this tab: compute and draw a molecular orbital or the electron / spin density as a surface on the molecule, as GaussView does (blue +, red −). what: "HOMO", "LUMO", "HOMO-1", "LUMO+2", an MO number, "density", "spin", or "esp" for the density coloured by the electrostatic potential (the MEP map: red negative, blue positive). Also sets the isovalue (0.02 is usual for orbitals, 0.0004 for the density), the opacity, hides or removes the surface (this also works for a .cube). With no arguments it lists the orbitals near the gap with their energies.',
    inputSchema: {
      type: 'object',
      properties: {
        what: { type: 'string', description: 'HOMO, LUMO, HOMO-n, LUMO+n, an MO number (1-based), density, spin or esp' },
        spin: { type: 'string', enum: ['alpha', 'beta'], description: 'For unrestricted (UHF, UB3LYP) checkpoints: which orbitals (default alpha)' },
        isovalue: { type: 'number', minimum: 0.00001, maximum: 0.5 },
        opacity: { type: 'number', minimum: 0.2, maximum: 1 },
        visible: { type: 'boolean' },
        remove: { type: 'boolean', description: 'Remove the surface and the checkpoint from this tab' },
      },
    },
  },
  {
    name: 'keyframes',
    title: 'Edit keyframes',
    description:
      'Keyframe animation: pose the molecule (transform_atoms, set_geometry, ...), then add a keyframe; repeat. add stores the current pose at a time in seconds (default: 1 s after the last). list shows them; remove deletes one; clear deletes all; go_to restores a keyframe pose. Pieces turn the short way between keyframes: for a spin, add one every 90°.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['add', 'list', 'remove', 'clear', 'go_to'] }, time: { type: 'number', minimum: 0 }, index: { type: 'integer', minimum: 1 } },
      required: ['action'],
    },
  },
  {
    name: 'play_animation',
    title: 'Play an animation',
    description: 'Preview an animation in the view (loops until stopped). stop: true stops it.',
    inputSchema: { type: 'object', properties: { ...animationProps, stop: { type: 'boolean' } } },
  },
  {
    name: 'export',
    title: 'Save a file',
    description:
      'Save to the user\'s computer (the desktop app saves to Downloads; the website downloads it). gjf/xyz/mol/sdf: structure. png / png_transparent: picture. glb: 3D model for PowerPoint (Insert > 3D Models), animated when a source is given. mp4/gif: video of an animation. obj/stl: still 3D model. Videos take a while.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: EXPORT_KINDS },
        ...animationProps,
        width: { type: 'integer', minimum: 320, maximum: 3840, description: 'Pixels wide for png/mp4/gif (default 2560 png, 1920 mp4, 960 gif)' },
        fps: { type: 'integer', enum: [24, 30, 60] },
        exclude_elements: { type: 'array', items: { type: 'string' }, description: 'Leave these elements out (default: the hidden ones)' },
      },
      required: ['kind'],
    },
    slow: true,
  },
  {
    name: 'ask_retrosynthesis_options',
    title: 'Ask what the retrosynthesis should give',
    description:
      'Before drawing a retrosynthesis: opens a window in Clausto asking the user what they need (the reaction scheme only, the XYZ files only, or both), whether the files should be ready to run (Link 0, route line, charge and multiplicity, for Gaussian or ORCA, with method, solvent, cores, memory and transition-state searches), whether to check every step against the literature (slower) or give a quick estimate, and whether to open the compounds in tabs. Waits up to about 50 s; if the answer is not in yet, call it again to keep waiting (the window stays open). show_retrosynthesis then uses the answer.',
    inputSchema: { type: 'object', properties: { target_name: { type: 'string', description: 'The molecule, as the window should name it (e.g. "lidocaine")' } } },
    slow: true,
  },
  {
    name: 'show_retrosynthesis',
    title: 'Show a synthesis route',
    description:
      'Draw a synthesis route in Clausto as a journal-style scheme (2D structures, bold compound numbers, reagents over the arrows, conditions and yield under them; the window also shows it backwards as the retrosynthetic analysis) and write its files: an .xyz of every compound and, when ready to run, an opt+freq input for every compound, a transition-state search for every step that has an atom map (reactants placed where they react), a script that prints each step\'s ΔG and ΔG‡ from the outputs, and a README. Steps go in the order they are run and the last makes the target. Balance every step (by-products such as water or HCl as extra products; reagents that give atoms as reactants, with draw false to name them only over the arrow): an unbalanced step cannot be calculated and comes back as a warning. Returns the numbering, the warnings and a picture of the scheme to check. Read get_guide (Retrosynthesis) first.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { ...species, description: 'The molecule the route makes' },
        steps: {
          type: 'array',
          minItems: 1,
          description: 'In the order they are run',
          items: {
            type: 'object',
            properties: {
              reactants: { type: 'array', items: species, minItems: 1, description: 'What reacts, the compound carried on from the previous step included' },
              products: { type: 'array', items: species, minItems: 1, description: 'The main product first, then by-products (drawn only with draw true)' },
              reagents: { type: 'string', description: 'Over the arrow: reagents, catalysts, solvent, e.g. "Pd(PPh3)4, K2CO3". Formulas get their subscripts.' },
              conditions: { type: 'string', description: 'Under the arrow, e.g. "dioxane/H2O, 90 °C, 12 h"' },
              yield: { type: 'string', description: 'e.g. "85%" (a literature yield; leave it out rather than guess)' },
              name: { type: 'string', description: 'The reaction, e.g. "Suzuki coupling"; labels the disconnection in the retrosynthetic view' },
              mapped: { type: 'string', description: 'The balanced step as an atom-mapped reaction SMILES, every heavy atom numbered the same on both sides, e.g. "[CH3:1][C:2](=[O:3])[Cl:4].[NH2:5][CH3:6]>>[CH3:1][C:2](=[O:3])[NH:5][CH3:6].[ClH:4]". Needed for the step\'s transition-state search.' },
              literature: {
                type: 'object',
                description: 'When the user asked for the literature to be checked: what your search found for this step. found false marks the step in the scheme (†) as having no precedent.',
                properties: {
                  found: { type: 'boolean' },
                  reference: { type: 'string', description: 'The paper you found and opened: journal, year, volume, page; DOI' },
                  note: { type: 'string', description: 'The substrate it was shown on and the yield, or what was searched when nothing was found' },
                },
                required: ['found'],
              },
            },
            required: ['reactants', 'products'],
          },
        },
        title: { type: 'string', description: 'Caption after "Scheme 1." (default "Synthesis of <target> (n).")' },
        output: { type: 'string', enum: ['scheme', 'xyz', 'both'], description: 'Default: what the user answered in ask_retrosynthesis_options' },
        ready_to_run: { type: 'boolean', description: 'Write inputs with every calculation line (default: the user\'s answer)' },
        program: { type: 'string', enum: ['gaussian', 'orca'] },
        level: { type: 'string', description: 'Method: pm7, b3lyp, b3lyp-d3 (B3LYP-D3(BJ)/6-31G(d), the default), def2svp, wb97xd, m062x, cam or mp2' },
        solvent: { type: 'string', description: '"" for the gas phase, or Water, Methanol, Ethanol, Acetonitrile, DiMethylSulfoxide, Dichloromethane, Chloroform, TetraHydroFuran, Toluene, n-Hexane (SMD)' },
        cores: { type: 'integer', minimum: 1, maximum: 256 },
        memory_gb: { type: 'integer', minimum: 1, maximum: 2048 },
        ts_guesses: { type: 'boolean', description: 'Transition-state searches for the steps with an atom map (default true)' },
        open_in_tabs: { type: 'boolean', description: 'Open every numbered compound in its own tab' },
        check_literature: { type: 'boolean', description: 'Whether the steps were checked against the literature (default: the user\'s answer). false captions the scheme as a quick estimate.' },
        save: { type: 'boolean', description: 'Also save the .zip to the user\'s computer now (otherwise they press Save all in the window)' },
      },
      required: ['target', 'steps'],
    },
    slow: true,
  },
  {
    name: 'draw_scheme',
    title: 'Draw in 2D',
    description:
      'Open a 2D drawing (the journal-style side of Clausto: skeletal structures, reaction arrows with reagents over them and conditions under them, bold compound numbers, plus signs, text, a caption, a legend) and draw into it, laid out like a paper scheme. Items go left to right; new_row starts the next row. Structures come from SMILES (wedges from @/@@ stereo). from_3d draws the molecule of the shown 3D tab instead. Opens a new drawing tab unless add_to_shown is true and a drawing is shown. Returns what was drawn and a picture of it to check. The user can then edit, restyle, animate and export it (edit_drawing does the same from here).',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: 'What goes on the page, in reading order',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['structure', 'arrow', 'plus', 'text'] },
              smiles: { type: 'string', description: 'For a structure' },
              number: { type: 'string', description: 'Bold compound number under a structure, e.g. "1" or "3a"' },
              arrow_kind: { type: 'string', enum: ['forward', 'equilibrium', 'retro', 'resonance', 'dashed', 'failed'], description: 'For an arrow (default forward); retro is the retrosynthetic ⇒' },
              above: { type: 'string', description: 'Over the arrow: reagents and catalysts, e.g. "NaBH4" or "Pd(PPh3)4, K2CO3". Digits in formulas print as subscripts; ^+ or ^{2+} superscript, _{n} subscript, **bold**, *italic*; \\n starts a new line' },
              below: { type: 'string', description: 'Under the arrow: solvent, medium (acidic, basic, aq.), temperature, time, atmosphere, then the yield on its own line, e.g. "MeOH, 0 °C → rt, 2 h\\n92%"' },
              text: { type: 'string', description: 'For a text, with the same markup' },
              new_row: { type: 'boolean', description: 'Start a new row with this item' },
            },
            required: ['type'],
          },
        },
        from_3d: { type: 'boolean', description: 'Draw the molecule of the shown 3D tab (as one structure) before the items' },
        caption: { type: 'string', description: 'Caption under the scheme, e.g. "Scheme 1. Reduction of acetophenone." (the first words print in bold)' },
        legend: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, meaning: { type: 'string' } }, required: ['key', 'meaning'] }, description: 'What placeholders stand for, e.g. {key "D", meaning "donor"}' },
        style: { type: 'string', enum: ['ACS 1996', 'Slides', 'Colour'], description: 'Default ACS 1996, the journal style' },
        name: { type: 'string', description: 'File name for the drawing (default from the first structure)' },
        add_to_shown: { type: 'boolean', description: 'Add to the drawing that is shown instead of opening a new one' },
      },
    },
    slow: true,
  },
  {
    name: 'edit_drawing',
    title: 'Change the 2D drawing',
    description:
      'Change the drawing of the shown 2D tab (get_scene lists its structures, arrows and texts, numbered from 1). action tidy: the broom (structures redrawn, rows lined up, arrows fitted to their text). set_arrow: the text over/under arrow n, or its kind. add_text: a text or a caption under the scheme. set_style: preset, font, font_size, bond_length. set_legend: what the placeholders mean. to_3d: build the structures (or structure n) in a 3D tab. stereo_labels: show (on true) or hide the (R)/(S) and (E)/(Z) labels, kept up to date. reaction_table: the amounts for the step of arrow n (reactants, reagents, catalysts in mol%, solvents, products) at a scale in mmol, with equivalents by compound name; returns the table and keeps it with the arrow. export: svg, png, cdxml (ChemDraw), mol, or an animation of the scheme building itself up (mp4, gif, slides = one PNG per step). Returns a picture to check, except for export and to_3d.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['tidy', 'set_arrow', 'add_text', 'set_style', 'set_legend', 'to_3d', 'stereo_labels', 'reaction_table', 'export'] },
        arrow: { type: 'integer', minimum: 1, description: 'For set_arrow and reaction_table: arrow number from get_scene' },
        on: { type: 'boolean', description: 'For stereo_labels' },
        mmol: { type: 'number', exclusiveMinimum: 0, description: 'For reaction_table: millimoles of the limiting reactant' },
        equiv: { type: 'object', additionalProperties: { type: 'number' }, description: 'For reaction_table: equivalents by compound name as the table lists it, e.g. {"K2CO3": 2}' },
        above: { type: 'string', description: 'For set_arrow: over the arrow ("" removes it)' },
        below: { type: 'string', description: 'For set_arrow: under the arrow ("" removes it)' },
        arrow_kind: { type: 'string', enum: ['forward', 'equilibrium', 'retro', 'resonance', 'dashed', 'failed', 'curved', 'fishhook'] },
        text: { type: 'string', description: 'For add_text' },
        caption: { type: 'boolean', description: 'For add_text: a caption (first words bold), put under the scheme' },
        preset: { type: 'string', enum: ['ACS 1996', 'Slides', 'Colour'] },
        font: { type: 'string', description: 'For set_style, e.g. Arial, Helvetica, Times New Roman' },
        font_size: { type: 'number', minimum: 4, maximum: 72, description: 'Points' },
        bond_length: { type: 'number', minimum: 4, maximum: 100, description: 'Points (ACS 1996: 14.4)' },
        legend: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, meaning: { type: 'string' } }, required: ['key', 'meaning'] } },
        structure: { type: 'integer', minimum: 1, description: 'For to_3d: only this structure (number from get_scene)' },
        format: { type: 'string', enum: ['svg', 'png', 'cdxml', 'mol', 'mp4', 'gif', 'slides'], description: 'For export' },
      },
      required: ['action'],
    },
    slow: true,
  },
  {
    name: 'undo',
    title: 'Undo or redo',
    description: 'Undo (or redo) the last edits.',
    inputSchema: { type: 'object', properties: { steps: { type: 'integer', minimum: 1, maximum: 50 }, redo: { type: 'boolean' } } },
  },
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);
