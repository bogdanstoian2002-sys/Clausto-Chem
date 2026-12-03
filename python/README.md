# ClaustoAPI

Small Python helpers for batch scripts over a folder of Gaussian files. A script turns a folder of `.log`
files into an Excel (`.xlsx`) or `.csv` table: energies, ΔE/ΔG, imaginary frequencies, HOMO/LUMO, bond
lengths across a series, job status. The Clausto desktop app runs these scripts too: open a folder there and use *Run a Python script on this folder* (it brings its own copy of this package and uses your Python 3).
Until then, run them from a terminal.

No dependencies; install `openpyxl` for `.xlsx` output (otherwise reports are saved as `.csv`).

```bash
cd python
pip install -e ".[xlsx]"          # or just run from this folder with python -m clausto_api

clausto templates                  # list the built-in scripts
clausto run energies path/to/folder            # -> path/to/folder/energies-report.xlsx
clausto run frequencies . -o freqs.csv
clausto run my_script.py . --recursive         # your own script, including subfolders
```

## Built-in scripts

| Name | What it reports |
| --- | --- |
| `energies` | formula, E, E+ZPE, H, G and quasi-harmonic G (Hartree), imaginary count, ΔE, ΔG and ΔG qh in kcal/mol relative to the lowest, Boltzmann population of conformers (same formula and method), and which outputs are the same conformer twice ("duplicate of", left out of the populations). Set `TEMPERATURE`, `CONCENTRATION` (1.0 for 1 M) and `SCALE` at the top of a copy |
| `frequencies` | Minimum or transition state, imaginary frequencies, lowest and highest modes |
| `orbitals` | HOMO, LUMO and gap (eV), dipole moment |
| `bond_lengths` | Distances, angles and dihedrals you list in `MEASURE` (1-based atom numbers) |
| `convergence` | Normal/error termination, steps, optimised or not, final convergence criteria |

Copy one from `clausto_api/templates/` to start your own.

## Writing a script

The simplest script defines `row(log)`. It is called once per output file, and each returned dict becomes
one row (return `None` to skip the file):

```python
"""HOMO-LUMO gaps."""

def row(log):
    return {"file": log.name, "gap (eV)": log.gap_ev}
```

Add `finish(report)` to compute columns that need all rows, such as relative energies:

```python
from clausto_api import relative

def finish(report):
    report.set_column("ΔG (kJ/mol)", relative(report.column("G (Hartree)"), "kJ/mol"))
```

For full control, define `run(workspace)` and return a `Report` instead.

A script that fails on one file does not stop the run: that file gets an `error` column and the rest carry on.

## What a `log` has

| | |
| --- | --- |
| `log.name`, `log.path`, `log.title`, `log.routes`, `log.charge`, `log.multiplicity` | basics |
| `log.energy` / `log.energies` | last SCF energy / every step's (Hartree) |
| `log.best_energy`, `log.method` | highest-level energy of the last geometry (MP2, MP3, MP4, CCSD, CCSD(T), QCISD when printed, else SCF) and which method it is |
| `log.zpe_energy`, `log.enthalpy`, `log.gibbs`, `log.thermo` | thermochemistry (Hartree) |
| `log.qh_gibbs` | quasi-harmonic G at 298.15 K, 1 atm: GoodVibes' qh-G(T) (Grimme entropy) |
| `log.thermochemistry(temperature=298.15, scale=1.0, concentration=None, qh_enthalpy=False)` | H, T·S and G recomputed like GoodVibes (same numbers to 1 µHartree), harmonic and quasi-harmonic: `.enthalpy`, `.ts`, `.gibbs`, `.qh_ts`, `.qh_enthalpy`, `.qh_gibbs`, `.zpe`. `concentration=1.0` is the 1 M standard state; `qh_enthalpy=True` adds Head-Gordon's enthalpy correction. None without a freq job |
| `log.frequencies`, `log.imaginary`, `log.modes` | cm⁻¹; modes also have symmetry, IR intensity, displacements |
| `log.homo`, `log.lumo` (Hartree), `log.gap_ev`, `log.dipole` | orbitals and dipole (x, y, z, total in Debye) |
| `log.normal_termination`, `log.errors`, `log.optimized`, `log.frames` | status, every geometry with energy and convergence |
| `log.irc` | for an IRC job: the path in order (reverse end → TS → forward end), each point with `coordinate`, `energy`, `atoms`; `log.frames` then holds the same points |
| `log.molecule(frame=-1)` | a `Molecule` with `distance(a, b)`, `angle(a, b, c)`, `dihedral(a, b, c, d)`, `formula`, `mass`, `to_xyz()` |

Atom numbers are 1-based, as in GaussView. Unit helpers: `convert(hartree, "kcal/mol")`,
`relative(values, unit)`, `boltzmann(energies_hartree, temperature)` (fractions 0–1), `rmsd(mol_a, mol_b, heavy_only=False)` (Å after the best fit, same atom order), and `HARTREE_TO_KCAL`, `HARTREE_TO_KJ`, `HARTREE_TO_EV`.

The `.log` reader is a port of the web app's parser (`packages/io/src/gaussian-log.ts`), and both are tested
against the same fixture, so the app and scripts agree.

## Tests

```bash
cd python && python -m pytest
```
