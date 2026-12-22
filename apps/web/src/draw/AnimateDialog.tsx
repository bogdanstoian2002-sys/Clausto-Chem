import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { FilmIcon, ImageIcon, PauseIcon, PlayIcon, RotateCcwIcon } from 'lucide-react';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { baseName, saveFile } from '../save';
import { useDraw } from './store';
import { DEFAULT_ANIM, type AnimOptions, type Effect, type Frames, animLength, buildFrames, paint, schemeGif, schemeMp4, schemeSlides } from './animate';
import { isEmptyDrawing } from './model';

/** The Animate window of the 2D side: the scheme building itself up, played here and saved as video, GIF or slides. */
export const useAnimate = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({ open: false, set: (open) => set({ open }) }));
export const openAnimate = () => useAnimate.getState().set(true);

const field = 'h-8 rounded-md border border-border bg-background px-2 text-[13px]';
const EFFECTS: [Effect, string][] = [
  ['fade', 'Fade in'],
  ['wipe', 'Wipe in, left to right'],
  ['appear', 'Appear'],
];

export function AnimateDialog() {
  const open = useAnimate((s) => s.open);
  const doc = useDraw((s) => s.doc);
  const [opts, setOpts] = useState<AnimOptions>(DEFAULT_ANIM);
  const [width, setWidth] = useState(1920);
  const [background, setBackground] = useState('#ffffff');
  const [frames, setFrames] = useState<Frames | null>(null);
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef({ t: 0, last: 0 });

  // the frames, made again when the drawing, the size or the background change (preview at most 960 px wide)
  useEffect(() => {
    if (!open || isEmptyDrawing(doc)) return;
    let alive = true;
    void buildFrames(doc, Math.min(width, 960), background === 'transparent' ? 'transparent' : background).then((f) => alive && setFrames(f));
    return () => {
      alive = false;
    };
  }, [open, doc, width, background]);

  const total = frames ? animLength(frames.steps.length, opts) : 0;
  // play
  useEffect(() => {
    if (!open || !frames) return;
    let raf = 0;
    const g = canvas.current?.getContext('2d');
    const tick = (now: number) => {
      const c = clock.current;
      if (playing) c.t += c.last ? (now - c.last) / 1000 : 0;
      c.last = now;
      if (c.t > total + 0.8) c.t = 0;
      if (g) paint(g, frames, Math.min(c.t, total), opts);
      setTime(Math.min(c.t, total));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clock.current.last = 0;
    };
  }, [open, frames, playing, opts, total]);

  const name = () => `${baseName(useEditor.getState().fileName) || 'scheme'}-animated`;
  const save = async (kind: 'mp4' | 'gif' | 'slides') => {
    setBusy(kind === 'mp4' ? 'Writing the video…' : kind === 'gif' ? 'Writing the GIF…' : 'Writing the slides…');
    try {
      const bg = background === 'transparent' && kind !== 'slides' ? '#ffffff' : background;
      const f = await buildFrames(useDraw.getState().doc, kind === 'gif' ? Math.min(width, 960) : width, bg);
      const progress = (p: number) => setBusy(`${kind === 'mp4' ? 'Writing the video' : 'Writing the GIF'}… ${Math.round(p * 100)}%`);
      const data = kind === 'mp4' ? await schemeMp4(f, opts, 30, progress) : kind === 'gif' ? await schemeGif(f, opts, 15, progress) : await schemeSlides(f);
      const file = `${name()}.${kind === 'slides' ? 'zip' : kind}`;
      const note = await saveFile(file, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
      useEditor.getState().say(note);
    } catch (e) {
      useEditor.getState().say(`Could not save it: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const n = frames?.steps.length ?? 0;
  return (
    <Dialog open={open} onOpenChange={(o) => useAnimate.getState().set(o)}>
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-[1000px] flex-col gap-3" aria-describedby="draw-animate-desc" id="draw-animate">
        <DialogTitle className="flex items-center gap-2">
          <FilmIcon className="size-4 text-primary" /> Animate the scheme
        </DialogTitle>
        <DialogDescription id="draw-animate-desc" className="text-xs">
          It builds itself up the way it is read: row by row, left to right, each arrow with its reagents and conditions, mechanism arrows one at a time, then the caption. Save it as a video for PowerPoint, a GIF, or one picture per step.
        </DialogDescription>
        {isEmptyDrawing(doc) ? (
          <p className="muted p-8 text-center text-sm">Draw something first.</p>
        ) : (
          <>
            <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-md border border-border bg-[repeating-conic-gradient(#e8e8e8_0_25%,#fff_0_50%)] bg-[length:16px_16px] p-2">
              <canvas ref={canvas} width={frames?.w ?? 16} height={frames?.h ?? 16} className="max-h-[52vh] max-w-full" style={{ aspectRatio: frames ? `${frames.w} / ${frames.h}` : undefined }} id="draw-animate-canvas" />
            </div>
            <div className="flex items-center gap-2">
              <Button size="icon-sm" variant="ghost" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} id="draw-animate-play">
                {playing ? <PauseIcon /> : <PlayIcon />}
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => (clock.current.t = 0)} aria-label="From the start">
                <RotateCcwIcon />
              </Button>
              <input type="range" className="flex-1" min={0} max={total || 1} step={0.01} value={time} onChange={(e) => ((clock.current.t = +e.target.value), setPlaying(false))} aria-label="Time" />
              <span className="w-24 text-right text-xs tabular-nums text-muted-foreground">
                {time.toFixed(1)} / {total.toFixed(1)} s · {n} step{n === 1 ? '' : 's'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">Comes in</span>
                <select className={field} value={opts.effect} onChange={(e) => setOpts({ ...opts, effect: e.target.value as Effect })} id="draw-animate-effect">
                  {EFFECTS.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">Each step</span>
                <input type="number" className={`${field} w-20`} min={0.2} max={10} step={0.1} value={+(opts.enter + opts.hold).toFixed(2)} onChange={(e) => {
                  const v = Math.max(0.2, +e.target.value || 1);
                  setOpts({ ...opts, enter: Math.min(opts.enter, v * 0.6), hold: v - Math.min(opts.enter, v * 0.6) });
                }} aria-label="Seconds per step" /> s
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">At the end</span>
                <input type="number" className={`${field} w-20`} min={0} max={20} step={0.5} value={opts.end} onChange={(e) => setOpts({ ...opts, end: Math.max(0, +e.target.value || 0) })} aria-label="Seconds at the end" /> s
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">Size</span>
                <select className={field} value={width} onChange={(e) => setWidth(+e.target.value)} aria-label="Width in pixels">
                  <option value={1280}>1280 px wide</option>
                  <option value={1920}>1920 px (Full HD)</option>
                  <option value={2560}>2560 px</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">Background</span>
                <select className={field} value={background} onChange={(e) => setBackground(e.target.value)} aria-label="Background">
                  <option value="#ffffff">White</option>
                  <option value="transparent">Transparent (slides only)</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">{busy ?? 'Save it:'}</span>
              <span className="ml-auto" />
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void save('slides')} id="draw-animate-slides">
                <ImageIcon /> One PNG per step (.zip)
              </Button>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void save('gif')} id="draw-animate-gif">
                GIF
              </Button>
              <Button size="sm" disabled={!!busy} onClick={() => void save('mp4')} id="draw-animate-mp4">
                <FilmIcon /> Video (.mp4)
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
