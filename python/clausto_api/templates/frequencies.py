"""Frequency check: imaginary frequencies, lowest modes, and whether each structure is a minimum or a TS."""

TITLE = "Frequencies"


def row(log):
    if not log.modes:
        return None
    imag = log.imaginary
    kind = "minimum" if not imag else "transition state" if len(imag) == 1 else f"{len(imag)}th-order saddle"
    real = sorted(f for f in log.frequencies if f >= 0)
    return {
        "file": log.name,
        "structure": kind,
        "imaginary (cm-1)": ", ".join(f"{f:.1f}" for f in imag) or None,
        "lowest real (cm-1)": real[0] if real else None,
        "highest (cm-1)": max(log.frequencies),
        "modes": len(log.modes),
    }
