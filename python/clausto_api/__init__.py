"""ClaustoAPI: small helpers for batch scripts over a folder of Gaussian files.

    from clausto_api import Workspace, Report, relative

    report = Report("Energies")
    for log in Workspace("."):
        report.add(file=log.name, energy_hartree=log.energy, imaginary=len(log.imaginary))
    report.set_column("dE (kcal/mol)", relative(report.column("energy_hartree")))
    report.save("energies.xlsx")
"""

from .elements import symbol
from .gaussian import HARTREE_TO_EV, HARTREE_TO_KCAL, HARTREE_TO_KJ, Frame, GaussianLog, Mode, Thermo, parse_log, read_log
from .report import Report, convert, relative
from .structures import Atom, Molecule, read_gjf, read_xyz, rmsd
from .thermo import ThermoResult, boltzmann, thermochemistry
from .workspace import Workspace

__all__ = [
    "Atom", "Frame", "GaussianLog", "HARTREE_TO_EV", "HARTREE_TO_KCAL", "HARTREE_TO_KJ", "Mode", "Molecule",
    "Report", "Thermo", "ThermoResult", "Workspace", "boltzmann", "convert", "parse_log", "read_gjf", "read_log", "read_xyz", "relative",
    "rmsd", "symbol", "thermochemistry",
]
__version__ = "0.1.0"
