"""Run a script over a folder.

A script is a .py file that defines either:

* ``row(log) -> dict | None``: called for every Gaussian output in the folder; each dict becomes one row
  (return None to skip a file). An optional ``finish(report)`` runs at the end, e.g. to add relative energies.
* ``run(workspace) -> Report``: full control.

Optional module-level settings: ``TITLE`` (sheet name) and ``RECURSIVE`` (include subfolders).
"""

from __future__ import annotations

import importlib.util
import sys
import time
from pathlib import Path
from types import ModuleType

from .report import Report
from .workspace import Workspace

TEMPLATES = Path(__file__).parent / "templates"


def list_templates() -> dict[str, str]:
    """Built-in scripts: name -> first line of their docstring."""
    out = {}
    for p in sorted(TEMPLATES.glob("*.py")):
        if p.name.startswith("_"):
            continue
        mod = _load(p)
        out[p.stem] = (mod.__doc__ or "").strip().splitlines()[0] if mod.__doc__ else ""
    return out


def resolve_script(name: str | Path) -> Path:
    p = Path(name)
    if p.is_file():
        return p
    t = TEMPLATES / f"{p.stem}.py"
    if t.is_file():
        return t
    raise FileNotFoundError(f"No script {name!s} (and no built-in template called {p.stem!r}; see `python -m clausto_api templates`)")


def _load(path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(f"clausto_script_{path.stem}", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load {path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def run_script(script: str | Path, folder: str | Path = ".", out: str | Path | None = None, recursive: bool | None = None) -> tuple[Report, Path | None]:
    """Run a script over a folder and save its report. Returns the report and where it was saved (None if empty)."""
    path = resolve_script(script)
    mod = _load(path)
    rec = bool(getattr(mod, "RECURSIVE", False)) if recursive is None else recursive
    ws = Workspace(folder, recursive=rec)
    if hasattr(mod, "run"):
        report = mod.run(ws)
        if not isinstance(report, Report):
            raise TypeError(f"{path.name}: run(workspace) must return a Report")
    elif hasattr(mod, "row"):
        report = Report(getattr(mod, "TITLE", path.stem))
        for log in ws.logs():
            try:
                r = mod.row(log)
            except Exception as e:  # one odd file shouldn't stop a folder of hundreds
                print(f"warning: {path.name} failed on {log.name}: {e}", file=sys.stderr)
                r = {"file": log.name, "error": str(e)}
            if r is not None:
                report.add(r)
        if hasattr(mod, "finish"):
            mod.finish(report)
    else:
        raise AttributeError(f"{path.name} needs a row(log) or run(workspace) function")
    if not report.rows:
        return report, None
    target = Path(out) if out else ws.folder / f"{path.stem}-report.xlsx"
    return report, report.save(target)


def main(argv: list[str] | None = None) -> int:
    import argparse

    ap = argparse.ArgumentParser(prog="python -m clausto_api", description="Batch scripts over a folder of Gaussian files.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="run a script (a .py file or a built-in template name) over a folder")
    r.add_argument("script")
    r.add_argument("folder", nargs="?", default=".")
    r.add_argument("-o", "--out", help="report file (.xlsx or .csv); default: <script>-report.xlsx in the folder")
    r.add_argument("-r", "--recursive", action="store_true", default=None, help="include subfolders")
    r.add_argument("-q", "--quiet", action="store_true", help="don't print the table")
    sub.add_parser("templates", help="list the built-in scripts")
    a = ap.parse_args(argv)
    if a.cmd == "templates":
        for name, doc in list_templates().items():
            print(f"{name:<20} {doc}")
        return 0
    t0 = time.perf_counter()
    try:
        report, saved = run_script(a.script, a.folder, a.out, a.recursive)
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    if not a.quiet and report.rows:
        print(report)
    if saved:
        print(f"\n{len(report.rows)} rows -> {saved}  ({time.perf_counter() - t0:.1f} s)")
    else:
        print("No rows: no matching files in the folder.")
    return 0
