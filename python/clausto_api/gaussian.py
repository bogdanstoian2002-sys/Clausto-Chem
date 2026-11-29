"""Gaussian output (.log/.out) reader.

A port of the web app's TypeScript parser (packages/io/src/gaussian-log.ts) so scripts and the app read files
the same way. It is tolerant: it reads what is in the file and skips the rest.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from .elements import symbol
from .structures import Atom, Molecule

HARTREE_TO_KCAL = 627.5094740631
HARTREE_TO_KJ = 2625.4996394799
HARTREE_TO_EV = 27.211386245988


@dataclass
class IrcPoint:
    """One point on an IRC reaction path."""

    atoms: list[Atom]
    coordinate: float  # sqrt(amu)*bohr: negative on the reverse path, 0 at the TS
    energy: float | None = None  # Hartree


@dataclass
class Convergence:
    value: float
    threshold: float
    converged: bool


@dataclass
class Frame:
    """One geometry printed in the file (an optimisation step, scan point, ...)."""

    atoms: list[Atom]
    energy: float | None = None  # SCF energy, Hartree
    method: str | None = None  # SCF method from "E(RB3LYP)", e.g. "RB3LYP" or "RHF"
    correlated: tuple[str, float] | None = None  # last post-HF (method, energy) for this geometry, e.g. ("MP2", -75.0)
    convergence: dict[str, Convergence] = field(default_factory=dict)  # max_force, rms_force, max_displacement, rms_displacement
    optimized: bool = False  # "Optimization completed" after this geometry (e.g. each relaxed scan point)
    job: int = 1  # job step (Link1), from 1


@dataclass
class Mode:
    frequency: float  # cm-1, negative = imaginary
    symmetry: str = ""
    reduced_mass: float | None = None
    force_constant: float | None = None
    ir_intensity: float | None = None
    displacements: list[tuple[float, float, float]] = field(default_factory=list)


@dataclass
class Thermo:
    """Thermochemistry block (Hartree)."""

    zpe_correction: float | None = None
    energy_correction: float | None = None
    enthalpy_correction: float | None = None
    gibbs_correction: float | None = None
    e_plus_zpe: float | None = None
    e_plus_thermal: float | None = None
    enthalpy: float | None = None  # sum of electronic and thermal enthalpies
    gibbs: float | None = None  # sum of electronic and thermal free energies
    # conditions and molecular data, for recomputing (clausto_api.thermo)
    temperature: float | None = None  # K
    pressure: float | None = None  # atm
    molecular_mass: float | None = None  # amu
    atom_masses: list[float] = field(default_factory=list)  # amu, isotopes as Gaussian used them
    symmetry_number: int | None = None
    rotational_temperatures: list[float] = field(default_factory=list)  # K
    linear: bool = False


@dataclass
class GaussianLog:
    path: Path | None = None
    routes: list[str] = field(default_factory=list)
    title: str = ""
    charge: int = 0
    multiplicity: int = 1
    frames: list[Frame] = field(default_factory=list)
    modes: list[Mode] = field(default_factory=list)
    alpha_occupied: list[float] = field(default_factory=list)
    alpha_virtual: list[float] = field(default_factory=list)
    beta_occupied: list[float] = field(default_factory=list)
    beta_virtual: list[float] = field(default_factory=list)
    dipole: tuple[float, float, float, float] | None = None  # x, y, z, total (Debye)
    thermo: Thermo = field(default_factory=Thermo)
    terminations: list[bool] = field(default_factory=list)  # one per job step
    errors: list[str] = field(default_factory=list)
    # IRC job: the path in order (reverse end -> TS -> forward end); frames then hold these same geometries
    irc: list[IrcPoint] | None = None

    # ---- convenient summaries ----
    @property
    def name(self) -> str:
        return self.path.stem if self.path else self.title

    @property
    def normal_termination(self) -> bool:
        """True when every job step ended with "Normal termination"."""
        return bool(self.terminations) and all(self.terminations)

    @property
    def energy(self) -> float | None:
        """Last SCF energy in the file (Hartree)."""
        for f in reversed(self.frames):
            if f.energy is not None:
                return f.energy
        return None

    @property
    def best_energy(self) -> float | None:
        """Highest-level energy of the last geometry: post-HF (MP2, CCSD(T), ...) when printed, else SCF."""
        best = self._best()
        return best[1] if best else None

    @property
    def method(self) -> str | None:
        """The method `best_energy` comes from, e.g. "RB3LYP" or "MP2"."""
        best = self._best()
        return best[0] if best else None

    def _best(self) -> tuple[str, float] | None:
        for f in reversed(self.frames):
            if f.correlated:
                return f.correlated
            if f.energy is not None:
                return (f.method or "SCF", f.energy)
        return None

    @property
    def energies(self) -> list[float]:
        """SCF energy of every step that printed one (Hartree)."""
        return [f.energy for f in self.frames if f.energy is not None]

    @property
    def zpe_energy(self) -> float | None:
        return self.thermo.e_plus_zpe

    @property
    def enthalpy(self) -> float | None:
        return self.thermo.enthalpy

    @property
    def gibbs(self) -> float | None:
        return self.thermo.gibbs

    def thermochemistry(self, temperature: float = 298.15, scale: float = 1.0, concentration: float | None = None, qh_enthalpy: bool = False):
        """H, T·S and G recomputed like GoodVibes, harmonic and quasi-harmonic (None without a freq job).

        concentration: mol/L for the standard state (1.0 for solution); None is 1 atm gas, as Gaussian prints.
        """
        from .thermo import thermochemistry

        return thermochemistry(self, temperature=temperature, scale=scale, concentration=concentration, qh_enthalpy=qh_enthalpy)

    @property
    def qh_gibbs(self) -> float | None:
        """Quasi-harmonic G (Grimme entropy) at 298.15 K and 1 atm, as GoodVibes' qh-G(T)."""
        r = self.thermochemistry()
        return r.qh_gibbs if r else None

    @property
    def frequencies(self) -> list[float]:
        return [m.frequency for m in self.modes]

    @property
    def imaginary(self) -> list[float]:
        """Imaginary (negative) frequencies: none for a minimum, one for a transition state."""
        return [f for f in self.frequencies if f < 0]

    @property
    def homo(self) -> float | None:
        return self.alpha_occupied[-1] if self.alpha_occupied else None

    @property
    def lumo(self) -> float | None:
        return self.alpha_virtual[0] if self.alpha_virtual else None

    @property
    def gap_ev(self) -> float | None:
        if self.homo is None or self.lumo is None:
            return None
        return (self.lumo - self.homo) * HARTREE_TO_EV

    @property
    def optimized(self) -> bool:
        return any(f.optimized for f in self.frames)

    def molecule(self, frame: int = -1) -> Molecule:
        """The geometry of one frame (default: the last) as a Molecule."""
        if not self.frames:
            raise ValueError(f"No geometry found in {self.name}")
        f = self.frames[frame]
        return Molecule([Atom(a.element, a.position) for a in f.atoms], self.charge, self.multiplicity, self.title)


def _same_geometry(a: list[Atom], b: list[Atom]) -> bool:
    return len(a) == len(b) and all(abs(p - q) < 1e-5 for x, y in zip(a, b) for p, q in zip(x.position, y.position))


def correlated_energy(line: str, route: str = "") -> tuple[str, float] | None:
    """Recognise one line that prints a post-HF total energy; `route` tells CCSD from QCISD."""
    m = re.search(r"EUMP2 =\s*(\S+)", line)
    if m:
        return ("MP2", _num(m.group(1)))
    m = re.search(r"EUMP3=\s*(\S+)", line)
    if m:
        return ("MP3", _num(m.group(1)))
    m = re.search(r"UMP4\((\w+)\)=\s*(\S+)", line)
    if m:
        return (f"MP4({m.group(1)})", _num(m.group(2)))
    m = re.match(r"^ Wavefunction amplitudes converged\. E\(Corr\)=\s*(\S+)", line)
    if m:
        method = "QCISD" if re.search("QCISD", route, re.I) else "CCD" if re.search(r"\bCCD\b", route, re.I) else "CCSD"
        return (method, _num(m.group(1)))
    m = re.match(r"^ (CCSD\(T\)|QCISD\(T\)|QCISD\(TQ\))=\s*(\S+)", line)
    if m:
        return (m.group(1), _num(m.group(2)))
    return None


def _num(s: str) -> float:
    return float(s.replace("D", "E").replace("d", "e"))


_DASHES = re.compile(r"^ -+\s*$")
_THERMO = [
    (re.compile(r"^ Zero-point correction=\s+(\S+)"), "zpe_correction"),
    (re.compile(r"^ Thermal correction to Energy=\s+(\S+)"), "energy_correction"),
    (re.compile(r"^ Thermal correction to Enthalpy=\s+(\S+)"), "enthalpy_correction"),
    (re.compile(r"^ Thermal correction to Gibbs Free Energy=\s+(\S+)"), "gibbs_correction"),
    (re.compile(r"^ Sum of electronic and zero-point Energies=\s+(\S+)"), "e_plus_zpe"),
    (re.compile(r"^ Sum of electronic and thermal Energies=\s+(\S+)"), "e_plus_thermal"),
    (re.compile(r"^ Sum of electronic and thermal Enthalpies=\s+(\S+)"), "enthalpy"),
    (re.compile(r"^ Sum of electronic and thermal Free Energies=\s+(\S+)"), "gibbs"),
]


def parse_log(text: str, path: Path | None = None) -> GaussianLog:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    log = GaussianLog(path=path)
    job = 1
    saw_standard = False
    last_orientation: str | None = None
    irc_raw: list[dict] = []
    irc_job = 0
    irc_first = -1
    chk_energy: float | None = None
    irc_summary: list[tuple[float, float]] = []
    hp_modes: list[tuple[float, dict[int, list[float]]]] = []  # freq=HPModes: (frequency, atom -> [x, y, z])
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        prev = lines[i - 1] if i > 0 else ""

        if line.startswith(" #") and _DASHES.match(prev):
            route = line.strip()
            while i + 1 < n and not _DASHES.match(lines[i + 1]):
                i += 1
                route += lines[i][1:] if lines[i].startswith(" ") else lines[i]
            log.routes.append(route)
            i += 1
            continue

        m = re.match(r"^ Charge =\s*(-?\d+) Multiplicity =\s*(\d+)", line)
        if m:
            log.charge, log.multiplicity = int(m.group(1)), int(m.group(2))
            i += 1
            continue

        m = re.match(r"^ Point Number:\s+(\d+)\s+Path Number:\s+(\d+)", line)
        if m:
            if not irc_job:
                irc_job = job
                irc_first = next((k for k, f in enumerate(log.frames) if f.job == job), -1)
            last = log.frames[-1] if log.frames and log.frames[-1].job == job else None
            pt = {"path": int(m.group(2)), "point": int(m.group(1)), "coordinate": 0.0, "energy": last.energy if last else None, "atoms": last.atoms if last else None}
            k = i + 1
            if k < n and "CURRENT STRUCTURE" in lines[k]:
                dashes = 0
                while k < n and dashes < 2:
                    if _DASHES.match(lines[k]):
                        dashes += 1
                    k += 1
                atoms = []
                while k < n and not _DASHES.match(lines[k]):
                    p = lines[k].split()
                    z = int(p[1])
                    atoms.append(Atom(symbol(z) if z > 0 else "X", (_num(p[-3]), _num(p[-2]), _num(p[-1]))))
                    k += 1
                if atoms:
                    pt["atoms"] = atoms
            for q in range(k, min(n, k + 6)):
                rc = re.search(r"NET REACTION COORDINATE UP TO THIS POINT =\s+(\S+)", lines[q])
                if rc:
                    pt["coordinate"] = _num(rc.group(1))
                    break
            irc_raw.append(pt)
            i += 1
            continue
        m = re.match(r"^\s+Energy From Chk =\s+(\S+)", line)
        if m:
            chk_energy = _num(m.group(1))
            i += 1
            continue
        if re.match(r"^\s+Summary of reaction path following", line):
            irc_summary = []
            k = i + 1
            while k < n and k < i + 4 and not re.search(r"Energy\s+RxCoord", lines[k]):
                k += 1
            k += 1
            while k < n:
                p = lines[k].split()
                if len(p) < 3 or not p[0].isdigit():
                    break
                irc_summary.append((_num(p[1]), _num(p[2])))
                k += 1
            i = k
            continue

        m = re.match(r"^\s+(Input|Standard|Z-Matrix) orientation:", line)
        if m:
            kind = "standard" if m.group(1) == "Standard" else "input"
            saw_standard = saw_standard or kind == "standard"
            atoms: list[Atom] = []
            k = i + 5
            while k < n and not _DASHES.match(lines[k]):
                p = lines[k].split()
                atoms.append(Atom(symbol(int(p[1])), (_num(p[-3]), _num(p[-2]), _num(p[-1]))))
                k += 1
            i = k

            def repeats_done(at: int) -> bool:
                # after "Optimization completed" Gaussian reprints the final geometry: not a new step
                if not -len(log.frames) <= at < 0:
                    return False
                f = log.frames[at]
                return f.job == job and f.energy is not None and _same_geometry(f.atoms, atoms)

            if kind == "standard" and last_orientation == "input" and log.frames and log.frames[-1].energy is None:
                if repeats_done(-2):
                    log.frames.pop()
                else:
                    log.frames[-1] = Frame(atoms, job=job)
            elif kind == "input" and saw_standard and last_orientation == "standard":
                pass
            elif not repeats_done(-1):
                log.frames.append(Frame(atoms, job=job))
            last_orientation = kind
            i += 1
            continue

        m = re.match(r"^ SCF Done:\s+E\((\S+)\)\s+=\s+(\S+)", line)
        if m:
            if log.frames:
                log.frames[-1].energy = _num(m.group(2))
                log.frames[-1].method = m.group(1)
            i += 1
            continue

        corr = correlated_energy(line, " ".join(log.routes))
        if corr:
            if log.frames:
                log.frames[-1].correlated = corr
            i += 1
            continue

        # MP2 / CC runs with Density print an orbital table instead of "eigenvalues --" lines
        m = re.match(r"^ Orbital energies and kinetic energies(?: \((alpha|beta)\))?:", line)
        if m:
            occ: list[float] = []
            virt: list[float] = []
            k = i + 2
            while k < n:
                r = re.match(r"^\s+\d+\s+\(\S*\)--([OV])\s+(-?\d+\.\d+)", lines[k])
                if not r:
                    break
                (occ if r.group(1) == "O" else virt).append(float(r.group(2)))
                k += 1
            if m.group(1) == "beta":
                if not log.beta_occupied and not log.beta_virtual:
                    log.beta_occupied, log.beta_virtual = occ, virt
            elif not log.alpha_occupied and not log.alpha_virtual:
                log.alpha_occupied, log.alpha_virtual = occ, virt
            i = k
            continue

        m = re.match(r"^ (Maximum|RMS)\s+(Force|Displacement)\s+(\S+)\s+(\S+)\s+(YES|NO)", line)
        if m:
            if log.frames:
                key = f"{'max' if m.group(1) == 'Maximum' else 'rms'}_{m.group(2).lower()}"
                log.frames[-1].convergence[key] = Convergence(_num(m.group(3)), _num(m.group(4)), m.group(5) == "YES")
            i += 1
            continue

        if line.startswith(" Optimization completed"):
            if log.frames:
                log.frames[-1].optimized = True
            i += 1
            continue

        m = re.match(r"^ (Alpha|Beta)\s+(occ\.|virt\.) eigenvalues --(.*)$", line)
        if m:
            if m.group(1) == "Alpha" and m.group(2) == "occ." and "eigenvalues --" not in prev:
                log.alpha_occupied, log.alpha_virtual, log.beta_occupied, log.beta_virtual = [], [], [], []
            values = [float(v) for v in re.findall(r"-?\d+\.\d+", m.group(3))]
            target = {
                ("Alpha", "occ."): log.alpha_occupied,
                ("Alpha", "virt."): log.alpha_virtual,
                ("Beta", "occ."): log.beta_occupied,
                ("Beta", "virt."): log.beta_virtual,
            }[(m.group(1), m.group(2))]
            target.extend(values)
            i += 1
            continue

        if line.startswith(" Dipole moment (field-independent basis, Debye)"):
            d = re.search(r"X=\s*(\S+)\s+Y=\s*(\S+)\s+Z=\s*(\S+)\s+Tot=\s*(\S+)", lines[i + 1] if i + 1 < n else "")
            if d:
                log.dipole = tuple(_num(d.group(j)) for j in range(1, 5))  # type: ignore[assignment]
            i += 1
            continue

        if re.match(r"^\s+Frequencies ---", line):
            freqs = [_num(x) for x in line[line.index("---") + 3 :].split()]
            block = [(f, {}) for f in freqs]
            k = i + 1
            while k < n and k < i + 8 and not lines[k].startswith(" Coord Atom Element:"):
                k += 1
            k += 1
            while k < n:
                p = lines[k].split()
                if len(p) < 3 + len(block) or p[0] not in ("1", "2", "3") or not p[1].isdigit():
                    break
                coord, atom = int(p[0]) - 1, int(p[1]) - 1
                for c, (_, disp) in enumerate(block):
                    disp.setdefault(atom, [0.0, 0.0, 0.0])[coord] = _num(p[3 + c])
                k += 1
            hp_modes.extend(block)
            i = k
            continue

        if line.startswith(" Frequencies --"):
            freqs = [_num(x) for x in line[line.index("--") + 2 :].split()]
            syms = prev.split()
            block = [Mode(f, syms[c] if len(syms) == len(freqs) else "") for c, f in enumerate(freqs)]
            k = i + 1
            while k < n:
                ln = lines[k]
                kv = re.match(r"^ (Red\. masses|Frc consts|IR Inten)\s+--(.*)$", ln)
                if kv:
                    attr = {"Red. masses": "reduced_mass", "Frc consts": "force_constant", "IR Inten": "ir_intensity"}[kv.group(1)]
                    for c, v in enumerate(kv.group(2).split()):
                        if c < len(block):
                            setattr(block[c], attr, _num(v))
                    k += 1
                    continue
                if re.match(r"^\s+Atom\s+AN\s+X", ln):
                    k += 1
                    while k < n:
                        p = lines[k].split()
                        if len(p) < 2 + 3 * len(block) or not p[0].isdigit():
                            break
                        for c, mode in enumerate(block):
                            mode.displacements.append((_num(p[2 + 3 * c]), _num(p[3 + 3 * c]), _num(p[4 + 3 * c])))
                        k += 1
                    break
                if not ln.strip() or ln.startswith(" Frequencies --"):
                    break
                k += 1
            log.modes.extend(block)
            i = k
            continue

        for rx, attr in _THERMO:
            t = rx.match(line)
            if t:
                setattr(log.thermo, attr, _num(t.group(1)))
        if line.startswith((" Temperature ", " Atom ", " Molecular mass", " Rotational ", " Full point group")):
            th = log.thermo
            t = re.match(r"^ Temperature\s+(\S+) Kelvin\.\s+Pressure\s+(\S+) Atm\.", line)
            if t:  # a new thermochemistry section: its masses replace the earlier ones
                th.temperature, th.pressure, th.atom_masses = _num(t.group(1)), _num(t.group(2)), []
            elif t := re.match(r"^ Atom\s+\d+ has atomic number\s+\d+ and mass\s+(\S+)", line):
                th.atom_masses.append(_num(t.group(1)))
            elif t := re.match(r"^ Molecular mass:\s+(\S+) amu", line):
                th.molecular_mass = _num(t.group(1))
            elif t := re.match(r"^ Rotational symmetry number\s+(\d+)", line):
                th.symmetry_number = int(t.group(1))
            elif t := re.match(r"^ Rotational temperatures? \(Kelvin\)\s+(.*)$", line):
                vals = []
                for x in t.group(1).split():
                    try:
                        vals.append(float(x))
                    except ValueError:
                        pass  # asterisks for the missing axis of a linear molecule
                if vals:
                    th.rotational_temperatures = vals
                th.linear = len(vals) < 3
            elif t := re.match(r"^ Full point group\s+(\S+)", line):
                th.linear = t.group(1).upper() in ("D*H", "C*V")

        if line.startswith((" Normal termination of Gaussian", " Normal termination of PySCF")):
            log.terminations.append(True)
        if line.startswith(" Error termination"):
            log.terminations.append(False)
            log.errors.append(prev.strip() or line.strip())
        if re.match(r"^ Link1:\s+Proceeding to internal job step", line):
            job += 1
        i += 1

    # use the high-precision displacements when every printed mode has them
    if len(hp_modes) == len(log.modes) and all(abs(f - m.frequency) < 0.01 and len(d) == len(m.displacements) for (f, d), m in zip(hp_modes, log.modes)):
        for (_, d), m in zip(hp_modes, log.modes):
            m.displacements = [tuple(d[a]) for a in sorted(d)]

    if irc_raw:
        _build_irc(log, irc_raw, irc_job, irc_first, chk_energy, irc_summary)

    # title: text between the first pair of dashed lines after the link summary ("1/18=..."); a file written by
    # another program in this layout may have no link summary, so then look after the route
    start = next((k for k, ln in enumerate(lines) if re.match(r"^ 1/\d", ln)), None)
    if start is None:
        route = next((k for k, ln in enumerate(lines) if ln.startswith(" #")), None)
        start = None if route is None else route + 2
    if start is not None:
        for j in range(start, min(n - 2, start + 40)):
            if _DASHES.match(lines[j]) and _DASHES.match(lines[j + 2]):
                log.title = lines[j + 1].strip()
                break
    return log


def _build_irc(log: GaussianLog, raw: list[dict], job: int, first: int, chk_energy: float | None, summary: list[tuple[float, float]]) -> None:
    """Put an IRC's points in path order (reverse end, TS, forward end) and make them the log's frames."""
    ts = log.frames[first] if first >= 0 else next((f for f in log.frames if f.job == job), None)
    points: list[IrcPoint] = []
    if ts:
        points.append(IrcPoint(ts.atoms, 0.0, ts.energy if ts.energy is not None else chk_energy))
    for r in raw:
        if r["point"] == 0 or not r["atoms"]:
            continue
        c = abs(r["coordinate"])
        points.append(IrcPoint(r["atoms"], -c if r["path"] == 2 else c, r["energy"]))
    points.sort(key=lambda p: p.coordinate)
    if len(points) < 2:
        return
    ts_e = next((p.energy for p in points if p.coordinate == 0), None)
    rows = sorted(summary, key=lambda r: r[1])
    if len(rows) == len(points) and all(abs(r[1] - p.coordinate) < 1e-3 for r, p in zip(rows, points)):
        for (e, _), p in zip(rows, points):
            if p.energy is not None:
                continue  # the SCF energy is more precise than the 5-decimal table
            if abs(e) > 1:
                p.energy = e
            elif ts_e is not None:
                p.energy = ts_e + e
    log.irc = points
    method = next((f.method for f in log.frames if f.job == job and f.method), None)
    log.frames = [f for f in log.frames if f.job < job] + [Frame(p.atoms, energy=p.energy, method=method, job=job) for p in points] + [f for f in log.frames if f.job > job]


def read_log(path: str | Path) -> GaussianLog:
    """Read a Gaussian .log/.out file."""
    p = Path(path)
    return parse_log(p.read_text(errors="replace"), p)
