"""Molecules, simple readers (.xyz, .gjf/.com) and geometry helpers.

Atom numbers in this API are 1-based, like GaussView and Gaussian input files.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from pathlib import Path

from .elements import MASSES, normalize

Vec3 = tuple[float, float, float]


@dataclass
class Atom:
    element: str
    position: Vec3
    frozen: bool = False


@dataclass
class Molecule:
    atoms: list[Atom] = field(default_factory=list)
    charge: int = 0
    multiplicity: int = 1
    title: str = ""

    def __len__(self) -> int:
        return len(self.atoms)

    def atom(self, n: int) -> Atom:
        """Atom by 1-based number."""
        if not 1 <= n <= len(self.atoms):
            raise IndexError(f"Atom {n} does not exist (the molecule has {len(self.atoms)} atoms)")
        return self.atoms[n - 1]

    def distance(self, a: int, b: int) -> float:
        """Distance in Å between atoms a and b (1-based)."""
        return _dist(self.atom(a).position, self.atom(b).position)

    def angle(self, a: int, b: int, c: int) -> float:
        """Angle a-b-c in degrees (1-based)."""
        u = _sub(self.atom(a).position, self.atom(b).position)
        v = _sub(self.atom(c).position, self.atom(b).position)
        cos = _dot(u, v) / (_norm(u) * _norm(v))
        return math.degrees(math.acos(max(-1.0, min(1.0, cos))))

    def dihedral(self, a: int, b: int, c: int, d: int) -> float:
        """Dihedral a-b-c-d in degrees, -180..180 (1-based)."""
        p0, p1, p2, p3 = (self.atom(i).position for i in (a, b, c, d))
        b0, b1, b2 = _sub(p0, p1), _sub(p2, p1), _sub(p3, p2)
        n1 = _norm(b1)
        b1n = tuple(x / n1 for x in b1)
        v = _sub(b0, tuple(_dot(b0, b1n) * x for x in b1n))
        w = _sub(b2, tuple(_dot(b2, b1n) * x for x in b1n))
        x = _dot(v, w)
        y = _dot(_cross(b1n, v), w)
        return math.degrees(math.atan2(y, x))

    @property
    def formula(self) -> str:
        """Hill formula, e.g. C9H8O4 (dummy atoms left out)."""
        counts: dict[str, int] = {}
        for a in self.atoms:
            if a.element in ("X", "Bq"):
                continue
            counts[a.element] = counts.get(a.element, 0) + 1
        order = (["C", "H"] if "C" in counts else []) + sorted(k for k in counts if not ("C" in counts and k in ("C", "H")))
        return "".join(f"{k}{counts[k] if counts[k] > 1 else ''}" for k in order)

    @property
    def mass(self) -> float:
        """Molar mass in g/mol from average atomic masses."""
        return sum(MASSES.get(a.element, 0.0) for a in self.atoms)

    def to_xyz(self) -> str:
        lines = [str(len(self.atoms)), self.title]
        lines += [f"{a.element:<2} {a.position[0]:14.8f} {a.position[1]:14.8f} {a.position[2]:14.8f}" for a in self.atoms]
        return "\n".join(lines) + "\n"


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _norm(a):
    return math.sqrt(_dot(a, a))


def _dist(a, b):
    return _norm(_sub(a, b))


def read_xyz(path: str | Path) -> Molecule:
    """Read the first structure of an .xyz file."""
    lines = Path(path).read_text().splitlines()
    n = int(lines[0].split()[0])
    mol = Molecule(title=lines[1].strip() if len(lines) > 1 else "")
    for line in lines[2 : 2 + n]:
        p = line.split()
        mol.atoms.append(Atom(normalize(p[0]), (float(p[1]), float(p[2]), float(p[3]))))
    return mol


_NUM = re.compile(r"^[-+]?(\d+\.?\d*|\.\d+)([eEdD][-+]?\d+)?$")


def read_gjf(path: str | Path) -> Molecule:
    """Read a Gaussian input (.gjf/.com) with Cartesian coordinates (freeze flag -1 is kept)."""
    text = Path(path).read_text().replace("\r\n", "\n")
    lines = text.split("\n")
    i = 0
    while i < len(lines) and (lines[i].startswith("%") or not lines[i].strip()):
        i += 1
    while i < len(lines) and lines[i].strip():  # route (may wrap)
        i += 1
    i += 1
    title = []
    while i < len(lines) and lines[i].strip():
        title.append(lines[i].strip())
        i += 1
    i += 1
    cm = lines[i].split()
    mol = Molecule(charge=int(cm[0]), multiplicity=int(cm[1]), title=" ".join(title))
    i += 1
    while i < len(lines) and lines[i].strip():
        p = lines[i].replace(",", " ").split()
        sym = normalize(p[0].split("(")[0].split("-")[0])
        nums = [x for x in p[1:] if _NUM.match(x)]
        frozen = len(nums) == 4 and nums[0] == "-1"
        if len(nums) >= 3:
            x, y, z = (float(v.replace("D", "E").replace("d", "e")) for v in nums[-3:])
            mol.atoms.append(Atom(sym, (x, y, z), frozen))
        i += 1
    return mol
