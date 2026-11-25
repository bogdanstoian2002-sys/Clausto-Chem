"""Bond lengths, angles and dihedrals across a series (edit MEASURE: 1-based atom numbers as in GaussView)."""

TITLE = "Geometry"

# Two atoms = distance (Å), three = angle (°), four = dihedral (°). Change these for your molecules.
MEASURE = [(1, 2), (1, 3), (2, 1, 3)]


def row(log):
    if not log.frames:
        return None
    mol = log.molecule()  # last geometry in the file
    out = {"file": log.name, "formula": mol.formula}
    for atoms in MEASURE:
        label = "-".join(f"{mol.atom(i).element}{i}" if i <= len(mol) else f"?{i}" for i in atoms)
        try:
            if len(atoms) == 2:
                out[f"{label} (Å)"] = mol.distance(*atoms)
            elif len(atoms) == 3:
                out[f"{label} (°)"] = mol.angle(*atoms)
            else:
                out[f"{label} (°)"] = mol.dihedral(*atoms)
        except IndexError:
            out[f"{label}"] = None
    return out
