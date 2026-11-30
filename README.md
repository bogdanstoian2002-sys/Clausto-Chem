# Clausto-Chem

Open-source 3D molecular builder, animator and computational chemistry visualizer: GaussView-style chemistry, Blender-style editing, and animated 3D export for PowerPoint.

What it does today:

- **Build** molecules atom by atom or from fragments (periodic table, substituents, rings, solvents, ligands, ions), drag one atom onto another to bond them, and tidy the geometry with a force field.
- **Edit like Blender, measure like GaussView**: G/R/S with axis locks, G then B to slide along a bond, click a bond and type its length, or pick 3 or 4 atoms and type an angle or dihedral, and choose what moves (one side, the other, both half each, a single atom; the atoms light up as you point), a Blender-style outliner with collections and per-atom hiding, and GaussView-style atom labels (C11). Select an atom in each of two molecules and press S: each molecule moves whole, no group needed.
- **Calculation guide**: pick what Gaussian should run (optimization, frequencies, transition state, IRC, scan, UV-Vis, NMR, charges), an option and a method, read what each does and a rough time for your molecule, and Clausto writes the route line, Link 0 and scan lines into the .gjf.
- **Tabs**: every molecule you open gets its own tab above the 3D view, keeping its own undo history, selection, keyframes, Gaussian output and camera. They come back after a reload or a crash. Copy and paste atoms between tabs (Ctrl+C / Ctrl+V, Shift+D duplicates), or paste .xyz, Gaussian input or coordinate lines copied from another program. Ctrl+M makes the mirror image (the other enantiomer); View > Stereo labels writes R / S and E / Z on the molecule, worked out from its 3D shape.
- **Gaussian**: write `.gjf` input, open `.log`/`.out` results (energies, steps, IRC paths, vibrations), and run Python reports over a folder of outputs (desktop app).
- **Proteins from the PDB**: open a `.pdb`, `.ent` or `.cif` and Clausto sees it is a protein by itself: chains as a **cartoon** (helix ribbons, sheet arrows, loops), ligands and ions as balls and sticks, waters hidden, with the author's own residue numbering. Search `His 57`, `histidine 57` or `A:Ser195`; click a ribbon to pick that residue; show only the **active site** within a radius you type, grown to whole residues; give each part its own look (ten residues as balls and sticks, the other two hundred as cartoon). The **broom fits a ligand into the pocket** with an empirical docking score while the protein holds still, and the pocket can be cut out as a **cluster model** with hydrogen caps or set up as an **ONIOM** calculation, with the residue names written into the `.gjf`.
- **Symmetry**: the point group (C2v, D3h, Td…) shows under the formula; when the structure is nearly more symmetric, one click symmetrizes it, as in GaussView.
- **IR spectrum**: a frequency job's spectrum, drawn like a lab spectrum; click a band to watch that vibration, scale the frequencies to compare with experiment, copy the data for Excel.
- **Orbitals and densities**: open the .fchk (formchk) and pick any orbital from an energy ladder, or the electron or spin density: Clausto computes the surface itself from the basis set, no cubegen needed (checked against Gaussian checkpoints with s to f, pure and Cartesian shells). A .cube from cubegen opens too. Blue + / red − lobes, isovalue slider, transparency, and Claude can show_surface the LUMO for you.
- **Electrostatic potential (MEP)**: tick Colour by potential on the density and the surface is coloured red (electron rich) to blue (positive), computed exactly from the checkpoint's density matrix (no cubegen potential run), with an adjustable colour range. Already ran cubegen? Open the density .cube, then the potential .cube on the same grid, and it colours the surface the same way. Any surface saves as a .cube for GaussView or VMD.
- **Relaxed scans**: energy against the scanned bond, angle or dihedral; click a point to see that geometry.
- **UV-Vis, NMR and charges**: TD-DFT excited states as a UV-Vis spectrum with their orbital excitations (H→L 98%), NMR shifts vs. TMS with equivalent nuclei grouped, and Mulliken / ESP / NBO / Hirshfeld / CM5 charges coloured on the atoms.
- **Animate and export**: vibrations, optimisation steps and keyframe animations as `.mp4`, `.gif` or an animated `.glb` that PowerPoint plays; still pictures as `.png`. The orbital show turns the molecule a full circle, grows the HOMO (or any orbital, or the MEP) out of every atom, and turns it again, in the video and in the `.glb`.
- **Light or dark**: the gear at the top right switches the theme; the 3D view follows unless you picked its colour.
- **Work with Claude**: the Clausto connector lets Claude in the Claude app build, animate and export in Clausto while you watch (see [apps/mcp](apps/mcp/README.md)).
- Runs in the browser, installs as an app, and ships as a desktop app for Windows, macOS and Linux.

See [docs/DEVELOPING.md](docs/DEVELOPING.md) to run and build it, and [docs/DESIGN.md](docs/DESIGN.md) for the tech stack, layout and roadmap.

License: MIT
