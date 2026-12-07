import { smilesOfMolecule, useEditor } from '@clausto/viewport';
import { writeXyz } from '@clausto/io';
import { connectorOffered, isDesktop, tauri } from '../desktop';
import { useClaude } from '../ai/bridge';
import { chatLink, chatPrompt, claudeLink, mainPiece, nameFromFile, retroPrompt, routeFromReply } from './request';
import { openRouteCompounds, showRoute } from './engine';
import { OPTIONS_KEY, useRetro, type StartTarget } from './retroStore';

/**
 * Starting a synthesis route from the menu: the molecule open in Clausto becomes the target, the user answers what
 * they need here, and a new chat opens in the Claude app with the request already written.
 */

/** Bigger than this is not something to plan a synthesis of here (and the SMILES gets slow). */
const MAX_ATOMS = 300;

type StartProblem = NonNullable<StartTarget['problem']>;

/** Open the start window for the molecule in the current tab. */
export async function openRetrosynthesis(): Promise<void> {
  const { mol, fileName } = useEditor.getState();
  const base: StartTarget = { smiles: '', name: nameFromFile(fileName), atoms: mol.atoms.length, sent: false, via: connectorOffered() ? 'connector' : 'chat' };
  const problem = (p: StartProblem) => useRetro.setState({ start: { ...base, problem: p } });
  if (!mol.atoms.length) return problem('empty');
  if (mol.atoms.some((a) => a.res && !a.res.het)) return problem('protein');
  if (mol.atoms.length > MAX_ATOMS) return problem('too-big');
  // the window opens at once; the SMILES (it loads the chemistry engine the first time) follows
  useRetro.setState({ start: { ...base, working: true } });
  const smiles = await smilesOfMolecule(mol).catch(() => null);
  if (!useRetro.getState().start) return;
  if (!smiles) return problem('no-smiles');
  const main = mainPiece(smiles);
  // the coordinates go with a chat request when there is one molecule and they keep the request short enough
  const xyz = main.pieces === 1 && mol.atoms.length <= 120 ? writeXyz(mol, main.smiles) : undefined;
  useRetro.setState({ start: { ...base, smiles: main.smiles, pieces: main.pieces, xyz, charge: mol.job.charge, multiplicity: mol.job.multiplicity } });
}

/** Open a link in the Claude app: the desktop app hands it to the system, a browser follows it. */
async function openLink(url: string): Promise<boolean> {
  if (isDesktop()) return tauri()!.core.invoke<boolean>('open_claude_link', { url }).catch(() => false);
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/** Copy the request (so it can be pasted if the link does not open the app). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Send the request. With the connector (the desktop app): let Claude use Clausto, keep the answers so Claude's question
 * is answered at once, and open a new chat in the Claude app with the request. Without it (the website): copy a
 * request that carries everything, coordinates included, and open a claude.ai chat with it; the answer is pasted back.
 */
export async function askClaude(): Promise<{ opened: boolean; copied: boolean }> {
  const r = useRetro.getState();
  const start = r.start;
  if (!start?.smiles) return { opened: false, copied: false };
  const options = r.options;
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    /* kept for this session */
  }
  if (start.via === 'chat') {
    useRetro.setState({ answered: options, start: { ...start, sent: true } });
    const prompt = chatPrompt(start, options);
    // the new tab first, while the click still counts as the user's (a popup blocker lets it through)
    const tab = window.open(chatLink(prompt), '_blank');
    if (tab) tab.opener = null;
    const copied = await copyText(prompt);
    return { opened: !!tab, copied };
  }
  useRetro.setState({ requested: { smiles: start.smiles, options, at: Date.now() }, answered: options, start: { ...start, sent: true } });
  const claude = useClaude.getState();
  if (!claude.enabled) claude.setEnabled(true);
  const prompt = retroPrompt(start, options);
  // the link first: copying can wait on the browser's permission
  const opened = openLink(claudeLink(prompt));
  const copied = await copyText(prompt);
  return { opened: await opened, copied };
}

/** The request as it stands, for copying again. */
export function requestText(start: StartTarget): string {
  const options = useRetro.getState().options;
  return start.via === 'chat' ? chatPrompt(start, options) : retroPrompt(start, options);
}

/** Claude's answer pasted back: read the route out of it and open it in the route window. */
export async function showPastedRoute(text: string): Promise<void> {
  const route = routeFromReply(text);
  const shown = await showRoute(route, useRetro.getState().options);
  if (shown.options.open && shown.options.output !== 'scheme') {
    const n = await openRouteCompounds(useRetro.getState().shown ?? shown);
    useEditor.getState().say(`Opened ${n} tabs: every compound, and every step as reactants then product. Close the route window to see them.`);
  }
}
