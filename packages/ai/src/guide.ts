/** Context for Claude: sent with the connector's instructions, and as the clausto://guide resource and prompt. */

export const SERVER_INSTRUCTIONS = `Clausto is a 3D molecule builder, Gaussian input/output viewer and animator open on the user's computer. These tools act on what the user sees, live, and every edit can be undone by the user (Ctrl+Z). Each open molecule has its own tab: opening a structure or sample, or new_molecule, opens a new tab and leaves the others as they are. Every other tool acts on the shown tab; switch_tab shows another one.
- Atom numbers are 1-based, as in Clausto's labels (C1, H14) and Gaussian files. They change when atoms are deleted or hydrogens removed: call get_scene again rather than guessing.
- Start with get_scene. Use view_image to check your work visually, especially after building or before exporting.
- Building: add_atom grows from a hydrogen (the H is replaced), add_fragment adds substituents, rings, solvents, ligands and ions; then hydrogens(action "add") and clean_geometry (force field). For a known molecule you can also write its xyz and use load_structure.
- Animations: keyframes (pose with transform_atoms / set_geometry, keyframes add, repeat), or from an open Gaussian output: vibration (a normal mode) or optimisation (the steps or IRC path), or an orbital show (turn, the shown orbital grows out of the atoms, turn). Preview with play_animation, then export mp4/gif (video for slides) or glb (animated 3D model PowerPoint plays).
- Exports save a file on the user's computer; tell the user the file name you got back. Videos at 1920 px take tens of seconds.
- Retrosynthesis: get_scene gives the open molecule's SMILES; ask_retrosynthesis_options asks the user what they need, then show_retrosynthesis draws the route and writes its files (get_guide, Retrosynthesis).
- 2D: draw_scheme opens a journal-style drawing (structures from SMILES or from the 3D tab, arrows with reagents and conditions, numbers, caption, legend); edit_drawing tidies, changes, builds in 3D or exports it. get_scene and view_image describe and show a drawing tab too.
- Call get_guide for worked recipes before a bigger build, an animation or an export.`;

export const GUIDE = `# Working in Clausto

Clausto is open on the user's computer and every tool call changes what they see. Talk the user through what you did, and keep edits undoable (they are: Ctrl+Z, or the undo tool).

## Numbering and units
- Atoms are numbered from 1 in the order they were added (C1, O2, H3...). Deleting atoms or removing hydrogens renumbers the later ones, so re-read get_scene after such edits.
- Distances in Å, angles in degrees, energies from Gaussian in hartree (kcal/mol differences are shown too).

## Build a molecule
1. new_molecule (name it, e.g. "propanol"). It opens in a new tab, so whatever the user had open stays in its own tab (get_scene lists the tabs; switch_tab goes back).
2. add_atom C (tetrahedral by default) gives CH4. To grow a chain, add_atom with attach_to set to one of the last carbon's H atoms: that H becomes the new atom. Use geometry "trigonal" for sp2 (C=C, C=O) and "linear" for sp atoms.
3. set_bond to make double/triple/aromatic bonds; then hydrogens action "remove" and "add" on the affected atoms, or delete the extra H atoms.
4. Substituents: add_fragment Methyl / Hydroxyl / Phenyl / Carboxyl ... with attach_to the H to replace.
5. Rings and whole molecules (Benzene, Pyridine, Cyclohexane, solvents, ligands, ions): add_fragment without attach_to, then move them with transform_atoms and bond with set_bond.
6. Close a ring: set_bond between the two end atoms after deleting one H on each, or build it from a ring fragment.
7. clean_geometry relaxes everything with a force field. Freeze atoms (clean_geometry freeze: [...]) to keep a metal centre or a reacting geometry in place.
8. view_image to check. If something is off, undo.

For a molecule you know well (drugs, natural products), writing a good xyz and calling load_structure is often fastest; run clean_geometry afterwards.

## Gaussian
- gaussian_job sets route, title, charge, multiplicity and Link 0 and returns the .gjf text. Check the multiplicity warning it may return (parity of the electron count).
- export kind "gjf" saves the input for the user to run.
- After a run, the user opens the .log in Clausto (or you pass its text to load_structure format "log"). get_results gives energies, frequencies (negative = imaginary) and step energies; show_step jumps to a geometry step.
- An imaginary frequency where a minimum was wanted: push_along_vibration opens the geometry pushed off it, set to optimize again. For a transition state (opt=ts) with one imaginary frequency, push_along_vibration direction "both" gives the two optimizations that find its reactant and product, and irc true sets up the IRC.
- Orbitals: when the user opens the .fchk (formchk job.chk), show_surface draws any MO (HOMO, LUMO, HOMO-1, an MO number) or the density on the molecule and lists orbital energies; what "esp" colours the density by the electrostatic potential (MEP). Ask for the .fchk when they want to see orbitals; a .cube from cubegen works too.

## Animations
Four sources:
- keyframes: your own poses. Group pieces that should move rigidly (group_atoms), pose with transform_atoms (translate / rotate) and set_geometry, call keyframes add (time in seconds), pose again, add again. Between keyframes each group or separate molecule turns as one piece, so rotations don't squash. A simple approach-and-react animation: two molecules apart (keyframe at 0 s), moved together (1.5 s), bonded product (3 s). Pieces turn the short way between two keyframes, so for a spin add a keyframe every 90° (a full turn: 0, 90, 180, 270 and 360°, e.g. 0.75 s apart).
- vibration: a normal mode of an open Gaussian freq output (mode 1 is the lowest frequency; imaginary modes come first). amplitude 1 is standard; 1.2-1.5 reads better in slides.
- optimisation: the geometry steps of an opt (or the points of an IRC, which play as a reaction path). skip_steps leaves noisy steps out; seconds_per_step sets the pace.
- orbital: an orbital show. Show the surface first (show_surface: what HOMO, LUMO, an orbital number, density, or esp for the density coloured by the potential), then the molecule turns a full circle, the surface grows out of every atom, and it turns again. spin_seconds and grow_seconds set the pace. The glb keeps the turn and the growth.

play_animation previews it in the view. Then export:
- mp4 (1920 px, 30 fps by default): best for PowerPoint / Keynote / Google Slides (Insert > Video, then Loop).
- gif: plays anywhere, smaller and lower quality.
- glb: a 3D model that PowerPoint can rotate and play (Insert > 3D Models > This Device; the motion is a Scene effect on the Animations tab).

## Making it look good
set_display controls the view, pictures, videos and .glb: style (ballstick, spacefill, tube, wireframe), background, lighting (studio, soft, dramatic, flat), material (standard, glossy, matte, metallic, toon), quality (draft to ultra), opacity, atom_scale, bond_scale, labels (element / number), per-element colours and hidden elements (e.g. show only the Pt core: hidden_elements every other element). For slides: white background, soft lighting, glossy or standard, quality high. For a transparent picture: export png_transparent.

## Pictures
export png (2560 px) or png_transparent saves a picture of the current view; view_image only shows it to you. view_image with a view (front, top, left...) also turns the user's camera, so pick the direction that way before exporting. The view re-frames by itself when you add or remove atoms; set_display frame: true frames the molecule any time.

## 2D drawings and schemes
Clausto has a 2D side for structures and reaction schemes as journals print them (ACS 1996 style: 14.4 pt bonds, 10 pt Arial). Each drawing is a tab like a molecule; switch_tab moves between them.
1. draw_scheme with items in reading order: structure (smiles, number), plus, arrow (above = reagents and catalysts; below = solvent, medium such as acidic or basic, temperature, time, atmosphere, then the yield on its own line), text; new_row for the next row. from_3d draws the shown 3D molecule. A caption ("Scheme 1. ...") and a legend for placeholders (D = donor) go underneath.
2. Look at the picture it returns. edit_drawing set_arrow fixes the text on an arrow, add_text adds a note, set_style changes the look, tidy lines everything up again.
3. edit_drawing stereo_labels writes (R)/(S) and (E)/(Z) beside the wedged centres and double bonds; reaction_table gives the masses for a step at a scale (mmol) with the equivalents, for the lab notebook. get_scene flags atoms with impossible valences (VALENCE PROBLEM): fix them before anything else. ChemDraw .cdxml files open as drawings.
4. edit_drawing to_3d builds a structure in a 3D tab (for a Gaussian job); export gives svg, png (300 dpi), cdxml (ChemDraw), mol, or the scheme building itself up as mp4, gif or one PNG per step for slides.
Text markup everywhere: digits in formulas over and under arrows are subscripted for you (K2CO3), ^+ or ^{2+} is a superscript, _{n} a subscript, **bold**, *italic*.

## Retrosynthesis
When the user asks how to make a molecule (a retrosynthesis, a synthesis route):
The request may come from Clausto's own Retrosynthesis window (File menu or top bar): it names the target's SMILES and what the user already chose there. Then skip step 2: their answers are in, and ask_retrosynthesis_options returns them at once.
1. get_scene: the SMILES line is the molecule they drew. Check it is the one they mean (and its stereocentres).
2. ask_retrosynthesis_options, unless they already said in the chat what they want: the window asks for the scheme, the XYZ files or both, and whether the files should be ready to run (program, method, solvent, cores, memory, transition-state searches). If the answer is not in yet, call it again.
3. Plan the route as a chemist would: commercially available starting materials, well-precedented reactions, protecting groups where selectivity needs them, usually 2 to 6 steps. Prefer reactions you can name and cite; do not invent yields or references.
   - The user picks "check the literature" or "quick estimate". Checking: search the web for every step, pick the reaction with the best precedent on this or a close substrate, and give each step literature {found true, reference, note}; where nothing close turns up, still pick the best option and give it literature {found false, note}: the scheme marks it with † and the caption says no precedent was found. Quick estimate: no search, no literature field, no yields; the caption says the literature was not checked.
4. show_retrosynthesis with:
   - steps in the order they are run, the last making the target, and the same SMILES for an intermediate in the step that makes it and the step that uses it (Clausto matches them by structure, so the numbering stays right either way);
   - every step balanced: by-products (H2O, HCl, MeOH, CO2, salts) as extra products, reagents that give atoms to the products as reactants (draw false to name them only over the arrow), count for stoichiometry. Catalysts, solvents and bases that do not end up in the products go only in the reagents text;
   - mapped for every step: the balanced step as an atom-mapped reaction SMILES with each heavy atom numbered the same on both sides (hydrogens unmapped). Clausto builds the reactants placed where they react and the products in the same atom order from it, for the step's QST2 (Gaussian) or NEB-TS (ORCA);
   - reagents (over the arrow, e.g. "NaBH4, MeOH") and conditions (under, e.g. "0 °C → rt, 2 h") as a paper writes them.
5. Look at the picture it returns and read the warnings; fix the route and call again if a step does not balance or a structure is wrong.
6. Tell the user the route step by step: why each step works, what could go wrong (selectivity, protecting groups, a step that may be uphill), and what to run. The route window saves the scheme (SVG, PNG) and everything as a .zip; its README says how to read ΔG and ΔG‡. Say plainly that the route is a proposal to check against the literature.
`;
