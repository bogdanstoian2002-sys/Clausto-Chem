"""Energies of every output, with ΔE, ΔG and quasi-harmonic ΔG (kcal/mol) relative to the lowest.

E is the highest-level energy each file printed (MP2, CCSD(T), ... when present, else SCF);
the "method" column says which one, so only compare rows with the same method.
qh-G is G recomputed like GoodVibes (quasi-harmonic entropy) at TEMPERATURE; "population" is the
Boltzmann share of each conformer among the outputs with the same formula and method, by qh-G (else E).
An output that is the same conformer as a lower one (heavy-atom RMSD < 0.125 A, energy within 0.1 kcal/mol)
is named in "duplicate of" and left out of the populations.
"""

from clausto_api import HARTREE_TO_KCAL, boltzmann, relative, rmsd

TITLE = "Energies"
UNIT = "kcal/mol"  # or "kJ/mol", "eV"
TEMPERATURE = 298.15  # K
CONCENTRATION = None  # mol/L for the standard state: 1.0 in solution; None = 1 atm gas, as Gaussian
SCALE = 1.0  # frequency scaling factor
DUPLICATE_RMSD = 0.125  # A, heavy atoms
DUPLICATE_KCAL = 0.1

_geometry = {}  # file name -> final Molecule, for spotting duplicates in finish()


def row(log):
    t = log.thermochemistry(temperature=TEMPERATURE, scale=SCALE, concentration=CONCENTRATION)
    try:
        mol = log.molecule()
        formula = mol.formula
        _geometry[log.name] = mol
    except Exception:
        formula = None
    return {
        "file": log.name,
        "formula": formula,
        "normal termination": "yes" if log.normal_termination else "NO",
        "method": log.method,
        "E (Hartree)": log.best_energy,
        "E+ZPE (Hartree)": log.zpe_energy,
        "H (Hartree)": log.enthalpy,
        "G (Hartree)": log.gibbs,
        "qh-G (Hartree)": t.qh_gibbs if t else None,
        "imaginary freqs": len(log.imaginary) if log.modes else None,
    }


def finish(report):
    report.set_column(f"ΔE ({UNIT})", relative(report.column("E (Hartree)"), UNIT))
    if any(v is not None for v in report.column("G (Hartree)")):
        report.set_column(f"ΔG ({UNIT})", relative(report.column("G (Hartree)"), UNIT))
    if any(v is not None for v in report.column("qh-G (Hartree)")):
        report.set_column(f"ΔG qh ({UNIT})", relative(report.column("qh-G (Hartree)"), UNIT))
    # conformers: same formula and method, finished jobs; transition states (imaginary frequency) weighed apart
    groups = {}
    for i, r in enumerate(report.rows):
        if r.get("formula") and r.get("normal termination") == "yes" and r.get("E (Hartree)") is not None:
            groups.setdefault((r["formula"], r.get("method"), bool(r.get("imaginary freqs"))), []).append(i)
    pops = [None] * len(report.rows)
    dups = [None] * len(report.rows)
    for key, members in list(groups.items()):
        kept = []
        for i in sorted(members, key=lambda i: report.rows[i]["E (Hartree)"]):
            mi = _geometry.get(report.rows[i]["file"])
            for j in kept:
                mj = _geometry.get(report.rows[j]["file"])
                de = (report.rows[i]["E (Hartree)"] - report.rows[j]["E (Hartree)"]) * HARTREE_TO_KCAL
                if mi and mj and de <= DUPLICATE_KCAL and [a.element for a in mi.atoms] == [a.element for a in mj.atoms] \
                        and rmsd(mi, mj, heavy_only=True) < DUPLICATE_RMSD:
                    dups[i] = report.rows[j]["file"]
                    break
            else:
                kept.append(i)
        groups[key] = [i for i in members if dups[i] is None]
    for members in groups.values():
        if len(members) < 2:
            continue
        rows = [report.rows[i] for i in members]
        key = "qh-G (Hartree)" if all(r.get("qh-G (Hartree)") is not None for r in rows) else "E (Hartree)"
        for i, p in zip(members, boltzmann([r[key] for r in rows], TEMPERATURE)):
            pops[i] = round(100 * p, 2)
    if any(p is not None for p in pops):
        report.set_column(f"population at {TEMPERATURE} K (%)", pops)
    if any(d is not None for d in dups):
        report.set_column("duplicate of", dups)
