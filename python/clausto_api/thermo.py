"""Thermochemistry recomputed from a frequency job, as GoodVibes does it.

GoodVibes: Luchini, Alegre-Requena, Funes-Ardoiz, Paton, F1000Research 2020, 9, 291 (MIT). Same equations and
constants, so the numbers agree with it to the printed microhartree; the web app does the same
(packages/io/src/thermo.ts).

- quasi-harmonic entropy (Grimme, Chem. Eur. J. 2012, 18, 9955): modes below ~100 cm-1 blend into free rotors;
- quasi-harmonic enthalpy, optional (Head-Gordon, J. Phys. Chem. C 2015, 119, 1840): low modes blend into RT/2.

    from clausto_api import read_log, boltzmann
    r = read_log("ts.log").thermochemistry(temperature=323.15, concentration=1.0)
    print(r.gibbs, r.qh_gibbs)
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .gaussian import GaussianLog

R = 8.3144621  # J/(K mol)
H = 6.62606957e-34  # J s
KB = 1.3806488e-23  # J/K
C = 2.99792458e10  # cm/s
NA = 6.0221415e23
AMU = 1.66053886e-27  # kg
J_TO_AU = 4.184 * 627.509541 * 1000.0  # J/mol per Hartree
ATM_KPA = 101.325
BAV = 1.0e-44  # kg m^2, Grimme's average moment of inertia
THETA_PER_INV_I = 1.4387768775 * 16.857629  # rotational temperature (K) times I (amu A^2)
KB_HARTREE = 3.166811563e-6  # Hartree/K


@dataclass
class ThermoResult:
    """All energies in Hartree."""

    energy: float
    zpe: float
    enthalpy: float
    ts: float  # T*S, harmonic
    qh_ts: float  # T*S, quasi-harmonic entropy
    gibbs: float  # H - T*S (what Gaussian prints, at its temperature)
    qh_enthalpy: float  # quasi-harmonic H if asked for, else the harmonic one
    qh_gibbs: float
    temperature: float
    concentration: float  # mol/L


def _inertia_determinant(coords: list[tuple[float, float, float]], masses: list[float]) -> float:
    m_tot = sum(masses)
    com = [sum(m * c[k] for m, c in zip(masses, coords)) / m_tot for k in range(3)]
    xx = yy = zz = xy = xz = yz = 0.0
    for m, c in zip(masses, coords):
        x, y, z = c[0] - com[0], c[1] - com[1], c[2] - com[2]
        xx += m * (y * y + z * z)
        yy += m * (x * x + z * z)
        zz += m * (x * x + y * y)
        xy -= m * x * y
        xz -= m * x * z
        yz -= m * y * z
    return xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz)


def thermochemistry(log: GaussianLog, temperature: float = 298.15, scale: float = 1.0, concentration: float | None = None,
                    qh_enthalpy: bool = False, entropy_cutoff: float = 100.0, enthalpy_cutoff: float = 100.0) -> ThermoResult | None:
    """Recompute H, S and G for one frequency job; None when the file has no thermochemistry."""
    th = log.thermo
    if th.zpe_correction is None or th.molecular_mass is None:
        return None
    if th.e_plus_zpe is not None:
        energy = th.e_plus_zpe - th.zpe_correction  # Gaussian's own E (SCF for DFT, MP2 for an MP2 freq job)
    elif log.energies:
        energy = log.energies[-1]
    else:
        return None
    rot = list(th.rotational_temperatures)
    atoms = log.frames[-1].atoms if log.frames else []
    if not th.linear and len(rot) == 3 and atoms and len(th.atom_masses) == len(atoms):
        # the printed rotational temperatures have few digits: recompute their product from the geometry
        det = _inertia_determinant([a.position for a in atoms], th.atom_masses)
        printed = rot[0] * rot[1] * rot[2]
        if det > 1e-9 and printed > 0:
            f = (THETA_PER_INV_I ** 3 / det / printed) ** (1 / 3)
            rot = [r * f for r in rot]
    freqs = [m.frequency for m in log.modes if m.frequency > 0]
    T = temperature
    RT = R * T
    conc = concentration if concentration is not None else ATM_KPA / RT
    monatomic = not freqs

    u_trans = 1.5 * RT
    lam = math.sqrt(2 * math.pi * th.molecular_mass * AMU * KB * T) / H
    s_trans = R * (2.5 + math.log(lam ** 3 / (conc * 1000 * NA)))
    s_elec = R * math.log(log.multiplicity or 1)
    sigma = th.symmetry_number or 1
    u_rot = s_rot = 0.0
    if not monatomic and rot:
        if th.linear:
            u_rot = RT
            s_rot = R * (math.log(T / rot[0] / sigma) + 1)
        elif len(rot) >= 3:
            u_rot = 1.5 * RT
            s_rot = R * (math.log(math.sqrt(math.pi * T ** 3 / (rot[0] * rot[1] * rot[2])) / sigma) + 1.5)

    zpe = u_vib = s_vib = qh_s_vib = qh_u_vib = 0.0
    for nu in freqs:
        e = H * nu * C * scale
        x = e / (KB * T)
        ex = math.exp(x)
        zpe += 0.5 * x * RT
        u_vib += x * RT * (0.5 + 1 / (ex - 1))
        s_ho = R * x / (ex - 1) - R * math.log(1 - math.exp(-x))
        s_vib += s_ho
        mu = H / (8 * math.pi ** 2 * nu * C * scale)
        mu_p = mu * BAV / (mu + BAV)
        s_fr = R * (0.5 + math.log(math.sqrt(8 * math.pi ** 3 * mu_p * KB * T / H ** 2)))
        w_s = 1 / (1 + (entropy_cutoff / nu) ** 4)
        qh_s_vib += w_s * s_ho + (1 - w_s) * s_fr
        w_h = 1 / (1 + (enthalpy_cutoff / nu) ** 4)
        qh_u_vib += w_h * (0.5 * NA * e + RT * x * math.exp(-x) / (1 - math.exp(-x))) + (1 - w_h) * 0.5 * RT

    enthalpy = energy + (u_trans + u_rot + u_vib + RT) / J_TO_AU
    qh_h = energy + (u_trans + u_rot + qh_u_vib + RT) / J_TO_AU if qh_enthalpy else enthalpy
    s = (s_trans + s_rot + s_vib + s_elec) / J_TO_AU
    qh_s = (s_trans + s_rot + qh_s_vib + s_elec) / J_TO_AU
    return ThermoResult(energy, zpe / J_TO_AU, enthalpy, T * s, T * qh_s, enthalpy - T * s, qh_h, qh_h - T * qh_s, T, conc)


def boltzmann(energies: list[float | None], temperature: float = 298.15) -> list[float | None]:
    """Fractions (0-1) of each state from energies in Hartree, e.g. the qh-G of conformers."""
    present = [e for e in energies if e is not None]
    if not present:
        return [None] * len(energies)
    low = min(present)
    kt = KB_HARTREE * temperature
    w = [None if e is None else math.exp(-(e - low) / kt) for e in energies]
    total = sum(x for x in w if x is not None)
    return [None if x is None else x / total for x in w]
