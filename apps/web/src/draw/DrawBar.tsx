import { useEffect, useMemo, useState } from 'react';
import { BoxIcon, ChevronDownIcon, ClipboardCopyIcon, DownloadIcon, FolderOpenIcon, Grid3x3Icon, LayoutTemplateIcon, MaximizeIcon, Redo2Icon, SaveIcon, Undo2Icon, WandSparklesIcon, FilmIcon, FlaskConicalIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';
import { chemistryModules } from '@clausto/viewport';
import { Button } from '../components/ui/button';
import { Tip } from '../components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { addSmiles, tidyPage, copyPicture, copySmiles, exportCdxml, exportMol, exportPng, exportSvg, openDrawingFile, saveDrawing, showStereoLabels, toThreeD } from './actions';
import { useDraw } from './store';
import { useSideViews } from './SideViews';
import { AnimateDialog, openAnimate } from './AnimateDialog';
import { ReactionTableDialog, openReactionTable } from './ReactionTable';
import { isEmptyDrawing } from './model';
import { cn } from '../lib/utils';
import { drawingFromSmiles } from './ocl';
import { drawingSvg } from './render';

/** Ready-made structures, by SMILES, drawn the first time the window opens. */
export const TEMPLATES: { group: string; items: [string, string][] }[] = [
  {
    group: 'Rings',
    items: [
      ['Benzene', 'c1ccccc1'],
      ['Cyclohexane', 'C1CCCCC1'],
      ['Cyclopentadiene', 'C1C=CC=C1'],
      ['Naphthalene', 'c1ccc2ccccc2c1'],
      ['Anthracene', 'c1ccc2cc3ccccc3cc2c1'],
      ['Biphenyl', 'c1ccc(cc1)-c1ccccc1'],
      ['Adamantane', 'C1C2CC3CC1CC(C2)C3'],
      ['Decalin', 'C1CCC2CCCCC2C1'],
    ],
  },
  {
    group: 'Heterocycles',
    items: [
      ['Pyridine', 'c1ccncc1'],
      ['Pyrimidine', 'c1cncnc1'],
      ['Pyrrole', 'c1cc[nH]c1'],
      ['Furan', 'c1ccoc1'],
      ['Thiophene', 'c1ccsc1'],
      ['Imidazole', 'c1cnc[nH]1'],
      ['Indole', 'c1ccc2[nH]ccc2c1'],
      ['Quinoline', 'c1ccc2ncccc2c1'],
      ['Piperidine', 'C1CCNCC1'],
      ['Morpholine', 'C1COCCN1'],
      ['Piperazine', 'C1CNCCN1'],
      ['THF', 'C1CCOC1'],
    ],
  },
  {
    group: 'Amino acids',
    items: [
      ['Glycine', 'NCC(=O)O'],
      ['L-Alanine', 'C[C@H](N)C(=O)O'],
      ['L-Serine', 'N[C@@H](CO)C(=O)O'],
      ['L-Cysteine', 'N[C@@H](CS)C(=O)O'],
      ['L-Phenylalanine', 'N[C@@H](Cc1ccccc1)C(=O)O'],
      ['L-Proline', 'OC(=O)[C@@H]1CCCN1'],
      ['L-Lysine', 'NCCCC[C@H](N)C(=O)O'],
      ['L-Tryptophan', 'N[C@@H](Cc1c[nH]c2ccccc12)C(=O)O'],
    ],
  },
  {
    group: 'Nucleobases and sugars',
    items: [
      ['Adenine', 'Nc1ncnc2[nH]cnc12'],
      ['Guanine', 'Nc1nc2[nH]cnc2c(=O)[nH]1'],
      ['Cytosine', 'Nc1cc[nH]c(=O)n1'],
      ['Thymine', 'Cc1c[nH]c(=O)[nH]c1=O'],
      ['Uracil', 'O=c1cc[nH]c(=O)[nH]1'],
      ['β-D-Glucose', 'OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@@H]1O'],
    ],
  },
  {
    group: 'Reagents and ligands',
    items: [
      ['Triphenylphosphine', 'P(c1ccccc1)(c1ccccc1)c1ccccc1'],
      ['2,2′-Bipyridine', 'c1ccc(nc1)-c1ccccn1'],
      ['Boc anhydride', 'CC(C)(C)OC(=O)OC(=O)OC(C)(C)C'],
      ['DMAP', 'CN(C)c1ccncc1'],
      ['DBU', 'C1CCC2=NCCCN2CC1'],
      ['TEMPO', 'CC1(C)CCCC(C)(C)N1[O]'],
      ['Pinacolborane', 'CC1(C)OBOC1(C)C'],
      ['NBS', 'O=C1CCC(=O)N1Br'],
    ],
  },
  {
    group: 'Solvents',
    items: [
      ['DMF', 'CN(C)C=O'],
      ['DMSO', 'CS(C)=O'],
      ['Acetonitrile', 'CC#N'],
      ['Dichloromethane', 'ClCCl'],
      ['Toluene', 'Cc1ccccc1'],
      ['Ethyl acetate', 'CCOC(C)=O'],
    ],
  },
];

function TemplateCard({ name, smiles, OCL, onPick }: { name: string; smiles: string; OCL: typeof import('openchemlib') | null; onPick: () => void }) {
  const svg = useMemo(() => {
    if (!OCL) return null;
    try {
      return drawingSvg(drawingFromSmiles(OCL, smiles), { margin: 2 });
    } catch {
      return null;
    }
  }, [OCL, smiles]);
  return (
    <button type="button" onClick={onPick} data-template={name} className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-border bg-white p-2 text-center text-black transition-colors hover:border-primary">
      <span className="grid h-20 w-full place-items-center [&>svg]:max-h-20 [&>svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg ?? '' }} />
      <span className="text-[11.5px] leading-tight">{name}</span>
    </button>
  );
}

export function TemplatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [OCL, setOCL] = useState<typeof import('openchemlib') | null>(null);
  const [smiles, setSmiles] = useState('');
  useEffect(() => {
    if (open && !OCL) void chemistryModules().then((m) => setOCL(() => m.OCL));
  }, [open, OCL]);
  const pick = (s: string) => {
    onOpenChange(false);
    void addSmiles(s);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] w-[96vw] max-w-[860px] flex-col gap-3" aria-describedby="draw-templates-desc">
        <DialogTitle>Add a structure</DialogTitle>
        <DialogDescription id="draw-templates-desc">Type a SMILES, or pick a ready-made structure. It lands next to what is on the paper, ready to edit.</DialogDescription>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (smiles.trim()) pick(smiles.trim());
          }}
        >
          <input id="draw-smiles-input" value={smiles} onChange={(e) => setSmiles(e.target.value)} placeholder="SMILES, e.g. CC(=O)Oc1ccccc1C(=O)O" className="h-9 flex-1 rounded-md border border-border bg-background px-3 font-mono text-sm" aria-label="SMILES" autoFocus />
          <Button type="submit" id="draw-smiles-add">
            Draw it
          </Button>
        </form>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1" id="draw-templates">
          {TEMPLATES.map((g) => (
            <section key={g.group}>
              <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground uppercase">{g.group}</h3>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
                {g.items.map(([name, s]) => (
                  <TemplateCard key={name} name={name} smiles={s} OCL={OCL} onPick={() => pick(s)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The bar over the paper: undo, structures, view, 3D, files. */
export function DrawBar() {
  const s = useDraw();
  const view3d = useSideViews((v) => v.draw3d);
  const [templates, setTemplates] = useState(false);
  useEffect(() => {
    const open = () => setTemplates(true);
    window.addEventListener('clausto:draw-templates', open);
    window.addEventListener('clausto:draw-animate', openAnimate);
    const rx = () => openReactionTable();
    window.addEventListener('clausto:draw-rx', rx);
    return () => {
      window.removeEventListener('clausto:draw-templates', open);
      window.removeEventListener('clausto:draw-animate', openAnimate);
      window.removeEventListener('clausto:draw-rx', rx);
    };
  }, []);
  const zoom = (f: number | 'fit') => window.dispatchEvent(new CustomEvent('clausto:draw-zoom', { detail: f }));
  const open = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.c2d,.cdxml,.cdx,.mol,.sdf';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (f) await openDrawingFile(f.name, await f.text());
    };
    input.click();
  };
  useEffect(() => {
    const stereo = () => void showStereoLabels(!useDraw.getState().doc.style.stereoLabels);
    window.addEventListener('clausto:draw-open', open);
    window.addEventListener('clausto:draw-stereo', stereo);
    return () => {
      window.removeEventListener('clausto:draw-open', open);
      window.removeEventListener('clausto:draw-stereo', stereo);
    };
  });
  const tip = (label: string, onClick: () => void, icon: React.ReactNode, opts: { shortcut?: string; disabled?: boolean; id?: string; on?: boolean } = {}) => (
    <Tip label={label} shortcut={opts.shortcut} side="bottom">
      <Button id={opts.id} size="icon-sm" variant={opts.on ? 'active' : 'ghost'} onClick={onClick} disabled={opts.disabled} aria-label={label}>
        {icon}
      </Button>
    </Tip>
  );
  return (
    <div className="draw-bar" data-tour="draw-bar">
      {tip('Undo', s.undo, <Undo2Icon />, { shortcut: 'Ctrl Z', disabled: !s.past.length })}
      {tip('Redo', s.redo, <Redo2Icon />, { shortcut: 'Ctrl Shift Z', disabled: !s.future.length })}
      <span className="draw-bar-sep" />
      <Button size="sm" variant="ghost" onClick={() => setTemplates(true)} id="draw-templates-button">
        <LayoutTemplateIcon /> Structures
      </Button>
      <Tip label="Broom: tidy the page. Structures redrawn with even bonds and angles (same molecule, same stereo), each reaction row put on one line with even gaps, arrows made long enough for their text, the caption and legend underneath. Only the selection, if there is one." side="bottom">
        <Button id="draw-clean" size="icon-sm" aria-label="Broom: tidy the page" className="bg-primary/15 text-primary hover:bg-primary/25" onClick={() => void tidyPage()} disabled={isEmptyDrawing(s.doc)}>
          <WandSparklesIcon />
        </Button>
      </Tip>
      {tip('Grid: snap to it (G)', () => useDraw.setState({ grid: !s.grid }), <Grid3x3Icon />, { on: s.grid, id: 'draw-grid' })}
      <span className="draw-bar-sep" />
      {tip('Zoom out', () => zoom(1 / 1.25), <ZoomOutIcon />)}
      <span className="w-10 text-center text-[11px] text-muted-foreground tabular-nums" title="100% = the printed size">
        {Math.round((s.zoom / (96 / 72)) * 100)}%
      </span>
      {tip('Zoom in', () => zoom(1.25), <ZoomInIcon />)}
      {tip('Fit the drawing', () => zoom('fit'), <MaximizeIcon />, { shortcut: '0' })}
      <span className="draw-bar-sep" />
      <Button size="sm" variant="ghost" onClick={() => void toThreeD()} disabled={!s.doc.atoms.length} id="draw-to-3d">
        <BoxIcon /> To 3D
      </Button>
      <Tip label="See it in 3D beside the paper, rebuilt as you draw" side="bottom">
        <Button size="sm" variant={view3d ? 'active' : 'ghost'} onClick={() => useSideViews.getState().set({ draw3d: !view3d })} id="draw-3d-view" aria-pressed={view3d}>
          <BoxIcon className={cn(view3d && 'text-primary')} /> 3D view
        </Button>
      </Tip>
      <Tip label="Animate: the scheme builds itself up, step by step, for a talk (video, GIF or slides)" side="bottom">
        <Button size="sm" variant="ghost" onClick={openAnimate} disabled={isEmptyDrawing(s.doc)} id="draw-animate-button">
          <FilmIcon /> Animate
        </Button>
      </Tip>
      <Tip label="Reaction table: masses, equivalents, mmol and the yield of a step (select its arrow first if there are several)" side="bottom">
        <Button size="sm" variant="ghost" onClick={() => openReactionTable()} disabled={!s.doc.arrows.length} id="draw-rx-button">
          <FlaskConicalIcon /> Table
        </Button>
      </Tip>
      <span className="ml-auto" />
      {tip('Open a .c2d drawing, a ChemDraw .cdxml or a .mol', open, <FolderOpenIcon />)}
      {tip('Save the drawing (.c2d, to edit again)', () => void saveDrawing(), <SaveIcon />, { shortcut: 'Ctrl S' })}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="default" id="draw-export">
            <DownloadIcon /> Export <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel>For the paper</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void exportSvg()} id="draw-export-svg">
            SVG (vector, any size)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportPng(300)}>
            PNG, 300 dpi <DropdownMenuShortcut>Ctrl P</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportPng(600, true)}>PNG, 600 dpi, transparent</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportCdxml()}>ChemDraw (.cdxml)</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>The structures</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void exportMol()}>MOL file (.mol)</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copySmiles()}>Copy the SMILES</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void copyPicture()}>
            <ClipboardCopyIcon /> Copy as a picture <DropdownMenuShortcut>Ctrl Shift C</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TemplatesDialog open={templates} onOpenChange={setTemplates} />
      <AnimateDialog />
      <ReactionTableDialog />
    </div>
  );
}
