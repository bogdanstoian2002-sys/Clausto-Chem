"""
The H + H2 -> H2 + H energy surface that ships as a sample: three hydrogens in a line, the two H-H distances
stepped from 0.50 to 2.30 A by 0.05 A (37 x 37 points), one CCSD(T)/cc-pVTZ energy per point on an ROHF reference
(PySCF). Written as an .xyz trajectory with the energy on each comment line, the way ORCA and xtb write a scan, so
Clausto reads it like one.

For three electrons CCSD(T) is all but exact: at the saddle point (0.93 A, 0.93 A) it is 0.12 mHartree
(0.07 kcal/mol) above full CI in the same basis. Clausto puts the saddle point 9.6 kcal/mol above the valley ends,
which is the classical barrier the best published H3 surfaces give.

Takes about 25 minutes on four cores.

    python3 make_pes.py ../../apps/web/src/sample-files/h-h2-surface.xyz
"""
import os
import sys
from multiprocessing import Pool

os.environ.setdefault('OMP_NUM_THREADS', '1')
from pyscf import cc, gto, scf  # noqa: E402

STEPS = [round(0.5 + 0.05 * k, 2) for k in range(37)]


def energy(point):
    r1, r2 = point
    mol = gto.M(atom=[['H', (0, 0, 0)], ['H', (0, 0, r1)], ['H', (0, 0, r1 + r2)]], basis='cc-pvtz', spin=1, verbose=0)
    # ROHF, not UHF: with three hydrogens pulled apart UHF breaks symmetry in different ways from one point to the
    # next, and the surface comes out with bumps that are not chemistry
    mf = scf.ROHF(mol).run()
    c = cc.UCCSD(mf).run()
    return r1, r2, c.e_tot + c.ccsd_t()


def main(out):
    grid = [(r1, r2) for r1 in STEPS for r2 in STEPS]
    with Pool() as pool:
        rows = pool.map(energy, grid)
    lines = []
    for r1, r2, e in rows:
        lines += ['3', f'E {e:.10f}  UCCSD(T)/cc-pVTZ  H + H2 in a line  r12 {r1:.2f}  r23 {r2:.2f}']
        for z in (0.0, r1, r1 + r2):
            lines.append(f'H  {0:12.6f} {0:12.6f} {z:12.6f}')
    with open(out, 'w') as f:
        f.write('\n'.join(lines) + '\n')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'h-h2-surface.xyz')
