import { useEffect, useState } from 'react';
import { CheckIcon, CopyIcon, DownloadIcon, LoaderCircleIcon, PlugIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Switch } from '../components/ui/switch';
import { Tip } from '../components/ui/tooltip';
import { cn } from '../lib/utils';
import { installClaudeConnector, isDesktop, saveToDownloads } from '../desktop';
import { saveFile } from '../save';
import { originAllowed } from '@clausto/ai';
import { useClaude } from './bridge';
import { useEditor } from '@clausto/viewport';

const EXAMPLES = [
  'In Clausto, build caffeine, clean it up and save a picture on a white background.',
  'Animate the strongest IR vibration of the open Gaussian output and save it as an MP4 for PowerPoint.',
  'Set up a B3LYP/def2-TZVP opt freq job for this molecule in Clausto and save the .gjf.',
  'Make a keyframe animation in Clausto where the molecule spins once, then export it as a .glb.',
  'Plan a retrosynthesis of the molecule open in Clausto, with the scheme and files to check each step.',
];

/** Where the Claude Code command expects clausto-connector.cjs; in the desktop app, the exact path it was saved to. */
const IS_WINDOWS = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);
const DEFAULT_CJS = IS_WINDOWS ? '$HOME\\Downloads\\clausto-connector.cjs' : '~/Downloads/clausto-connector.cjs';
// ~ must stay unquoted for the shell to expand it; $HOME (PowerShell) and paths with spaces need quotes
const shellPath = (p: string) => (p.startsWith('~') && !/\s/.test(p) ? p : `"${p}"`);

/** Fetch a file this copy of Clausto ships and save it (the desktop app returns where it went). */
export async function downloadAsset(file: string): Promise<string | undefined> {
  const say = useEditor.getState().say;
  let bytes: ArrayBuffer;
  try {
    const res = await fetch(`./downloads/${file}`);
    if (!res.ok) throw new Error(`${res.status}`);
    bytes = await res.arrayBuffer();
  } catch {
    say(`Could not get ${file} from this copy of Clausto`);
    return;
  }
  try {
    // the desktop app hands the extension straight to the Claude app, which asks to install it
    if (isDesktop() && file.endsWith('.mcpb')) {
      const r = await installClaudeConnector(new Uint8Array(bytes));
      say(r.opened ? 'Opening the connector in the Claude app: click Install there' : `Saved ${r.path}. Open it with the Claude desktop app to install it.`);
      return r.path;
    }
    if (isDesktop()) {
      const path = await saveToDownloads(file, new Uint8Array(bytes));
      say(`Saved to ${path}`);
      return path;
    }
    say(await saveFile(file, bytes));
  } catch (e) {
    say(`Could not save ${file}: ${(e as Error).message ?? e}`);
  }
}

function Copyable({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={cn('group flex w-full cursor-pointer items-start gap-2 rounded-md border border-border bg-background/60 px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/50', className)}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      title="Copy"
    >
      <span className="flex-1">{text}</span>
      {done ? <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" /> : <CopyIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />}
    </button>
  );
}

const STATUS_TEXT = { off: 'Off', searching: 'Waiting for Claude…', connected: 'Connected' } as const;

/** Top-bar button: lets the Claude app work in Clausto through the Clausto connector. */
export function ClaudeButton() {
  const { enabled, status, working, activity, setEnabled } = useClaude();
  const desktop = isDesktop();
  const [cjsPath, setCjsPath] = useState(DEFAULT_CJS);
  // a copy of Clausto on another website (or a preview) is refused unless the user adds its address
  const foreignSite = !desktop && typeof location !== 'undefined' && !originAllowed(location.origin);
  return (
    <Popover>
      <Tip label={status === 'connected' ? (working ? `Claude: ${working}…` : 'Claude is connected') : 'Work with Claude'} side="bottom">
        <PopoverTrigger asChild>
          <Button variant={status === 'connected' ? 'active' : 'ghost'} size="sm" className="relative gap-1.5 text-[13px]" aria-label="Claude">
            {working ? <LoaderCircleIcon className="animate-spin" /> : <SparklesIcon />}
            <span className="max-sm:hidden">Claude</span>
            {enabled && (
              <span
                aria-hidden
                className={cn('absolute right-1 top-1 size-1.5 rounded-full', status === 'connected' ? 'bg-success' : 'animate-pulse bg-primary')}
              />
            )}
          </Button>
        </PopoverTrigger>
      </Tip>
      {/* header, switch and footer stay put; the steps scroll when the window is short */}
      <PopoverContent align="end" className="flex w-[min(380px,calc(100vw-1.5rem))] flex-col overflow-hidden p-0" aria-label="Work with Claude">
        <div className="flex shrink-0 items-start gap-3 border-b border-border p-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
            <SparklesIcon className="size-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Work with Claude</div>
            <p className="mt-0.5 text-xs text-muted-foreground">Ask Claude in the Claude app to build, animate and export here. You see every change and can undo it.</p>
          </div>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center justify-between gap-3 border-b border-border px-3.5 py-3">
          <span>
            <span className="block text-[13px] font-medium">Let Claude use Clausto</span>
            <span className={cn('flex items-center gap-1.5 text-xs', status === 'connected' ? 'text-success' : 'text-muted-foreground')}>
              <span className={cn('size-1.5 rounded-full', status === 'connected' ? 'bg-success' : status === 'searching' ? 'animate-pulse bg-primary' : 'bg-muted-foreground/50')} />
              {STATUS_TEXT[status]}
              {working && <span className="text-muted-foreground">· {working}…</span>}
            </span>
          </span>
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Let Claude use Clausto" />
        </label>
        {foreignSite && (
          <div className="grid shrink-0 gap-1.5 border-b border-border bg-warning/10 px-3.5 py-2.5 text-xs text-warning">
            <p className="m-0 flex gap-2">
              <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
              <span>The connector does not accept this address yet. Use the Clausto desktop app or website, or add this address under Other Clausto websites in the Clausto extension's settings:</span>
            </p>
            <Copyable text={location.origin} className="break-all font-mono text-[11px] text-foreground" />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs">
          {status !== 'connected' ? (
            <ol className="grid list-none gap-3 p-0">
              <li className="flex gap-2.5">
                <Step n={1} />
                <div className="grid flex-1 gap-1.5">
                  <span>
                    {desktop ? (
                      <>
                        Add the <b className="font-medium">Clausto connector</b> to the Claude desktop app, then click Install there.
                      </>
                    ) : (
                      <>
                        Get the <b className="font-medium">Clausto connector</b> and open the file: the Claude desktop app installs it.
                      </>
                    )}
                  </span>
                  <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void downloadAsset('clausto.mcpb')}>
                    {desktop ? <PlugIcon /> : <DownloadIcon />} {desktop ? 'Add to Claude' : 'clausto.mcpb'}
                  </Button>
                </div>
              </li>
              <li className="flex gap-2.5">
                <Step n={2} />
                <span className="flex-1">
                  Turn on <b className="font-medium">Let Claude use Clausto</b> above and keep this {desktop ? 'window' : 'tab'} open.
                  {!desktop && ' Use Chrome or Edge (Safari may block it). If the browser asks to connect to devices on your local network, click Allow.'}
                </span>
              </li>
              <li className="flex gap-2.5">
                <Step n={3} />
                <div className="grid flex-1 gap-1.5">
                  <span>Ask Claude, for example:</span>
                  {EXAMPLES.slice(0, 2).map((e) => (
                    <Copyable key={e} text={e} />
                  ))}
                </div>
              </li>
              <li className="mt-1 rounded-md bg-muted/60 p-2.5 text-muted-foreground">
                Using Claude Code? Get{' '}
                <button type="button" className="cursor-pointer text-primary hover:underline" onClick={() => void downloadAsset('clausto-connector.cjs').then((p) => p && setCjsPath(p))}>
                  clausto-connector.cjs
                </button>{' '}
                and run{cjsPath === DEFAULT_CJS ? ' (change the path if you saved it elsewhere)' : ''}:
                <Copyable className="mt-1.5 font-mono text-[11px]" text={`claude mcp add clausto -- node ${shellPath(cjsPath)}`} />
              </li>
            </ol>
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <span className="text-muted-foreground">Try asking Claude:</span>
                {EXAMPLES.map((e) => (
                  <Copyable key={e} text={e} />
                ))}
              </div>
              <div className="grid gap-1">
                <span className="text-muted-foreground">What Claude did</span>
                {activity.length ? (
                  <ul className="grid list-none gap-1 p-0" aria-label="Claude activity">
                    {activity.map((a, i) => (
                      <li key={a.at + ':' + i} className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-accent/50">
                        {a.ok ? <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" /> : <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{a.title}</span>
                          {a.note && <span className="block truncate text-muted-foreground">{a.note}</span>}
                        </span>
                        <time className="shrink-0 font-mono text-[10px] text-muted-foreground">{new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-muted-foreground">Nothing yet.</span>
                )}
              </div>
            </div>
          )}
        </div>
        <p className="shrink-0 border-t border-border px-3.5 py-2.5 text-[11px] text-muted-foreground">
          The connection stays on this computer. Claude sees only what it asks Clausto for: the molecule, results and pictures of the view.
        </p>
      </PopoverContent>
    </Popover>
  );
}

const Step = ({ n }: { n: number }) => <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">{n}</span>;

/** A small pill over the 3D view while Claude works, so its edits never look like they came from nowhere. */
export function ClaudeActivityPill() {
  const status = useClaude((c) => c.status);
  const working = useClaude((c) => c.working);
  const last = useClaude((c) => c.activity[0]);
  const [, tick] = useState(0);
  // hide the last result a few seconds after it came in
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => tick((n) => n + 1), 4000);
    return () => clearTimeout(t);
  }, [last]);
  const recent = !!last && Date.now() - last.at < 4000;
  if (status !== 'connected' || (!working && !recent)) return null;
  return (
    <div role="status" className="pointer-events-none absolute left-1/2 top-3 z-10 flex max-w-[min(420px,calc(100%-7rem))] -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-card/90 py-1 pl-2 pr-3 text-xs shadow-lg backdrop-blur animate-in fade-in-0">
      {working ? (
        <LoaderCircleIcon className="size-3.5 shrink-0 animate-spin text-primary" />
      ) : last!.ok ? (
        <CheckIcon className="size-3.5 shrink-0 text-success" />
      ) : (
        <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" />
      )}
      <SparklesIcon className="size-3.5 shrink-0 text-primary" />
      <span className="truncate">
        <span className="font-medium">Claude</span> <span className="text-muted-foreground">· {working ? `${working}…` : last!.title}</span>
      </span>
    </div>
  );
}
