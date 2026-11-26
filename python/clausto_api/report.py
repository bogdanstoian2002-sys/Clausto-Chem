"""Tables that save as .xlsx (needs openpyxl) or .csv."""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

from .gaussian import HARTREE_TO_EV, HARTREE_TO_KCAL, HARTREE_TO_KJ

UNITS = {"hartree": 1.0, "kcal/mol": HARTREE_TO_KCAL, "kj/mol": HARTREE_TO_KJ, "ev": HARTREE_TO_EV}


def convert(hartree: float | None, unit: str = "kcal/mol") -> float | None:
    """Convert an energy (difference) in Hartree to kcal/mol, kJ/mol, eV or Hartree."""
    if hartree is None:
        return None
    try:
        return hartree * UNITS[unit.lower()]
    except KeyError:
        raise ValueError(f"Unknown unit {unit!r}; use one of {', '.join(UNITS)}") from None


def relative(values: list[float | None], unit: str = "kcal/mol", reference: float | None = None) -> list[float | None]:
    """Energies relative to `reference` (default: the lowest value), converted to `unit`. None stays None."""
    present = [v for v in values if v is not None]
    if not present:
        return [None for _ in values]
    ref = min(present) if reference is None else reference
    return [None if v is None else (v - ref) * UNITS[unit.lower()] for v in values]


class Report:
    """Rows of named columns. Columns appear in the order they are first used."""

    def __init__(self, title: str = "Clausto report"):
        self.title = title
        self.rows: list[dict[str, Any]] = []
        self.columns: list[str] = []

    def add(self, row: dict[str, Any] | None = None, **cols: Any) -> dict[str, Any]:
        data = {**(row or {}), **cols}
        for k in data:
            if k not in self.columns:
                self.columns.append(k)
        self.rows.append(data)
        return data

    def column(self, name: str) -> list[Any]:
        return [r.get(name) for r in self.rows]

    def set_column(self, name: str, values: list[Any]) -> None:
        """Set (or add) a column, e.g. relative energies computed after all rows are in."""
        if len(values) != len(self.rows):
            raise ValueError(f"Column {name!r} has {len(values)} values but the report has {len(self.rows)} rows")
        if name not in self.columns:
            self.columns.append(name)
        for r, v in zip(self.rows, values):
            r[name] = v

    def sort(self, by: str, reverse: bool = False) -> None:
        self.rows.sort(key=lambda r: (r.get(by) is None, r.get(by)), reverse=reverse)

    def save(self, path: str | Path) -> Path:
        """Save as .xlsx (when openpyxl is installed) or .csv, chosen by the extension."""
        p = Path(path)
        if p.suffix.lower() == ".xlsx":
            try:
                import openpyxl
                from openpyxl.styles import Font
                from openpyxl.utils import get_column_letter
            except ImportError:
                p = p.with_suffix(".csv")
            else:
                wb = openpyxl.Workbook()
                ws = wb.active
                ws.title = self.title[:31] or "Report"
                ws.append(self.columns)
                for cell in ws[1]:
                    cell.font = Font(bold=True)
                for r in self.rows:
                    ws.append([r.get(c) for c in self.columns])
                ws.freeze_panes = "A2"
                for j, c in enumerate(self.columns, start=1):
                    width = max([len(str(c))] + [len(_fmt(r.get(c))) for r in self.rows]) + 2
                    ws.column_dimensions[get_column_letter(j)].width = min(width, 60)
                wb.save(p)
                return p
        with p.open("w", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(self.columns)
            for r in self.rows:
                w.writerow(["" if r.get(c) is None else r.get(c) for c in self.columns])
        return p

    def __str__(self) -> str:
        widths = [max([len(c)] + [len(_fmt(r.get(c))) for r in self.rows]) for c in self.columns]
        out = ["  ".join(c.ljust(w) for c, w in zip(self.columns, widths))]
        out += ["  ".join(_fmt(r.get(c)).ljust(w) for c, w in zip(self.columns, widths)) for r in self.rows]
        return "\n".join(out)


def _fmt(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.6f}" if abs(v) < 1e5 else f"{v:.4e}"
    return str(v)
