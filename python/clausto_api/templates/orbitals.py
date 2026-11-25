"""HOMO, LUMO and gap of every output, plus the dipole moment."""

from clausto_api import HARTREE_TO_EV

TITLE = "Orbitals"


def row(log):
    if log.homo is None:
        return None
    return {
        "file": log.name,
        "HOMO (eV)": log.homo * HARTREE_TO_EV,
        "LUMO (eV)": None if log.lumo is None else log.lumo * HARTREE_TO_EV,
        "gap (eV)": log.gap_ev,
        "dipole (Debye)": log.dipole[3] if log.dipole else None,
    }
