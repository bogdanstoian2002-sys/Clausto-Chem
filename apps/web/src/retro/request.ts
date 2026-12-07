import type { RetroRoute } from '@clausto/chem';
import { describeOptions, literatureInstruction, type RetroOptions } from './files';

/** The request a retrosynthesis started from the menu sends to the Claude app (kept apart from the stores to test). */

/** The tab's name as a compound name, unless it is one Clausto made up. */
export function nameFromFile(fileName: string): string {
  const stem = fileName.replace(/\.[A-Za-z0-9]+$/, '').replace(/[_]+/g, ' ').trim();
  if (!stem || /^untitled(-\d+)?$/i.test(stem) || /^(molecule|structure|new|input|job|test)\d*$/i.test(stem)) return '';
  return stem;
}

/** Of several separate molecules (a salt, a solvent left in), the one with the most heavy atoms is the target. */
export function mainPiece(smiles: string): { smiles: string; pieces: number } {
  const parts = smiles.split('.').filter(Boolean);
  if (parts.length < 2) return { smiles, pieces: 1 };
  const heavy = (s: string) => (s.replace(/\[[^\]]*\]/g, 'X').match(/Cl|Br|[BCNOPSFI]|[bcnops]|X/g) ?? []).length;
  const best = parts.reduce((a, b) => (heavy(b) > heavy(a) ? b : a));
  return { smiles: best, pieces: parts.length };
}

/** The message that starts the chat in the Claude app. */
export function retroPrompt(target: { smiles: string; name: string }, o: RetroOptions): string {
  return [
    `Plan a synthesis route (retrosynthesis) for the molecule I have open in Clausto, using the Clausto connector.`,
    ``,
    `Target: ${target.name.trim() ? `${target.name.trim()}, ` : ''}SMILES ${target.smiles}`,
    `What I need (already chosen in Clausto, so don't ask again): ${describeOptions(o)}.`,
    literatureInstruction(o.literature),
    ``,
    `Read get_guide (Retrosynthesis) first, check the target with get_scene, then draw the route with show_retrosynthesis and walk me through it step by step.`,
  ].join('\n');
}

/** The link that opens a new chat in the Claude desktop app with the prompt written in (the user presses Send). */
export const claudeLink = (prompt: string) => `claude://claude.ai/new?q=${encodeURIComponent(prompt)}`;

/** What the chat request carries about the target beyond its SMILES. */
export interface ChatTarget {
  smiles: string;
  name: string;
  /** The structure as drawn, as an .xyz (left out when it would make the request too long). */
  xyz?: string;
  charge?: number;
  multiplicity?: number;
}

/** Where Claude's answer must put the route, so Clausto can read it back. */
const ROUTE_FORMAT = `{
  "target": { "smiles": "...", "name": "..." },
  "steps": [
    {
      "reactants": [{ "smiles": "...", "name": "..." }, { "smiles": "[H][H]", "count": 3, "draw": false }],
      "products": [{ "smiles": "...", "name": "..." }, { "smiles": "O" }],
      "reagents": "H2 (1 atm), Pd/C",
      "conditions": "EtOH, rt, 2 h",
      "yield": "85%",
      "name": "nitro reduction",
      "mapped": "[CH3:1][C:2](=[O:3])[Cl:4].[NH2:5][CH3:6]>>[CH3:1][C:2](=[O:3])[NH:5][CH3:6].[ClH:4]",
      "literature": { "found": true, "reference": "J. Org. Chem. 2005, 70, 1234; doi:10.1021/...", "note": "shown on a close substrate, 92%" }
    }
  ]
}`;

/**
 * The request for a Claude chat with no connector (the website): everything about the target, the rules a route has
 * to follow for Clausto to draw and calculate it, and the block to answer with, which the user pastes back.
 */
export function chatPrompt(t: ChatTarget, o: RetroOptions): string {
  const lines = [
    `Plan a synthesis route (retrosynthesis) for this molecule. I drew it in Clausto, a computational chemistry app, which will draw your route as a journal-style scheme and write the files to check each step.`,
    ``,
    `Target: ${t.name.trim() ? `${t.name.trim()}, ` : ''}SMILES ${t.smiles}${t.charge ? `, charge ${t.charge}` : ''}${t.multiplicity && t.multiplicity !== 1 ? `, multiplicity ${t.multiplicity}` : ''}`,
  ];
  if (t.xyz) lines.push(``, `The structure as drawn (.xyz, Å):`, '```', t.xyz.trim(), '```');
  lines.push(
    ``,
    `What I need: ${describeOptions(o)}. Clausto writes the files; you only plan the route.`,
    ``,
    `How to plan it:`,
    `- As a chemist would: commercially available starting materials, well-precedented reactions you can name, protecting groups where selectivity needs them, usually 2 to 6 steps. Don't invent yields or references.`,
    `- ${literatureInstruction(o.literature)}`,
    `- Steps in the order they are run, the last making the target; use the same SMILES for an intermediate in the step that makes it and the step that uses it.`,
    `- Balance every step: by-products (H2O, HCl, MeOH, CO2, salts) as extra products; reagents that give atoms to the products as reactants with "draw": false; "count" for stoichiometry. Catalysts, solvents and bases that end up in no product go only in "reagents".`,
    `- "mapped": the balanced step as an atom-mapped reaction SMILES, every heavy atom numbered the same on both sides (hydrogens unmapped). Clausto builds the transition-state search from it.`,
    `- "reagents" goes over the arrow and "conditions" under it, as a paper writes them.`,
    ``,
    `Answer with the route as one JSON block in exactly this shape (I paste it back into Clausto), then explain each step: why it works, what could go wrong, and what to calculate. Say plainly that the route is a proposal to check against the literature.`,
    '```json',
    ROUTE_FORMAT,
    '```',
  );
  return lines.join('\n');
}

/** A link that opens a new claude.ai chat with the request written in; too long a request goes by the clipboard alone. */
export function chatLink(prompt: string): string {
  const q = encodeURIComponent(prompt);
  return q.length <= 12_000 ? `https://claude.ai/new?q=${q}` : 'https://claude.ai/new';
}

/** The JSON of a route, from Claude's whole reply or just the block. Throws with what to do when there is none. */
export function routeFromReply(text: string): RetroRoute {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  const candidates = [...blocks, ...(first >= 0 && last > first ? [text.slice(first, last + 1)] : [])];
  for (const c of candidates) {
    let v: unknown;
    try {
      v = JSON.parse(c.trim());
    } catch {
      continue;
    }
    const r = v as Partial<RetroRoute>;
    if (!r || typeof r !== 'object' || !r.target || typeof r.target.smiles !== 'string' || !Array.isArray(r.steps)) continue;
    if (!r.steps.length) throw new Error('The route has no steps. Ask Claude for the route again.');
    for (const [i, s] of r.steps.entries()) {
      if (!Array.isArray(s?.reactants) || !s.reactants.length || !Array.isArray(s?.products) || !s.products.length) throw new Error(`Step ${i + 1} needs reactants and products. Ask Claude to fix it.`);
    }
    return { target: r.target, steps: r.steps, ...(typeof r.title === 'string' && r.title.trim() && { title: r.title.trim() }) } as RetroRoute;
  }
  throw new Error('No route found in that text. Copy Claude\'s whole answer (or the JSON block in it) and paste it here.');
}
