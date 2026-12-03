import { useEffect, useMemo, useState } from 'react';
import { BROOM_WHOLE_LIMIT, CARTOON_COLOR_LABEL, type CartoonColor, type Grain, cartoonOn, ligandsOf, partsOf, regionAtoms, useDisplay, useEditor, useZone, zoneAtoms, zoneMode } from '@clausto/viewport';
import {
  type AtomLook,
  type Molecule,
  atomLabel,
  bioSummary,
  centroid,
  chargedGroups,
  components,
  cutCluster,
  estimateCharge,
  formula,
  hydrogenBonds,
  isBiomolecule,
  nearestDistance,
  oniomLayers,
  protonate,
  residueFullName,
  residueGroups,
  residueLabel,
  residueOf,
  waterAtoms,
} from '@clausto/core';
import { baseName } from './save';

/** Below this many atoms an ordinary molecule has nothing to cut a region out of, so the Region panel stays away. */
const REGION_MIN = 30;

/**
 * The Protein panel: shows up by itself when the open structure has protein or nucleic-acid chains (a PDB or mmCIF
 * file, or a .gjf with residue names). Waters, ligands and ions on and off, how the chains are drawn, the active site
 * (the atoms within a radius of a ligand), and setting up a calculation on that site.
 *
 * Any other structure big enough for it gets the Region panel instead: the same radius, the same cluster model,
 * ONIOM layers and fit, without the parts that only mean something for a protein.
 */
export function BioPanel() {
  const bio = useEditor((s) => isBiomolecule(s.mol));
  const big = useEditor((s) => s.mol.atoms.length >= REGION_MIN);
  if (bio) return <BioPanelBody />;
  return big ? <RegionPanelBody /> : null;
}

const CHAIN_LOOKS: [AtomLook, string][] = [
  ['cartoon', 'Cartoon'],
  ['ballstick', 'Balls & sticks'],
  ['tube', 'Tube'],
  ['wireframe', 'Wire'],
  ['spacefill', 'Space fill'],
];

const polymerAtoms = (mol: Molecule) =>
  residueGroups(mol)
    .filter((g) => g.kind === 'protein' || g.kind === 'nucleic')
    .flatMap((g) => g.atoms);

function BioPanelBody() {
  const mol = useEditor((s) => s.mol);
  const tab = useEditor((s) => s.activeTab);
  const selection = useEditor((s) => s.selection);
  const zone = useZone();
  const cartoonColor = useDisplay((s) => s.cartoonColor);
  const residueLabels = useDisplay((s) => s.residueLabels);
  const summary = useMemo(() => bioSummary(mol), [mol]);
  const ligands = useMemo(() => ligandsOf(mol), [mol]);
  const waters = useMemo(() => waterAtoms(mol), [mol]);
  const ionAtoms = useMemo(() => summary.ions.flatMap((g) => g.atoms), [summary]);
  const ligandAtoms = useMemo(() => ligands.flatMap((l) => l.atoms), [ligands]);
  const polymer = useMemo(() => polymerAtoms(mol), [mol]);

  // a new structure: centre the site on its largest ligand (the site stays hidden until asked for)
  useEffect(() => {
    if (zone.tab === tab) return;
    const first = ligands.find((l) => !l.added) ?? ligands[0];
    zone.set({ tab, center: first?.atoms ?? [], point: first ? centroid(mol.atoms, first.atoms) : null, on: false });
  }, [tab, zone, ligands, mol]);

  const inTab = zone.tab === tab;
  const center = inTab ? zone.center.filter((i) => i < mol.atoms.length) : [];
  // hidden atoms (waters by default) are left out: what you see is what goes into the calculation
  const site = useMemo(() => (center.length ? regionAtoms(mol, center, zone.radius, zone.grain).filter((i) => !mol.atoms[i].hidden) : []), [mol, center.join(), zone.radius, zone.grain]); // eslint-disable-line react-hooks/exhaustive-deps
  const siteResidues = useMemo(() => {
    const centerSet = new Set(center);
    const seen = new Map<string, { label: string; name: string; atoms: number[]; d: number }>();
    for (const i of site) {
      const g = residueOf(mol, i);
      if (!g || g.kind === 'water' || g.atoms.every((k) => centerSet.has(k))) continue;
      if (seen.has(g.key)) continue;
      const d = Math.min(...g.atoms.map((k) => nearestDistance(mol, k, center)));
      seen.set(g.key, { label: residueLabel(g.res), name: residueFullName(g.res.name), atoms: g.atoms, d });
    }
    return [...seen.values()].sort((a, b) => a.d - b.d);
  }, [mol, site]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownSite = zoneAtoms(mol, zone, tab);

  const s = useEditor.getState;
  const shown = (atoms: number[]) => atoms.some((i) => !mol.atoms[i]?.hidden);
  const toggle = (atoms: number[]) => atoms.length && s().setHidden(atoms, shown(atoms));
  const chainLook = cartoonOn(mol, polymer) ? 'cartoon' : (polymer.map((i) => mol.atoms[i].look).find((l) => l && l !== 'cartoon') ?? null);
  const setCenter = (atoms: number[]) => zone.set({ tab, center: atoms, point: atoms.length ? centroid(mol.atoms, atoms) : null });
  const centerKey = ligands.findIndex((l) => l.atoms.length === center.length && l.atoms.every((i, k) => center[k] === i));
  const charge = useMemo(() => estimateCharge(mol), [mol]);
  const siteCharge = useMemo(() => (site.length ? estimateCharge(mol, site) : 0), [mol, site]);

  const chains = summary.chains.map((c) => {
    const first = c.residues[0]?.res;
    const last = c.residues[c.residues.length - 1]?.res;
    return `${c.id.trim() || '·'}: ${c.residues.length} ${c.kind === 'nucleic' ? 'nucleotides' : 'residues'}${first && last ? ` (${residueLabel(first)}–${residueLabel(last)})` : ''}`;
  });

  return (
    <section data-tour="bio-panel" id="bio-panel">
      <h2>
        Protein
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
          {summary.chains.length} chain{summary.chains.length === 1 ? '' : 's'} · {summary.chains.reduce((n, c) => n + c.residues.length, 0)} residues
        </span>
      </h2>
      <p className="muted small mb-2" id="bio-summary">
        Chain {chains.join('; ')}. {summary.helix} residues in helices, {summary.strand} in sheets. Charge at pH 7 about {charge > 0 ? '+' : ''}
        {charge}.
      </p>

      <div className="muted small">Show</div>
      <div className="chips mb-2">
        <button type="button" id="toggle-waters" className={waters.length && shown(waters) ? 'on' : ''} disabled={!waters.length} onClick={() => toggle(waters)} title="Waters from the crystal structure">
          Waters ({summary.waters})
        </button>
        <button type="button" id="toggle-ligands" className={ligandAtoms.length && shown(ligandAtoms) ? 'on' : ''} disabled={!ligandAtoms.length} onClick={() => toggle(ligandAtoms)} title={ligands.map((l) => l.label).join(', ')}>
          Ligands ({ligands.length})
        </button>
        <button type="button" id="toggle-ions" className={ionAtoms.length && shown(ionAtoms) ? 'on' : ''} disabled={!ionAtoms.length} onClick={() => toggle(ionAtoms)} title={summary.ions.map((g) => residueLabel(g.res)).join(', ')}>
          Ions ({summary.ions.length})
        </button>
      </div>

      <div className="muted small">Draw the chains as</div>
      <div className="chips mb-2" id="chain-looks">
        {CHAIN_LOOKS.map(([look, label]) => (
          <button key={look} type="button" className={chainLook === look ? 'on' : ''} onClick={() => s().setLook(polymer, look)}>
            {label}
          </button>
        ))}
      </div>
      <label className="row-inline">
        <span>Cartoon colours</span>
        <select id="cartoon-color" value={cartoonColor} onChange={(e) => useDisplay.getState().set({ cartoonColor: e.target.value as CartoonColor })}>
          {(Object.keys(CARTOON_COLOR_LABEL) as CartoonColor[]).map((k) => (
            <option key={k} value={k}>
              {CARTOON_COLOR_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex! items-center gap-2">
        <input type="checkbox" id="residue-labels" checked={residueLabels} onChange={(e) => useDisplay.getState().set({ residueLabels: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Residue labels (His57, Ser195…) on the site
      </label>

      <h2 className="mt-4" data-tour="active-site">
        Active site
      </h2>
      <label className="row-inline">
        <span>Around</span>
        <select
          id="site-center"
          value={centerKey >= 0 ? String(centerKey) : center.length ? 'custom' : ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'selection') setCenter([...selection].sort((a, b) => a - b));
            else if (v !== 'custom' && v !== '') setCenter(ligands[+v].atoms);
          }}
        >
          {!ligands.length && !center.length && <option value="">Select atoms, then pick “The selection”</option>}
          {ligands.map((l, k) => (
            <option key={l.label} value={k}>
              {l.label}
            </option>
          ))}
          {centerKey < 0 && center.length > 0 && <option value="custom">{center.length} chosen atoms</option>}
          {selection.length > 0 && <option value="selection">The selection ({selection.length} atoms)</option>}
        </select>
      </label>
      <div className="row-inline mb-1" title="Whole residues with any atom this close to the centre">
        <span>Radius</span>
        <input id="site-radius-slider" type="range" min={2} max={15} step={0.5} value={zone.radius} onChange={(e) => zone.set({ radius: +e.target.value })} aria-label="Site radius" className="accent-[var(--primary)]" />
        <input
          id="site-radius"
          type="number"
          min={1}
          max={40}
          step={0.5}
          value={zone.radius}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (v > 0) zone.set({ radius: Math.min(40, v) });
          }}
          className="max-w-16"
          aria-label="Site radius in Å"
        />
        <span>Å</span>
      </div>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="site-only" checked={inTab && zone.on} disabled={!center.length} onChange={(e) => zone.set({ on: e.target.checked, tab })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Show only the site
      </label>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="site-keep-cartoon" checked={zone.keepCartoon} onChange={(e) => zone.set({ keepCartoon: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Keep the cartoon of the rest
      </label>
      <label className="flex! items-center gap-2" title="On: a residue with any atom inside the radius comes whole. Off: only the atoms inside it, cut where the bonds cross">
        <input type="checkbox" id="site-whole" checked={zone.grain === 'auto'} onChange={(e) => zone.set({ grain: e.target.checked ? 'auto' : 'atom' })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Whole residues (off: cut at the radius)
      </label>
      {center.length > 0 && (
        <>
          <div className="muted small" id="site-count">
            {siteResidues.length} residue{siteResidues.length === 1 ? '' : 's'} within {zone.radius} Å ({site.length} atoms{shownSite ? ', shown' : ''}) · charge about {siteCharge > 0 ? '+' : ''}
            {siteCharge}
          </div>
          <div className="chips mb-2 max-h-28 overflow-y-auto" id="site-residues">
            {siteResidues.map((r) => (
              <button
                key={r.label}
                type="button"
                title={`${r.name}, ${r.d.toFixed(1)} Å from the centre. Click to select it`}
                onClick={(e) => {
                  s().setSelection(r.atoms, e.shiftKey);
                  s().requestFrame(r.atoms);
                }}
              >
                {r.label} <span className="muted">{r.d.toFixed(1)}</span>
              </button>
            ))}
          </div>
          <div className="chips mb-2">
            <button type="button" id="site-select" onClick={() => s().setSelection(site)} title="Select every atom of the site">
              Select the site
            </button>
            <button type="button" id="site-ballstick" onClick={() => s().setLook(site, 'ballstick')} title="Draw the site's residues as balls and sticks; the rest keeps its look">
              Balls & sticks for the site
            </button>
            <button type="button" id="site-frame" onClick={() => s().requestFrame(site)} title="Zoom the view onto the site">
              Frame it
            </button>
          </div>
        </>
      )}

      <div className="muted small mt-3">The broom on a protein moves only the ligand (or the selection) and holds the rest still.</div>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="broom-sidechains" checked={zone.flexible} onChange={(e) => zone.set({ flexible: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Let the side chains around it move too
      </label>
      <label className="flex! items-center gap-2">
        <input type="checkbox" id="broom-search" checked={zone.search} onChange={(e) => zone.set({ search: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Always search for a new pose (otherwise only when it starts badly placed)
      </label>

      <HBondSection mol={mol} atoms={site.length ? site : null} what={site.length ? `of the site` : 'in the structure'} />

      {center.length > 0 && <SiteCalculations mol={mol} center={center} site={site} radius={zone.radius} grain={zone.grain} bio />}
    </section>
  );
}

/**
 * The hydrogen bonds of a site or region (or of the whole structure when nothing is chosen): the donor, the acceptor
 * and the distance a crystallographer would quote, with the pair selectable and the dashed lines switchable from here.
 * A crystal structure carries no hydrogens, so there the geometry gives the heavy-atom contacts, and it says so.
 */
function HBondSection({ mol, atoms, what }: { mol: Molecule; atoms: number[] | null; what: string }) {
  const show = useDisplay((st) => st.hbonds);
  const s = useEditor.getState;
  const bonds = useMemo(() => hydrogenBonds(mol, { among: atoms, limit: 200 }), [mol, atoms]);
  const noH = bonds.length > 0 && bonds.every((b) => b.hydrogen === null);
  return (
    <div data-tour="hbonds">
      <h2 className="mt-4">Hydrogen bonds</h2>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="show-hbonds" checked={show} onChange={(e) => useDisplay.getState().set({ hbonds: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Draw them in the view (dashed)
      </label>
      <div className="muted small" id="hbond-count">
        {bonds.length ? `${bonds.length} within 3.5 Å ${what}` : `None ${what}`}
        {noH ? '. The file has no hydrogens, so these are the heavy-atom contacts.' : ''}
      </div>
      {bonds.length > 0 && (
        <div className="chips mb-2 max-h-28 overflow-y-auto" id="hbond-list">
          {bonds.slice(0, 24).map((b) => (
            <button
              key={`${b.donor}-${b.acceptor}`}
              type="button"
              title={`${b.distance.toFixed(2)} Å${b.angle === null ? '' : `, D–H···A ${b.angle.toFixed(0)}°`}${b.weak ? ', weak (sulfur or fluorine)' : ''}. Click to select both atoms`}
              onClick={(e) => {
                s().setSelection(b.hydrogen === null ? [b.donor, b.acceptor] : [b.donor, b.hydrogen, b.acceptor], e.shiftKey);
                s().requestFrame([b.donor, b.acceptor]);
              }}
            >
              {atomLabel(mol, b.donor)}···{atomLabel(mol, b.acceptor)} <span className="muted">{b.distance.toFixed(2)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The Region panel: what the Protein panel gives a protein, for every other structure big enough to need it (a
 * solvated cluster, a crystal fragment, a host with its guest, two reactants). Waters on and off, a region around a
 * molecule or the selection, fitting one part into the rest, and a calculation on that region.
 */
function RegionPanelBody() {
  const mol = useEditor((st) => st.mol);
  const tab = useEditor((st) => st.activeTab);
  const selection = useEditor((st) => st.selection);
  const busy = useEditor((st) => st.busy);
  const zone = useZone();
  const s = useEditor.getState;
  const parts = useMemo(() => partsOf(mol), [mol]);
  const waters = useMemo(() => waterAtoms(mol), [mol]);
  const waterCount = useMemo(() => waters.filter((i) => mol.atoms[i].element === 'O').length, [mol, waters]);
  const several = parts.length > 1;

  // a new structure: nothing chosen yet. One single molecule has no whole parts to keep, so its region is cut at the radius
  useEffect(() => {
    if (zone.tab === tab) return;
    zone.set({ tab, center: [], point: null, on: false, grain: several ? 'auto' : 'atom' });
  }, [tab, zone, several]);

  const inTab = zone.tab === tab;
  const center = inTab ? zone.center.filter((i) => i < mol.atoms.length) : [];
  const region = useMemo(() => (center.length ? regionAtoms(mol, center, zone.radius, zone.grain).filter((i) => !mol.atoms[i].hidden) : []), [mol, center.join(), zone.radius, zone.grain]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The molecules the region touches (the centre's own left out), nearest first: the Region panel's residue list. */
  const near = useMemo(() => {
    if (!several || !region.length) return [];
    const centerSet = new Set(center);
    const comps = components(mol);
    const of = new Map<number, number>();
    comps.forEach((c, k) => c.forEach((i) => of.set(i, k)));
    const seen = new Map<number, { label: string; atoms: number[]; d: number }>();
    for (const i of region) {
      const k = of.get(i);
      if (k === undefined || seen.has(k) || comps[k].every((j) => centerSet.has(j))) continue;
      seen.set(k, { label: formula(mol, comps[k]), atoms: comps[k], d: Math.min(...comps[k].map((j) => nearestDistance(mol, j, center))) });
    }
    return [...seen.values()].sort((a, b) => a.d - b.d).slice(0, 60);
  }, [mol, region]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownRegion = zoneAtoms(mol, zone, tab);

  const shown = (atoms: number[]) => atoms.some((i) => !mol.atoms[i]?.hidden);
  const setCenter = (atoms: number[]) => zone.set({ tab, center: atoms, point: atoms.length ? centroid(mol.atoms, atoms) : null });
  const centerKey = parts.findIndex((p) => p.atoms.length === center.length && p.atoms.every((i, k) => center[k] === i));

  return (
    <section data-tour="region-panel" id="region-panel">
      <h2>
        Region
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
          {mol.atoms.length} atoms{several ? ` · ${parts.length} molecules` : ''}
        </span>
      </h2>
      <p className="muted small mb-2" id="region-summary">
        {several ? `${parts.length} separate molecules` : 'One molecule'}
        {waterCount ? `, ${waterCount} water${waterCount === 1 ? '' : 's'}` : ''}. Keep only the part you care about: everything else can stay out of the way, be frozen, or go in a low ONIOM layer.
      </p>

      {waters.length > 0 && (
        <>
          <div className="muted small">Show</div>
          <div className="chips mb-2">
            <button type="button" id="region-waters" className={shown(waters) ? 'on' : ''} onClick={() => s().setHidden(waters, shown(waters))} title="Water molecules (from a crystal structure or a solvated box)">
              Waters ({waterCount})
            </button>
          </div>
        </>
      )}

      <label className="row-inline">
        <span>Around</span>
        <select
          id="region-center"
          value={centerKey >= 0 ? String(centerKey) : center.length ? 'custom' : ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'selection') setCenter([...selection].sort((a, b) => a - b));
            else if (v !== 'custom' && v !== '') setCenter(parts[+v].atoms);
          }}
        >
          {!center.length && <option value="">{several ? 'Pick a molecule, or the selection' : 'Select atoms, then “The selection”'}</option>}
          {several && parts.map((pt, k) => (
            <option key={pt.label} value={k}>
              {pt.label}
            </option>
          ))}
          {centerKey < 0 && center.length > 0 && <option value="custom">{center.length} chosen atoms</option>}
          {selection.length > 0 && <option value="selection">The selection ({selection.length} atoms)</option>}
        </select>
      </label>
      <div className="row-inline mb-1" title="Everything with an atom this close to the centre">
        <span>Radius</span>
        <input id="region-radius-slider" type="range" min={2} max={20} step={0.5} value={zone.radius} onChange={(e) => zone.set({ radius: +e.target.value })} aria-label="Region radius" className="accent-[var(--primary)]" />
        <input
          id="region-radius"
          type="number"
          min={1}
          max={60}
          step={0.5}
          value={zone.radius}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (v > 0) zone.set({ radius: Math.min(60, v) });
          }}
          className="max-w-16"
          aria-label="Region radius in Å"
        />
        <span>Å</span>
      </div>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="region-only" checked={inTab && zone.on} disabled={!center.length} onChange={(e) => zone.set({ on: e.target.checked, tab })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Show only the region
      </label>
      <label className="flex! items-center gap-2" title={several ? 'On: a molecule with any atom inside the radius comes whole. Off: only the atoms inside it, cut where the bonds cross' : 'This structure is one molecule, so the region is cut at the radius'}>
        <input type="checkbox" id="region-whole" checked={several && zone.grain === 'auto'} disabled={!several} onChange={(e) => zone.set({ grain: e.target.checked ? 'auto' : 'atom' })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Whole molecules (off: cut at the radius)
      </label>

      {center.length > 0 && (
        <>
          <div className="muted small" id="region-count">
            {region.length} atom{region.length === 1 ? '' : 's'} within {zone.radius} Å{several ? ` · ${near.length} molecule${near.length === 1 ? '' : 's'} around it` : ''}
            {shownRegion ? ' · shown' : ''}
          </div>
          {near.length > 0 && (
            <div className="chips mb-2 max-h-28 overflow-y-auto" id="region-near">
              {near.map((r) => (
                <button
                  key={`${r.label}-${r.atoms[0]}`}
                  type="button"
                  title={`${r.atoms.length} atoms, ${r.d.toFixed(1)} Å from the centre. Click to select it`}
                  onClick={(e) => {
                    s().setSelection(r.atoms, e.shiftKey);
                    s().requestFrame(r.atoms);
                  }}
                >
                  {r.label} <span className="muted">{r.d.toFixed(1)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="chips mb-2">
            <button type="button" id="region-select" onClick={() => s().setSelection(region)} title="Select every atom of the region">
              Select the region
            </button>
            <button type="button" id="region-ballstick" onClick={() => s().setLook(region, 'ballstick')} title="Draw the region as balls and sticks; the rest keeps its look">
              Balls & sticks for the region
            </button>
            <button type="button" id="region-frame" onClick={() => s().requestFrame(region)} title="Zoom the view onto the region">
              Frame it
            </button>
          </div>
        </>
      )}

      <h2 className="mt-4" data-tour="region-fit">
        Fit one part into the rest
      </h2>
      <p className="muted small mb-2">Select a molecule (a guest in a host, something on a surface, a ligand in a pocket): it is moved, turned and searched into place, while everything else holds still but takes full part.</p>
      <button type="button" id="region-fit" className="w-full" disabled={!selection.length || busy} onClick={() => void s().fitSelection()} title="Empirical docking score (shape, repulsion, hydrophobic contact, hydrogen bonds) with UFF for the selection's own shape">
        {selection.length ? `Fit the selection (${selection.length} atoms) into the rest` : 'Select the part to fit'}
      </button>
      <label className="flex! items-center gap-2 mt-1">
        <input type="checkbox" id="region-search" checked={zone.search} onChange={(e) => zone.set({ search: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Always search for a new pose (otherwise only when it starts badly placed)
      </label>
      {mol.atoms.length > BROOM_WHOLE_LIMIT && <p className="muted small mt-1">The broom does this too on a structure this big: with a selection it fits that part instead of cleaning all {mol.atoms.length} atoms.</p>}

      <HBondSection mol={mol} atoms={region.length ? region : null} what={region.length ? 'of the region' : 'in the structure'} />

      {center.length > 0 && <SiteCalculations mol={mol} center={center} site={region} radius={zone.radius} grain={zone.grain} />}
    </section>
  );
}

/**
 * Setting up a calculation on the site or region: hydrogens, freezing, a cluster model or ONIOM layers. The same
 * section serves a protein pocket and a region of an ordinary structure; `bio` only changes the wording, the charge
 * at pH 7 and the solvent of the cluster's route.
 */
function SiteCalculations({ mol, center, site, radius, grain, bio }: { mol: Molecule; center: number[]; site: number[]; radius: number; grain: Grain; bio?: boolean }) {
  const [freezeCut, setFreezeCut] = useState(true);
  const [low, setLow] = useState<'PM6' | 'PM7' | 'UFF'>('PM6');
  const [freezeBeyond, setFreezeBeyond] = useState(12);
  const s = useEditor.getState;
  const fileName = useEditor((st) => st.fileName);
  // crystal structures have no hydrogens on the protein (a ligand may have them): look at the site's residues
  const hasH = useMemo(() => site.some((i) => mol.atoms[i].element === 'H' && (!bio || residueOf(mol, i)?.kind === 'protein')), [mol, site, bio]);
  const siteSet = useMemo(() => new Set(site), [site]);

  /** The structure with hydrogens at pH 7 on `atoms` (all when not given), and the site found again around the centre. */
  const withHydrogens = (atoms?: number[]) => {
    const m = protonate(mol, atoms).mol;
    return { mol: m, site: regionAtoms(m, center, radius, grain).filter((i) => !m.atoms[i].hidden) };
  };

  const cluster = () => {
    const h = hasH ? { mol, site } : withHydrogens(site);
    const r = cutCluster(h.mol, h.site, { freezeCut });
    const atoms = r.mol.atoms.map((a) => ({ ...a, look: 'ballstick' as const }));
    // a protein interior is about as polar as diethyl ether (ε ≈ 4); an ordinary structure gets no solvent of its own
    const route = `#p opt b3lyp/6-31g(d,p) empiricaldispersion=gd3bj${bio ? ' scrf=(cpcm,solvent=diethylether)' : ''}`;
    const out: Molecule = { ...r.mol, atoms, job: { ...r.mol.job, route, title: `Cluster model of the ${bio ? 'site' : 'region'} (${radius} Å), cut from ${fileName}` } };
    s().load(out, `${baseName(fileName)}-${bio ? 'pocket' : 'region'}.gjf`, { replace: false });
    const groups = r.charged.map((g) => `${g.label} ${g.charge > 0 ? '+' : '−'}`).join(', ');
    s().say(`Cluster model: ${out.atoms.length} atoms, ${r.caps} H caps where bonds were cut${freezeCut ? `, ${r.frozen} atoms frozen at the cuts` : ''}. Charge ${r.charge} (${groups || 'no charged groups'}). Check the charge before you run it.`);
  };

  const oniom = () => {
    const needsH = bio ? !mol.atoms.some((a, i) => a.element === 'H' && residueOf(mol, i)?.kind === 'protein') : !mol.atoms.some((a) => a.element === 'H');
    const h = needsH ? withHydrogens() : { mol, site };
    const r = oniomLayers(h.mol, h.site, { freezeBeyond, center, whole: zoneMode(h.mol, grain) });
    const lowLevel = low === 'UFF' ? 'uff' : low.toLowerCase();
    const route = `#p oniom(b3lyp/6-31g(d):${lowLevel}) opt${low === 'UFF' ? ' geom=connectivity' : ''}`;
    const what = bio ? 'site' : 'region';
    const out: Molecule = { ...r.mol, job: { ...r.mol.job, route, title: `ONIOM: ${what} within ${radius} Å high, rest ${low}, frozen beyond ${freezeBeyond} Å (${fileName})` } };
    s().load(out, `${baseName(fileName)}-oniom.gjf`, { replace: false });
    s().say(`ONIOM set up: ${r.high} atoms high (B3LYP), ${r.low} low (${low}), ${r.frozen} frozen beyond ${freezeBeyond} Å, ${r.links} link atoms. Charges: whole ${r.charge}, ${what} ${r.modelCharge}.`);
  };

  const freezeAllBut = () => {
    const atoms = mol.atoms.map((a, i) => (siteSet.has(i) ? (({ frozen: _f, ...rest }) => rest)(a) : { ...a, frozen: true }));
    s().commit({ ...mol, atoms }, `Froze ${mol.atoms.length - site.length} atoms outside the ${bio ? 'site' : 'region'}; ${site.length} in it can move`);
  };
  const unfreeze = () => s().commit({ ...mol, atoms: mol.atoms.map(({ frozen: _f, ...rest }) => rest) }, 'Unfroze every atom');
  const anyFrozen = mol.atoms.some((a) => a.frozen);
  const charged = useMemo(() => chargedGroups(mol, site), [mol, site]);
  const siteCharge = charged.reduce((n, g) => n + g.charge, 0);

  return (
    <div data-tour="site-calc">
      <h2 className="mt-4">Calculation on the {bio ? 'site' : 'region'}</h2>
      <p className="muted small mb-2">
        {mol.atoms.some((a) => a.hidden) ? 'Hidden atoms are left out. ' : ''}
        {bio ? (
          <>Charged groups in the site at pH 7: {charged.length ? charged.map((g) => `${g.label} ${g.charge > 0 ? '+' : '−'}`).join(', ') : 'none'}. </>
        ) : (
          <>
            {site.length} atoms in the region{charged.length ? `, charged: ${charged.map((g) => `${g.label} ${g.charge > 0 ? '+' : '−'}`).join(', ')}` : ''}.{' '}
          </>
        )}
        <button type="button" className="link small" id="site-use-charge" onClick={() => s().setJob({ charge: siteCharge })} title="Put this charge in the Gaussian job">
          Use charge {siteCharge}
        </button>
      </p>
      <div className="chips mb-2">
        <button
          type="button"
          id="site-hydrogens"
          disabled={hasH}
          onClick={() => {
            const r = protonate(mol, site);
            s().commit(r.mol, `Added ${r.added} hydrogens to the site at pH 7 (Asp, Glu charged; Lys, Arg protonated; His neutral)`);
          }}
          title={hasH ? `The ${bio ? 'site' : 'region'} already has hydrogens` : bio ? 'Hydrogens at pH 7 on the site (crystal structures come without them)' : 'Fill the free valences in the region with hydrogens (X-ray and MD structures often come without them)'}
        >
          {bio ? 'Add hydrogens (pH 7)' : 'Add the missing hydrogens'}
        </button>
        <button type="button" id="site-freeze" onClick={freezeAllBut} title={`Freeze every atom outside the ${bio ? 'site' : 'region'}: an optimisation then moves only what is inside it`}>
          Freeze all but the {bio ? 'site' : 'region'}
        </button>
        {anyFrozen && (
          <button type="button" id="site-unfreeze" onClick={unfreeze}>
            Unfreeze all
          </button>
        )}
      </div>

      <div className="muted small">Cluster model: the {bio ? 'site' : 'region'} cut out, with H caps on the cut bonds</div>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="cluster-freeze" checked={freezeCut} onChange={(e) => setFreezeCut(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Freeze the atoms at the cuts (keeps the shape the {bio ? 'protein' : 'structure'} gave it)
      </label>
      <button type="button" id="site-cluster" className="mb-3 w-full" onClick={cluster} title={bio ? 'Opens the cluster model in a new tab as a .gjf: B3LYP-D3/6-31G(d,p) in CPCM (ε ≈ 4, like a protein)' : 'Opens the cluster model in a new tab as a .gjf: B3LYP-D3/6-31G(d,p)'}>
        Cut out a cluster model
      </button>

      <div className="muted small">ONIOM: the {bio ? 'site' : 'region'} at a high level, the rest at a low level</div>
      <div className="row-inline mb-1">
        <span>Low level</span>
        <select id="oniom-low" value={low} onChange={(e) => setLow(e.target.value as typeof low)}>
          <option value="PM6">PM6 (semi-empirical)</option>
          <option value="PM7">PM7 (semi-empirical)</option>
          <option value="UFF">UFF (force field)</option>
        </select>
      </div>
      <div className="row-inline mb-2" title="Atoms farther than this from the centre are frozen: they keep the structure's shape and save time">
        <span>Freeze beyond</span>
        <input id="oniom-freeze" type="number" min={0} step={1} value={freezeBeyond} onChange={(e) => setFreezeBeyond(Math.max(0, Number.parseFloat(e.target.value) || 0))} className="max-w-16" />
        <span>Å</span>
      </div>
      <button type="button" id="site-oniom" className="w-full" onClick={oniom} title={bio ? 'Opens the layered input in a new tab (hydrogens are added at pH 7 first if the protein has none)' : 'Opens the layered input in a new tab (missing hydrogens are added first)'}>
        Set up ONIOM
      </button>
    </div>
  );
}
