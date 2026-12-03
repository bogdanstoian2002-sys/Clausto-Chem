import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CrosshairIcon, EyeIcon, SparklesIcon, XIcon } from 'lucide-react';
import { type SelectedPart, focusActive, useEditor, useFocus, usePartOffer } from '@clausto/viewport';
import { Button } from './components/ui/button';

/**
 * Work on one part alone: hide what is not the part (one undo step, Alt+H or "Show everything" brings it back) and
 * keep the part selected without its glow, since everything left on screen is the part.
 */
export function workOnPart(part: SelectedPart) {
  const st = useEditor.getState();
  const keep = new Set(part.keep);
  const hide = st.mol.atoms.flatMap((a, i) => (!a.hidden && !keep.has(i) ? [i] : []));
  const selection = [...st.selection];
  if (hide.length) st.setHidden(hide, true);
  const after = useEditor.getState();
  useFocus.getState().set({ tab: after.activeTab, name: part.name, atoms: selection, hid: hide, count: after.mol.atoms.length, highlight: false });
  usePartOffer.getState().set(null);
  after.say(`Working on ${part.name} only${hide.length ? ` (${hide.length} other atom${hide.length === 1 ? '' : 's'} hidden)` : ''}. It stays selected, not highlighted; Alt+H shows everything again.`);
}

/** End working on a part alone: show what was hidden for it and drop the selection. */
export function showEverything() {
  const st = useEditor.getState();
  const f = useFocus.getState();
  const back = f.tab === st.activeTab && f.count === st.mol.atoms.length ? f.hid.filter((i) => st.mol.atoms[i]?.hidden) : [];
  if (back.length) st.setHidden(back, false);
  useEditor.setState({ selection: [] });
  f.clear();
  st.say(back.length ? `Showing everything again (${back.length} atoms)` : 'Showing everything');
}

/** The question after a click on the empty view with a whole part selected: work on it alone, or deselect. */
export function PartOffer() {
  const offer = usePartOffer((s) => s.offer);
  const selection = useEditor((s) => s.selection);
  const tab = useEditor((s) => s.activeTab);
  const mol = useEditor((s) => s.mol);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const first = useRef(true);
  // anything else happening (a new selection, an edit, another tab) answers the question
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    usePartOffer.getState().set(null);
  }, [selection, tab, mol]);
  useEffect(() => {
    if (!offer) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        usePartOffer.getState().set(null);
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [offer]);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.offsetParent as HTMLElement | null;
    if (!offer || !el || !host) return setPos(null);
    const r = host.getBoundingClientRect();
    const left = Math.min(Math.max(8, offer.x - r.left + 10), r.width - el.offsetWidth - 8);
    const top = Math.min(Math.max(8, offer.y - r.top + 10), r.height - el.offsetHeight - 8);
    setPos({ left, top });
  }, [offer]);
  if (!offer || offer.tab !== tab) return null;
  return (
    <div
      ref={ref}
      id="part-offer"
      role="dialog"
      aria-label={`${offer.name} is selected`}
      className="part-offer"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden', left: 0, top: 0 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="part-offer-title">
        <span className="truncate">
          <b>{offer.name}</b> is selected
        </span>
        <button type="button" className="icon-btn" aria-label="Close (keep the selection)" title="Close and keep the selection (Esc)" onClick={() => usePartOffer.getState().set(null)}>
          <XIcon className="size-3.5" />
        </button>
      </div>
      <button type="button" id="part-offer-only" className="part-offer-choice" onClick={() => workOnPart(offer)}>
        <CrosshairIcon className="size-4 text-primary" />
        <span>
          <span className="block font-medium">Only work on {offer.name}</span>
          <span className="block text-muted-foreground">
            {offer.hides ? `Hides the other ${offer.hides} atom${offer.hides === 1 ? '' : 's'}; ` : 'Nothing else to hide; '}
            it stays selected, not highlighted
          </span>
        </span>
      </button>
      <button
        type="button"
        id="part-offer-deselect"
        className="part-offer-choice"
        onClick={() => {
          usePartOffer.getState().set(null);
          useEditor.getState().clearSelection();
        }}
      >
        <XIcon className="size-4 text-muted-foreground" />
        <span className="block font-medium">Deselect</span>
      </button>
    </div>
  );
}

/** While one part is worked on alone: its name, its glow on or off, and the way back to everything. */
export function FocusBar() {
  const focus = useFocus();
  const active = useEditor((s) => focusActive(focus, s.activeTab, s.mol, s.selection));
  if (!active) return null;
  return (
    <div className="focus-bar pointer-events-auto" id="focus-bar" role="group" aria-label={`Working on ${focus.name} only`}>
      <CrosshairIcon className="size-3.5 text-primary" />
      <span className="truncate">
        Working on <b>{focus.name}</b> only
      </span>
      <Button
        size="sm"
        variant={focus.highlight ? 'active' : 'ghost'}
        id="focus-glow"
        aria-pressed={focus.highlight}
        title={focus.highlight ? 'Stop lighting up the part' : 'Light up the part as a selection'}
        onClick={() => focus.set({ highlight: !focus.highlight })}
      >
        <SparklesIcon /> Highlight
      </Button>
      <Button size="sm" variant="ghost" id="focus-show-all" title="Show what was hidden and deselect (Alt+H shows every hidden atom)" onClick={showEverything}>
        <EyeIcon /> Show everything
      </Button>
    </div>
  );
}
