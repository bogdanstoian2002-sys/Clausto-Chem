"""Job status: termination, errors, optimisation steps and the final convergence criteria."""

TITLE = "Status"


def row(log):
    last = log.frames[-1] if log.frames else None
    conv = last.convergence if last else {}
    return {
        "file": log.name,
        "route": log.routes[0] if log.routes else "",
        "status": "normal" if log.normal_termination else ("error: " + log.errors[-1]) if log.errors else "unfinished",
        "steps": len(log.frames),
        "optimized": "yes" if log.optimized else "no",
        "max force": conv["max_force"].value if "max_force" in conv else None,
        "converged criteria": sum(c.converged for c in conv.values()) if conv else None,
    }
