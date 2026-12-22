import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Viewport, cartoonOn, selectedPart, useDisplay, useEditor, useMoveOptions, useZone } from '@clausto/viewport';
import {
  ELEMENTS,
  FRAGMENTS,
  MOVE_SCOPES,
  MOVE_SCOPE_LABEL,
  angleDeg,
  atomLabel,
  centroid,
  dihedralDeg,
  isBiomolecule,
  residueGroups,
  residueLabel,
  residueOf,
  type AtomLook,
  type Molecule,
  distance,
  extractAtoms,
  findBond,
  bondOrderName,
  formula,
  massAndElectrons,
  pointGroup,
  precheck,
  type Check,
  spinName,
  type BondOrder,
  type MoveScope,
} from '@clausto/core';
import { parseXyz, writeByFormat, type WriteFormat } from '@clausto/io';
import { Results } from './Results';
import { Outliner } from './Outliner';
import { BioPanel } from './BioPanel';
import { SearchPalette } from './SearchPalette';
import { Animator } from './Animator';
import { baseName, saveFile, saveMolecule } from './save';
import { renderPicture } from './video';
import { ClaudeActivityPill, ClaudeButton } from './ai/ClaudePanel';
import { initClaude } from './ai/bridge';
import { watchUnsaved } from './unsaved';
import { TabBar, requestCloseTab } from './TabBar';
import { DrawWorkspace } from './draw/DrawWorkspace';
import { DrawRail } from './draw/DrawRail';
import { DrawPanel } from './draw/DrawPanel';
import { drawFromThreeD } from './draw/actions';
import { copyAtoms, pasteAtoms, watchCopyPaste } from './copyPaste';
import { loadSession, watchSession } from './session';
import { CalcGuide, openCalcGuide } from './calc/CalcGuide';
import { ProfileDialog } from './ProfileDialog';
import { EnsembleDialog } from './EnsembleDialog';
import { CompareDialog, openCompare } from './CompareDialog';
import { ConformersDialog, openConformers } from './ConformersDialog';
import { TsGuessDialog, openTsGuess } from './TsGuessDialog';
import { OrcaDialog, openOrca } from './OrcaDialog';
import { JobScriptDialog, openJobScript } from './JobScriptDialog';
import { BatchDialog, openBatch } from './BatchDialog';
import { RetroWindow } from './retro/RetroWindow';
import { PesWindow } from './pes/PesWindow';
import { RetroQuestions } from './retro/RetroQuestions';
import { RetroStart } from './retro/RetroStart';
import { openRetrosynthesis } from './retro/start';
import { TrajectoryDialog } from './TrajectoryDialog';
import { CounterpoiseDialog, openCounterpoise } from './CounterpoiseDialog';
import { ZMatrixDialog, openZMatrix } from './ZMatrixDialog';
import { CrystalDialog } from './CrystalDialog';
import { SmilesDialog, openSmiles } from './SmilesDialog';
import { showWeakContacts } from './weakContacts';
import { WhatMoves } from './WhatMoves';
import { SettingsButton } from './SettingsButton';
import { useTheme } from './theme';
import { usePhoneLayout } from './device';
import { copy } from './clipboard';
import { connectorOffered, isDesktop, showInFolder } from './desktop';
import { FolderPanel, useFolder, useFolderPicker } from './Folder';
import { fullAppUrl, parseEmbedOptions } from './embed';
import { openText, useInstall } from './install';
import { Drawer } from 'vaul';
import { Toaster, toast } from 'sonner';
import NumberFlow from '@number-flow/react';
import {
  ActivityIcon,
  ClipboardPasteIcon,
  CopyIcon,
  CopyPlusIcon,
  FlipHorizontal2Icon,
  BookOpenIcon,
  FilePlusIcon,
  XIcon,
  BoxesIcon,
  ChevronDownIcon,
  ClapperboardIcon,
  DownloadIcon,
  FileUpIcon,
  FlaskConicalIcon,
  FocusIcon,
  FolderOpenIcon,
  MagnetIcon,
  CircleDashedIcon,
  GitCompareArrowsIcon,
  HexagonIcon,
  KeyboardIcon,
  Link2Icon,
  MonitorDownIcon,
  MousePointer2Icon,
  MoveIcon,
  PanelRightOpenIcon,
  Redo2Icon,
  Rotate3dIcon,
  RulerIcon,
  SaveIcon,
  Scale3dIcon,
  SearchIcon,
  SquareDashedMousePointerIcon,
  Trash2Icon,
  Undo2Icon,
  WandSparklesIcon,
  PaletteIcon,
  WavesIcon,
  ImageIcon,
  TriangleAlertIcon,
  EyeIcon,
  AtomIcon,
  GripHorizontalIcon,
  GraduationCapIcon,
  MountainIcon,
  TypeIcon,
  InfoIcon,
  CheckIcon,
  ShuffleIcon,
  CrosshairIcon,
  WaypointsIcon,
  PenToolIcon,
} from 'lucide-react';
import { Button } from './components/ui/button';
import { Tip, TooltipProvider } from './components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from './components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGrip,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu';
import { BuilderPanel, currentFragmentLabel } from './Builder';
import { DisplayPanel, Swatches } from './DisplayPanel';
import { ViewToggles } from './ViewToggles';
import { VolumePanel } from './VolumePanel';
import { FocusBar, PartOffer, workOnPart } from './PartFocus';
import { StepCounter, arrowStep } from './StepCounter';
import { SplitMenuItems, SplitPane } from './SplitView';
import { Flat2dPane, useSideViews } from './draw/SideViews';
import { Tour } from './tutorial/Tour';
import { Tutorials } from './tutorial/Tutorials';
import { startTutorial } from './tutorial/tourStore';
import { HidePanelButton, ShowPanelTab, SideResizeHandle, sideColumn, useSidePanel } from './sidePanel';
import { watchVolumes } from './cube';
import { cn, keys } from './lib/utils';

const OPTIONS = parseEmbedOptions(typeof location === 'undefined' ? '' : location.search);
import { listenToHost, useEmbedBackground } from './embedApi';
import { RESULT_SAMPLES, SAMPLES, SAMPLE_GROUPS, openResultSample } from './samples';

const QUICK_ELEMENTS = ['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'X'];

function saveAs(fmt: WriteFormat) {
  void saveMolecule(fmt).then((note) => useEditor.getState().say(note));
}

/** Save the view as a PNG (2560 px wide, or transparent for slides). */
export async function savePicture(transparent = false) {
  const st = useEditor.getState();
  try {
    st.say('Rendering picture…');
    const blob = await renderPicture({ width: 2560, transparent });
    const note = await saveFile(`${baseName(st.fileName)}${transparent ? '-transparent' : ''}.png`, await blob.arrayBuffer());
    st.say(`${note} (${(blob.size / 1024).toFixed(0)} KB PNG)`);
  } catch (e) {
    st.say(`Picture failed: ${(e as Error).message}`);
  }
}
const startTransform = (mode: 'grab' | 'rotate' | 'scale') => window.dispatchEvent(new CustomEvent('clausto:transform', { detail: mode }));

function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <path d="M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3.2" fill="currentColor" />
    </svg>
  );
}

function TopBar({ onOpen, onSearch, onFolder, onHelp, onPanel }: { onOpen: () => void; onSearch: () => void; onFolder: () => void; onHelp: () => void; onPanel: () => void }) {
  const s = useEditor();
  const { canInstall, install } = useInstall();
  const hasAtoms = !!s.mol.atoms.length;
  const save = saveAs;
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-card/80 px-2.5 backdrop-blur [grid-area:tb] max-sm:gap-0.5 max-sm:px-1.5">
      <div className="mr-1 flex items-center gap-2 pl-1 font-semibold tracking-tight text-primary max-sm:mr-0">
        <Logo />
        {/* on a phone the logo says it: the top bar needs the room for its buttons */}
        <h1 className="text-foreground max-sm:sr-only">Clausto</h1>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="text-[13px] max-sm:px-2" data-tour="file-menu">
            File <ChevronDownIcon className="size-3.5! opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-80">
          <DropdownMenuItem onSelect={() => s.newTab()}>
            <FilePlusIcon /> New molecule (3D)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => s.newDrawing()} id="file-new-drawing">
            <PenToolIcon /> New drawing (2D) <DropdownMenuShortcut>Ctrl Alt N</DropdownMenuShortcut>
          </DropdownMenuItem>
          {hasAtoms && s.drawing == null && (
            <DropdownMenuItem onSelect={() => void drawFromThreeD()} id="file-draw-2d">
              <PenToolIcon /> Draw this molecule in 2D
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => openSmiles()} id="file-smiles">
            <TypeIcon /> Build from a SMILES…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void openRetrosynthesis()} id="file-retro" className="flex-col items-start gap-0">
            <span className="flex items-center gap-2">
              <WaypointsIcon className="size-4 text-muted-foreground" /> Retrosynthesis: plan a route with Claude…
            </span>
            <span className="pl-6 text-[11px] text-muted-foreground">How to make the molecule in this tab</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onOpen}>
            <FileUpIcon /> Open file… <DropdownMenuShortcut>Ctrl O</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onFolder}>
            <FolderOpenIcon /> Open folder…
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FlaskConicalIcon className="size-4 text-muted-foreground" /> Samples
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-w-[min(20rem,calc(100vw-2rem))]">
              <DropdownMenuLabel>Molecules to build on</DropdownMenuLabel>
              {SAMPLES.map((x) => (
                <DropdownMenuItem key={x.name} onSelect={() => s.load(parseXyz(x.xyz), `${x.name.toLowerCase()}.gjf`)}>
                  {x.name}
                </DropdownMenuItem>
              ))}
              {SAMPLE_GROUPS.map(({ group, label }) => (
                <Fragment key={group}>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{label}</DropdownMenuLabel>
                  {RESULT_SAMPLES.filter((x) => x.group === group).map((x) => (
                    <DropdownMenuItem key={x.file} onSelect={() => openResultSample(x)} className="flex-col items-start gap-0">
                      <span>{x.name}</span>
                      <span className="text-[11px] text-muted-foreground">{x.what}</span>
                    </DropdownMenuItem>
                  ))}
                </Fragment>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => startTutorial()}>
            <GraduationCapIcon /> Tutorials: one feature at a time
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => requestCloseTab()}>
            <XIcon /> <span className="truncate">Close tab ({s.fileName})</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!hasAtoms} onSelect={() => save('gjf')}>
            <SaveIcon /> Save Gaussian input (.gjf) <DropdownMenuShortcut>Ctrl S</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuLabel>Save as</DropdownMenuLabel>
          {(
            [
              ['xyz', '.xyz'],
              ['mol', '.mol (MDL)'],
              ['sdf', '.sdf'],
              ['pdb', '.pdb (Protein Data Bank)'],
            ] as const
          ).map(([fmt, label]) => (
            <DropdownMenuItem key={fmt} disabled={!hasAtoms} onSelect={() => save(fmt)}>
              <DownloadIcon /> {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!hasAtoms} onSelect={() => void savePicture(false)}>
            <ImageIcon /> Save picture (.png) <DropdownMenuShortcut>Ctrl P</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!hasAtoms} onSelect={() => void savePicture(true)}>
            <ImageIcon /> Save picture, transparent <DropdownMenuShortcut>Ctrl Shift P</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="text-[13px] max-sm:px-2" data-tour="view-menu">
            View <ChevronDownIcon className="size-3.5! opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-60" aria-label="View menu">
          <ViewToggles />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => s.requestFrame()}>
            <FocusIcon /> Frame the molecule <DropdownMenuShortcut>Home</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event('clausto:display'))}>
            <PaletteIcon /> Display settings…
          </DropdownMenuItem>
          <DropdownMenuItem id="view-weak" disabled={!hasAtoms} onSelect={() => void showWeakContacts()}>
            <WavesIcon /> Weak contacts (NCI)…
          </DropdownMenuItem>
          <SplitMenuItems />
        </DropdownMenuContent>
      </DropdownMenu>
      <Tip label="Open a structure or Gaussian output" shortcut="Ctrl O" side="bottom">
        <Button variant="ghost" size="sm" className="hidden text-[13px] sm:inline-flex" onClick={onOpen}>
          Open
        </Button>
      </Tip>
      <Tip label="Open a folder of Gaussian jobs: status and relative energies" side="bottom">
        <Button variant="ghost" size="sm" className="hidden text-[13px] sm:inline-flex" onClick={onFolder}>
          Open folder
        </Button>
      </Tip>
      <div className="mx-1 h-5 w-px bg-border max-sm:hidden" />
      <Tip label="Undo" shortcut="Ctrl Z" side="bottom">
        <Button variant="ghost" size="icon-sm" onClick={s.undo} disabled={!s.canUndo} aria-label="Undo">
          <Undo2Icon />
        </Button>
      </Tip>
      <Tip label="Redo" shortcut="Ctrl Shift Z" side="bottom">
        <Button variant="ghost" size="icon-sm" onClick={s.redo} disabled={!s.canRedo} aria-label="Redo">
          <Redo2Icon />
        </Button>
      </Tip>

      <button
        onClick={onSearch}
        className="searchbox mx-auto hidden h-8 w-full max-w-sm cursor-pointer items-center gap-2 rounded-lg border border-border bg-background/60 px-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-ring/50 md:flex"
        title="Search everything (Ctrl+F)"
      >
        <SearchIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Search commands, atoms, fragments…</span>
        <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 text-[10px]">{keys('Ctrl F')}</kbd>
      </button>

      <div className="ml-auto flex items-center gap-1 md:ml-0 max-sm:gap-0">
        <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onSearch} aria-label="Search">
          <SearchIcon />
        </Button>
        {canInstall && (
          <Tip label="Install Clausto as an app: own window, works offline, opens .gjf/.log/.xyz/.mol" side="bottom">
            <Button variant="outline" size="sm" onClick={install}>
              <MonitorDownIcon /> Install app
            </Button>
          </Tip>
        )}
        <Tip label="Tutorials: one feature at a time, each with a short clip" side="bottom">
          <Button variant="ghost" size="sm" className="text-[13px] max-sm:px-2" onClick={() => startTutorial()} data-tour="tutorial-button" aria-label="Tutorial">
            <GraduationCapIcon /> <span className="max-lg:hidden">Tutorial</span>
          </Button>
        </Tip>
        {/* the connector runs beside the Claude desktop app, so phones don't get these buttons */}
        <div className="contents max-sm:hidden">
          <Tip label="Retrosynthesis: Claude plans how to make the molecule in this tab" side="bottom">
            <Button variant="ghost" size="sm" className="text-[13px]" onClick={() => void openRetrosynthesis()} id="top-retro" aria-label="Retrosynthesis">
              <WaypointsIcon /> <span className="max-xl:hidden">Retrosynthesis</span>
            </Button>
          </Tip>
          {connectorOffered() && <ClaudeButton />}
        </div>
        <SettingsButton />
        <Tip label="Keyboard shortcuts" shortcut="?" side="bottom">
          <Button variant="ghost" size="icon-sm" className="max-sm:hidden" onClick={onHelp} aria-label="Keyboard shortcuts">
            <KeyboardIcon />
          </Button>
        </Tip>
        <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onPanel} aria-label="Panels">
          <PanelRightOpenIcon />
        </Button>
      </div>
    </header>
  );
}

function RailButton({ label, shortcut, on, onClick, disabled, children, id }: { label: string; shortcut?: string; on?: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode; id?: string }) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <Button id={id} variant={on ? 'active' : 'ghost'} size="icon" className="shrink-0" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={on}>
        {children}
      </Button>
    </Tip>
  );
}

/** Blender-style vertical tool rail; the element button opens the GaussView-style builder. */
function ToolRail() {
  const s = useEditor();
  const [builder, setBuilder] = useState(false);
  const cur = currentFragmentLabel(s.addType);
  useEffect(() => {
    const open = () => setBuilder(true);
    window.addEventListener('clausto:builder', open);
    return () => window.removeEventListener('clausto:builder', open);
  }, []);
  // on phones the rail is a row that scrolls sideways: fade its end while more tools are hidden there
  const nav = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const n = nav.current;
    if (!n) return;
    const check = () => setMore(n.scrollWidth - n.scrollLeft - n.clientWidth > 4);
    check();
    n.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      n.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, []);
  return (
    <nav
      ref={nav}
      className={cn(
        'rail flex flex-col items-center gap-1 border-r border-border bg-card/60 px-1.5 py-2 [grid-area:rail] max-md:flex-row max-md:gap-0.5 max-md:overflow-x-auto max-md:border-r-0 max-md:border-b',
        more && 'max-md:[mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)]',
      )}
      aria-label="Tools"
    >
      <RailButton label="Select" shortcut="Esc" on={s.tool === 'select' && !s.boxSelecting} onClick={() => s.setTool('select')}>
        <MousePointer2Icon />
      </RailButton>
      <RailButton label="Box select" shortcut="B" on={s.boxSelecting} onClick={() => s.setBoxSelecting(!s.boxSelecting)}>
        <SquareDashedMousePointerIcon />
      </RailButton>
      <Popover open={builder} onOpenChange={setBuilder}>
        <Tip label={`Add: ${cur.name} ${cur.detail.toLowerCase()} (click to change)`}>
          <PopoverTrigger asChild>
            <button
              aria-label="Element and fragment builder"
              onClick={() => s.setTool('add')}
              className={cn(
                'relative flex size-10 shrink-0 cursor-pointer flex-col items-center justify-center rounded-lg border text-[15px] font-bold leading-none transition-colors',
                s.tool === 'add' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-secondary hover:border-primary/60',
              )}
            >
              {cur.symbol === '⬡' ? <HexagonIcon className="size-5" /> : cur.symbol}
              <span className="absolute -bottom-1 -right-1 rounded bg-background px-[3px] text-[8px] font-medium text-muted-foreground ring-1 ring-border">
                {s.addType.startsWith('frag:') ? 'frag' : (atomTypeShort[s.addType.split(':')[1]] ?? '')}
              </span>
            </button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent side="right" align="start" className="p-3" aria-label="Builder: elements, geometries and fragments">
          {/* picking a geometry or fragment closes the table: the next click places it */}
          <BuilderPanel onPicked={() => setBuilder(false)} />
        </PopoverContent>
      </Popover>
      <RailButton label="Bond: click two atoms; F cycles single, double, triple, aromatic, dative, none" on={s.tool === 'bond'} onClick={() => s.setTool('bond')}>
        <Link2Icon />
      </RailButton>
      <div className="rail-sep my-1 h-px w-6 shrink-0 bg-border max-md:mx-1 max-md:my-0 max-md:h-6 max-md:w-px" />
      <RailButton label="Move (then X/Y/Z to lock an axis)" shortcut="G" onClick={() => startTransform('grab')}>
        <MoveIcon />
      </RailButton>
      <RailButton label="Rotate" shortcut="R" onClick={() => startTransform('rotate')}>
        <Rotate3dIcon />
      </RailButton>
      <RailButton label="Scale" shortcut="S" onClick={() => startTransform('scale')}>
        <Scale3dIcon />
      </RailButton>
      <RailButton label={s.selection.length ? 'Mirror the selection left to right' : 'Mirror image: flip the molecule left to right (the other enantiomer)'} shortcut="Ctrl M" onClick={() => s.mirror()} disabled={!s.mol.atoms.length}>
        <FlipHorizontal2Icon />
      </RailButton>
      <RailButton label="Delete selected" shortcut="X" onClick={s.deleteSelected} disabled={!s.selection.length}>
        <Trash2Icon />
      </RailButton>
      <div className="rail-sep my-1 h-px w-6 shrink-0 bg-border max-md:mx-1 max-md:my-0 max-md:h-6 max-md:w-px" />
      <Tip label="Broom: clean up the geometry with a force field (MMFF94s / UFF). Frozen atoms stay put.">
        <Button size="icon" aria-label="Clean (broom)" className={cn('shrink-0 bg-primary/15 text-primary hover:bg-primary/25', s.busy && 'animate-pulse')} onClick={() => s.runBroom()} disabled={s.busy || s.mol.atoms.length < 2}>
          <WandSparklesIcon />
        </Button>
      </Tip>
      <RailButton label={s.selection.length ? 'Add hydrogens to the selected atoms' : 'Add missing hydrogens'} onClick={s.addHydrogens} disabled={!s.mol.atoms.length}>
        <span className="text-[13px] font-semibold tracking-tight">+H</span>
      </RailButton>
      <RailButton label={s.selection.length ? 'Remove hydrogens around the selection' : 'Remove all hydrogens'} onClick={s.removeHydrogens} disabled={!s.mol.atoms.some((a) => a.element === 'H')}>
        <span className="text-[13px] font-semibold tracking-tight">−H</span>
      </RailButton>
    </nav>
  );
}

const atomTypeShort: Record<string, string> = { tetrahedral: 'sp³', pyramidal: 'sp³', bent: 'bent', trigonal: 'sp²', linear: 'sp', single: '1', square: 'sq', tbp: 'tbp', octahedral: 'oct', atom: '' };

/** Right-click (without dragging) on the 3D view: background colour and quick display actions. */
function StageMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const down = useRef<{ x: number; y: number; busy: boolean } | null>(null);
  const d = useDisplay();
  useEffect(() => {
    const stage = document.querySelector('.stage');
    if (!stage) return;
    const onDown = (e: Event) => {
      const p = e as PointerEvent;
      // the right button on a floating window moves the window: no view menu
      if (p.button === 2 && !(p.target as HTMLElement | null)?.closest?.('[data-floating]')) down.current = { x: p.clientX, y: p.clientY, busy: !!useEditor.getState().transform };
    };
    const onUp = (e: Event) => {
      const p = e as PointerEvent;
      const st = down.current;
      down.current = null;
      if (p.button !== 2 || !st || st.busy || Math.hypot(p.clientX - st.x, p.clientY - st.y) > 4) return;
      const r = stage.getBoundingClientRect();
      setAt({ x: p.clientX - r.left, y: p.clientY - r.top });
    };
    const noMenu = (e: Event) => e.preventDefault();
    stage.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    stage.addEventListener('contextmenu', noMenu);
    return () => {
      stage.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      stage.removeEventListener('contextmenu', noMenu);
    };
  }, []);
  const s = useEditor.getState();
  const part = at ? selectedPart(s.mol, s.selection) : null;
  return (
    <DropdownMenu open={!!at} onOpenChange={(o) => !o && setAt(null)}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none absolute size-0" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" aria-label="View menu" movable>
        <DropdownMenuGrip id="view-menu-grip">View</DropdownMenuGrip>
        {s.mol.atoms.length > 0 && (
          <>
            <DropdownMenuItem onSelect={() => void copyAtoms()}>
              <CopyIcon /> {s.selection.length ? `Copy ${s.selection.length} selected` : 'Copy all atoms'} <DropdownMenuShortcut>Ctrl C</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!s.selection.length} onSelect={() => s.pasteAtoms(extractAtoms(s.mol, s.selection), { message: 'Duplicated beside the molecule (selected: G moves it)' })}>
              <CopyPlusIcon /> Duplicate selection <DropdownMenuShortcut>Shift D</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => s.mirror()}>
              <FlipHorizontal2Icon /> {s.selection.length ? 'Mirror the selection' : 'Mirror image (enantiomer)'} <DropdownMenuShortcut>Ctrl M</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={() => void pasteAtoms()}>
          <ClipboardPasteIcon /> Paste atoms <DropdownMenuShortcut>Ctrl V</DropdownMenuShortcut>
        </DropdownMenuItem>
        {s.selection.length > 0 && <LookMenuItems />}
        {part && (
          <DropdownMenuItem id="view-menu-only" onSelect={() => workOnPart(part)}>
            <CrosshairIcon /> Only work on {part.name}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Show</DropdownMenuLabel>
        <ViewToggles />
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Background</DropdownMenuLabel>
        <div className="px-2 pb-2">
          <Swatches value={d.background} onPick={(c) => d.set({ background: c })} />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event('clausto:display'))}>
          <PaletteIcon /> Display settings…
        </DropdownMenuItem>
        {d.hidden.some((h) => h !== 'H' && h !== 'X' && h !== 'Bq') && (
          <DropdownMenuItem onSelect={() => d.showOnly([], [])}>
            <EyeIcon /> Show all elements
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => s.requestFrame()}>
          <FocusIcon /> Frame the molecule <DropdownMenuShortcut>Home</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => s.selectAll()}>
          <MousePointer2Icon /> Select all <DropdownMenuShortcut>A</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!s.mol.atoms.length} onSelect={() => void savePicture(false)}>
          <ImageIcon /> Save picture <DropdownMenuShortcut>Ctrl P</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openCompare}>
          <GitCompareArrowsIcon /> Compare with another tab…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openConformers}>
          <ShuffleIcon /> Find the conformers…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={s.tabs.length < 2} onSelect={openTsGuess}>
          <MountainIcon /> Guess a transition state…
        </DropdownMenuItem>
        <SplitMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const polymerAtoms = (mol: Molecule) =>
  residueGroups(mol)
    .filter((g) => g.kind === 'protein' || g.kind === 'nucleic')
    .flatMap((g) => g.atoms);
const chainsAsCartoon = (mol: Molecule) => isBiomolecule(mol) && cartoonOn(mol, polymerAtoms(mol));

/**
 * Right-click menu: draw the selection its own way (balls and sticks in a cartoon protein, a space-filling ligand in a
 * wireframe…), and for residues select the whole residue or chain.
 */
function LookMenuItems() {
  const s = useEditor.getState();
  const sel = s.selection;
  const bio = isBiomolecule(s.mol);
  const looks: [AtomLook | null, string][] = [
    ['ballstick', 'Balls & sticks'],
    ['spacefill', 'Space fill'],
    ['tube', 'Tube'],
    ['wireframe', 'Wire'],
    ...(bio ? ([['cartoon', 'Cartoon']] as [AtomLook, string][]) : []),
    [null, 'Like the rest of the view'],
  ];
  const groups = [...new Set(sel.map((i) => residueOf(s.mol, i)).filter((g) => !!g))];
  const chains = [...new Set(groups.map((g) => g!.res.chain))];
  const zone = useZone.getState();
  const fittable = sel.length > 0 && sel.length < s.mol.atoms.filter((a) => !a.hidden).length;
  return (
    <>
      {fittable && (
        <>
          <DropdownMenuItem
            disabled={s.busy}
            onSelect={() => void s.fitSelection()}
            title="Move, turn and search the selection into place against everything else, which holds still but takes full part"
          >
            <MagnetIcon /> Fit the selection into the rest
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              zone.set({ tab: s.activeTab, center: [...sel].sort((a, b) => a - b), point: centroid(s.mol.atoms, sel), on: true, grain: isBiomolecule(s.mol) ? 'auto' : 'atom' });
              s.say(`Showing what is within ${zone.radius} Å of the selection (the Protein or Region panel changes the radius)`);
            }}
          >
            <CircleDashedIcon /> Show only what is near the selection
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger id="show-as">
          <PaletteIcon /> Draw the selection as
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {looks.map(([look, label]) => (
            <DropdownMenuItem key={label} onSelect={() => s.setLook(sel, look)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {groups.length > 0 && (
        <DropdownMenuItem onSelect={() => s.setSelection(groups.flatMap((g) => g!.atoms))}>
          <MousePointer2Icon /> Select the whole residue{groups.length === 1 ? ` (${residueLabel(groups[0]!.res)})` : 's'}
        </DropdownMenuItem>
      )}
      {chains.length === 1 && bio && (
        <DropdownMenuItem
          onSelect={() =>
            s.setSelection(
              residueGroups(s.mol)
                .filter((g) => g.res.chain === chains[0] && (g.kind === 'protein' || g.kind === 'nucleic'))
                .flatMap((g) => g.atoms),
            )
          }
        >
          <MousePointer2Icon /> Select chain {chains[0].trim() || '(no id)'}
        </DropdownMenuItem>
      )}
    </>
  );
}

/** Floating controls over the 3D view: current fragment (like GaussView), display style, object/edit mode. */
/** Shown on an empty workspace: the three ways to get started. */
function EmptyState() {
  const s = useEditor();
  const cur = currentFragmentLabel(s.addType);
  if (s.mol.atoms.length) return null;
  const pickSample = (name: string) => {
    const sm = SAMPLES.find((x) => x.name === name);
    if (sm) s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`);
  };
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
      <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-border bg-card/85 p-5 text-center shadow-xl backdrop-blur" role="region" aria-label="Get started">
        <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-primary/15 text-primary">
          <AtomIcon className="size-5" />
        </div>
        <h2 className="text-sm font-semibold">Empty workspace</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {s.tool === 'add' ? (
            <>
              Click anywhere to place <b className="font-medium text-foreground">{cur.name}</b> ({cur.detail.toLowerCase()}), then drag from an atom to grow the next one.
            </>
          ) : (
            'Build a molecule atom by atom, or open a structure or a Gaussian output.'
          )}
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Button
            variant="default"
            onClick={() => {
              s.setTool('add');
              window.dispatchEvent(new Event('clausto:builder'));
            }}
          >
            <AtomIcon /> Pick an element
          </Button>
          <Button variant="outline" onClick={() => window.dispatchEvent(new Event('clausto:open'))}>
            <FolderOpenIcon /> Open a file
          </Button>
        </div>
        <button type="button" className="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-primary hover:underline" onClick={() => startTutorial()} id="empty-tutorial">
          <GraduationCapIcon className="size-3.5" /> New here? Pick a tutorial
        </button>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>Or try</span>
          {['Water', 'Benzene', 'Caffeine'].map((n) => (
            <button key={n} className="cursor-pointer text-primary hover:underline" onClick={() => pickSample(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function ViewOverlay() {
  const s = useEditor();
  const cur = currentFragmentLabel(s.addType);
  const hidden = useDisplay((d) => d.hidden);
  const [displayOpen, setDisplayOpen] = useState(false);
  useEffect(() => {
    const open = () => setDisplayOpen(true);
    window.addEventListener('clausto:display', open);
    return () => window.removeEventListener('clausto:display', open);
  }, []);
  return (
    <>
      <EmptyState />
      {connectorOffered() && <ClaudeActivityPill />}
      <div className="pointer-events-none absolute left-3 top-3 z-[4] flex flex-col items-start gap-2">
      <StepCounter />
      <FocusBar />
      {s.tool === 'add' && (
        <button
          onClick={() => window.dispatchEvent(new Event('clausto:builder'))}
          className="pointer-events-auto flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card/85 py-1.5 pl-1.5 pr-3 text-left shadow-lg backdrop-blur transition-colors hover:border-primary/60"
        >
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">{cur.symbol === '⬡' ? <HexagonIcon className="size-4" /> : cur.symbol}</span>
          <span className="leading-tight">
            <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Current fragment</span>
            <span className="text-[13px] font-medium">
              {cur.name} <span className="text-muted-foreground">· {cur.detail}</span>
            </span>
          </span>
        </button>
      )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3 @container">
        <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-border bg-card/85 p-1 shadow-lg backdrop-blur">
          <ToggleGroup
            type="single"
            value={chainsAsCartoon(s.mol) ? 'cartoon' : s.style}
            onValueChange={(v) => {
              if (v === 'cartoon') s.setLook(polymerAtoms(s.mol), 'cartoon');
              else if (v) s.setStyle(v as typeof s.style);
            }}
            aria-label="Display style"
          >
            {isBiomolecule(s.mol) && (
              <ToggleGroupItem value="cartoon" id="style-cartoon" title="Cartoon: helices, sheets and loops for the chains; ligands keep their style">
                Cartoon
              </ToggleGroupItem>
            )}
            <ToggleGroupItem value="ballstick" title="Ball and stick (1)"><span className="@xl:hidden">Ball</span><span className="@max-xl:hidden">Ball & stick</span></ToggleGroupItem>
            <ToggleGroupItem value="spacefill" title="Space filling (2)"><span className="@xl:hidden">Fill</span><span className="@max-xl:hidden">Space fill</span></ToggleGroupItem>
            <ToggleGroupItem value="tube" title="Tubes / licorice (3)">Tube</ToggleGroupItem>
            <ToggleGroupItem value="wireframe" title="Wireframe (4)">Wire</ToggleGroupItem>
          </ToggleGroup>
          <div className="h-5 w-px bg-border" />
          <Tip label="Tab: Object mode picks whole groups, Edit mode picks single atoms" side="top">
            <Button variant="ghost" size="sm" onClick={s.toggleEditMode} className="@xl:min-w-24">
              <BoxesIcon /> {s.editMode === 'object' ? 'Object' : 'Edit'}<span className="@max-xl:hidden"> mode</span>
            </Button>
          </Tip>
          <Popover open={displayOpen} onOpenChange={setDisplayOpen}>
            <Tip label="Display: background, lighting, material, colours, show/hide elements" side="top">
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" aria-label="Display settings">
                  <PaletteIcon /> <span className="@max-xl:hidden">Display</span>
                  {hidden.length > 0 && <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">{hidden.length} hidden</span>}
                </Button>
              </PopoverTrigger>
            </Tip>
            <PopoverContent side="top" align="center" className="max-h-[80vh] overflow-y-auto" aria-label="Display settings" movable onInteractOutside={(e) => (e.target as HTMLElement | null)?.closest?.('canvas') && e.preventDefault()}>
              <div className="popover-title" data-drag-handle="" title="Drag to move this window (or drag anywhere on it with the right mouse button)">
                <GripHorizontalIcon className="size-3.5" aria-hidden /> Display settings
                <button type="button" className="ml-auto grid size-6 cursor-pointer place-items-center rounded-md hover:bg-accent" onClick={() => setDisplayOpen(false)} aria-label="Close display settings" title="Close (Esc)">
                  <XIcon className="size-3.5" />
                </button>
              </div>
              <DisplayPanel />
            </PopoverContent>
          </Popover>
          <Tip label="Frame the molecule" shortcut="Home" side="top">
            <Button variant="ghost" size="icon-sm" onClick={() => s.requestFrame()} aria-label="Frame">
              <FocusIcon />
            </Button>
          </Tip>
        </div>
      </div>
    </>
  );
}


/** C9H8O4 with real subscripts. */
function Formula({ text }: { text: string }) {
  return <>{text.split(/(\d+)/).map((p, i) => (/^\d+$/.test(p) ? <sub key={i}>{p}</sub> : p))}</>;
}

/** C2v, D∞h, Td… with the subscript set as one. */
function PointGroupName({ name }: { name: string }) {
  return (
    <>
      {name[0]}
      {name.length > 1 && <sub>{name.slice(1)}</sub>}
    </>
  );
}

/** The point group (exact within 0.01 Å) and, when the structure is nearly more symmetric, a Symmetrize button. */
function Symmetry() {
  const mol = useEditor((s) => s.mol);
  const busy = useEditor((s) => !!s.playing || s.mode !== null || !!s.transform);
  const [shown, setShown] = useState<{ exact: string; near: string } | null>(null);
  useEffect(() => {
    if (busy || mol.atoms.length < 2 || mol.atoms.length > 400) return setShown(null);
    const t = setTimeout(() => setShown({ exact: pointGroup(mol, 0.01).name, near: pointGroup(mol, 0.1).name }), 150);
    return () => clearTimeout(t);
  }, [mol, busy]);
  if (!shown) return null;
  return (
    <>
      <span aria-hidden>·</span>
      <span title="Point group (atoms matched within 0.01 Å)" id="point-group">
        <PointGroupName name={shown.exact} />
      </span>
      {shown.near !== shown.exact && (
        <button type="button" className="link small" id="symmetrize" onClick={() => useEditor.getState().symmetrize(0.1)} title={`Within 0.1 Å the molecule is ${shown.near}: move the atoms so it is exactly ${shown.near} (GaussView's Symmetrize)`}>
          symmetrize to <PointGroupName name={shown.near} />
        </button>
      )}
    </>
  );
}

/** Formula and molar mass of the selection (or the whole molecule), plus charge, spin and point group. */
function MoleculeInfo() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  if (!mol.atoms.length) return null;
  const idx = sel.length ? sel.filter((i) => i < mol.atoms.length) : mol.atoms.map((_, i) => i);
  const f = formula(mol, idx);
  const { mass } = massAndElectrons(mol, idx);
  const { charge, multiplicity } = mol.job;
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground" aria-label={sel.length ? 'Selected atoms' : 'Molecule'}>
      {f && (
        <span className="text-[13px] font-semibold text-foreground [&_sub]:text-[0.72em]">
          <Formula text={f} />
        </span>
      )}
      {f && <span aria-hidden>·</span>}
      <span>{mass.toFixed(2)} g/mol</span>
      {!sel.length && (
        <>
          <span aria-hidden>·</span>
          <span>
            {charge === 0 ? 'neutral' : `charge ${charge > 0 ? '+' : ''}${charge}`}, {spinName(multiplicity)}
          </span>
          <Symmetry />
        </>
      )}
    </div>
  );
}

function Measurements() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const setInternal = useEditor((s) => s.setInternal);
  const p = sel.map((i) => mol.atoms[i]?.position).filter(Boolean);
  const label = (i: number) => (mol.atoms[i]?.res ? atomLabel(mol, i).replace(' ', '\u00a0') : `${mol.atoms[i]?.element}${i + 1}`);
  let kind = '';
  let value = NaN;
  if (sel.length === 2 && p.length === 2) [kind, value] = ['Distance', distance(p[0], p[1])];
  if (sel.length === 3 && p.length === 3) [kind, value] = ['Angle', angleDeg(p[0], p[1], p[2])];
  if (sel.length === 4 && p.length === 4) [kind, value] = ['Dihedral', dihedralDeg(p[0], p[1], p[2], p[3])];
  const unit = kind === 'Distance' ? 'Å' : '°';
  const shown = kind ? value.toFixed(kind === 'Distance' ? 4 : 2) : '';
  return (
    <section>
      <h2>
        Selection
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
          {sel.length ? `${sel.length} of ${mol.atoms.length} atoms` : `${mol.atoms.length} atoms`}
        </span>
      </h2>
      <MoleculeInfo />
      {kind ? (
        <div className="measure-edit rounded-lg border border-border bg-background/50 p-3">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {kind} <span className="font-mono">{sel.map(label).join('–')}</span>
            </span>
            <span className="font-mono text-2xl font-semibold tracking-tight text-foreground">
              <NumberFlow value={value} format={{ minimumFractionDigits: kind === 'Distance' ? 3 : 1, maximumFractionDigits: kind === 'Distance' ? 3 : 1 }} />
              <span className="ml-0.5 text-base text-muted-foreground">{unit}</span>
            </span>
          </span>
          <span className="row-inline">
            <input
              id="internal-coordinate"
              aria-label={`New ${kind.toLowerCase()}`}
              type="number"
              step={kind === 'Distance' ? 0.01 : 1}
              defaultValue={shown}
              key={sel.join() + shown}
              onKeyDown={(e) => e.key === 'Enter' && setInternal(Number.parseFloat((e.target as HTMLInputElement).value))}
              onBlur={(e) => e.target.value !== shown && setInternal(Number.parseFloat(e.target.value))}
            />
            <span>{unit}</span>
          </span>
          <span className="muted small">Type a new value and press Enter.</span>
          <WhatMoves mol={mol} sel={sel} />
        </div>
      ) : (
        <p className="muted small">Pick 2, 3 or 4 atoms (Shift+click) to measure and set a distance, angle or dihedral.</p>
      )}
      <SelectionActions />
    </section>
  );
}

const BOND_BUTTONS: [string, BondOrder | null][] = [
  ['Single', 1],
  ['Double', 2],
  ['Triple', 3],
  ['Aromatic', 1.5],
  ['Dative', 'dative'],
  ['None', null],
];

function SelectionActions() {
  const s = useEditor();
  const sel = s.selection;
  if (!sel.length) return null;
  const k = sel.length === 2 ? findBond(s.mol, sel[0], sel[1]) : -1;
  const current = k >= 0 ? s.mol.bonds[k].order : null;
  return (
    <div className="actions">
      {sel.length === 2 && (
        <div>
          <div className="muted small">Bond ({bondOrderName(current)}) · F cycles</div>
          <div className="chips">
            {BOND_BUTTONS.map(([label, order]) => (
              <button key={label} className={current === order ? 'on' : ''} onClick={() => s.bondSelected(order)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <MoveScopePicker />
      <div className="chips">
        <button onClick={() => s.groupSelected()} title="Ctrl+G">Group</button>
        <button onClick={() => s.addDummy('centroid')} title="Add a dummy atom X at the geometric centre of the selection">Dummy at centroid</button>
        <button onClick={() => s.addDummy('mass')} title="Add a dummy atom X at the centre of mass of the selection">Dummy at centre of mass</button>
        {sel.some((i) => !s.mol.atoms[i]?.frozen) && <button onClick={() => s.freezeSelected(true)} title="The broom will not move frozen atoms; saved as freeze code -1 in .gjf">Freeze</button>}
        {sel.some((i) => s.mol.atoms[i]?.frozen) && <button onClick={() => s.freezeSelected(false)}>Unfreeze</button>}
      </div>
    </div>
  );
}

/** What G, R and S take along with the selected atoms (GaussView's translate atom / group). M cycles it. */
function MoveScopePicker() {
  const scope = useMoveOptions((o) => o.scope);
  const setScope = useMoveOptions((o) => o.setScope);
  return (
    <div>
      <div className="muted small">Moving (G, R, S) takes along · M cycles</div>
      <ToggleGroup type="single" value={scope} onValueChange={(v) => v && setScope(v as MoveScope)} className="mt-1 w-full" aria-label="What moves with the selection">
        {MOVE_SCOPES.map((m) => (
          <ToggleGroupItem key={m} value={m} className="flex-1 px-1.5 text-xs" title={MOVE_SCOPE_LABEL[m]}>
            {m === 'atoms' ? 'Only atoms' : m === 'group' ? 'Their group' : 'All attached'}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function JobPanel() {
  const job = useEditor((s) => s.mol.job);
  const setJob = useEditor((s) => s.setJob);
  const hasAtoms = useEditor((s) => s.mol.atoms.length > 0);
  return (
    <section data-tour="job-panel">
      <h2>
        Gaussian job
        <button
          type="button"
          className="link small ml-auto"
          disabled={!hasAtoms}
          onClick={() => copy(writeByFormat(useEditor.getState().mol, 'gjf'), 'the Gaussian input (paste it into a .gjf on the cluster)')}
          title="Copy the whole .gjf input, to paste into a file on a cluster"
        >
          Copy input
        </button>
        <button type="button" className="link small" disabled={!hasAtoms} onClick={openOrca} id="job-orca" title="The same calculation written as an ORCA input, with what could not be carried over">
          ORCA…
        </button>
        <button type="button" className="link small" disabled={!hasAtoms} onClick={openJobScript} id="job-script" title="A SLURM, PBS or SGE submission script that asks for the same cores and memory the input does">
          Submit…
        </button>
        <button type="button" className="link small" disabled={!hasAtoms} onClick={openBatch} id="job-batch" title="The same job on every open structure, as one array job with its own checkpoint each">
          All tabs…
        </button>
        <button type="button" className="link small" disabled={!hasAtoms} onClick={openCounterpoise} id="job-counterpoise" title="Measure an interaction energy without the basis set superposition error">
          Interaction…
        </button>
        <button type="button" className="link small" disabled={!hasAtoms} onClick={openZMatrix} id="job-zmatrix" title="The same structure written as bond lengths, angles and dihedrals, to read or to hand-edit">
          Z-matrix…
        </button>
      </h2>
      <button type="button" id="open-calc-guide" className="mb-3 w-full justify-start! border border-primary/35! bg-primary/10! text-primary! hover:bg-primary/20!" onClick={openCalcGuide} title="Pick the calculation, read what it does and how long it takes, and put its line in the .gjf">
        <BookOpenIcon className="size-4" /> Calculation guide: what should Gaussian run?
      </button>
      <label>
        Link 0
        <textarea rows={2} defaultValue={job.link0.join('\n')} key={'l' + job.link0.join()} onBlur={(e) => setJob({ link0: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean) })} />
      </label>
      <label>
        Route
        <input defaultValue={job.route} key={'r' + job.route} onBlur={(e) => setJob({ route: e.target.value })} />
      </label>
      <label>
        Title
        <input defaultValue={job.title} key={'t' + job.title} onBlur={(e) => setJob({ title: e.target.value })} />
      </label>
      <div className="row">
        <label>
          Charge
          <input type="number" value={job.charge} onChange={(e) => setJob({ charge: Number.parseInt(e.target.value || '0', 10) })} />
        </label>
        <label>
          Multiplicity
          <input type="number" min={1} value={job.multiplicity} onChange={(e) => setJob({ multiplicity: Math.max(1, Number.parseInt(e.target.value || '1', 10)) })} />
        </label>
      </div>
      <PreCheck />
    </section>
  );
}

/**
 * What is wrong with this input, before it goes to the queue.
 *
 * The other half of reading a job that failed: the same mistakes, caught a day earlier. Each one says what it is,
 * what to do, and where it is — clicking selects the atoms, and where a route line is the whole fix, one press
 * makes it (undoable, like every other edit).
 */
function PreCheck() {
  const mol = useEditor((s) => s.mol);
  const checks = useMemo(() => precheck(mol), [mol]);
  if (!mol.atoms.length) return null;
  const tone = (s: Check['severity']) => (s === 'stop' ? 'border-destructive/35 bg-destructive/10 text-destructive' : s === 'warn' ? 'border-warning/30 bg-warning/10 text-warning' : 'border-border bg-muted/40 text-muted-foreground');
  return (
    <div className="mt-3 space-y-1.5" id="precheck">
      {!checks.length ? (
        <p className="muted small flex items-center gap-1.5" id="precheck-clear">
          <CheckIcon className="size-3.5 text-good" /> Checked before you run it: nothing to flag.
        </p>
      ) : (
        checks.map((c) => (
          <div key={c.id} role={c.severity === 'stop' ? 'alert' : undefined} className={`rounded-md border px-2.5 py-1.5 text-xs ${tone(c.severity)}`} data-check={c.id}>
            <p className="flex gap-1.5">
              {c.severity === 'note' ? <InfoIcon className="mt-px size-3.5 shrink-0" /> : <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />}
              <span>{c.say}</span>
            </p>
            {c.fix && <p className="muted mt-1 pl-5 text-[11px] leading-relaxed">{c.fix}</p>}
            {(c.atoms?.length || c.route) && (
              <p className="mt-1 flex gap-3 pl-5">
                {!!c.atoms?.length && (
                  <button type="button" className="link text-[11px]" data-check-show={c.id} onClick={() => useEditor.getState().setSelection(c.atoms!)}>
                    Show {c.atoms.length === 1 ? 'the atom' : `the ${c.atoms.length} atoms`}
                  </button>
                )}
                {c.route && (
                  <button type="button" className="link text-[11px]" data-check-fix={c.id} onClick={() => useEditor.getState().setJob({ route: c.route })}>
                    Put it right
                  </button>
                )}
              </p>
            )}
          </div>
        ))
      )}
    </div>
  );
}

/** Short task-by-task tutorial at the top of the help. */
const HOW_TO: [string, string][] = [
  ['Change a bond length', 'Click the bond (both atoms get selected), type the length under Selection and pick what moves (one side, the other, both half each, or a single atom: pointing at a choice lights up the atoms it moves). Or press G then B and drag.'],
  ['Change an angle or dihedral', 'Shift+click its 3 or 4 atoms, type the new value under Selection and pick what turns: atom 3 with everything attached to it (1 and 2 stay), atom 1 with its side, both half each, or only one atom.'],
  ['Pull two molecules apart', 'Select an atom in each and press S (or G then B, then type the distance): each molecule moves whole and keeps its shape, no group needed. With two bonded atoms the two halves of the molecule move. M switches to moving only the atoms.'],
  ['Make bonds longer or shorter', 'Select 2 or more atoms and press S, then move the mouse or type a factor (S 0.9 Enter = 10% shorter).'],
  ['Slide one atom along its bond', 'Select it, press G then B. Press B again to use its next bond; type a number for the exact length.'],
  ['Move a whole piece', 'While moving, press M to take along only the atoms, their group, or everything attached to them.'],
  ['Work on one part', 'Group atoms with Ctrl+G, then hide groups or atoms with the eye in the Outliner (or H, Alt+H shows all).'],
  ['Label atoms like GaussView', 'Right-click the view: Symbols (C), Numbers (11), or both (C11).'],
  ['Set up a Gaussian calculation', 'Build tab > Gaussian job > Calculation guide: pick optimization, frequencies, a scan, UV-Vis… and a method, read what each does and a rough time, then put the line in the .gjf.'],
  ['Bring a molecule into another', 'Select atoms, Ctrl+C, switch tab, Ctrl+V. Pasting .xyz or Gaussian input text copied from another program works too.'],
  ['Read UV-Vis, NMR or charges', 'Open the .log of a TD, NMR or Pop job: the Results tab shows the UV-Vis spectrum (click a state for its orbital excitations), shifts vs. TMS (click to select the atoms) and charges (tick Colour atoms by charge).'],
  ['Make an electrostatic potential map', 'Open the .fchk, click Density in the panel on the view, then tick Colour by potential (MEP): red is electron rich, blue electron poor. Range ± sets the colour scale.'],
  ['See a HOMO, LUMO or density', 'Open the .fchk (formchk job.chk makes it): the HOMO appears, and the panel on the view lists every orbital by energy; click one, or Density. Blue is +, red is −; drag Isovalue to grow or shrink the lobes. A .cube from cubegen opens the same way.'],
  ['Make a structure symmetric', 'The point group shows under the formula in the Build tab. When the molecule is nearly more symmetric (within 0.1 Å), click "symmetrize to …" to make it exact.'],
  ['Make the other enantiomer', 'Ctrl+M (or the mirror button on the left) flips the molecule left to right. View > Stereo labels shows R / S and E / Z, so you can check which one you have.'],
  ['Assign an IR band', 'Open the frequency .log, Results tab: click a band in the IR spectrum (or a row of the table) to watch that vibration. Scale × matches an experimental spectrum; Copy data pastes it into Excel.'],
  ['Make an orbital video', 'Show the HOMO (or any orbital, or the MEP) from the .fchk, then Animate tab > Orbital show: the molecule turns a full circle, the orbital grows out of every atom, and it turns again. Save it as .mp4 or .gif, or Export .glb: PowerPoint plays the turn and the growth.'],
  ['Switch to a light or dark look', 'The gear at the top right: Light, Dark, or follow the system. The 3D view follows the theme unless you picked its colour yourself (right-click the view for more).'],
  ['Work on several molecules', 'Each file you open gets its own tab above the 3D view, with its own undo. + starts a new molecule; middle-click or × closes a tab; drag tabs to reorder.'],
];

const SHORTCUTS: [string, string][] = [
  ['Left drag / right drag / wheel', 'Orbit / pan / zoom'],
  ['Right-click (no drag)', 'View menu: background, display, frame, save a picture, show another tab side by side'],
  ['Click, Shift+click', 'Select, add to selection (click a bond to select its two atoms)'],
  ['Ctrl+F', 'Search everything: commands, fragments, elements, atoms, groups'],
  ['Ctrl+O / Ctrl+S', 'Open a file / save the Gaussian input (.gjf)'],
  ['← / → (Shift: 10 at a time)', 'Previous / next optimisation step or IRC point of an open output'],
  ['I', 'Insert an animation keyframe of the current pose'],
  ['A, Alt+A', 'Select all (toggle), deselect all'],
  ['B then drag', 'Box select'],
  ['G / R / S', 'Move / rotate / scale the selection'],
  ['…then B', 'Move along a bond (one atom: along its bonds, B again picks the next; two bonded atoms: stretch the bond; an atom in each of two molecules: pull them apart). Type the length'],
  ['…then M', 'What moves along: only the selected atoms, their group, or everything attached'],
  ['…then X, Y or Z', 'Lock to that axis (a third press unlocks)'],
  ['…then Shift+X/Y/Z', 'Lock to the plane perpendicular to that axis'],
  ['…press X/Y/Z again', 'Use the selection’s own (local) axis: along the bond for one atom, the ring normal is local Z'],
  ['…then type a number', 'Exact Å, degrees or factor (e.g. G Z 1.5 Enter)'],
  ['Enter or click / Esc or right-click', 'Confirm / cancel'],
  ['S with 2 or more atoms', 'Spread or squeeze them: the bonds between them get longer or shorter (S 1.1 Enter = 10% longer). Two atoms, or atoms of separate molecules: each side or molecule moves whole and keeps its shape (M: only the atoms)'],
  ['X or Delete', 'Delete selected atoms'],
  ['H / Shift+H / Alt+H', 'Hide the selection / hide everything else / show all again'],
  ['Tab (mouse over the view)', 'Object mode (pick whole groups) / Edit mode (pick single atoms)'],
  ['Ctrl+G', 'Group the selection'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste atoms: also into another tab, and as .xyz text to and from other programs'],
  ['Shift+D', 'Duplicate the selection and move the copy (Esc takes it back)'],
  ['Ctrl+M', 'Mirror the selection (or the whole molecule) left to right: the other enantiomer'],
  ['F', 'With 2 atoms selected: create a bond, then cycle single, double, triple, aromatic, dative, none'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
  ['Ctrl+P / Ctrl+Shift+P', 'Save a picture (.png) / with a transparent background'],
  ['1 / 2 / 3 / 4', 'Ball & stick / space fill / tube / wireframe'],
  ['Home or .', 'Frame the molecule'],
  ['?', 'Show or hide this list'],
];

/** Compact viewer for iframes (?embed): rotate, zoom, pick a sample or style; no editing tools. */
function EmbedApp() {
  const s = useEditor();
  const hostBackground = useEmbedBackground((b) => b.color);
  return (
    <div className="embed">
      <Viewport background={hostBackground ?? OPTIONS.background} autoRotate={OPTIONS.spin} gizmo={false} zoom={!OPTIONS.bare} />
      {!OPTIONS.bare && <div className="embed-bar">
        <select
          aria-label="Molecule"
          value={SAMPLES.find((x) => `${x.name.toLowerCase()}.gjf` === s.fileName)?.name ?? ''}
          onChange={(e) => {
            const sm = SAMPLES.find((x) => x.name === e.target.value);
            if (sm) s.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`, { replace: true });
          }}
        >
          {!SAMPLES.some((x) => `${x.name.toLowerCase()}.gjf` === s.fileName) && <option value="">{s.fileName}</option>}
          {SAMPLES.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
        <select aria-label="Style" value={s.style} onChange={(e) => s.setStyle(e.target.value as typeof s.style)}>
          <option value="ballstick">Ball & stick</option>
          <option value="spacefill">Space fill</option>
          <option value="tube">Tube</option>
          <option value="wireframe">Wireframe</option>
        </select>
        <a className="embed-open" href={fullAppUrl(location.href)} target="_blank" rel="noopener">
          Open in Clausto ↗
        </a>
      </div>}
    </div>
  );
}

export function App() {
  if (OPTIONS.embed) return <EmbedShell />;
  return <FullApp />;
}

function EmbedShell() {
  useEffect(() => {
    listenToHost();
    if (OPTIONS.bare) return;
    const st = useEditor.getState();
    const wanted = OPTIONS.sample && SAMPLES.find((x) => x.name.toLowerCase() === OPTIONS.sample!.toLowerCase());
    const sm = wanted || SAMPLES[3];
    if (!st.mol.atoms.length) st.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`, { replace: true });
    if (OPTIONS.style) st.setStyle(OPTIONS.style);
  }, []);
  return <EmbedApp />;
}

/** The side panel: Build / Results / Animate tabs instead of one long scroll. */
function SidePanel({ tab, setTab, canHide = false }: { tab: string; setTab: (t: string) => void; canHide?: boolean }) {
  const log = useEditor((s) => s.log);
  const folder = useFolder((f) => f.name);
  return (
    <Tabs value={tab} onValueChange={setTab} className="h-full min-h-0 gap-0">
      <div className="flex items-center gap-1 border-b border-border p-2">
        <TabsList className="min-w-0 flex-1">
          <TabsTrigger value="build">
            <RulerIcon /> Build
          </TabsTrigger>
          <TabsTrigger value="results">
            <ActivityIcon /> Results
            {(log || folder) && <span className="size-1.5 rounded-full bg-primary" />}
          </TabsTrigger>
          <TabsTrigger value="animate">
            <ClapperboardIcon /> Animate
          </TabsTrigger>
        </TabsList>
        {canHide && <HidePanelButton />}
      </div>
      <div className="panel min-h-0 flex-1 overflow-y-auto">
        <TabsContent value="build" forceMount className="data-[state=inactive]:hidden">
          <Outliner />
          <BioPanel />
          <Measurements />
          <JobPanel />
        </TabsContent>
        <TabsContent value="results" forceMount className="data-[state=inactive]:hidden">
          <FolderPanel />
          <Results />
          {!log && !folder && (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <ActivityIcon className="size-6" />
              </div>
              <div className="font-medium">No Gaussian output open</div>
              <p className="text-xs text-muted-foreground">Open a .log or .out file to see energies, optimisation steps and vibrations, or open a whole folder to compare jobs.</p>
            </div>
          )}
        </TabsContent>
        <TabsContent value="animate" forceMount className="data-[state=inactive]:hidden">
          <Animator />
        </TabsContent>
      </div>
    </Tabs>
  );
}

const IMPORTANT = /saved|exported|export failed|failed|cleaned|could not|error|inserted|replaced|opened|copied/i;

function FullApp() {
  const fileInput = useRef<HTMLInputElement>(null);
  const theme = useTheme((t) => t.resolved);
  useEffect(() => initClaude(), []);
  useEffect(() => watchUnsaved(), []);
  useEffect(() => watchCopyPaste(), []);
  useEffect(() => watchVolumes(), []);
  // reopen the tabs from last time, then keep saving them
  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    void loadSession().then((session) => {
      if (cancelled) return;
      if (session) useEditor.getState().restoreSession(session);
      stop = watchSession();
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, []);
  useEffect(() => {
    const open = () => fileInput.current?.click();
    window.addEventListener('clausto:open', open);
    return () => window.removeEventListener('clausto:open', open);
  }, []);
  const message = useEditor((s) => s.message);
  const transform = useEditor((s) => s.transform);
  const box = useEditor((s) => s.box);
  const log = useEditor((s) => s.log);
  const folderName = useFolder((f) => f.name);
  const [help, setHelp] = useState(false);
  const [palette, setPalette] = useState(false);
  const [tab, setTab] = useState('build');
  useEffect(() => {
    // the tutorial (or anything else) can show a tab of the side panel
    const show = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      if (t === 'build' || t === 'results' || t === 'animate') setTab(t);
    };
    window.addEventListener('clausto:side-tab', show);
    return () => window.removeEventListener('clausto:side-tab', show);
  }, []);
  const [drawer, setDrawer] = useState(false);
  const narrow = usePhoneLayout();
  const drawingTab = useEditor((s) => s.drawing != null);
  const flat2d = useSideViews((s) => s.flat2d);
  const side = useSidePanel();
  const sideCol = narrow ? undefined : sideColumn(side);
  useEffect(() => {
    // the toasts keep clear of the panel
    if (sideCol) document.documentElement.style.setProperty('--side-w', sideCol);
    else document.documentElement.style.removeProperty('--side-w');
  }, [sideCol]);
  const folderPicker = useFolderPicker();
  const [dragOver, setDragOver] = useState(false);

  // jump to the Results tab when an output or folder opens
  useEffect(() => void (log && setTab((t) => (t === 'build' ? 'results' : t))), [log]);
  // a panel asks to be shown (e.g. Results opens a new input in Build)
  useEffect(() => {
    const show = (e: Event) => setTab(String((e as CustomEvent).detail));
    window.addEventListener('clausto:panel', show);
    return () => window.removeEventListener('clausto:panel', show);
  }, []);
  useEffect(() => void (folderName && setTab('results')), [folderName]);
  // short, important messages also show as a toast
  useEffect(() => {
    if (!message || !IMPORTANT.test(message) || /^Opened|Rendering/.test(message)) return;
    // the desktop app saves into Downloads: offer to show the file there
    const saved = isDesktop() && /^Saved to (.+?\.[A-Za-z0-9]{2,5})(?=$|[ :(])/.exec(message)?.[1];
    toast(message, {
      id: 'status',
      action: saved ? { label: 'Show in folder', onClick: () => void showInFolder(saved).catch((e) => useEditor.getState().say(String(e))) } : undefined,
    });
  }, [message]);
  const openFile = async (file: File) => {
    try {
      openText(file.name, await file.text());
    } catch (err) {
      useEditor.getState().say(`Could not open ${file.name}: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    // Start with a sample so the page is never empty.
    const st = useEditor.getState();
    if (!st.mol.atoms.length) {
      const wanted = OPTIONS.sample && SAMPLES.find((x) => x.name.toLowerCase() === OPTIONS.sample!.toLowerCase());
      const sm = wanted || SAMPLES[3];
      // a sample to start with: the first file opened takes its tab while it is untouched
      st.load(parseXyz(sm.xyz), `${sm.name.toLowerCase()}.gjf`, { scratch: true });
    }
    if (OPTIONS.style) st.setStyle(OPTIONS.style);
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select,[cmdk-input]');
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setPalette(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        void savePicture(e.shiftKey);
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        useEditor.getState().newDrawing();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInput.current?.click();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveAs('gjf');
      }
      if (useEditor.getState().drawing != null) {
        if (!typing && e.key === '?') setHelp((h) => !h);
        return;
      }
      arrowStep(e);
      if (!typing && e.key === '?') setHelp((h) => !h);
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'i' && !useEditor.getState().transform) useEditor.getState().addKeyframe();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <TooltipProvider>
      <div
        className={`app grid h-full [grid-template-areas:'tb_tb_tb'_'rail_tabs_side'_'rail_stage_side'_'status_status_status'] grid-cols-[auto_minmax(0,1fr)_340px] grid-rows-[auto_auto_1fr_auto] max-lg:grid-cols-[auto_minmax(0,1fr)_300px] max-md:grid-cols-1 max-md:grid-rows-[auto_auto_auto_1fr_auto] max-md:[grid-template-areas:'tb'_'rail'_'tabs'_'stage'_'status'] ${dragOver ? 'drag' : ''}`}
        style={sideCol ? { gridTemplateColumns: `auto minmax(0,1fr) ${sideCol}` } : undefined}
        onDragOver={(e) => {
          // files only: dragging a tab or outliner rows inside the app is not an open
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragOver(false);
          const files = Array.from(e.dataTransfer.files);
          // several files dropped at once: treat them as a folder
          if (files.length > 1) void useFolder.getState().setFolder(`${files.length} dropped files`, files);
          else if (files[0]) openFile(files[0]);
        }}
      >
        <TopBar onOpen={() => fileInput.current?.click()} onSearch={() => setPalette(true)} onFolder={folderPicker.pick} onHelp={() => setHelp(true)} onPanel={() => setDrawer(true)} />
        {folderPicker.input}
        <SearchPalette
          open={palette}
          onClose={() => setPalette(false)}
          hooks={{
            onOpen: () => fileInput.current?.click(),
            onSave: saveAs,
            onHelp: () => setHelp(true),
            onFolder: folderPicker.pick,
            onPicture: (t) => void savePicture(t),
          }}
        />
        <input
          ref={fileInput}
          type="file"
          accept=".xyz,.trj,.allxyz,.gjf,.com,.mol,.sdf,.pdb,.ent,.cif,.log,.out,.cube,.cub,.fchk,.fch,.json,.c2d,.cdxml,.cdx"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) openFile(f);
            e.target.value = '';
          }}
        />
        {drawingTab ? <DrawRail /> : <ToolRail />}
        <TabBar />
        <CalcGuide />
        <ProfileDialog />
        <EnsembleDialog />
        <CompareDialog />
        <ConformersDialog />
        <TsGuessDialog />
        <OrcaDialog />
        <JobScriptDialog />
        <BatchDialog />
        <TrajectoryDialog />
        <CounterpoiseDialog />
        <ZMatrixDialog />
        <CrystalDialog />
        <SmilesDialog />
        <RetroWindow />
        <PesWindow />
        <RetroQuestions />
        <RetroStart />
        <Tour />
        <Tutorials />
        <main className="stage relative flex min-h-0 overflow-hidden bg-stage [grid-area:stage] max-md:min-h-[60vh]">
          <div className={`stage-main relative h-full min-w-0 flex-1 ${drawingTab ? 'invisible' : ''}`} aria-hidden={drawingTab || undefined}>
            <Viewport background={OPTIONS.background} autoRotate={OPTIONS.spin} />
            {!drawingTab && (
              <>
                <ViewOverlay />
                <VolumePanel />
                <StageMenu />
                <PartOffer />
              </>
            )}
            {box && <div className="box" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />}
            {transform && (
              <div className="hud">
                {transform.text}
                <span className="muted"> · {transform.hint ?? 'type a number · Enter/click confirm · Esc cancel'}</span>
              </div>
            )}
          </div>
          {drawingTab && <DrawWorkspace />}
          {!drawingTab && (flat2d ? <Flat2dPane /> : <SplitPane />)}
          {!narrow && <ShowPanelTab />}
          {dragOver && <div className="dropzone">Drop a .xyz, .gjf, .com, .mol/.sdf, .pdb/.cif, Gaussian .log, .fchk or .cube file (or several .log files to compare them)</div>}
        </main>
        {narrow ? (
          <Drawer.Root open={drawer} onOpenChange={setDrawer}>
            <Drawer.Portal>
              <Drawer.Overlay className="fixed inset-0 z-40 bg-black/50" />
              <Drawer.Content className="side fixed inset-x-0 bottom-0 z-50 flex h-[82vh] flex-col rounded-t-2xl border-t border-border bg-card outline-none">
                <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/40" />
                <Drawer.Title className="sr-only">Panels</Drawer.Title>
                {drawingTab ? <DrawPanel /> : <SidePanel tab={tab} setTab={setTab} />}
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>
        ) : (
          <aside data-tour="side-panel" className={`side relative min-h-0 flex-col border-l border-border bg-card [grid-area:side] ${side.hidden ? 'hidden' : 'flex'}`}>
            <SideResizeHandle />
            {drawingTab ? <DrawPanel /> : <SidePanel tab={tab} setTab={setTab} canHide />}
          </aside>
        )}
        <footer className="status flex h-7 items-center justify-between gap-3 border-t border-border bg-card px-3 text-xs text-muted-foreground [grid-area:status]">
          <span className="truncate">{message}</span>
          <button className="shrink-0 cursor-pointer text-primary hover:underline" onClick={() => setHelp(true)}>
            Shortcuts (?)
          </button>
        </footer>
        <Dialog open={help} onOpenChange={setHelp}>
          {/* focus the dialog itself, not its close button (no stray focus ring on open) */}
          <DialogContent
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              (document.querySelector('[role=dialog]') as HTMLElement | null)?.focus();
            }}
          >
            <DialogTitle>How to, and keyboard shortcuts</DialogTitle>
            <DialogDescription className="sr-only">Common building tasks, then every keyboard shortcut in Clausto</DialogDescription>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-left text-sm text-primary hover:bg-primary/20"
              onClick={() => {
                setHelp(false);
                startTutorial();
              }}
            >
              <GraduationCapIcon className="size-4 shrink-0" />
              <span>
                <b>Tutorials</b>
                <span className="block text-xs text-muted-foreground">One feature each, with a few seconds of it in action: building, calculations, results, proteins, animation.</span>
              </span>
            </button>
            <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm" aria-label="How to">
              {HOW_TO.map(([task, how]) => (
                <div key={task}>
                  <div className="font-medium">{task}</div>
                  <div className="text-xs text-muted-foreground">{how}</div>
                </div>
              ))}
            </div>
            <div className="divide-y divide-border text-sm">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,13rem)_1fr] gap-3 py-1.5">
                  <kbd className="text-[12px] text-primary">{keys(k)}</kbd>
                  <span className="text-muted-foreground">{v}</span>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>
        <Toaster position="bottom-right" theme={theme} offset={{ bottom: 72, right: 'calc(var(--side-w) + 16px)' }} mobileOffset={{ bottom: 88, left: 12, right: 12 }} toastOptions={{ classNames: { toast: '!bg-popover !border-border !text-popover-foreground', description: '!text-muted-foreground', actionButton: '!bg-primary !text-primary-foreground !font-medium' } }} />
      </div>
    </TooltipProvider>
  );
}

