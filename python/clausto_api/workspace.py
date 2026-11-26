"""A folder of Gaussian files."""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path

from .gaussian import GaussianLog, read_log
from .structures import Molecule, read_gjf, read_xyz


def _natural(p: Path):
    """Sort 'mol2' before 'mol10'."""
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", p.name)]


class Workspace:
    """All structures and outputs in a folder (optionally including subfolders)."""

    def __init__(self, folder: str | Path = ".", recursive: bool = False):
        self.folder = Path(folder).resolve()
        if not self.folder.is_dir():
            raise NotADirectoryError(f"{self.folder} is not a folder")
        self.recursive = recursive
        self._cache: dict[Path, GaussianLog] = {}

    def files(self, *patterns: str) -> list[Path]:
        globber = self.folder.rglob if self.recursive else self.folder.glob
        found = {p for pat in patterns for p in globber(pat) if p.is_file()}
        return sorted(found, key=_natural)

    def log_files(self) -> list[Path]:
        return self.files("*.log", "*.out", "*.LOG", "*.OUT")

    def input_files(self) -> list[Path]:
        return self.files("*.gjf", "*.com", "*.GJF", "*.COM")

    def logs(self) -> Iterator[GaussianLog]:
        """Every Gaussian output, parsed (cached), in natural name order. Unreadable files are skipped with a warning."""
        for p in self.log_files():
            if p not in self._cache:
                try:
                    self._cache[p] = read_log(p)
                except Exception as e:  # keep going over a folder with one bad file
                    print(f"warning: could not read {p.name}: {e}")
                    continue
            yield self._cache[p]

    def structures(self) -> Iterator[tuple[Path, Molecule]]:
        for p in self.input_files() + self.files("*.xyz"):
            yield p, (read_xyz(p) if p.suffix.lower() == ".xyz" else read_gjf(p))

    def __iter__(self):
        return self.logs()

    def __repr__(self) -> str:
        return f"Workspace({str(self.folder)!r}, {len(self.log_files())} outputs, {len(self.input_files())} inputs)"
