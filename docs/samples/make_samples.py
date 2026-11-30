"""
Make two of Clausto's result samples with PySCF: p-nitroaniline charges (natural population analysis) and its
UV-Vis spectrum, written in the layout of a Gaussian output so Clausto opens them like any .log. They say at the
top, and at the end, that PySCF computed them: they are not Gaussian outputs.

    pip install pyscf pyberny
    python make_samples.py OUT_DIR

The UV-Vis sample also gets its .fchk (the orbitals behind each excited state). The other orbital samples (.fchk)
come from make_fchk.py next to this file.
"""

import sys
import time

import numpy as np
from pyscf import dft, gto, lib
from pyscf import __version__ as PYSCF_VERSION
from pyscf.geomopt.berny_solver import optimize
from pyscf.lo import orth

from make_fchk import write_fchk

BOHR = 0.52917721092  # Å
DEBYE = 2.541746473  # D per e·bohr
HARTREE_EV = 27.211386245988
HARTREE_NM = 45.56335252767  # nm·hartree
SYMBOL = {1: 'H', 6: 'C', 7: 'N', 8: 'O'}
DASH = ' ' + '-' * 69


def header(route, title, what):
    return [
        ' ' + '*' * 69,
        f' Clausto sample: {what}',
        f' Computed with PySCF {PYSCF_VERSION} on {time.strftime("%Y-%m-%d")} by docs/samples/make_samples.py',
        ' and written in the layout of a Gaussian output so Clausto can open it.',
        ' It is not a Gaussian output: Gaussian would give slightly different numbers.',
        ' ' + '*' * 69,
        DASH,
        f' {route}',
        DASH,
        ' ' + '-' * len(title),
        f' {title}',
        ' ' + '-' * len(title),
    ]


def link1(route):
    return [' Link1:  Proceeding to internal job step number  2.', DASH, f' {route}', DASH]


def orientation(mol):
    out = [
        '                         Standard orientation:',
        ' ' + '-' * 69,
        ' Center     Atomic      Atomic             Coordinates (Angstroms)',
        ' Number     Number       Type             X           Y           Z',
        ' ' + '-' * 69,
    ]
    for i, (z, xyz) in enumerate(zip(mol.atom_charges(), mol.atom_coords() * BOHR)):
        out.append(f' {i + 1:6d} {z:10d} {0:11d}    {xyz[0]:12.6f}{xyz[1]:12.6f}{xyz[2]:12.6f}')
    out.append(' ' + '-' * 69)
    return out


def basis_line(mol):
    return [f' {mol.nao_nr():5d} basis functions, {mol.npgto_nr():5d} primitive gaussians, {mol.nao_nr(cart=True):5d} cartesian basis functions']


def scf_done(mf, method):
    return [f' SCF Done:  E({method}) = {mf.e_tot:18.12f}     A.U. after {mf.cycles if hasattr(mf, "cycles") else 0:4d} cycles']


def eigenvalues(mf):
    occ = mf.mo_energy[mf.mo_occ > 0]
    vir = mf.mo_energy[mf.mo_occ == 0]
    out = []
    for kind, vals in (('occ.', occ), ('virt.', vir)):
        for k in range(0, len(vals), 5):
            out.append(f' Alpha {kind:>5s} eigenvalues -- ' + ''.join(f'{v:10.5f}' for v in vals[k : k + 5]))
    return out


def mulliken(mol, mf):
    _, q = mf.mulliken_pop(verbose=0)
    out = [' Mulliken charges:', '               1']
    for i, c in enumerate(q):
        out.append(f' {i + 1:5d}  {mol.atom_symbol(i):2s} {c:11.6f}')
    out.append(f' Sum of Mulliken charges = {q.sum():11.5f}')
    return out


def dipole(mf):
    d = mf.dip_moment(unit='Debye', verbose=0)
    return [' Dipole moment (field-independent basis, Debye):', f'    X={d[0]:20.4f}    Y={d[1]:20.4f}    Z={d[2]:20.4f}  Tot={np.linalg.norm(d):20.4f}']


def natural_population(mol, mf):
    """Natural population analysis: populations of the natural atomic orbitals (PySCF's lo.nao), per atom."""
    c = orth.orth_ao(mf, 'nao')
    mo = c.T @ mf.get_ovlp() @ mf.mo_coeff
    dm = mf.make_rdm1(mo, mf.mo_occ)
    pop = np.zeros(mol.natm)
    for (atom, *_), p in zip(mol.ao_labels(fmt=False), np.diag(dm)):
        pop[atom] += p
    charge = mol.atom_charges() - pop
    out = [
        ' Summary of Natural Population Analysis:',
        '  (natural atomic orbitals from PySCF lo.nao)',
        '',
        '    Atom  No    Charge         Total',
        ' ' + '-' * 40,
    ]
    for i in range(mol.natm):
        out.append(f' {mol.atom_symbol(i):>6s} {i + 1:4d} {charge[i]:10.5f} {pop[i]:13.5f}')
    out.append(' ' + '=' * 40)
    out.append(f'   * Total * {charge.sum():10.5f} {pop.sum():13.5f}')
    return out


def run_scf(mol, xc, dm0=None, density_fit=False):
    mf = dft.RKS(mol)
    if density_fit:  # much faster for the range-separated TD-DFT run; changes energies by well under 0.01 eV
        mf = mf.density_fit()
    mf.xc = xc
    mf.conv_tol = 1e-10
    mf.grids.level = 4
    mf.verbose = 0
    mf.kernel(dm0)
    assert mf.converged
    return mf


def optimization(mol, xc, method):
    """Optimize with Berny (Gaussian's convergence criteria); every step as Gaussian prints it."""
    steps = []

    def callback(env):
        g = env['gradients']
        steps.append({'coords': env['mol'].atom_coords().copy(), 'energy': env['energy'], 'grad': np.array(g)})

    mf = dft.RKS(mol)
    mf.xc = xc
    mf.conv_tol = 1e-10
    mf.grids.level = 4
    mf.verbose = 0
    final = optimize(mf, callback=callback, maxsteps=60)
    out = []
    for k, s in enumerate(steps):
        m = mol.copy()
        m.set_geom_(s['coords'], unit='Bohr')
        out += orientation(m)
        if k == 0:
            out += basis_line(m)
        out.append(f' SCF Done:  E({method}) = {s["energy"]:18.12f}     A.U.')
        f = np.abs(s['grad']).ravel()
        nxt = steps[k + 1]['coords'] if k + 1 < len(steps) else s['coords']
        d = np.abs(nxt - s['coords']).ravel()
        crit = [('Maximum Force', f.max(), 0.00045), ('RMS     Force', np.sqrt((f**2).mean()), 0.0003), ('Maximum Displacement', d.max(), 0.0018), ('RMS     Displacement', np.sqrt((d**2).mean()), 0.0012)]
        out.append('         Item               Value     Threshold  Converged?')
        for name, v, t in crit:
            out.append(f' {name:20s} {v:12.6f} {t:12.6f}     {"YES" if v < t else "NO"}')
    out += [' Optimization completed.', '    -- Stationary point found.']
    return final, out


def excited_states(mol, mf, nstates):
    td = mf.TDDFT()
    td.nstates = nstates
    td.verbose = 0
    td.kernel()
    f = td.oscillator_strength(gauge='length')
    nocc = int((mf.mo_occ > 0).sum())
    out = [' Excitation energies and oscillator strengths:', '']
    for k, (e, (x, y)) in enumerate(zip(td.e, td.xy)):
        out.append(f' Excited State {k + 1:3d}:      Singlet-A    {e * HARTREE_EV:9.4f} eV {HARTREE_NM / e:8.2f} nm  f={f[k]:.4f}  <S**2>=0.000')
        for i, a in zip(*np.where(np.abs(x) > 0.1)):
            out.append(f' {i + 1:9d} -> {nocc + a + 1:<6d} {x[i, a]:12.5f}')
        for i, a in zip(*np.where(np.abs(y) > 0.1)):
            out.append(f' {i + 1:9d} <- {nocc + a + 1:<6d} {y[i, a]:12.5f}')
        out.append('')
    return td, f, out


def footer():
    return [' Normal termination of PySCF (Clausto sample, not a Gaussian run).']


NITROANILINE = """
C   0.0000  1.2100  0.0000
C   1.2000  0.5000  0.0000
C   1.2000 -0.9000  0.0000
C   0.0000 -1.6000  0.0000
C  -1.2000 -0.9000  0.0000
C  -1.2000  0.5000  0.0000
N   0.0000  2.6000  0.0000
H   0.8600  3.1000  0.0000
H  -0.8600  3.1000  0.0000
N   0.0000 -3.0500  0.0000
O   1.1000 -3.6000  0.0000
O  -1.1000 -3.6000  0.0000
H   2.1400  1.0500  0.0000
H   2.1300 -1.4500  0.0000
H  -2.1300 -1.4500  0.0000
H  -2.1400  1.0500  0.0000
"""


def write(path, lines):
    with open(path, 'w') as fh:
        fh.write('\n'.join(lines) + '\n')
    print('wrote', path)


def main(out):
    lib.num_threads(4)
    nitroaniline(out)


def nitroaniline(out):
    # p-nitroaniline: geometry at B3LYP/6-31G(d), then charges, then UV-Vis
    mol = gto.M(atom=NITROANILINE, basis='6-31g*', cart=False, verbose=0)
    geom, _ = optimization(mol, 'b3lyp', 'RB3LYP')
    mf = run_scf(geom, 'b3lyp')
    route = '#p SP B3LYP/6-31G(d) pop=npa'
    lines = header(route, 'p-Nitroaniline: atomic charges', 'p-nitroaniline, B3LYP/6-31G(d) charges (natural population analysis, Mulliken)')
    lines += [' Charge =  0 Multiplicity = 1'] + orientation(geom) + basis_line(geom) + scf_done(mf, 'RB3LYP')
    lines += eigenvalues(mf) + mulliken(geom, mf) + natural_population(geom, mf) + dipole(mf) + footer()
    write(f'{out}/p-nitroaniline-charges.log', lines)
    uv_vis(out, geom)


def uv_vis(out, geom):
    uv = gto.M(atom=[(geom.atom_symbol(i), tuple(geom.atom_coord(i) * BOHR)) for i in range(geom.natm)], unit='Angstrom', basis='6-31+g**', cart=False, verbose=0)
    mf2 = run_scf(uv, 'camb3lyp', density_fit=True)
    route = '#p TD=(NStates=10) CAM-B3LYP/6-31+G(d,p)'
    lines = header(route, 'p-Nitroaniline: UV-Vis', 'p-nitroaniline, TD-DFT CAM-B3LYP/6-31+G(d,p) with density fitting, 10 excited states, gas phase')
    lines += [' Charge =  0 Multiplicity = 1'] + orientation(uv) + basis_line(uv) + scf_done(mf2, 'RCAM-B3LYP') + eigenvalues(mf2)
    td, f, tl = excited_states(uv, mf2, 10)
    lines += tl + footer()
    write(f'{out}/p-nitroaniline-uv-vis.log', lines)
    # its orbitals, so clicking an excited state can draw the orbitals the electron leaves and goes to
    write_fchk(f'{out}/p-nitroaniline-uv-vis.fchk', uv, mf2, 'p-Nitroaniline, CAM-B3LYP/6-31+G(d,p) (density fitting), computed with PySCF (Clausto sample)', 'RCAM-B3LYP', '6-31+G(d,p)')
    print('UV', np.round(HARTREE_NM / td.e, 1), np.round(f, 3))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '.')
