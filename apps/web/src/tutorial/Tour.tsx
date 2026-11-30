import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, GraduationCapIcon, ListIcon, SparklesIcon, XIcon } from 'lucide-react';
import { CHAPTERS, STEPS, type TourStep } from './steps';
import { useTour, visible } from './tourStore';

/** **bold** and `code` inside a line. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, k) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <b key={k}>{part.slice(2, -2)}</b>;
    if (/^`[^`]+`$/.test(part)) return <code key={k}>{part.slice(1, -1)}</code>;
    return <Fragment key={k}>{part}</Fragment>;
  });
}

/** Paragraphs (blank line between) and "• " list items. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n\n+/).map((para, k) => {
        const lines = para.split('\n');
        const items = lines.filter((l) => l.startsWith('• '));
        if (items.length && items.length === lines.filter((l) => l.trim()).length) {
          return (
            <ul key={k}>
              {items.map((l, j) => (
                <li key={j}>{inline(l.slice(2))}</li>
              ))}
            </ul>
          );
        }
        // a lead-in line followed by list items
        const lead = lines.filter((l) => !l.startsWith('• '));
        return (
          <Fragment key={k}>
            {lead.length > 0 && <p>{inline(lead.join(' '))}</p>}
            {items.length > 0 && (
              <ul>
                {items.map((l, j) => (
                  <li key={j}>{inline(l.slice(2))}</li>
                ))}
              </ul>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

type Box = { left: number; top: number; width: number; height: number };
const same = (a: Box | null, b: Box | null) => (!a || !b ? a === b : Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);

/** Where the card goes: beside the target on the preferred side when it fits, else another side, else the middle. */
function placeCard(t: Box | null, side: TourStep['side'], w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const m = 10;
  const gap = 14;
  const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi));
  if (!t) return { left: (vw - w) / 2, top: Math.max(m, (vh - h) / 2) };
  const fits = {
    right: t.left + t.width + gap + w <= vw - m,
    left: t.left - gap - w >= m,
    bottom: t.top + t.height + gap + h <= vh - m,
    top: t.top - gap - h >= m,
  };
  const order = [side, 'right', 'left', 'bottom', 'top'].filter(Boolean) as (keyof typeof fits)[];
  const pick = order.find((o) => fits[o]);
  const midX = clamp(t.left + t.width / 2 - w / 2, m, vw - w - m);
  const midY = clamp(t.top + t.height / 2 - h / 2, m, vh - h - m);
  if (pick === 'right') return { left: t.left + t.width + gap, top: midY };
  if (pick === 'left') return { left: t.left - gap - w, top: midY };
  if (pick === 'bottom') return { left: midX, top: t.top + t.height + gap };
  if (pick === 'top') return { left: midX, top: t.top - gap - h };
  // nowhere beside it (a big target): bottom right corner, over the target
  return { left: vw - w - m, top: vh - h - m };
}

/**
 * The tutorial: a card that explains one thing at a time and a highlight around what it is about. Nothing is blocked:
 * the user can press the highlighted control (or anything else) while the card is up.
 */
export function Tour() {
  const { open, index, seen, set } = useTour();
  const step = STEPS[Math.min(index, STEPS.length - 1)];
  const [target, setTarget] = useState<Box | null>(null);
  const [cardSize, setCardSize] = useState({ w: 360, h: 260 });
  const [view, setView] = useState({ w: typeof window === 'undefined' ? 1280 : window.innerWidth, h: typeof window === 'undefined' ? 800 : window.innerHeight });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [chapters, setChapters] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const auto = useRef<ReturnType<typeof setTimeout> | null>(null);

  // enter the step: set the app up for it
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setDone(false);
    setChapters(false);
    const r = step.enter?.();
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      setBusy(true);
      void (r as Promise<unknown>).finally(() => alive && setBusy(false));
    }
    return () => {
      alive = false;
      step.leave?.();
      if (auto.current) clearTimeout(auto.current);
    };
  }, [open, step]);

  // follow the target on screen, and watch for the task being done
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    let last: Box | null = null;
    let wasDone = false;
    const tick = () => {
      const el = step.target ? visible(step.target) : null;
      const r = el?.getBoundingClientRect();
      const box = r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
      if (!same(box, last)) {
        last = box;
        setTarget(box);
      }
      if (step.done && !wasDone) {
        let ok = false;
        try {
          ok = step.done();
        } catch {
          ok = false;
        }
        if (ok) {
          wasDone = true;
          setDone(true);
          // move on by itself after a moment, so the tick is seen
          auto.current = setTimeout(() => {
            const s = useTour.getState();
            if (s.open && STEPS[s.index]?.id === step.id && s.index < STEPS.length - 1) s.set({ index: s.index + 1, seen: [...new Set([...s.seen, step.id])] });
          }, 900);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [open, step]);

  useLayoutEffect(() => {
    const c = card.current;
    if (!c) return;
    const w = c.offsetWidth;
    const h = c.offsetHeight;
    if (Math.abs(w - cardSize.w) > 1 || Math.abs(h - cardSize.h) > 1) setCardSize({ w, h });
  });

  if (!open) return null;
  const chapterIndex = CHAPTERS.findIndex((c) => c.id === step.chapter);
  const chapter = CHAPTERS[chapterIndex];
  const inChapter = STEPS.filter((s) => s.chapter === step.chapter);
  const at = inChapter.findIndex((s) => s.id === step.id);
  const go = (i: number) => {
    const s = useTour.getState();
    set({ index: Math.max(0, Math.min(STEPS.length - 1, i)), seen: i > s.index ? [...new Set([...s.seen, step.id])] : s.seen });
  };
  const nextChapter = STEPS.findIndex((s, i) => i > index && s.chapter !== step.chapter);
  const last = index === STEPS.length - 1;
  const narrow = view.w < 640;
  const pos = narrow ? { left: 8, top: view.h - cardSize.h - 8 } : placeCard(target, step.side, cardSize.w, cardSize.h, view.w, view.h);
  const pad = 6;

  return createPortal(
    <div className="tour" data-tour-layer="">
      {target && (
        <div
          className="tour-spot"
          aria-hidden
          style={{ left: target.left - pad, top: target.top - pad, width: target.width + pad * 2, height: target.height + pad * 2 }}
        />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal={false}
        aria-labelledby="tour-title"
        id="tour-card"
        data-tour-card=""
        style={{ left: pos.left, top: Math.max(8, pos.top), width: narrow ? view.w - 16 : undefined }}
      >
        <div className="tour-head">
          <GraduationCapIcon className="size-4 text-primary" aria-hidden />
          <span className="tour-chapter">
            {chapterIndex}. {chapter?.title}
            <span className="muted"> · {at + 1} of {inChapter.length}</span>
          </span>
          <button type="button" className="tour-icon" onClick={() => setChapters(!chapters)} aria-expanded={chapters} aria-label="Chapters" title="Jump to a chapter">
            <ListIcon className="size-4" />
          </button>
          <button type="button" className="tour-icon" id="tour-close" onClick={() => set({ open: false })} aria-label="Leave the tutorial" title="Leave the tutorial (Tutorial in the top bar brings you back here)">
            <XIcon className="size-4" />
          </button>
        </div>
        {chapters ? (
          <ol className="tour-chapters" aria-label="Chapters">
            {CHAPTERS.map((c, k) => {
              const first = STEPS.findIndex((s) => s.chapter === c.id);
              const all = STEPS.filter((s) => s.chapter === c.id);
              const finished = all.every((s) => seen.includes(s.id));
              return (
                <li key={c.id}>
                  <button type="button" className={c.id === step.chapter ? 'on' : ''} onClick={() => go(first)}>
                    <span className="tour-num">{finished ? <CheckIcon className="size-3.5" /> : k}</span>
                    <span>
                      <b>{c.title}</b>
                      <span className="muted">{c.about}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <>
            <h2 id="tour-title">{step.title}</h2>
            <div className="tour-text">
              <Rich text={step.text} />
            </div>
            {step.target && !target && !busy && <p className="tour-missing muted">Its part of the screen is not showing right now; Next moves on.</p>}
            {(step.task || step.doIt) && (
              <div className={`tour-task${done ? ' done' : ''}`}>
                {step.task && (
                  <span className="tour-task-text">
                    {done ? <CheckIcon className="size-4" /> : <span className="tour-dot" />}
                    {done ? 'Done' : step.task}
                  </span>
                )}
                {step.doIt && !done && (
                  <button
                    type="button"
                    className="tour-doit"
                    id="tour-doit"
                    disabled={busy}
                    onClick={() => {
                      const r = step.doIt!.run();
                      if (r && typeof (r as Promise<unknown>).then === 'function') {
                        setBusy(true);
                        void (r as Promise<unknown>).finally(() => setBusy(false));
                      }
                    }}
                  >
                    <SparklesIcon className="size-3.5" /> {step.doIt.label}
                  </button>
                )}
              </div>
            )}
            {busy && <p className="tour-missing muted">Getting it ready…</p>}
          </>
        )}
        <div className="tour-nav">
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} id="tour-back">
            <ChevronLeftIcon className="size-4" /> Back
          </button>
          <span className="tour-progress" aria-label={`Step ${index + 1} of ${STEPS.length}`}>
            <span style={{ width: `${((index + 1) / STEPS.length) * 100}%` }} />
          </span>
          {nextChapter > 0 && !last && (
            <button type="button" className="tour-skip" onClick={() => go(nextChapter)} title="Skip the rest of this chapter">
              Skip
            </button>
          )}
          {last ? (
            <button type="button" className="tour-next" id="tour-next" onClick={() => set({ open: false, index: 0, seen: [...new Set([...seen, step.id])] })}>
              Finish
            </button>
          ) : (
            <button type="button" className={`tour-next${done ? ' pulse' : ''}`} id="tour-next" onClick={() => go(index + 1)}>
              Next <ChevronRightIcon className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
