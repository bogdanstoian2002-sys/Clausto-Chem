import math
import shutil
from pathlib import Path

import pytest

from clausto_api import HARTREE_TO_EV, Report, Workspace, parse_log, read_gjf, read_log, read_xyz, relative
from clausto_api.runner import list_templates, main, run_script

FIXTURE = Path(__file__).resolve().parents[2] / "packages" / "io" / "fixtures" / "water-opt-freq.log"


@pytest.fixture
def log():
    return read_log(FIXTURE)


def test_log_matches_the_web_parser(log):
    # same expectations as packages/io/src/gaussian-log.test.ts
    assert log.routes[0] == "#p B3LYP/6-31G(d) opt freq"
    assert len(log.routes) == 2
    assert log.title == "water"
    assert (log.charge, log.multiplicity) == (0, 1)
    assert len(log.frames) == 4
    assert log.frames[0].atoms[0].position[2] == pytest.approx(0.124444)
    assert [f.energy for f in log.frames] == [-76.4071234567, -76.4088765432, -76.4089533888, -76.4089533889]
    assert log.frames[2].optimized
    c = log.frames[0].convergence["max_force"]
    assert (c.value, c.threshold, c.converged) == (0.019802, 0.00045, False)
    assert log.frames[2].convergence["rms_displacement"].converged
    assert [f.job for f in log.frames] == [1, 1, 1, 2]
    assert log.energy == pytest.approx(-76.4089533889, abs=1e-10)
    assert log.frequencies == [1713.1046, 3727.4027, 3849.1257]
    assert [m.symmetry for m in log.modes] == ["A1", "A1", "B2"]
    assert log.modes[0].ir_intensity == pytest.approx(75.3217)
    assert log.modes[2].displacements[1] == (0, -0.56, 0.43)
    assert (log.homo, log.lumo) == (-0.29169, 0.0647)
    assert log.gap_ev == pytest.approx((0.0647 + 0.29169) * HARTREE_TO_EV)
    assert len(log.alpha_virtual) == 3
    assert log.dipole[3] == 2.0975
    assert log.thermo.zpe_correction == 0.021233
    assert log.gibbs == -76.405357
    assert log.terminations == [True, True]
    assert log.normal_termination
    assert log.imaginary == []


def test_error_termination():
    bad = parse_log(" Charge =  1 Multiplicity = 2\n Convergence failure -- run terminated.\n Error termination via Lnk1e in /g16/l502.exe\n")
    assert bad.terminations == [False]
    assert "Convergence failure" in bad.errors[0]
    assert bad.charge == 1
    assert not bad.normal_termination
    with pytest.raises(ValueError, match="No geometry"):
        bad.molecule()


def test_geometry_helpers(log):
    mol = log.molecule()
    assert [a.element for a in mol.atoms] == ["O", "H", "H"]
    assert mol.formula == "H2O"
    assert mol.distance(1, 2) == pytest.approx(mol.distance(1, 3), abs=1e-4)
    assert 100 < mol.angle(2, 1, 3) < 110
    assert mol.mass == pytest.approx(18.015, abs=0.01)
    with pytest.raises(IndexError, match="Atom 4"):
        mol.atom(4)


def test_dihedral_and_readers(tmp_path):
    (tmp_path / "h2o2.xyz").write_text("4\nhydrogen peroxide\nH 0.9 0.9 0\nO 0 0.7 0\nO 0 -0.7 0\nH 0 -0.9 0.9\n")
    m = read_xyz(tmp_path / "h2o2.xyz")
    assert m.dihedral(1, 2, 3, 4) == pytest.approx(90, abs=1e-6)
    (tmp_path / "a.gjf").write_text("%chk=a\n#p opt\n\nmy title\n\n-1 2\nC 0 0 0\nCl -1 1.8 0 0\nBq 0 0 1\n\n")
    g = read_gjf(tmp_path / "a.gjf")
    assert (g.charge, g.multiplicity, g.title) == (-1, 2, "my title")
    assert [a.element for a in g.atoms] == ["C", "Cl", "Bq"]
    assert g.atoms[1].frozen and g.atoms[1].position == (1.8, 0, 0)


def test_relative_and_report(tmp_path):
    r = relative([-1.0, -1.001, None])
    assert r[1] == 0 and r[2] is None and r[0] == pytest.approx(0.001 * 627.5094740631)
    rep = Report("t")
    rep.add(file="b", e=2.0)
    rep.add(file="a", e=1.0, extra="x")
    rep.sort("e")
    assert rep.columns == ["file", "e", "extra"] and rep.column("file") == ["a", "b"]
    csv = rep.save(tmp_path / "r.csv")
    assert csv.read_text().splitlines()[0] == "file,e,extra"
    pytest.importorskip("openpyxl")
    import openpyxl

    x = rep.save(tmp_path / "r.xlsx")
    ws = openpyxl.load_workbook(x).active
    assert [c.value for c in ws[1]] == ["file", "e", "extra"]
    assert ws["B2"].value == 1.0


def test_workspace_and_templates(tmp_path):
    for name in ("mol10.log", "mol2.log", "mol1.log"):
        shutil.copy(FIXTURE, tmp_path / name)
    (tmp_path / "broken.log").write_text("not gaussian\n")
    ws = Workspace(tmp_path)
    assert [p.name for p in ws.log_files()] == ["broken.log", "mol1.log", "mol2.log", "mol10.log"]
    assert set(list_templates()) >= {"energies", "frequencies", "orbitals", "bond_lengths", "convergence"}
    report, saved = run_script("energies", tmp_path, tmp_path / "e.csv")
    assert saved.name == "e.csv"
    assert report.column("file") == ["broken", "mol1", "mol2", "mol10"]
    assert report.column("ΔE (kcal/mol)")[1:] == [0, 0, 0] and report.column("ΔE (kcal/mol)")[0] is None
    assert report.column("normal termination") == ["NO", "yes", "yes", "yes"]
    rep, _ = run_script("frequencies", tmp_path, tmp_path / "f.csv")
    assert rep.column("structure") == ["minimum"] * 3  # broken.log has no modes, so it is skipped
    rep, _ = run_script("bond_lengths", tmp_path, tmp_path / "g.csv")
    assert rep.columns[:3] == ["file", "formula", "O1-H2 (Å)"]
    assert rep.column("formula") == ["H2O"] * 3


def test_custom_script_and_cli(tmp_path, capsys):
    shutil.copy(FIXTURE, tmp_path / "w.log")
    script = tmp_path / "gap.py"
    script.write_text("def row(log):\n    return {'file': log.name, 'gap': round(log.gap_ev, 3)}\n")
    assert main(["run", str(script), str(tmp_path), "-o", str(tmp_path / "gap.xlsx"), "-q"]) == 0
    out = capsys.readouterr().out
    assert "1 rows ->" in out
    assert main(["run", "no_such_script", str(tmp_path)]) == 1
    bad = tmp_path / "bad.py"
    bad.write_text("def row(log):\n    raise RuntimeError('boom')\n")
    rep, _ = run_script(bad, tmp_path, tmp_path / "bad.csv")
    assert rep.rows == [{"file": "w", "error": "boom"}]
    assert main(["templates"]) == 0
    assert "energies" in capsys.readouterr().out


def test_reprinted_final_geometry_is_not_a_step():
    def block(kind, z):
        return (
            f"                         {kind} orientation:\n ---\n Center     Atomic      Atomic             Coordinates (Angstroms)\n"
            f" Number     Number       Type             X           Y           Z\n ---\n"
            f"      1          8           0        0.000000    0.000000    {z:.6f}\n"
            f"      2          1           0        0.000000    0.800000   -0.497778\n ---\n"
        )

    text = (
        block("Input", 0.2) + block("Standard", 0.1) + " SCF Done:  E(RB3LYP) =  -76.1     A.U. after    8 cycles\n"
        + block("Input", 0.15) + block("Standard", 0.12) + " SCF Done:  E(RB3LYP) =  -76.2     A.U. after    8 cycles\n"
        + " Optimization completed.\n" + block("Input", 0.16) + block("Standard", 0.12) + " Normal termination of Gaussian 16\n"
    )
    log = parse_log(text)
    assert [f.energy for f in log.frames] == [-76.1, -76.2]
    assert log.frames[-1].optimized
    assert len(parse_log(text.replace("0.160000", "0.120000")).frames) == 2


def test_post_hf_energies_and_orbital_table():
    # same expectations as packages/io/src/gaussian-log.test.ts
    geom = (
        "                         Standard orientation:\n ---\n Center     Atomic      Atomic             Coordinates (Angstroms)\n"
        " Number     Number       Type             X           Y           Z\n ---\n"
        "      1          8           0        0.000000    0.000000    0.110000\n ---\n"
    )
    text = (
        " ----------\n #P CCSD(T)/STO-3G\n ----------\n"
        + geom
        + " SCF Done:  E(RHF) =  -74.9643287914     A.U. after    7 cycles\n"
        " E2 =    -0.3795333610D-01 EUMP2 =    -0.75002282127453D+02\n"
        " E3=       -0.10518803D-01        EUMP3=      -0.75012800931D+02\n"
        " Wavefunction amplitudes converged. E(Corr)=     -75.017683639    \n"
        " CCSD(T)= -0.75018012345D+02\n"
        " Orbital energies and kinetic energies (alpha):\n"
        "                                 1                 2\n"
        "   1         (A1)--O         -20.243755         28.659911\n"
        "   5         (B1)--O          -0.388215          2.528731\n"
        "   6         (A1)--V           0.570748          2.700187\n"
        " Total kinetic energy from orbitals= 7.451686029031D+01\n"
    )
    log = parse_log(text)
    assert log.frames[0].method == "RHF"
    assert log.energy == -74.9643287914
    assert (log.method, log.best_energy) == ("CCSD(T)", -75.018012345)
    assert (log.homo, log.lumo) == (-0.388215, 0.570748)
    plain = parse_log(geom + " SCF Done:  E(RB3LYP) =  -76.4     A.U. after    8 cycles\n")
    assert (plain.method, plain.best_energy) == ("RB3LYP", -76.4)
    assert parse_log("").best_energy is None


def _fake_irc() -> str:
    """A small hand-made IRC output in the Gaussian 16 layout (same as the web parser's test)."""
    dash = " " + "-" * 69

    def orient(x):
        return ["                          Input orientation:", dash, " Center     Atomic      Atomic             Coordinates (Angstroms)", " Number     Number       Type             X           Y           Z", dash,
                "      1          1           0        0.000000    0.000000    0.000000", f"      2          1           0        {x:.6f}    0.000000    0.000000", dash]

    def scf(e):
        return [f" SCF Done:  E(RHF) =  {e:.9f}     A.U. after    5 cycles"]

    def point(nr, path, x, rc):
        return [f" Point Number:   {nr}          Path Number:   {path}", "                    CURRENT STRUCTURE", "                Cartesian Coordinates (Ang):", dash,
                " Center     Atomic                     Coordinates (Angstroms)", " Number     Number                        X           Y           Z", dash,
                "      1          1                    0.000000    0.000000    0.000000", f"      2          1                    {x:.6f}    0.000000    0.000000", dash,
                "   CHANGE IN THE REACTION COORDINATE =    0.10000", f"   NET REACTION COORDINATE UP TO THIS POINT =    {rc:.5f}"]

    summary = ["    Summary of reaction path following", dash, "                        Energy    RxCoord",
               "   1                   -0.05000  -0.20000", "   2                   -0.02000  -0.10000", "   3                    0.00000   0.00000",
               "   4                   -0.01000   0.10000", "   5                   -0.03000   0.20000", dash, " Normal termination of Gaussian 16"]
    lines = [" ----------------------------", " #p IRC=(calcfc,maxpoints=2) hf/sto-3g", " ----------------------------", " Charge =  0 Multiplicity = 1"]
    lines += orient(1.0) + scf(-1.0) + [" Point Number:   0          Path Number:   1"]
    lines += orient(0.9) + scf(-1.01) + point(1, 1, 0.9, 0.1) + orient(0.8) + scf(-1.03) + point(2, 1, 0.8, 0.2)
    lines += orient(1.1) + scf(-1.02) + point(1, 2, 1.1, 0.1) + orient(1.2) + point(2, 2, 1.2, 0.2) + summary
    return "\n".join(lines)


def test_irc_path():
    log = parse_log(_fake_irc())
    assert [p.coordinate for p in log.irc] == [-0.2, -0.1, 0.0, 0.1, 0.2]
    assert [f.atoms[1].position[0] for f in log.frames] == [1.2, 1.1, 1.0, 0.9, 0.8]
    assert [round(p.energy, 6) for p in log.irc] == [-1.05, -1.02, -1.0, -1.01, -1.03]
    assert log.frames[2].method == "RHF"


def test_hpmodes_precision():
    text = "\n".join([
        "                      1", "                     SGG", "       Frequencies ---  4401.2345", "    Reduced masses ---     1.0078", " Coord Atom Element:",
        "   1     1     1          0.00000", "   2     1     1          0.00000", "   3     1     1          0.70711",
        "   1     2     1          0.00000", "   2     2     1          0.00000", "   3     2     1         -0.70711",
        "                      1", "                     SGG", " Frequencies --   4401.2345", " Red. masses --      1.0078",
        "  Atom  AN      X      Y      Z", "     1   1     0.00   0.00   0.71", "     2   1     0.00   0.00  -0.71", "",
    ])
    log = parse_log(text)
    assert len(log.modes) == 1
    assert log.modes[0].displacements == [(0.0, 0.0, 0.70711), (0.0, 0.0, -0.70711)]


def test_log_from_another_program_in_the_gaussian_layout():
    # same expectations as the matching test in packages/io/src/gaussian-log.test.ts
    text = "\n".join([" -----", " #p SP B3LYP/6-31G(d) pop=npa", " -----", " -------", " A title", " -------",
                      " Charge =  0 Multiplicity = 1", " Normal termination of PySCF (Clausto sample, not a Gaussian run)."])
    t = parse_log(text)
    assert t.title == "A title"
    assert t.terminations == [True]


SAMPLES = Path(__file__).resolve().parents[2] / "apps" / "web" / "src" / "sample-files"


@pytest.mark.parametrize(
    ("name", "opts", "want"),
    [
        # GoodVibes 4.4.0 on the same files (the web app's apps/web/src/thermo.test.ts checks the same numbers)
        ("n-methylaniline-opt-freq.log", {}, {"enthalpy": -326.514489, "ts": 0.039668, "qh_ts": 0.039535, "gibbs": -326.554157, "qh_gibbs": -326.554024}),
        ("proline-aminoxylation-ts.log", {}, {"zpe": 0.304487, "enthalpy": -879.082686, "gibbs": -879.145547, "qh_gibbs": -879.14335}),
        ("n-methylaniline-opt-freq.log", {"temperature": 350}, {"enthalpy": -326.511754, "gibbs": -326.561275, "qh_gibbs": -326.561065}),
        ("proline-aminoxylation-ts.log", {"temperature": 350, "qh_enthalpy": True, "concentration": 1.0, "scale": 0.98},
         {"zpe": 0.298397, "enthalpy": -879.082278, "qh_enthalpy": -879.085081, "gibbs": -879.159735, "qh_gibbs": -879.159482}),
    ],
)
def test_thermochemistry_matches_goodvibes(name, opts, want):
    r = read_log(SAMPLES / name).thermochemistry(**opts)
    for k, v in want.items():
        assert getattr(r, k) == pytest.approx(v, abs=1.5e-6), k


def test_qh_gibbs_and_boltzmann(log):
    from clausto_api import boltzmann

    assert read_log(SAMPLES / "nitrosobenzene.log").qh_gibbs == pytest.approx(-361.467818, abs=1.5e-6)
    assert parse_log(" #p B3LYP/6-31G(d) opt").thermochemistry() is None
    a, b = boltzmann([-1.0, -1.0 + 1 / 627.509541])
    assert a == pytest.approx(0.844, abs=1e-3) and a + b == pytest.approx(1)
    assert boltzmann([None, -2.0]) == [None, 1.0]


def test_rmsd_and_duplicates_in_the_energies_report(tmp_path):
    from clausto_api import rmsd

    mol = read_log(SAMPLES / "proline-enamine.log").molecule()
    turned = [(-y + 3, x - 1, z + 2) for (x, y, z) in (a.position for a in mol.atoms)]  # 90 degrees about z, moved
    assert rmsd([a.position for a in mol.atoms], turned) < 1e-6
    mirror = [(-x, y, z) for (x, y, z) in (a.position for a in mol.atoms)]
    assert rmsd([a.position for a in mol.atoms], mirror) > 0.1
    # the same output twice: the copy is a duplicate and the population stays with the first
    for name in ("proline-enamine.log", "nitrosobenzene.log"):
        shutil.copy(SAMPLES / name, tmp_path / name)
    shutil.copy(SAMPLES / "proline-enamine.log", tmp_path / "proline-enamine-again.log")
    report, _ = run_script("energies", tmp_path, out=tmp_path / "e.csv")
    by = {r["file"]: r for r in report.rows}
    pair = {by["proline-enamine"]["duplicate of"], by["proline-enamine-again"]["duplicate of"]}
    assert pair in ({None, "proline-enamine"}, {None, "proline-enamine-again"})  # same energy: either one is kept
    assert by["nitrosobenzene"]["duplicate of"] is None
    assert by["proline-enamine"]["ΔG qh (kcal/mol)"] is not None
