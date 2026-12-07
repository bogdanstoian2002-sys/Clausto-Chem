import { useEffect, useState } from 'react';
import { ArrowLeftIcon, CheckIcon, CopyIcon, ExternalLinkIcon, InfoIcon, LoaderCircleIcon, PlugIcon, SparklesIcon, TypeIcon, WaypointsIcon } from 'lucide-react';
import { chemistryModules } from '@clausto/viewport';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { cn } from '../lib/utils';
import { isDesktop } from '../desktop';
import { useClaude } from '../ai/bridge';
import { downloadAsset } from '../ai/ClaudePanel';
import { openSmiles } from '../SmilesDialog';
import { RetroChoices } from './RetroQuestions';
import { showRoute } from './engine';
import { EXAMPLE_ROUTE } from './example';
import { useRetro, type StartTarget } from './retroStore';
import { askClaude, copyText, requestText, showPastedRoute } from './start';

/** The target drawn flat, as the scheme will draw it. */
function Structure({ smiles }: { smiles: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    chemistryModules()
      .then(({ OCL }) => {
        const m = OCL.Molecule.fromSmiles(smiles);
        const s = m.toSVG(260, 170, 'retro-start-mol', {
          autoCrop: true,
          autoCropMargin: 8,
          suppressChiralText: true,
          noStereoProblem: true,
        } as Parameters<typeof m.toSVG>[3]);
        if (live) setSvg(s);
      })
      .catch(() => live && setSvg(''));
    return () => {
      live = false;
    };
  }, [smiles]);
  return (
    <div
      className="grid h-[150px] w-[220px] shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-white p-1 max-sm:w-full [&>svg]:max-h-full [&>svg]:max-w-full"
      id="retro-start-picture"
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    >
      {svg === null ? <LoaderCircleIcon className="size-4 animate-spin text-neutral-400" /> : svg === '' ? <span className="text-xs text-neutral-500">No picture</span> : undefined}
    </div>
  );
}

const PROBLEM: Record<NonNullable<StartTarget['problem']>, string> = {
  empty: 'Build or open the molecule you want to make first: Claude plans the route for the molecule in this tab.',
  protein: 'This tab holds a protein. A synthesis route is for a small molecule: open or build the ligand in its own tab.',
  'too-big': 'This is too big to plan a synthesis for here (over 300 atoms). Open the molecule you want to make on its own.',
  'no-smiles': 'Clausto could not read this structure as a molecule (check the bonds and charges), so it cannot be sent to Claude.',
};

const exampleRoute = () => {
  useRetro.setState({ start: null });
  void showRoute(EXAMPLE_ROUTE, useRetro.getState().options);
};

/**
 * File › Plan a synthesis route: what Claude should make (the molecule open here), what the user needs from it, and
 * then a new chat in the Claude app with the request written in. The route window opens when Claude draws the route.
 */
export function RetroStart() {
  const start = useRetro((s) => s.start);
  useRetro((s) => s.options); // the request shown follows the choices
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const { status, working } = useClaude();
  const [opened, setOpened] = useState<{
    opened: boolean;
    copied: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const close = () => useRetro.setState({ start: null });
  const edit = (p: Partial<StartTarget>) => start && useRetro.setState({ start: { ...start, ...p } });
  const desktop = isDesktop();

  useEffect(() => {
    if (!start) {
      setOpened(null);
      setReply('');
      setReplyError(null);
    }
  }, [start]);
  const paste = async () => {
    setReplyError(null);
    try {
      await showPastedRoute(reply);
    } catch (e) {
      setReplyError((e as Error).message);
    }
  };

  const send = async () => setOpened(await askClaude());
  const copy = async () => {
    if (!start) return;
    if (await copyText(requestText(start))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <Dialog open={!!start} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-h-[92vh] max-w-xl gap-0 overflow-y-auto p-0" aria-describedby="retro-start-desc" id="retro-start">
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <WaypointsIcon className="size-4 text-primary" /> {start?.sent ? 'Claude is planning the route' : 'Plan a synthesis route'}
          </DialogTitle>
          <DialogDescription id="retro-start-desc" className="mt-1 text-xs">
            {start?.sent
              ? start.via === 'chat'
                ? 'Send the request to Claude, then paste its answer here: Clausto draws the route from it.'
                : 'The route opens in Clausto as soon as Claude draws it.'
              : 'Claude works out how to make the molecule in this tab. Clausto draws the route as a scheme and writes the files to check each step.'}
          </DialogDescription>
        </div>

        {start && (
          <div className="panel space-y-4 p-4">
            {start.working ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" id="retro-start-working">
                <LoaderCircleIcon className="size-4 animate-spin" /> Reading the structure…
              </p>
            ) : start.problem ? (
              <>
                <p className="text-sm" id="retro-start-problem">
                  {PROBLEM[start.problem]}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={exampleRoute} id="retro-start-example">
                    See an example route
                  </Button>
                  {start.problem === 'empty' && (
                    <Button
                      type="button"
                      variant="default"
                      onClick={() => {
                        close();
                        openSmiles();
                      }}
                    >
                      <TypeIcon /> Build from a SMILES…
                    </Button>
                  )}
                </div>
              </>
            ) : !start.sent ? (
              <>
                <div className="flex gap-3 max-sm:flex-col">
                  <Structure smiles={start.smiles} />
                  <div className="grid min-w-0 flex-1 content-start gap-2">
                    <label className="grid gap-1 text-xs">
                      Name (optional)
                      <input id="retro-start-name" value={start.name} placeholder="Claude names it" onChange={(e) => edit({ name: e.target.value })} />
                    </label>
                    <div className="grid gap-0.5 text-xs">
                      <span className="text-muted-foreground">SMILES, from the bonds in 3D</span>
                      <code className="select-all break-all font-mono text-[11px]" id="retro-start-smiles">
                        {start.smiles}
                      </code>
                    </div>
                    {(start.pieces ?? 1) > 1 && <p className="text-xs text-muted-foreground">{start.pieces} separate molecules are open; the biggest is the target.</p>}
                  </div>
                </div>

                <RetroChoices />

                <p className="muted small flex gap-1.5">
                  <InfoIcon className="mt-px size-3.5 shrink-0" />A route Claude proposes is a hypothesis to check against the literature. The calculations tell you whether each step is downhill and
                  how high its barrier is; they do not replace the lab.
                </p>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="ghost" className="mr-auto" onClick={exampleRoute} id="retro-start-example" title="A worked route (lidocaine) to see what Claude's route looks like">
                    See an example
                  </Button>
                  <Button type="button" variant="outline" onClick={close} id="retro-start-cancel">
                    Cancel
                  </Button>
                  <Button type="button" variant="default" onClick={() => void send()} id="retro-start-ask">
                    <SparklesIcon /> Ask Claude
                  </Button>
                </div>
              </>
            ) : start.via === 'chat' ? (
              <>
                <ol className="grid list-none gap-3 p-0 text-sm" id="retro-start-steps">
                  <li className="flex gap-2.5">
                    <Dot done={!!opened} />
                    <span>
                      {opened?.opened ? (
                        <>
                          Claude opened in a new tab with the request written in: the structure, its coordinates and what you need. Press <b className="font-medium">Send</b> there.
                        </>
                      ) : (
                        <>
                          Open{' '}
                          <a className="text-primary underline" href="https://claude.ai/new" target="_blank" rel="noopener">
                            a new chat with Claude
                          </a>
                          , paste the request
                          {opened?.copied ? ' (it is copied)' : ' (Copy the request below)'} and send it.
                        </>
                      )}
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {opened?.copied ? 'The request is also copied, in case the box is empty: paste it in.' : 'Copy the request below if the box is empty.'}
                      </span>
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Dot done={false} />
                    <span className="grid flex-1 gap-1.5">
                      <span>When Claude answers, copy its whole answer and paste it here: Clausto finds the route in it and draws it.</span>
                      <textarea
                        id="retro-start-reply"
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                        rows={5}
                        placeholder="Paste Claude's answer"
                        className="w-full resize-y rounded-md border border-border bg-background p-2 font-mono text-[11px]"
                      />
                      {replyError && (
                        <span className="text-xs text-amber-500" id="retro-start-reply-error">
                          {replyError}
                        </span>
                      )}
                    </span>
                  </li>
                </ol>

                <details className="rounded-md border border-border p-2 text-xs">
                  <summary className="cursor-pointer text-muted-foreground">The request</summary>
                  <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-sans" id="retro-start-prompt">
                    {requestText(start)}
                  </pre>
                </details>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="ghost" className="mr-auto" onClick={() => edit({ sent: false })} id="retro-start-back">
                    <ArrowLeftIcon /> Change
                  </Button>
                  <Button type="button" variant="outline" onClick={() => void copy()} id="retro-start-copy">
                    {copied ? <CheckIcon /> : <CopyIcon />} Copy the request
                  </Button>
                  <Button type="button" variant="outline" onClick={() => void send()} id="retro-start-again">
                    <ExternalLinkIcon /> Open Claude again
                  </Button>
                  <Button type="button" variant="default" disabled={!reply.trim()} onClick={() => void paste()} id="retro-start-show">
                    <WaypointsIcon /> Show the route
                  </Button>
                </div>
              </>
            ) : (
              <>
                <ol className="grid list-none gap-3 p-0 text-sm" id="retro-start-steps">
                  <li className="flex gap-2.5">
                    <Dot done={!!opened} />
                    <span>
                      {opened?.opened !== false ? (
                        <>
                          A new chat is opening in the <b className="font-medium">Claude app</b> with the request written in. Press <b className="font-medium">Send</b> there.
                        </>
                      ) : (
                        <>
                          Paste the request into a new chat in the Claude app
                          {opened.copied ? ' (it is copied)' : ''} and send it.
                        </>
                      )}
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        It did not open?{' '}
                        {opened?.copied
                          ? 'The request is copied: paste it into a new chat in the Claude desktop app.'
                          : 'Copy the request below and paste it into a new chat in the Claude desktop app.'}
                      </span>
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Dot done={status === 'connected'} />
                    <span className="grid gap-1.5">
                      {status === 'connected' ? (
                        <span id="retro-start-connected">Clausto is connected to Claude.</span>
                      ) : (
                        <>
                          <span id="retro-start-waiting">
                            Waiting for the Clausto connector: it starts with the Claude app. Keep this {desktop ? 'window' : 'tab'} open
                            {!desktop && ' (Chrome or Edge; if the browser asks to connect to devices on your local network, click Allow)'}.
                          </span>
                          <span className="text-xs text-muted-foreground">
                            First time? Add the connector to the Claude desktop app, then restart it.{' '}
                            <Button size="sm" variant="outline" className="ml-1 h-6 align-middle" onClick={() => void downloadAsset('clausto.mcpb')}>
                              <PlugIcon /> {desktop ? 'Add to Claude' : 'Get clausto.mcpb'}
                            </Button>
                          </span>
                        </>
                      )}
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Dot done={false} busy={!!working} />
                    <span>
                      Claude asks nothing more here: it plans the route, and the scheme opens in Clausto.
                      {working && <span className="mt-0.5 block text-xs text-primary">Claude: {working}…</span>}
                    </span>
                  </li>
                </ol>

                <details className="rounded-md border border-border p-2 text-xs">
                  <summary className="cursor-pointer text-muted-foreground">The request</summary>
                  <pre className="mt-2 whitespace-pre-wrap font-sans" id="retro-start-prompt">
                    {requestText(start)}
                  </pre>
                </details>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="ghost" className="mr-auto" onClick={() => edit({ sent: false })} id="retro-start-back">
                    <ArrowLeftIcon /> Change
                  </Button>
                  <Button type="button" variant="outline" onClick={() => void copy()} id="retro-start-copy">
                    {copied ? <CheckIcon /> : <CopyIcon />} Copy the request
                  </Button>
                  <Button type="button" variant="outline" onClick={() => void send()} id="retro-start-again">
                    <ExternalLinkIcon /> Open Claude again
                  </Button>
                  <Button type="button" variant="default" onClick={close} id="retro-start-close">
                    Done
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Dot({ done, busy }: { done: boolean; busy?: boolean }) {
  return (
    <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[10px]', done ? 'border-success bg-success/15 text-success' : 'border-border text-muted-foreground')}>
      {done ? <CheckIcon className="size-3" /> : busy ? <LoaderCircleIcon className="size-3 animate-spin" /> : null}
    </span>
  );
}
