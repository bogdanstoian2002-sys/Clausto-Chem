"""
Compute B3LYP/6-31G(d) orbitals with PySCF and write formatted checkpoints (.fchk) in the layout formchk writes,
for Clausto's orbital samples. Also writes NAME.ref.json with orbital values at random points, to check a reader.

    pip install pyscf
    python make_fchk.py OUT_DIR
"""
import json, sys
import numpy as np
from pyscf import gto, dft

ANG = 1 / 0.529177210903

MOLS = {
    'formaldehyde': ('Formaldehyde', """
O  0.000000  0.000000  1.205000
C  0.000000  0.000000  0.000000
H  0.000000  0.943000 -0.587000
H  0.000000 -0.943000 -0.587000"""),
    'ethylene': ('Ethylene', """
C  0.000000  0.000000  0.666500
C  0.000000  0.000000 -0.666500
H  0.000000  0.923000  1.239000
H  0.000000 -0.923000  1.239000
H  0.000000  0.923000 -1.239000
H  0.000000 -0.923000 -1.239000"""),
    'benzene': ('Benzene', "\n".join(
        [f"C {1.397*np.cos(k*np.pi/3):.6f} {1.397*np.sin(k*np.pi/3):.6f} 0.0" for k in range(6)] +
        [f"H {2.481*np.cos(k*np.pi/3):.6f} {2.481*np.sin(k*np.pi/3):.6f} 0.0" for k in range(6)])),
    'butadiene': ('s-trans-1,3-Butadiene', """
C   0.6114   0.4126  0.0
C  -0.6114  -0.4126  0.0
C   1.8521  -0.0994  0.0
C  -1.8521   0.0994  0.0
H   0.4605   1.4914  0.0
H  -0.4605  -1.4914  0.0
H   2.7238   0.5434  0.0
H  -2.7238  -0.5434  0.0
H   2.0408  -1.1694  0.0
H  -2.0408   1.1694  0.0"""),
}

# Gaussian's order of the pure functions (m = 0, +1, -1, +2, -2, ...) as positions in PySCF's order (m = -l..l)
def gauss_from_pyscf(l):
    if l == 1:
        return [0, 1, 2]  # px, py, pz in both
    order = [0]
    for m in range(1, l + 1):
        order += [m, -m]
    return [m + l for m in order]

def fmt_int_array(name, vals):
    out = [f"{name:<40}   I   N={len(vals):12d}"]
    for i in range(0, len(vals), 6):
        out.append("".join(f"{int(v):12d}" for v in vals[i:i + 6]))
    return out

def fmt_real_array(name, vals):
    out = [f"{name:<40}   R   N={len(vals):12d}"]
    for i in range(0, len(vals), 5):
        out.append("".join(f"{float(v):16.8E}" for v in vals[i:i + 5]))
    return out

def write_fchk(path, mol, mf, title, method='RB3LYP', basis='6-31G(d)'):
    """Write a closed-shell PySCF calculation as a formatted checkpoint (shells, AOs and orbitals in Gaussian's order)."""
    # shells in Gaussian terms, and the AO permutation PySCF -> Gaussian
    types, nprim, shell_atom, exps, coefs, shell_xyz, perm = [], [], [], [], [], [], []
    for ib in range(mol.nbas):
        l = mol.bas_angular(ib)
        ia = mol.bas_atom(ib)
        e_ = mol.bas_exp(ib)
        c_ = mol.bas_ctr_coeff(ib)  # (nprim, nctr), for normalized primitives
        start = mol.ao_loc_nr()[ib]
        nf = 2 * l + 1 if l > 1 else (3 if l == 1 else 1)
        for k in range(c_.shape[1]):
            types.append(-l if l >= 2 else l)
            nprim.append(len(e_))
            shell_atom.append(ia + 1)
            exps += list(e_)
            coefs += list(c_[:, k])
            shell_xyz += list(mol.atom_coord(ia))
            base = start + k * nf
            perm += [base + j for j in gauss_from_pyscf(l)]
    nao = mol.nao_nr()
    assert sorted(perm) == list(range(nao))
    C = mf.mo_coeff[perm, :]  # AOs in Gaussian order
    nocc = mol.nelectron // 2
    Z = [int(mol.atom_charge(i)) for i in range(mol.natm)]
    xyz = mol.atom_coords().ravel()
    e = mf.e_tot
    lines = [title, f"{'SP':<10}{method:<30}{basis:<30}"]
    lines.append(f"{'Number of atoms':<40}   I     {mol.natm:12d}")
    lines.append(f"{'Charge':<40}   I     {0:12d}")
    lines.append(f"{'Multiplicity':<40}   I     {1:12d}")
    lines.append(f"{'Number of electrons':<40}   I     {mol.nelectron:12d}")
    lines.append(f"{'Number of alpha electrons':<40}   I     {nocc:12d}")
    lines.append(f"{'Number of beta electrons':<40}   I     {nocc:12d}")
    lines.append(f"{'Number of basis functions':<40}   I     {nao:12d}")
    lines.append(f"{'Number of independent functions':<40}   I     {C.shape[1]:12d}")
    lines += fmt_int_array('Atomic numbers', Z)
    lines += fmt_real_array('Nuclear charges', Z)
    lines += fmt_real_array('Current cartesian coordinates', xyz)
    lines.append(f"{'Number of contracted shells':<40}   I     {len(types):12d}")
    lines.append(f"{'Number of primitive shells':<40}   I     {sum(nprim):12d}")
    lines.append(f"{'Highest angular momentum':<40}   I     {max(abs(t) for t in types):12d}")
    lines += fmt_int_array('Shell types', types)
    lines += fmt_int_array('Number of primitives per shell', nprim)
    lines += fmt_int_array('Shell to atom map', shell_atom)
    lines += fmt_real_array('Primitive exponents', exps)
    lines += fmt_real_array('Contraction coefficients', coefs)
    lines += fmt_real_array('Coordinates of each shell', shell_xyz)
    lines.append(f"{'SCF Energy':<40}   R     {e:22.15E}")
    lines.append(f"{'Total Energy':<40}   R     {e:22.15E}")
    lines += fmt_real_array('Alpha Orbital Energies', mf.mo_energy)
    lines += fmt_real_array('Alpha MO coefficients', C.T.ravel())
    with open(path, 'w') as f:
        f.write("\n".join(lines) + "\n")


def run(key, title, geom, OUT):
    mol = gto.M(atom=geom, basis='6-31g*', cart=False, verbose=0)
    mf = dft.RKS(mol)
    mf.xc = 'b3lyp'
    mf.conv_tol = 1e-10
    e = mf.kernel()
    assert mf.converged
    nocc = mol.nelectron // 2
    write_fchk(f"{OUT}/{key}.fchk", mol, mf, f"{key.capitalize()}, B3LYP/6-31G(d), computed with PySCF (Clausto sample)")
    # reference values for checking the reader: HOMO, LUMO and density at a few points (bohr)
    rng = np.random.default_rng(1)
    pts = mol.atom_coords().mean(0) + rng.normal(scale=1.5, size=(12, 3))
    ao = mol.eval_gto('GTOval_sph', pts)
    mo = ao @ mf.mo_coeff
    dm = mf.make_rdm1()
    rho = np.einsum('pi,ij,pj->p', ao, dm, ao)
    ref = {'points': pts.tolist(), 'homo': mo[:, nocc - 1].tolist(), 'lumo': mo[:, nocc].tolist(), 'rho': rho.tolist(), 'nocc': nocc}
    with open(f"{OUT}/{key}.ref.json", 'w') as f:
        json.dump(ref, f)
    print(key, 'E', round(e, 6), 'nbasis', nao, 'HOMO', round(mf.mo_energy[nocc-1]*27.2114, 2), 'LUMO', round(mf.mo_energy[nocc]*27.2114, 2))

if __name__ == '__main__':
    for k, (t, g) in MOLS.items():
        run(k, t, g, sys.argv[1])
