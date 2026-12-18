import { create } from 'zustand';
import { MoleculePreview, tabMolecule, useEditor } from '@clausto/viewport';
import { formula } from '@clausto/core';
import { ArrowLeftRightIcon, Columns2Icon, PenToolIcon, XIcon } from 'lucide-react';
import { useSideViews } from './draw/SideViews';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from './components/ui/dropdown-menu';

/**
 * Split screen: a second 3D view beside the main one with another open tab's structure, to compare two molecules
 * (aspirin and N-methylaniline, a reactant and its transition state…). The main view stays the one you edit; switch
 * to the other tab and the two swap sides.
 */
export const useSplit = create<{ tab: number | null; show: (tab: number | null) => void }>((set, get) => ({
  tab: null,
  show: (tab) => {
    const opening = (get().tab === null) !== (tab === null);
    set({ tab });
    // the main view just got narrower or wider: fit the molecule again once it has its new size
    if (opening) setTimeout(() => useEditor.getState().requestFrame(), 150);
  },
}));

// switching to the tab shown on the right swaps the two: the one you left goes to the right
useEditor.subscribe((s, prev) => {
  const { tab } = useSplit.getState();
  if (tab === null) return;
  if (!s.tabs.some((t) => t.id === tab)) useSplit.setState({ tab: null });
  else if (s.activeTab !== prev.activeTab && s.activeTab === tab) useSplit.setState({ tab: prev.activeTab });
});

const nameOf = (fileName: string) => fileName.replace(/\.(gjf|com|xyz|mol|sdf|log|out|fchk|fch)$/i, '');

/** The second view, right half of the 3D area. */
export function SplitPane() {
  const tab = useSplit((s) => s.tab);
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.activeTab);
  const style = useEditor((s) => s.style);
  if (tab === null || tab === active) return null;
  const info = tabs.find((t) => t.id === tab);
  const mol = tabMolecule(tab);
  if (!info || !mol) return null;
  const others = tabs.filter((t) => t.id !== active);
  return (
    <section className="split-pane" id="split-pane" aria-label={`Second view: ${info.fileName}`}>
      <div className="split-head">
        <Columns2Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {others.length > 1 ? (
          <select aria-label="Structure in the second view" value={tab} onChange={(e) => useSplit.getState().show(+e.target.value)}>
            {others.map((t) => (
              <option key={t.id} value={t.id}>
                {nameOf(t.fileName)}
              </option>
            ))}
          </select>
        ) : (
          <b className="truncate" title={info.fileName}>
            {nameOf(info.fileName)}
          </b>
        )}
        <span className="muted truncate">{mol.atoms.length ? formula(mol, mol.atoms.map((_, i) => i)) : 'empty'}</span>
        <button type="button" className="split-btn ml-auto" onClick={() => useEditor.getState().switchTab(tab)} title="Edit this one: it goes to the main view and the current one comes here" aria-label="Swap the two views">
          <ArrowLeftRightIcon className="size-3.5" />
        </button>
        <button type="button" className="split-btn" id="split-close" onClick={() => useSplit.getState().show(null)} title="Close the second view" aria-label="Close the second view">
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="split-canvas">
        <MoleculePreview mol={mol} style={style} frameKey={tab} />
      </div>
      <span className="split-hint">Turn and zoom with the mouse · edit in the main view (⇄ swaps)</span>
    </section>
  );
}

/** Menu items: show another open tab beside the main view, or close the second view. */
export function SplitMenuItems() {
  const tab = useSplit((s) => s.tab);
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.activeTab);
  const others = tabs.filter((t) => t.id !== active);
  const flat = useSideViews((s) => s.flat2d);
  const hasAtoms = useEditor((s) => s.mol.atoms.length > 0);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        id="view-flat-2d"
        disabled={!hasAtoms && !flat}
        onSelect={() => {
          if (!flat) useSplit.getState().show(null);
          useSideViews.getState().set({ flat2d: !flat });
        }}
      >
        <PenToolIcon /> {flat ? 'Close the 2D structure' : 'Show the 2D structure beside it'}
      </DropdownMenuItem>
      {others.length === 0 ? (
        <DropdownMenuItem disabled title="Open a second structure or output first: it opens in its own tab">
          <Columns2Icon /> Side by side: open a second file first
        </DropdownMenuItem>
      ) : (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Columns2Icon /> Show side by side with…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56" aria-label="Show side by side with">
            <DropdownMenuLabel>Open tabs</DropdownMenuLabel>
            {others.map((t) => (
              <DropdownMenuItem
                key={t.id}
                onSelect={() => {
                  useSideViews.getState().set({ flat2d: false });
                  useSplit.getState().show(t.id);
                }}
              >
                {nameOf(t.fileName)}
                {t.id === tab && <span className="ml-auto text-xs text-primary">shown</span>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {tab !== null && (
        <DropdownMenuItem onSelect={() => useSplit.getState().show(null)}>
          <XIcon /> Close the second view
        </DropdownMenuItem>
      )}
    </>
  );
}
