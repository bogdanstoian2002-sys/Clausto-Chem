import { useEffect, useMemo, useRef, useState } from 'react';
import { BoxIcon, CheckIcon, GraduationCapIcon, PenToolIcon, PlayIcon, SearchIcon } from 'lucide-react';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import { LESSONS, SECTIONS, pageOf, type Lesson } from './lessons';
import { startLesson, useTour } from './tourStore';

/** The clip of a lesson: a few seconds of the app doing it, recorded by e2e/record-tutorials.mjs. */
export const clipUrl = (id: string) => `tutorials/${id}.mp4`;

const reduceMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A lesson's clip: plays while it is on screen (on hover only when the system asks for less motion). */
function Clip({ lesson }: { lesson: Lesson }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v || reduceMotion() || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) void v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.4 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, []);
  if (missing)
    return (
      <span className="lesson-clip lesson-clip-none" aria-hidden>
        <GraduationCapIcon className="size-7" />
      </span>
    );
  return (
    <span className="lesson-clip">
      <video
        ref={ref}
        src={clipUrl(lesson.id)}
        muted
        loop
        playsInline
        preload="metadata"
        aria-label={`A few seconds of “${lesson.title}”`}
        onError={() => setMissing(true)}
        onMouseEnter={(e) => reduceMotion() && void e.currentTarget.play().catch(() => {})}
        onMouseLeave={(e) => reduceMotion() && e.currentTarget.pause()}
      />
      <span className="lesson-play" aria-hidden>
        <PlayIcon className="size-4" />
      </span>
    </span>
  );
}

/**
 * The Tutorials window: every lesson as a card with a few seconds of the app doing it, on two pages, the 3D molecules
 * and the 2D drawings (it opens on the page of the tab being shown). Clicking one plays just that lesson; a tick says
 * it was gone through.
 */
export function Tutorials() {
  const open = useTour((s) => s.gallery);
  const seen = useTour((s) => s.seen);
  const set = useTour((s) => s.set);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<'3d' | '2d'>('3d');
  // open on the page of what is on screen: a drawing tab opens the 2D page
  useEffect(() => {
    if (open) setPage(useEditor.getState().drawing != null ? '2d' : '3d');
  }, [open]);
  const q = query.trim().toLowerCase();
  const matching = useMemo(() => LESSONS.filter((l) => !q || `${l.title} ${l.about}`.toLowerCase().includes(q)), [q]);
  const shown = matching.filter((l) => pageOf(l) === page);
  const elsewhere = matching.length - shown.length;
  const other = page === '3d' ? '2d' : '3d';
  const done = (l: Lesson) => l.steps.every((s) => seen.includes(s));
  const onPage = LESSONS.filter((l) => pageOf(l) === page);
  const finished = onPage.filter(done).length;
  return (
    <Dialog open={open} onOpenChange={(o) => set({ gallery: o })}>
      <DialogContent className="tutorials flex h-[90vh] w-[96vw] max-w-[1180px] flex-col gap-3 overflow-hidden p-0" aria-describedby="tutorials-desc">
        <div className="tutorials-head" data-drag-handle="">
          <div className="min-w-[240px] flex-1 basis-[320px]">
            <DialogTitle className="flex items-center gap-2">
              <GraduationCapIcon className="size-4 text-primary" /> Tutorials
            </DialogTitle>
            <DialogDescription id="tutorials-desc" className="mt-0.5 text-xs">
              One feature each, a few steps long. Click one to start it: it lights up what to press and can do it for you. {finished > 0 && `${finished} of ${onPage.length} on this page done.`}
            </DialogDescription>
          </div>
          <Tabs value={page} onValueChange={(v) => setPage(v as '3d' | '2d')}>
            <TabsList aria-label="Which part of Clausto">
              <TabsTrigger value="3d" id="tutorials-page-3d">
                <BoxIcon /> 3D molecules
              </TabsTrigger>
              <TabsTrigger value="2d" id="tutorials-page-2d">
                <PenToolIcon /> 2D drawings
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <label className="tutorials-search">
            <SearchIcon className="size-3.5" aria-hidden />
            <input id="tutorials-search" type="search" placeholder="Find a tutorial…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a tutorial" />
          </label>
        </div>
        <div className="tutorials-body" id="tutorials-list">
          {SECTIONS.map((sec) => {
            const lessons = shown.filter((l) => l.chapter === sec.id);
            if (!lessons.length) return null;
            return (
              <section key={sec.id} aria-labelledby={`tut-${sec.id}`}>
                <h3 id={`tut-${sec.id}`}>{sec.title}</h3>
                <div className="lesson-grid">
                  {lessons.map((l) => (
                    <button key={l.id} type="button" className="lesson-card" data-lesson={l.id} onClick={() => startLesson(l.id)}>
                      <Clip lesson={l} />
                      <span className="lesson-text">
                        <b>
                          {l.title}
                          {done(l) && <CheckIcon className="lesson-done size-3.5" aria-label="done" />}
                        </b>
                        <span className="muted">{l.about}</span>
                        <span className="lesson-steps">
                          {l.steps.length} step{l.steps.length === 1 ? '' : 's'}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
          {!shown.length && !elsewhere && <p className="muted p-6 text-center text-sm">No tutorial matches “{query}”.</p>}
          {q && elsewhere > 0 && (
            <p className="muted text-center text-xs">
              {shown.length ? 'Also ' : 'Nothing here, but '}
              <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setPage(other)}>
                {elsewhere} on the {other === '2d' ? '2D drawings' : '3D molecules'} page
              </button>
              .
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
