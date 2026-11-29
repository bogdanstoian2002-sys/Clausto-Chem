"""Energies of every output, with ΔE, ΔG and quasi-harmonic ΔG (kcal/mol) relative to the lowest.

E is the highest-level energy each file printed (MP2, CCSD(T), ... when present, else SCF);
the "method" column says which one, so only compare rows with the same method.
qh-G is G recomputed like GoodVibes (quasi-harmonic entropy) at TEMPERATURE; "population" is the
Boltzmann share of each conformer among the outputs with the same formula and method, by qh-G (else E).
"""

from clausto_api import boltzmann, relative

TITLE = "Energies"
UNIT = "kcal/mol"  # or "kJ/mol", "eV"
TEMPERATURE = 298.15  # K
CONCENTRATION = None  # mol/L for the standard state: 1.0 in solution; None = 1 atm gas, as Gaussian
SCALE = 1.0  # frequency scaling factor


def row(log):
    t = log.thermochemistry(temperature=TEMPERATURE, scale=SCALE, concentration=CONCENTRATION)
    try:
        formula = log.molecule().formula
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
    for members in groups.values():
        if len(members) < 2:
            continue
        rows = [report.rows[i] for i in members]
        key = "qh-G (Hartree)" if all(r.get("qh-G (Hartree)") is not None for r in rows) else "E (Hartree)"
        for i, p in zip(members, boltzmann([r[key] for r in rows], TEMPERATURE)):
            pops[i] = round(100 * p, 2)
    if any(p is not None for p in pops):
        report.set_column(f"population at {TEMPERATURE} K (%)", pops)
