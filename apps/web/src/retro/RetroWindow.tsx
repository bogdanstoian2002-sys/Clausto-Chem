import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangleIcon, DownloadIcon, FileArchiveIcon, ImageIcon, LayersIcon, PenToolIcon, Settings2Icon, WaypointsIcon } from 'lucide-react';
import { useEditor } from '@clausto/viewport';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Switch } from '../components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group';
import { saveFile } from '../save';
import { describeOptions, safeName } from './files';
import { buildRouteFiles, drawScheme, openRouteCompounds, saveRouteZip, svgToPng } from './engine';
import { changeRetroOptions, useRetro } from './retroStore';
import { routeToDrawing } from '../draw/actions';

/**
 * The route Claude proposed, drawn as a scheme: forwards as the synthesis or backwards as the retrosynthetic
 * analysis, with what each step needs, what does not add up, and the files to check it with.
 */
export function RetroWindow() {
  const shown = useRetro((s) => s.shown);
  const show = useRetro((s) => s.show);
  const progress = useRetro((s) => s.progress);
  const [view, setView] = useState<'synthesis' | 'retro'>('synthesis');
  const [colour, setColour] = useState(false);
  const [names, setNames] = useState(true);
  const [svg, setSvg] = useState<{ svg: string; width: number; height: number } | null>(null);
  const [room, setRoom] = useState(0);
  const [tall, setTall] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shown) return;
    let live = true;
    // rows wrap to the window (a phone gets a taller, narrower scheme rather than a tiny one)
    const width = room ? Math.max(300, Math.min(1000, room - 24)) : 900;
    drawScheme(shown.checked, { view, colour, names, width })
      .then((s) => live && setSvg(s))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [shown?.checked, view, colour, names, Math.round(room / 40)]);

  // the dialog's content mounts a render after it opens, so the size is watched from the element's own ref
  const watch = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => {
      setRoom(el.clientWidth);
      setTall(el.clientHeight);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    observer.current = ro;
    measure();
  }, []);

  // the files are written as soon as the route is shown, so the window can say what they hold
  useEffect(() => {
    if (!shown || shown.built || shown.options.output === 'scheme') return;
    setBusy('Writing the files…');
    buildRouteFiles(shown)
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(null));
  }, [shown]);

  if (!shown) return null;
  const { checked, options, built } = shown;
  const target = checked.compounds[checked.target];
  const stem = `${safeName(target.name)}-${view === 'retro' ? 'retrosynthesis' : 'synthesis'}`;
  const run = async (what: string, job: () => Promise<unknown>) => {
    setBusy(what);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const count = (dir: string) => built?.files.filter((f) => f.name.includes(`/${dir}/`)).length ?? 0;
  const tsWritten = built?.ts.filter((t) => t.written) ?? [];

  return (
    <Dialog open onOpenChange={(v) => !v && show(null)}>
      <DialogContent className="flex h-[90vh] w-[96vw] max-w-6xl flex-col gap-0 p-0" aria-describedby="retro-desc" id="retro-window" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-3 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <WaypointsIcon className="size-4 text-primary" /> Synthesis of {target.name}
          </DialogTitle>
          <DialogDescription id="retro-desc" className="mt-0.5 text-xs">
            {checked.steps.length} step{checked.steps.length === 1 ? '' : 's'}, {checked.compounds.filter((c) => c.number !== null).length} numbered compounds. A route Claude proposed: check it against the literature before the lab.
          </DialogDescription>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2">
          <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v as 'synthesis' | 'retro')} aria-label="Scheme" id="retro-view" className="grid grid-cols-2">
            <ToggleGroupItem value="synthesis" id="retro-view-synthesis" className="px-3 text-xs" title="Forwards, as it is run: reagents over the arrows, conditions under them">
              Synthesis
            </ToggleGroupItem>
            <ToggleGroupItem value="retro" id="retro-view-retro" className="px-3 text-xs" title="Backwards from the target: each open arrow is a disconnection">
              Retrosynthesis
            </ToggleGroupItem>
          </ToggleGroup>
          <label className="flex items-center gap-1.5 text-xs" title="Heteroatoms in colour; most journals print them black">
            <Switch checked={colour} onCheckedChange={setColour} id="retro-colour" /> Colour
          </label>
          <label className="flex items-center gap-1.5 text-xs" title="Names under the compound numbers">
            <Switch checked={names} onCheckedChange={setNames} id="retro-names" /> Names
          </label>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" id="retro-svg" disabled={!svg} onClick={() => svg && void run('Saving…', async () => useEditor.getState().say(await saveFile(`${stem}.svg`, svg.svg)))} title="The scheme as an SVG: sharp at any size in PowerPoint, Word or Inkscape">
              <DownloadIcon /> SVG
            </Button>
            <Button size="sm" variant="outline" id="retro-png" disabled={!svg} onClick={() => svg && void run('Saving…', async () => useEditor.getState().say(await saveFile(`${stem}.png`, await (await svgToPng(svg.svg, 3)).arrayBuffer())))} title="The scheme as a picture, three times this size">
              <ImageIcon /> PNG
            </Button>
            {options.output !== 'scheme' && (
              <Button size="sm" variant="outline" id="retro-tabs" disabled={!!busy} onClick={() => void run('Opening the compounds…', async () => useEditor.getState().say(`Opened ${await openRouteCompounds(shown)} tabs: every compound, and every step as reactants then product. Close this window to see them.`))} title="Every numbered compound in its own tab, in 3D, and every step as one scene: reactants, then product">
                <LayersIcon /> Open in tabs
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              id="retro-edit-drawing"
              onClick={() => {
                const c = shown.checked;
                show(null);
                void routeToDrawing(c, (i) => c.route.literature !== 'not checked' && c.steps[i]?.step.literature?.found === false).catch((e) => useEditor.getState().say(`Could not turn the route into a drawing: ${(e as Error).message}`));
              }}
              title="The scheme as a 2D drawing you can edit: move things, restyle it, add a caption, export it for the paper"
            >
              <PenToolIcon /> Edit as a drawing
            </Button>
            <Button size="sm" variant="outline" id="retro-change" onClick={changeRetroOptions} title="Scheme, XYZ files or both; ready to run or not; method and solvent">
              <Settings2Icon /> Change…
            </Button>
            <Button size="sm" variant="default" id="retro-save" disabled={!!busy} onClick={() => void run('Saving the files…', () => saveRouteZip(useRetro.getState().shown ?? shown))} title="Everything in one .zip: the schemes (SVG and PNG), the structures, the inputs, the README">
              <FileArchiveIcon /> Save all (.zip)
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-white p-3" id="retro-scheme" ref={watch}>
          {svg ? (
            <div className="retro-svg mx-auto cursor-default select-none [&>svg]:h-auto [&>svg]:w-full [&_text]:cursor-default" style={{ maxWidth: Math.round(Math.max(Math.min(svg.width * 1.4, tall > 100 ? ((tall - 24) * svg.width) / svg.height : Infinity), Math.min(svg.width, room - 24))) }} dangerouslySetInnerHTML={{ __html: svg.svg }} />
          ) : (
            <p className="p-6 text-center text-sm text-neutral-500">Drawing…</p>
          )}
        </div>

        <div className="panel max-h-[32%] shrink-0 space-y-2 overflow-y-auto border-t border-border px-4 py-3 text-xs" id="retro-info">
          {error && (
            <p className="flex gap-1.5 text-amber-500" id="retro-error">
              <AlertTriangleIcon className="mt-px size-3.5 shrink-0" /> {error}
            </p>
          )}
          {checked.warnings.length > 0 && (
            <ul className="space-y-1 text-amber-500" id="retro-warnings">
              {checked.warnings.map((w) => (
                <li key={w} className="flex gap-1.5">
                  <AlertTriangleIcon className="mt-px size-3.5 shrink-0" /> {w}
                </li>
              ))}
            </ul>
          )}
          <p id="retro-what">
            <span className="font-medium">You get:</span> {describeOptions(options)}.{' '}
            {busy ? (
              <span className="text-muted-foreground">{busy === 'Writing the files…' ? (progress ?? busy) : busy}</span>
            ) : (
              built && (
                <span className="text-muted-foreground">
                  {[count('structures') && `${count('structures')} structures`, count('inputs') && `${count('inputs')} inputs`, tsWritten.length && (options.ready ? `${tsWritten.length} transition-state search${tsWritten.length === 1 ? '' : 'es'}` : `the two ends of ${tsWritten.length} step${tsWritten.length === 1 ? '' : 's'} for a transition-state search`), 'a README'].filter(Boolean).join(', ')}.
                </span>
              )
            )}
          </p>
          {checked.route.literature === 'not checked' ? (
            <p className="text-muted-foreground" id="retro-literature">
              Quick estimate: the literature was not checked for these steps.
            </p>
          ) : (
            checked.steps.some((s) => s.step.literature) && (
              <ul className="space-y-0.5" id="retro-literature">
                {checked.steps.map((s) => {
                  const lit = s.step.literature;
                  if (!lit) return null;
                  return (
                    <li key={s.index} className={lit.found ? 'text-muted-foreground' : 'text-amber-500'}>
                      Step {s.index + 1}: {lit.found ? <>literature: {lit.reference || 'found'}</> : <>† no literature precedent found: the best option proposed, check it</>}
                      {lit.note ? ` (${lit.note})` : ''}.
                    </li>
                  );
                })}
              </ul>
            )
          )}
          {built && built.ts.length > 0 && options.output !== 'scheme' && (
            <ul className="space-y-0.5 text-muted-foreground" id="retro-ts-list">
              {built.ts.map((t) => (
                <li key={t.step}>
                  Step {t.step}: {t.written ? `${options.ready ? 'transition-state search written' : 'both ends written, atoms paired, ready for a transition-state search'}${t.formed?.length ? `; forms ${t.formed.join(', ')}` : ''}${t.broken?.length ? `; breaks ${t.broken.join(', ')}` : ''}.${t.why ? ` ${t.why}` : ''}` : `no transition-state search: ${t.why}.`}
                </li>
              ))}
            </ul>
          )}
          {built && built.notes.length > 0 && (
            <ul className="space-y-0.5 text-muted-foreground">
              {built.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
