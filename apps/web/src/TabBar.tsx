import { useEffect, useRef, useState } from 'react';
import { type TabInfo, openTabs, useEditor } from '@clausto/viewport';
import { AtomIcon, BoxIcon, ChartLineIcon, PenToolIcon, PlusIcon, XIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { saveDrawing } from './draw/actions';
import { Button } from './components/ui/button';
import { Tip } from './components/ui/tooltip';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { saveMolecule } from './save';
import { cn } from './lib/utils';

const DRAG_TYPE = 'application/x-clausto-tab';

/** Ask before closing a tab with unsaved edits, from anywhere (File menu, search, the tab bar). */
export function requestCloseTab(id?: number) {
  window.dispatchEvent(new CustomEvent('clausto:close-tab', { detail: id ?? useEditor.getState().activeTab }));
}

/**
 * Open molecules as tabs above the 3D view, like a browser: click to switch, middle-click or × to close,
 * drag to reorder, + for a new empty molecule. Each tab keeps its own molecule, undo history, selection,
 * keyframes, Gaussian output and camera.
 */
export function TabBar() {
  const s = useEditor();
  const tabs = openTabs(s);
  const [closing, setClosing] = useState<TabInfo | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  const ask = (t: TabInfo) => (t.unsaved ? setClosing(t) : useEditor.getState().closeTab(t.id));

  useEffect(() => {
    const onClose = (e: Event) => {
      const id = (e as CustomEvent<number>).detail;
      const t = openTabs(useEditor.getState()).find((x) => x.id === id);
      if (t) ask(t);
    };
    window.addEventListener('clausto:close-tab', onClose);
    return () => window.removeEventListener('clausto:close-tab', onClose);
  }, []);

  // keep the shown tab in view when there are more tabs than fit
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [s.activeTab, tabs.length]);

  const saveThenClose = async (t: TabInfo) => {
    const st = useEditor.getState();
    if (st.activeTab !== t.id) st.switchTab(t.id);
    if (t.drawing) await saveDrawing();
    else useEditor.getState().say(await saveMolecule('gjf'));
    setClosing(null);
    const now = useEditor.getState();
    if (t.drawing ? !now.drawingUnsaved : !now.unsaved) now.closeTab(t.id);
  };

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const go = (j: number) => {
      const t = tabs[(j + tabs.length) % tabs.length];
      useEditor.getState().switchTab(t.id);
      requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab="${t.id}"]`)?.focus());
    };
    if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(tabs.length - 1);
    else if (e.key === 'Delete') ask(tabs[i]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="tabbar flex h-9 min-w-0 items-stretch border-b border-border bg-card/70 [grid-area:tabs]">
      <div
        ref={strip}
        role="tablist"
        aria-label="Open molecules"
        className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
          e.preventDefault();
          e.stopPropagation();
          // drop before the tab under the pointer (or after the last one)
          const els = [...(strip.current?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])];
          const at = els.findIndex((el) => {
            const r = el.getBoundingClientRect();
            return e.clientX < r.left + r.width / 2;
          });
          setDropAt(at < 0 ? els.length : at);
        }}
        onDragLeave={() => setDropAt(null)}
        onDrop={(e) => {
          const id = Number(e.dataTransfer.getData(DRAG_TYPE));
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          const from = tabs.findIndex((t) => t.id === id);
          if (dropAt !== null && from >= 0) useEditor.getState().moveTab(id, dropAt > from ? dropAt - 1 : dropAt);
          setDropAt(null);
        }}
      >
        {tabs.map((t, i) => {
          const on = t.id === s.activeTab;
          const Icon = t.drawing ? PenToolIcon : t.log ? ChartLineIcon : AtomIcon;
          return (
            <div
              key={t.id}
              data-tab={t.id}
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              title={`${t.fileName}${t.unsaved ? ' (unsaved edits)' : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, String(t.id));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => setDropAt(null)}
              onClick={() => useEditor.getState().switchTab(t.id)}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                ask(t);
              }}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                'group relative flex max-w-56 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 border-r border-border pr-1 pl-3 text-[12.5px] outline-none select-none',
                'focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
                on ? 'bg-stage text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                dropAt === i && 'shadow-[inset_2px_0_0_var(--primary)]',
                dropAt === tabs.length && i === tabs.length - 1 && 'shadow-[inset_-2px_0_0_var(--primary)]',
              )}
            >
              {on && <span className="absolute inset-x-0 top-0 h-0.5 bg-primary" aria-hidden />}
              {/* the shown tab runs into the 3D view below it */}
              {on && <span className="absolute inset-x-0 -bottom-px h-px bg-stage" aria-hidden />}
              <Icon className={cn('size-3.5 shrink-0', on ? 'text-primary' : 'opacity-70')} aria-hidden />
              <span className="truncate">{t.fileName}</span>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Close ${t.fileName}`}
                title={t.unsaved ? 'Unsaved edits. Close…' : 'Close (middle-click)'}
                className="relative grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  ask(t);
                }}
              >
                {t.unsaved ? (
                  <>
                    <span className="size-2 rounded-full bg-primary group-hover:hidden" aria-hidden />
                    <XIcon className="hidden size-3.5 group-hover:block" />
                  </>
                ) : (
                  <XIcon className={cn('size-3.5', !on && 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')} />
                )}
              </button>
            </div>
          );
        })}
      </div>
      <DropdownMenu>
        <Tip label="New tab: a 3D molecule or a 2D drawing" side="bottom">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="mx-1 my-auto shrink-0" aria-label="New tab" id="new-tab">
              <PlusIcon />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuItem onSelect={() => useEditor.getState().newTab()} id="new-tab-3d">
            <BoxIcon />
            <span className="flex flex-col">
              <span>New molecule (3D)</span>
              <span className="text-[11px] text-muted-foreground">Build, calculate, look at results</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => useEditor.getState().newDrawing()} id="new-tab-2d">
            <PenToolIcon />
            <span className="flex flex-col">
              <span>New drawing (2D)</span>
              <span className="text-[11px] text-muted-foreground">Structures and schemes as in a paper</span>
            </span>
            <DropdownMenuShortcut>Ctrl Alt N</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)}>
        <DialogContent className="max-w-md">
          <DialogTitle>Close {closing?.fileName}?</DialogTitle>
          <DialogDescription>It has edits that are not saved. Closing the tab loses them, and undo can't bring them back.</DialogDescription>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setClosing(null)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => closing && void saveThenClose(closing)}>
              {closing?.drawing ? 'Save .c2d, then close' : 'Save .gjf, then close'}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (closing) useEditor.getState().closeTab(closing.id);
                setClosing(null);
              }}
            >
              Close without saving
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
