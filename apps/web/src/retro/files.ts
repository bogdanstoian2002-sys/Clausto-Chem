import type { CheckedRoute, Compound, StepEnds } from '@clausto/chem';
import type { Molecule } from '@clausto/core';
import { writeGaussianInput, writeGaussianInputs, writeOrcaInput, writeXyz } from '@clausto/io';
import { LEVELS, SOLVENTS, levelOf } from '../calc/calcData';

/**
 * The files that go with a retrosynthesis: a 3D structure of every compound, and, when asked for, the inputs to
 * calculate whether each step works (an optimisation and frequencies for every species, a transition-state search
 * for every step with an atom map), a script that turns the finished outputs into reaction and activation free
 * energies, and a README that says what to run and how to read the numbers.
 */

export type RetroOutput = 'scheme' | 'xyz' | 'both';
export type RetroProgram = 'gaussian' | 'orca';

export interface RetroOptions {
  output: RetroOutput;
  /** Write the inputs ready to run, Link 0 and route line included. */
  ready: boolean;
  program: RetroProgram;
  /** A level id from the calculation guide (LEVELS). */
  level: string;
  /** A solvent id from the calculation guide (SOLVENTS), '' for the gas phase. */
  solvent: string;
  cores: number;
  memoryGB: number;
  /** Transition-state searches for the steps that have an atom map. */
  ts: boolean;
  /** Open every compound in its own tab. */
  open: boolean;
  /** Claude searches the literature for every step (slower), or gives a quick estimate from what it knows. */
  literature: boolean;
}

export const DEFAULT_RETRO_OPTIONS: RetroOptions = { output: 'both', ready: false, program: 'gaussian', level: 'b3lyp-d3', solvent: '', cores: 8, memoryGB: 16, ts: true, open: false, literature: true };

export const OUTPUT_LABEL: Record<RetroOutput, string> = { scheme: 'Reaction scheme only', xyz: 'XYZ files only', both: 'Scheme and XYZ files' };

/** Options from Claude's arguments (snake_case, any missing ones from `base`), with readable errors. */
export function optionsFromArgs(a: Record<string, unknown>, base: RetroOptions): RetroOptions {
  const o = { ...base };
  const out = a.output;
  if (out !== undefined) {
    if (out !== 'scheme' && out !== 'xyz' && out !== 'both') throw new Error('output must be "scheme", "xyz" or "both"');
    o.output = out;
  }
  if (typeof a.ready_to_run === 'boolean') o.ready = a.ready_to_run;
  if (a.program !== undefined) {
    if (a.program !== 'gaussian' && a.program !== 'orca') throw new Error('program must be "gaussian" or "orca"');
    o.program = a.program;
  }
  if (typeof a.level === 'string' && a.level) {
    const found = LEVELS.find((l) => l.id === a.level || l.label.toLowerCase() === String(a.level).toLowerCase());
    if (!found) throw new Error(`level must be one of: ${LEVELS.map((l) => `${l.id} (${l.label})`).join(', ')}`);
    o.level = found.id;
  }
  if (typeof a.solvent === 'string') {
    const s = SOLVENTS.find((x) => x.id.toLowerCase() === String(a.solvent).toLowerCase() || x.label.toLowerCase() === String(a.solvent).toLowerCase());
    if (!s) throw new Error(`solvent must be "" (gas phase) or one of: ${SOLVENTS.filter((x) => x.id).map((x) => x.id).join(', ')}`);
    o.solvent = s.id;
  }
  if (typeof a.cores === 'number' && a.cores >= 1) o.cores = Math.round(Math.min(256, a.cores));
  if (typeof a.memory_gb === 'number' && a.memory_gb >= 1) o.memoryGB = Math.round(Math.min(2048, a.memory_gb));
  if (typeof a.ts_guesses === 'boolean') o.ts = a.ts_guesses;
  if (typeof a.open_in_tabs === 'boolean') o.open = a.open_in_tabs;
  if (typeof a.check_literature === 'boolean') o.literature = a.check_literature;
  return o;
}

/** In words, for Claude and the window. */
export function describeOptions(o: RetroOptions): string {
  const parts = [OUTPUT_LABEL[o.output], o.literature ? 'every step checked against the literature' : 'a quick estimate (literature not checked)'];
  if (o.output !== 'scheme') {
    if (o.ready) {
      const solvent = SOLVENTS.find((s) => s.id === o.solvent);
      parts.push(`inputs ready to run for ${o.program === 'orca' ? 'ORCA' : 'Gaussian'} at ${levelOf(o.level).label}${o.solvent ? `, ${solvent?.label ?? o.solvent} (SMD)` : ', gas phase'}, ${o.cores} cores, ${o.memoryGB} GB`);
      parts.push(o.ts ? 'with transition-state searches' : 'without transition-state searches');
    } else parts.push('coordinates only (no calculation lines)');
  }
  if (o.open) parts.push('compounds and steps opened in tabs');
  return parts.join('; ');
}

/** What Claude is told to do about the literature, for the user's choice. */
export function literatureInstruction(check: boolean): string {
  return check
    ? 'Check the literature: search the web (papers, Org. Synth., reviews) for every step and pick the reaction with the best precedent for this or a close substrate. Give each step "literature": {"found": true, "reference": "journal, year, volume, page; DOI", "note": "the substrate it was shown on, the yield"}. Cite only what you actually found and opened. Where nothing close is found, still pick the best option and give that step "literature": {"found": false, "note": "what was searched"}: Clausto marks it in the scheme with a dagger. Tell the user which steps have no precedent.'
    : 'Quick estimate: do not search the literature. Plan the route from what you know, leave "literature" out, and do not quote yields or references. Say it is a rough estimate.';
}

/** A file-name-safe stem: ASCII letters, digits, dots and dashes. */
export function safeName(s: string): string {
  const sub = '₀₁₂₃₄₅₆₇₈₉';
  const plain = s
    .replace(/[₀-₉]/g, (d) => String(sub.indexOf(d)))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9.+-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return (plain || 'compound').slice(0, 48);
}

/** The file stem of each compound: "06_lidocaine" for numbered ones, "water" for the rest, never two the same. */
export function stems(compounds: Compound[]): string[] {
  const used = new Set<string>();
  return compounds.map((c) => {
    const base = c.number !== null ? `${String(c.number).padStart(2, '0')}_${safeName(c.name)}` : safeName(c.name === c.formula ? c.formula : c.name);
    let s = base;
    for (let k = 2; used.has(s.toLowerCase()); k++) s = `${base}-${k}`;
    used.add(s.toLowerCase());
    return s;
  });
}

export interface RetroFile {
  name: string;
  text: string;
}

export interface BuiltFiles {
  files: RetroFile[];
  /** Steps whose transition-state search was written, and why the others were not. */
  ts: { step: number; written: boolean; why: string; formed?: string[]; broken?: string[] }[];
  notes: string[];
}

export interface RetroBuilders {
  /** The compound in 3D from its SMILES (force-field shape). */
  build: (smiles: string) => { mol: Molecule; notes: string[] };
  /** Both ends of a mapped step, or a thrown reason. */
  ends: (mapped: string) => StepEnds;
}

const route = (o: RetroOptions, what: 'optfreq' | 'ts') => {
  const parts = ['#p', what === 'ts' ? 'opt=(qst2,calcfc,noeigentest) freq' : 'opt freq', levelOf(o.level).keywords];
  if (o.solvent) parts.push(`SCRF=(SMD,Solvent=${o.solvent})`);
  return parts.join(' ');
};

const link0 = (o: RetroOptions, stem: string) => [`%nprocshared=${o.cores}`, `%mem=${o.memoryGB}GB`, `%chk=${stem}.chk`];

/**
 * Every file, under one folder named after the target. `schemes` are the drawn schemes (SVG text) to include, by
 * file name; PNGs are added by the caller, which has a canvas.
 */
export function retroFiles(checked: CheckedRoute, o: RetroOptions, b: RetroBuilders, schemes: Record<string, string>, routeJson: string): BuiltFiles {
  const files: RetroFile[] = [];
  const notes: string[] = [];
  const ts: BuiltFiles['ts'] = [];
  const { compounds } = checked;
  const stem = stems(compounds);
  const target = compounds[checked.target];

  if (o.output !== 'xyz') for (const [name, svg] of Object.entries(schemes)) files.push({ name, text: svg });

  const ext = o.program === 'orca' ? 'inp' : 'gjf';
  if (o.output !== 'scheme') {
    // numbered compounds in scheme order, then by-products and reagents
    const ordered = [...compounds].sort((x, y) => (x.number ?? 1e9) - (y.number ?? 1e9) || x.id - y.id);
    for (const c of ordered) {
      let built: { mol: Molecule; notes: string[] };
      try {
        built = b.build(c.smiles);
      } catch (e) {
        notes.push(`${c.name}: no 3D structure (${(e as Error).message}).`);
        continue;
      }
      const mol: Molecule = { ...built.mol, job: { ...built.mol.job, title: `${c.name} (${c.formula})`, charge: c.charge, multiplicity: c.multiplicity } };
      files.push({ name: `structures/${stem[c.id]}.xyz`, text: writeXyz(mol, `${c.name}  ${c.smiles}  charge ${c.charge} multiplicity ${c.multiplicity}`) });
      if (c.multiplicity !== 1) notes.push(`${c.name} is set up as ${c.multiplicity === 2 ? 'a doublet (an odd number of electrons)' : 'a triplet'}; check that is the state you want.`);
      if (o.ready) {
        const job = { ...mol.job, route: route(o, 'optfreq'), link0: link0(o, stem[c.id]) };
        const text = o.program === 'orca' ? writeOrcaInput({ ...mol, job }).text : writeGaussianInput({ ...mol, job });
        files.push({ name: `inputs/${stem[c.id]}.${ext}`, text });
      }
    }

    for (const s of checked.steps) {
      const n = s.index + 1;
      if (!s.step.mapped) {
        ts.push({ step: n, written: false, why: 'no atom-mapped SMILES was given for it' });
        continue;
      }
      if (!o.ts) {
        ts.push({ step: n, written: false, why: 'transition-state searches were not asked for' });
        continue;
      }
      let e: StepEnds;
      try {
        e = b.ends(s.step.mapped);
      } catch (err) {
        ts.push({ step: n, written: false, why: `its atom map could not be used: ${(err as Error).message}` });
        continue;
      }
      const name = `step${n}`;
      files.push({ name: `ts/${name}_reactants.xyz`, text: writeXyz(e.reactants, `Step ${n} reactants (same atom order as the products)`) });
      files.push({ name: `ts/${name}_products.xyz`, text: writeXyz(e.products, `Step ${n} products (same atom order as the reactants)`) });
      if (o.ready) {
        if (o.program === 'orca') {
          const job = { ...e.reactants.job, route: route(o, 'optfreq'), link0: link0(o, `${name}_ts`), title: `Step ${n} transition state (NEB-TS)` };
          const base = writeOrcaInput({ ...e.reactants, job }).text;
          const text = base
            .replace(/^! (.*)$/m, (_, k: string) => `! ${k.replace(/\bOpt\b/, 'NEB-TS')}`)
            .replace(/\* xyz (-?\d+) (\d+)[\s\S]*?\n\*\n?/, (_, q: string, m: string) => `%neb\n  NEB_End_XYZFile "${name}_products.xyz"\n  NImages 8\nend\n\n* xyzfile ${q} ${m} ${name}_reactants.xyz\n`);
          files.push({ name: `ts/${name}_neb-ts.inp`, text });
        } else {
          const job = (title: string) => ({ ...e.reactants.job, route: route(o, 'ts'), link0: link0(o, `${name}_ts`), title });
          const text = writeGaussianInputs([
            { ...e.reactants, job: job(`Step ${n} reactants`) },
            { ...e.products, job: { ...job(`Step ${n} products`), charge: e.products.job.charge, multiplicity: e.products.job.multiplicity } },
          ]);
          files.push({ name: `ts/${name}_qst2.gjf`, text });
        }
      }
      ts.push({ step: n, written: true, why: e.notes.join(' '), formed: e.formed, broken: e.broken });
    }
    if (o.ready) files.push({ name: 'reaction_energies.py', text: energyScript(checked, stem, o, ts) });
  }

  files.push({ name: 'route.json', text: routeJson });
  files.push({ name: 'README.md', text: readme(checked, stem, o, ts, files, notes) });
  const folder = `${safeName(target.name)}-route`;
  return { files: files.map((f) => ({ ...f, name: `${folder}/${f.name}` })), ts, notes };
}

const side = (checked: CheckedRoute, parts: { compound: number; count: number }[]) =>
  parts
    .map((p) => {
      const c = checked.compounds[p.compound];
      return `${p.count > 1 ? `${p.count} ` : ''}${c.number !== null ? `**${c.number}** ` : ''}${c.name}`;
    })
    .join(' + ');

function readme(checked: CheckedRoute, stem: string[], o: RetroOptions, ts: BuiltFiles['ts'], files: RetroFile[], notes: string[]): string {
  const t = checked.compounds[checked.target];
  const has = (prefix: string) => files.some((f) => f.name.startsWith(prefix));
  const L: string[] = [];
  L.push(`# ${t.name}: a synthesis route`, '');
  L.push('Made with Clausto from a route Claude proposed. A proposed route is a hypothesis: check each step against the literature (Reaxys, SciFinder, the papers it cites) before you plan lab work on it.', '');
  L.push('## The route', '');
  if (checked.route.literature === 'not checked') L.push('A quick estimate: the literature was not searched for these steps.', '');
  for (const s of checked.steps) {
    const how = [s.step.reagents, s.step.conditions, s.step.yield].filter(Boolean).join('; ');
    L.push(`${s.index + 1}. ${s.step.name ? `*${s.step.name}*: ` : ''}${side(checked, s.reactants)} → ${side(checked, s.products)}${how ? `  (${how})` : ''}`);
    if (s.imbalance) L.push(`   - Does not balance: ${s.imbalance}`);
    const lit = s.step.literature;
    if (checked.route.literature !== 'not checked' && lit) L.push(lit.found ? `   - Literature: ${lit.reference || 'found'}${lit.note ? ` (${lit.note})` : ''}` : `   - † No literature precedent found${lit.note ? ` (${lit.note})` : ''}: the best option proposed. Check it before the lab.`);
  }
  if (checked.warnings.length) L.push('', ...checked.warnings.map((w) => `- ${w}`));
  L.push('', '## The files', '');
  if (has('scheme')) L.push('- `scheme-synthesis.svg/.png`: the route as a scheme, the way a paper draws it. `scheme-retrosynthesis.svg/.png`: the same route read backwards, as the retrosynthetic analysis. The SVGs open in PowerPoint, Word, Inkscape and ChemDraw-free figure tools and stay sharp at any size.');
  if (has('structures/')) L.push('- `structures/`: every compound as an .xyz (numbered as in the scheme; by-products and reagents by name). These are force-field shapes to start from, not optimised geometries.');
  if (has('inputs/')) L.push(`- \`inputs/\`: an optimisation + frequency job for every compound, ready to run (${o.program === 'orca' ? 'ORCA' : 'Gaussian'}, ${levelOf(o.level).label}${o.solvent ? `, SMD ${o.solvent}` : ', gas phase'}).`);
  if (has('ts/')) L.push(`- \`ts/\`: for each step with an atom map, the reactants and the products as one structure each, with the same atoms in the same order${o.ready ? `, and the transition-state search (${o.program === 'orca' ? 'ORCA NEB-TS' : 'Gaussian opt=QST2'})` : ''}. The reactants are placed where they meet, so the search starts near the reaction.`);
  if (files.some((f) => f.name === 'reaction_energies.py')) L.push('- `reaction_energies.py`: reads the finished outputs and prints the reaction and activation free energy of every step.');
  L.push('- `route.json`: the route itself. Open it in Clausto (File › Open) to see the scheme again.');
  const skipped = ts.filter((x) => !x.written);
  if (o.output !== 'scheme' && skipped.length) {
    L.push('', 'No transition-state search was written for:');
    for (const x of skipped) L.push(`- step ${x.step}: ${x.why}`);
  }
  if (notes.length) L.push('', ...notes.map((n) => `- ${n}`));

  L.push('', '## Will it work? What to calculate', '');
  if (!o.ready) {
    L.push('These are coordinates only. To get numbers, give every compound the same calculation (in Clausto: open the .xyz, then Gaussian job › Calculation guide › Optimize + frequencies; or ask Claude for the inputs ready to run), then:');
  }
  L.push(
    '1. **Optimise every compound and run frequencies** at one level of theory (the inputs do both). Each must finish with *no* imaginary frequency; Clausto lists them under Results. For a flexible molecule, run Clausto’s conformer search first and take the lowest conformer, or ΔG is off by the conformer energy.',
    '2. **Reaction free energy of each step**: ΔG = Σ G(products) − Σ G(reactants), with G the “Sum of electronic and thermal Free Energies” (Gaussian) or “Final Gibbs free energy” (ORCA), times the stoichiometric numbers, × 627.5 for kcal/mol. ΔG < 0: the step is downhill. ΔG > 0: the equilibrium lies on the left (K = e^(−ΔG/RT); +4 kcal/mol is about 1 : 1000 at 25 °C) unless a product is removed (gas, precipitate, distillation).',
    '3. **Barrier**: run the transition-state search of the step. A real transition state has exactly **one** imaginary frequency, and playing that vibration in Clausto shows the bonds of the step forming and breaking. ΔG‡ = G(TS) − Σ G(reactants). From the Eyring equation at 25 °C: below ~21 kcal/mol the step is done in minutes, ~23 in hours, ~27 in days (heat it), above ~30 it does not go without much higher temperature or a catalyst.',
    '4. Confirm a transition state connects the right ends with an IRC (in Clausto: open the TS output, and under its imaginary vibration press “Set up the reaction path (IRC) from this transition state”).',
  );
  if (o.solvent) L.push('', `In solution (SMD ${o.solvent}) the script adds the 1 atm → 1 M standard-state correction, RT ln 24.46 = 1.89 kcal/mol per species gained or lost, which matters whenever a step changes the number of molecules.`);
  L.push(
    '',
    '## What this does not cover',
    '',
    '- Catalysts, metals on supports (Pd/C), enzymes and surfaces are not modelled: a catalysed step’s real barrier needs the catalyst in the transition state, which these searches do not include. The reaction free energy is still right, since a catalyst does not change it.',
    '- Ions in solution, counter-ions and acids/bases that are written as reagents but not in the balanced equation.',
    '- One conformer per compound, implicit solvent only, and the level of theory you chose. Treat differences under ~2 kcal/mol as noise.',
  );
  if (has('inputs/') || has('ts/')) {
    L.push('', '## Running', '', o.program === 'orca' ? '`orca file.inp > file.out` for each input (ORCA needs its full path to run in parallel). Keep the .out files next to this README.' : '`g16 < file.gjf > file.log` (or `g16 file.gjf`) for each input; on a cluster, open them all in Clausto and Gaussian job › All tabs… writes one array job for the lot. Keep the .log files next to this README.', '', '`python3 reaction_energies.py` then prints the table (it finds the outputs anywhere below this folder).');
  }
  L.push('', `File names: ${stem.filter((s) => /^\d/.test(s)).length} numbered compounds as in the scheme, the rest by name.`, '');
  return L.join('\n');
}

/** A Python script (standard library only) that reads the outputs and prints ΔG and ΔG‡ for every step. */
function energyScript(checked: CheckedRoute, stem: string[], o: RetroOptions, ts: BuiltFiles['ts']): string {
  const steps = checked.steps.map((s) => {
    const t = ts.find((x) => x.step === s.index + 1 && x.written);
    const list = (parts: { compound: number; count: number }[]) => `[${parts.map((p) => `(${p.count}, ${JSON.stringify(stem[p.compound])})`).join(', ')}]`;
    const name = `Step ${s.index + 1}${s.step.name ? ` (${s.step.name})` : ''}`;
    return `    {"name": ${JSON.stringify(name)}, "left": ${list(s.reactants)}, "right": ${list(s.products)}, "ts": ${t ? JSON.stringify(`step${s.index + 1}_${o.program === 'orca' ? 'neb-ts' : 'qst2'}`) : 'None'}, "balanced": ${s.imbalance ? 'False' : 'True'}},`;
  });
  const target = checked.compounds[checked.target];
  return `#!/usr/bin/env python3
"""Reaction and activation free energies for the route to ${target.name.replace(/"/g, "'")}, from the finished jobs.

Run it in this folder once the jobs have finished:  python3 reaction_energies.py [temperature in K]
It looks for <name>.log or <name>.out anywhere below this folder (Gaussian or ORCA) and uses the free energy each
one prints: "Sum of electronic and thermal Free Energies" (Gaussian) or "Final Gibbs free energy" (ORCA).
Written by Clausto; standard library only.
"""
import math
import os
import re
import sys

HARTREE_KCAL = 627.509474
R_KCAL = 1.987204e-3          # kcal/(mol K)
KB_H = 2.083661912e10         # Boltzmann / Planck, 1/(K s)
T = float(sys.argv[1]) if len(sys.argv) > 1 else 298.15
SOLUTION = ${o.solvent ? 'True' : 'False'}   # ${o.solvent ? `SMD ${o.solvent}: add the 1 atm -> 1 M correction` : 'gas phase: no standard-state correction'}

STEPS = [
${steps.join('\n')}
]

HERE = os.path.dirname(os.path.abspath(__file__))
FOUND = {}
for root, _, names in os.walk(HERE):
    for n in names:
        stem, ext = os.path.splitext(n)
        if ext.lower() in (".log", ".out"):
            FOUND.setdefault(stem, os.path.join(root, n))


def free_energy(stem):
    """G in hartree from a finished job, or None (missing, failed, or no frequencies)."""
    path = FOUND.get(stem)
    if not path:
        return None, "not found"
    with open(path, errors="replace") as f:
        text = f.read()
    g = re.findall(r"Sum of electronic and thermal Free Energies=\\s*(-?\\d+\\.\\d+)", text)
    if not g:
        g = re.findall(r"Final Gibbs free energy\\s*\\.*\\s*(-?\\d+\\.\\d+)\\s*Eh", text)
    if not g:
        return None, "no free energy (did the frequency job run?)"
    imag = re.findall(r"Frequencies --\\s+(-\\d+\\.\\d+)", text) + re.findall(r"^\\s*\\d+:\\s+(-\\d+\\.\\d+) cm\\*\\*-1", text, re.M)
    return float(g[-1]), (f"{len(imag)} imaginary frequenc{'y' if len(imag) == 1 else 'ies'}" if imag else "")


def total(parts, problems):
    s = 0.0
    for count, stem in parts:
        g, note = free_energy(stem)
        if g is None:
            problems.append(f"{stem}: {note}")
            return None
        if note:
            problems.append(f"{stem}: {note} (a minimum should have none)")
        s += count * g
    return s


def how_fast(dg):
    k = KB_H * T * math.exp(-dg / (R_KCAL * T))
    half = math.log(2) / k
    for unit, sec in (("years", 3.156e7), ("days", 86400), ("hours", 3600), ("minutes", 60), ("seconds", 1)):
        if half >= sec:
            return f"half-life ~{half / sec:.3g} {unit} at {T:.0f} K"
    return f"half-life ~{half:.2g} s at {T:.0f} K"


corr = R_KCAL * T * math.log(24.46 * T / 298.15) if SOLUTION else 0.0
print(f"Free energies at {T:.2f} K{', 1 M standard state' if SOLUTION else ''} (kcal/mol)\\n")
for step in STEPS:
    problems = []
    left = total(step["left"], problems)
    right = total(step["right"], problems)
    print(step["name"])
    if not step["balanced"]:
        print("  does not balance, so its reaction energy means nothing until it does")
    if left is not None and right is not None:
        dn = sum(c for c, _ in step["right"]) - sum(c for c, _ in step["left"])
        dg = (right - left) * HARTREE_KCAL + dn * corr
        verdict = "downhill" if dg < 0 else "uphill: the equilibrium lies on the left unless a product leaves"
        print(f"  dG     = {dg:8.1f}   {verdict}")
    if step["ts"]:
        g_ts, note = free_energy(step["ts"])
        if g_ts is None:
            problems.append(f"{step['ts']}: {note}")
        elif left is not None:
            if note and not note.startswith("1 "):
                problems.append(f"{step['ts']}: {note} (a transition state should have exactly one)")
            dn = 1 - sum(c for c, _ in step["left"])
            dg_ts = (g_ts - left) * HARTREE_KCAL + dn * corr
            print(f"  dG(TS) = {dg_ts:8.1f}   {how_fast(dg_ts)}")
    for p in problems:
        print(f"  - {p}")
    print()
`;
}
