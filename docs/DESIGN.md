# Clausto design

Clausto is an open-source 3D molecular builder, animator and computational chemistry visualizer. It aims to combine GaussView-style chemistry (Gaussian input and output, a one-click "broom" clean-up) with Blender-style 3D editing and animated 3D export that drops straight into PowerPoint.

This document records the technical decisions, the repository layout and the phased roadmap. Change it when a decision changes.

## 1. Targets

1. **Web app (first).** Runs in the browser with nothing to install, and can be embedded in a website through an iframe. It covers building, editing, the broom, reading `.xyz` / `.gjf` / `.com` / `.log` files, and 3D export.
2. **Desktop app (later).** The same app wrapped for Windows, macOS and Linux, adding folder workspaces, Python batch scripts and Excel/CSV reports.

Both targets share one codebase. Everything except the desktop shell and the Python scripting layer is plain TypeScript that runs in a browser.

## 2. Tech stack

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | One language for the engine, UI and parsers, and it is shared by web and desktop. |
| UI | React + Vite | Fast dev server, simple static build for the web embed. |
| 3D | Three.js via React Three Fiber (+ drei) | Mature WebGL engine, and its `GLTFExporter` writes animated `.glb` (see 4.2). |
| State | Zustand, with an undo/redo command stack | Small and works well with React Three Fiber. Undo/redo is designed in from day one. |
| Chemistry | OpenChemLib JS (BSD-3) | Runs in the browser and has a working MMFF94 force field and 3D conformer generator (see 4.1). |
| Gaussian `.log` parsing (web) | Our own TypeScript parser in `packages/io` | The browser needs it, and cclib is Python only. |
| Gaussian parsing (desktop scripts) | cclib (BSD-3) in the Python API | Well tested and covers many programs beyond Gaussian. |
| Desktop shell | Tauri v2 with a Python sidecar | Much smaller installers than Electron, and the Python sidecar runs user scripts. |
| Monorepo | pnpm workspaces | Shared packages, one install. |
| Tests | Vitest (unit), Playwright (browser) | |
| License | MIT | Permissive, and compatible with every dependency above (MIT/BSD). |

RDKit's official browser build (`@rdkit/rdkit`, checked at 2026.9.2) was evaluated and rejected for the broom: it has no 3D embedding and no MMFF/UFF. It can still be added later for cheminformatics features (fingerprints, substructure search).

## 3. Repository layout

```
clausto-chem/
  apps/
    web/              Vite + React app, the first target
    desktop/          Tauri shell (Phase 5)
  packages/
    core/             Scene model: atoms, bonds, bond orders, dummy atoms (X/Bq),
                      groups, selection, undo/redo. Pure TypeScript, no rendering.
    chem/             OpenChemLib wrapper: broom (MMFF94), bond perception,
                      element data (radii, colors, masses)
    io/               Readers/writers: .xyz, .gjf/.com, .mol/.sdf, Gaussian .log
    viewport/         React Three Fiber scene, render styles, Blender-style
                      modal transforms (G/R/S, axis lock, numeric input)
    animate/          Keyframes, timeline, trajectory-to-animation baking
    export/           .glb/.gltf (static and animated), .obj, .stl, video
  python/
    clausto_api/      ClaustoAPI helper module for desktop batch scripts
  docs/
```

Rule: `core`, `chem` and `io` never import React or Three.js, so they can be tested without a browser and reused anywhere.

## 4. Findings from the feasibility checks

### 4.1 Broom (force-field clean-up) in the browser: works for organic molecules

Tested with OpenChemLib 9.26.0 in Node. Each molecule was given a 3D conformer, then every atom was jittered by up to 0.6 Å to imitate a sloppy hand-built structure, and MMFF94s was minimised:

| Molecule | Atoms | Energy before → after (kcal/mol) | Time |
| --- | --- | --- | --- |
| Ethanol | 9 | 2085 → -1.3 | 19 ms |
| Benzoic acid | 15 | 1778 → 11.5 | 68 ms |
| Aspirin | 21 | 3719 → 18.9 | 52 ms |
| Caffeine | 24 | 3264 → -123.5 | 51 ms |
| cisplatin | 11 | fails: no MMFF atom type for Pt | |

Consequences:
* The broom is fast enough to run on every click for typical molecules.
* **MMFF94 has no parameters for transition metals**, so organometallic and coordination complexes need **UFF**. Plan: implement UFF in TypeScript inside `packages/chem` in Phase 3 (and use RDKit's UFF in the Python API on desktop). Until then the broom skips or freezes metal centres and says so.
* **Freezing atoms/groups** is not exposed by OpenChemLib's options yet. Phase 3 needs either a small patch upstream or our own minimiser loop over its energy terms.
* OpenChemLib needs its `resources.json` (about 1.3 MB) loaded once at startup. Load it lazily the first time the broom is used.

### 4.2 Animated `.glb` for PowerPoint: works with skeletal animation only

Three test files were exported in headless Chromium with Three.js 0.187 `GLTFExporter` (`binary: true`). All three pass the Khronos glTF Validator with 0 errors. They were then inserted into PowerPoint through Insert > 3D Models:

| Test file | Animation method | PowerPoint |
| --- | --- | --- |
| Water, H atoms stretch while the molecule spins | Node transforms on atom nodes | Static, no Scene |
| Water, whole molecule bounces | Node transform on the root node | Static, no Scene |
| Water, symmetric stretch vibration | **Skeletal: one bone per atom, skinned meshes** | **Animates, shows a Scene** |

PowerPoint ignores plain node animation and only plays **skinned (skeletal) animation**.

Export rules this sets:
* Every animated PowerPoint export is a **rig**: one bone per atom, plus one per bond end so bonds can stretch and turn. Each atom mesh is skinned 100% to its bone, and the keyframes move the bones.
* Merge all atoms of one element into one skinned mesh (one material per element), and put skinned meshes at the scene root, which keeps the validator clean.
* Plain node animation is still fine for the in-app viewer and for other glTF viewers, but the PowerPoint export path always bakes to the rig.
* Bake the scene to real-world-sized, centred coordinates so the model opens sensibly on a slide.
* Static (non-animated) exports need no rig.

## 5. Roadmap

Each phase ends with something usable in the browser.

**Phase 1: MVP viewer and editor.** pnpm monorepo, web app, `.xyz` and `.gjf/.com` read and write, ball-and-stick and space-filling rendering, orbit/pan/zoom, click and box selection, add/delete atoms, undo/redo.

**Phase 2: Blender controls and grouping.** G/R/S modal transforms with X/Y/Z axis lock, Shift+axis plane lock, typed numbers, local/global axes. Outliner, groups, Object/Edit mode (Tab). Dummy atoms at centroid or centre of mass. Bond tool (single, double, triple, aromatic, dative). Bond length/angle/dihedral inputs. Fragment library.

**Phase 3: Chemistry and Gaussian.** Broom with MMFF94 (OpenChemLib), then UFF for metals, frozen atoms/groups. Gaussian `.log` parser: optimisation steps, scans, frequencies, energies, HOMO/LUMO, dipole. Step scrubber and energy dashboard with a convergence plot.

**Phase 4: Animate and present.** Keyframe timeline with `I` to insert keys. Baking optimisation steps, IRC paths and vibrational modes into animations. Static and animated `.glb`/`.gltf`, `.obj`, `.stl` export. Video export (`.mp4`, `.webm`, `.gif`).

**Phase 5: Desktop and embed.** Tauri desktop app, folder workspaces, Python script runner with `ClaustoAPI`, `.xlsx`/`.csv` reports. Hosted web build for the iframe embed.

## 6. Open questions

* Where the web build is hosted for the embed. GitHub Pages needs a paid plan for a private repository. Netlify, Cloudflare Pages or uploading the build to the existing website are free options.
* How early organometallic support (UFF) matters. If it matters a lot, UFF can move to the start of Phase 3.
