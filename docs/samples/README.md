# Samples of finished calculations

File > Samples in Clausto opens these, so people can try the orbital viewer and the Results panel without running
anything. The files live in `apps/web/src/sample-files/` and are fetched only when opened. When one opens, the
status line says where it comes from.

| File | What it shows | Where it comes from |
|---|---|---|
| formaldehyde.fchk, ethylene.fchk, butadiene.fchk, benzene.fchk | Orbitals computed in the app, the density, the electrostatic potential, the orbital show | PySCF, B3LYP/6-31G(d), `make_fchk.py` |
| n-methylaniline-opt-freq.log | Energy of every optimization step, convergence, IR spectrum, vibrations, thermochemistry, Mulliken and APT charges | Real Gaussian 09 output (B97-D/6-31G(d) opt freq), GoodVibes example `methylaniline.out` |
| proline-aminoxylation-ts.log | A transition state search (opt=ts, 69 steps) with one imaginary frequency (−426 cm⁻¹) to animate, run time (14 days of CPU time on 24 cores) | Real Gaussian 16 output (M06-2X-D3/def2-TZVPP, SMD chloroform), GoodVibes example `gconf_ee_boltz/Aminoxylation_TS1_R.log` |
| proline-enamine.log, nitrosobenzene.log | With the transition state above, the "Reaction profile" sample: enamine + nitrosobenzene → TS, the barrier ΔG‡ in the energy diagram | Real Gaussian 16 outputs (same level as the TS), GoodVibes examples `gconf_ee_boltz/aminox_cat_conf280_R.log` and `aminox_subs_conf713.log` |
| p-nitroaniline-charges.log | Natural population analysis (natural atomic orbitals) and Mulliken charges, dipole | PySCF, B3LYP/6-31G(d), `make_samples.py` |
| p-nitroaniline-uv-vis.log, p-nitroaniline-uv-vis.fchk | 10 excited states, the UV-Vis spectrum, the orbitals behind each band | PySCF, TD-DFT CAM-B3LYP/6-31+G(d,p), `make_samples.py` |
| h-h2-surface.xyz | The energy surface sample: H + H₂ → H₂ + H with the three atoms in a line, both H–H distances stepped from 0.50 to 2.30 Å (37 × 37 points). Two valleys, the saddle point between them 9.6 kcal/mol up, the lowest path | PySCF, CCSD(T)/cc-pVTZ on an ROHF reference, `make_pes.py` |
| trypsin-1gbt.cif | A protein: one chain of 223 residues with helices and sheets, the catalytic triad His57/Asp102/Ser195, a substrate bonded to Ser195, a Ca²⁺ ion and 117 waters. Used for the cartoon view, residue search, the active site and the pocket calculations | Protein Data Bank entry 1GBT (wwPDB, CC0), by way of the Biopython 1.84 test files |
| bromodomain-4cup.cif | The BAZ2B bromodomain (115 residues, all α-helix) with a small fragment (ZYB) in its pocket. Used for the pocket broom and the cluster model | Protein Data Bank entry 4CUP (wwPDB, CC0), by way of the Biopython 1.84 test files |

## The structures from the Protein Data Bank

`trypsin-1gbt.cif` and `bromodomain-4cup.cif` are unchanged mmCIF files from the wwPDB, whose data are released into
the public domain (CC0), so they can sit in this MIT-licensed repository. They came from the Biopython 1.84 source
distribution (`Tests/PDB`), which bundles them for its own tests, because the RCSB and EBI download endpoints are
not reachable from the build environment. The status line credits the PDB entry when a sample opens.

## The PySCF samples

PySCF computed the .fchk files and the two p-nitroaniline logs, not Gaussian. The .fchk files use the layout formchk
writes and the .log files the layout of a Gaussian output, so Clausto reads them like your own files. Each says so in
its first lines, and the logs end with "Normal termination of PySCF". Gaussian would give slightly different numbers
(its grids, its default thresholds), so don't quote them as Gaussian results. The charges come from PySCF's natural
atomic orbitals (natural population analysis); there is no NBO program behind them, so the file has no NBO bond
orbitals or second-order perturbation table.

To make them again:

```sh
pip install pyscf pyberny
python docs/samples/make_fchk.py OUT_DIR      # writes NAME.fchk and NAME.ref.json (values to check a reader)
python docs/samples/make_samples.py OUT_DIR   # writes the two p-nitroaniline .log files (about half an hour)
python docs/samples/make_pes.py OUT.xyz       # writes the H + H2 energy surface (about 25 minutes on four cores)
```

## The real Gaussian samples

`n-methylaniline-opt-freq.log`, `proline-aminoxylation-ts.log`, `proline-enamine.log` and `nitrosobenzene.log` are unchanged copies of example outputs shipped with
GoodVibes 4.4.0 (`goodvibes/examples/` in the package on PyPI), by Robert Paton's group: G. Luchini,
J. V. Alegre-Requena, I. Funes-Ardoiz and R. S. Paton, F1000Research 2020, 9, 291. Only the file names changed. The
transition state is the key step of the proline-catalysed α-aminoxylation of propanal with nitrosobenzene: the
enamine carbon bonds to the nitroso oxygen (2.13 Å at the TS) while the carboxylic acid hands its proton to the
nitrogen, which is most of the motion in the imaginary mode. GoodVibes is under the MIT licence:

```
Copyright 2017 Robert Paton, University of Oxford

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
