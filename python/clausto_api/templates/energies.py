"""Energies of every output, with ΔE and ΔG (kcal/mol) relative to the lowest.

E is the highest-level energy each file printed (MP2, CCSD(T), ... when present, else SCF);
the "method" column says which one, so only compare rows with the same method.
"""

from clausto_api import relative

TITLE = "Energies"
UNIT = "kcal/mol"  # or "kJ/mol", "eV"


def row(log):
    return {
        "file": log.name,
        "normal termination": "yes" if log.normal_termination else "NO",
        "method": log.method,
        "E (Hartree)": log.best_energy,
        "E+ZPE (Hartree)": log.zpe_energy,
        "H (Hartree)": log.enthalpy,
        "G (Hartree)": log.gibbs,
        "imaginary freqs": len(log.imaginary) if log.modes else None,
    }


def finish(report):
    report.set_column(f"ΔE ({UNIT})", relative(report.column("E (Hartree)"), UNIT))
    if any(v is not None for v in report.column("G (Hartree)")):
        report.set_column(f"ΔG ({UNIT})", relative(report.column("G (Hartree)"), UNIT))
