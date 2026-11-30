import { useEffect, useMemo, useState } from 'react';
import { CARTOON_COLOR_LABEL, type CartoonColor, cartoonOn, ligandsOf, useDisplay, useEditor, useZone, zoneAtoms } from '@clausto/viewport';
import {
  type AtomLook,
  type Molecule,
  bioSummary,
  centroid,
  chargedGroups,
  cutCluster,
  estimateCharge,
  isBiomolecule,
  nearestDistance,
  oniomLayers,
  pocketAtoms,
  protonate,
  residueFullName,
  residueGroups,
  residueLabel,
  residueOf,
  waterAtoms,
} from '@clausto/core';
import { baseName } from './save';

/**
 * The Protein panel: shows up by itself when the open structure has protein or nucleic-acid chains (a PDB or mmCIF
 * file, or a .gjf with residue names). Waters, ligands and ions on and off, how the chains are drawn, the active site
 * (the atoms within a radius of a ligand), and setting up a calculation on that site.
 */
export function BioPanel() {
  const bio = useEditor((s) => isBiomolecule(s.mol));
  return bio ? <BioPanelBody /> : null;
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
  const site = useMemo(() => (center.length ? pocketAtoms(mol, center, zone.radius).filter((i) => !mol.atoms[i].hidden) : []), [mol, center.join(), zone.radius]); // eslint-disable-line react-hooks/exhaustive-deps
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
      <label className="flex! items-center gap-2">
        <input type="checkbox" id="site-keep-cartoon" checked={zone.keepCartoon} onChange={(e) => zone.set({ keepCartoon: e.target.checked })} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Keep the cartoon of the rest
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

      {center.length > 0 && <SiteCalculations mol={mol} center={center} site={site} radius={zone.radius} />}
    </section>
  );
}

/** Setting up a calculation on the site: hydrogens, freezing, a cluster model or ONIOM layers. */
function SiteCalculations({ mol, center, site, radius }: { mol: Molecule; center: number[]; site: number[]; radius: number }) {
  const [freezeCut, setFreezeCut] = useState(true);
  const [low, setLow] = useState<'PM6' | 'PM7' | 'UFF'>('PM6');
  const [freezeBeyond, setFreezeBeyond] = useState(12);
  const s = useEditor.getState;
  const fileName = useEditor((st) => st.fileName);
  // crystal structures have no hydrogens on the protein (a ligand may have them): look at the site's residues
  const hasH = useMemo(() => site.some((i) => mol.atoms[i].element === 'H' && residueOf(mol, i)?.kind === 'protein'), [mol, site]);
  const siteSet = useMemo(() => new Set(site), [site]);

  /** The structure with hydrogens at pH 7 on `atoms` (all when not given), and the site found again around the centre. */
  const withHydrogens = (atoms?: number[]) => {
    const m = protonate(mol, atoms).mol;
    return { mol: m, site: pocketAtoms(m, center, radius).filter((i) => !m.atoms[i].hidden) };
  };

  const cluster = () => {
    const h = hasH ? { mol, site } : withHydrogens(site);
    const r = cutCluster(h.mol, h.site, { freezeCut });
    const atoms = r.mol.atoms.map((a) => ({ ...a, look: 'ballstick' as const }));
    const route = '#p opt b3lyp/6-31g(d,p) empiricaldispersion=gd3bj scrf=(cpcm,solvent=diethylether)';
    const out: Molecule = { ...r.mol, atoms, job: { ...r.mol.job, route, title: `Cluster model of the site (${radius} Å), cut from ${fileName}` } };
    s().load(out, `${baseName(fileName)}-pocket.gjf`, { replace: false });
    const groups = r.charged.map((g) => `${g.label} ${g.charge > 0 ? '+' : '−'}`).join(', ');
    s().say(`Cluster model: ${out.atoms.length} atoms, ${r.caps} H caps where bonds were cut${freezeCut ? `, ${r.frozen} atoms frozen at the cuts` : ''}. Charge ${r.charge} (${groups || 'no charged groups'}). Check the charge before you run it.`);
  };

  const oniom = () => {
    const h = mol.atoms.some((a, i) => a.element === 'H' && residueOf(mol, i)?.kind === 'protein') ? { mol, site } : withHydrogens();
    const r = oniomLayers(h.mol, h.site, { freezeBeyond, center });
    const lowLevel = low === 'UFF' ? 'uff' : low.toLowerCase();
    const route = `#p oniom(b3lyp/6-31g(d):${lowLevel}) opt${low === 'UFF' ? ' geom=connectivity' : ''}`;
    const out: Molecule = { ...r.mol, job: { ...r.mol.job, route, title: `ONIOM: site within ${radius} Å high, rest ${low}, frozen beyond ${freezeBeyond} Å (${fileName})` } };
    s().load(out, `${baseName(fileName)}-oniom.gjf`, { replace: false });
    s().say(`ONIOM set up: ${r.high} atoms high (B3LYP), ${r.low} low (${low}), ${r.frozen} frozen beyond ${freezeBeyond} Å, ${r.links} link atoms. Charges: whole ${r.charge}, site ${r.modelCharge}.`);
  };

  const freezeAllBut = () => {
    const atoms = mol.atoms.map((a, i) => (siteSet.has(i) ? (({ frozen: _f, ...rest }) => rest)(a) : { ...a, frozen: true }));
    s().commit({ ...mol, atoms }, `Froze ${mol.atoms.length - site.length} atoms outside the site; ${site.length} in it can move`);
  };
  const unfreeze = () => s().commit({ ...mol, atoms: mol.atoms.map(({ frozen: _f, ...rest }) => rest) }, 'Unfroze every atom');
  const anyFrozen = mol.atoms.some((a) => a.frozen);
  const charged = useMemo(() => chargedGroups(mol, site), [mol, site]);
  const siteCharge = charged.reduce((n, g) => n + g.charge, 0);

  return (
    <div data-tour="site-calc">
      <h2 className="mt-4">Calculation on the site</h2>
      <p className="muted small mb-2">
        {mol.atoms.some((a) => a.hidden) ? 'Hidden atoms are left out. ' : ''}Charged groups in the site at pH 7: {charged.length ? charged.map((g) => `${g.label} ${g.charge > 0 ? '+' : '−'}`).join(', ') : 'none'}.{' '}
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
          title={hasH ? 'The site already has hydrogens' : 'Hydrogens at pH 7 on the site (crystal structures come without them)'}
        >
          Add hydrogens (pH 7)
        </button>
        <button type="button" id="site-freeze" onClick={freezeAllBut} title="Freeze every atom outside the site: an optimisation then moves only the pocket">
          Freeze all but the site
        </button>
        {anyFrozen && (
          <button type="button" id="site-unfreeze" onClick={unfreeze}>
            Unfreeze all
          </button>
        )}
      </div>

      <div className="muted small">Cluster model: the site cut out, with H caps on the cut bonds</div>
      <label className="flex! items-center gap-2 mb-1!">
        <input type="checkbox" id="cluster-freeze" checked={freezeCut} onChange={(e) => setFreezeCut(e.target.checked)} className="size-3.5 cursor-pointer accent-[var(--primary)]" />
        Freeze the atoms at the cuts (keeps the shape the protein gave it)
      </label>
      <button type="button" id="site-cluster" className="mb-3 w-full" onClick={cluster} title="Opens the cluster model in a new tab as a .gjf: B3LYP-D3/6-31G(d,p) in CPCM (ε ≈ 4, like a protein)">
        Cut out a cluster model
      </button>

      <div className="muted small">ONIOM: the site at a high level, the rest of the protein at a low level</div>
      <div className="row-inline mb-1">
        <span>Low level</span>
        <select id="oniom-low" value={low} onChange={(e) => setLow(e.target.value as typeof low)}>
          <option value="PM6">PM6 (semi-empirical)</option>
          <option value="PM7">PM7 (semi-empirical)</option>
          <option value="UFF">UFF (force field)</option>
        </select>
      </div>
      <div className="row-inline mb-2" title="Atoms farther than this from the centre are frozen: they keep the protein's shape and save time">
        <span>Freeze beyond</span>
        <input id="oniom-freeze" type="number" min={0} step={1} value={freezeBeyond} onChange={(e) => setFreezeBeyond(Math.max(0, Number.parseFloat(e.target.value) || 0))} className="max-w-16" />
        <span>Å</span>
      </div>
      <button type="button" id="site-oniom" className="w-full" onClick={oniom} title="Opens the layered input in a new tab (hydrogens are added at pH 7 first if the protein has none)">
        Set up ONIOM
      </button>
    </div>
  );
}
