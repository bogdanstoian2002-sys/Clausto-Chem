import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import type { Molecule } from '@clausto/core';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useStage } from './stage';
import { type RenderStyle, useEditor } from './store';
import { useMoveOptions } from './moveOptions';
import { atomColor, atomRadius, bondSegments, showsBonds } from './appearance';

export { atomColor, atomRadius, bondSegments };
import { pickTargets } from './pick';
import { AtomLabels, CartesianAxes, CellBox, HBondOverlay, MeasureOverlay, ResidueLabels, StereoOverlay } from './Labels';
import { MATERIAL_PBR, QUALITY_DETAIL, useDisplay } from './display';
import { useShownAnnotations } from './annotations';
import { VolumeView } from './VolumeView';
import { atomLooks, useZone, zoneAtoms } from './bio';
import { buildCartoon } from './cartoon';
import { selectionIsFocus, useFocus } from './focus';
import { isBiomolecule, residueGroups } from '@clausto/core';

const geoCache = new Map<string, THREE.BufferGeometry>();
/** Above this many atoms (a protein) spheres and cylinders get half the segments: at that size nobody sees the facets. */
const BIG = 800;
function sphereFor(q: keyof typeof QUALITY_DETAIL, n = 0) {
  const big = n > BIG && q !== 'draft';
  const k = `s${q}${big ? 'big' : ''}`;
  const [w, h] = QUALITY_DETAIL[q].sphere;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.SphereGeometry(1, big ? Math.max(12, w / 2) : w, big ? Math.max(8, h / 2) : h));
  return geoCache.get(k)!;
}
function cylinderFor(q: keyof typeof QUALITY_DETAIL, n = 0) {
  const big = n > BIG && q !== 'draft';
  const k = `c${q}${big ? 'big' : ''}`;
  const sides = QUALITY_DETAIL[q].cylinder;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.CylinderGeometry(1, 1, 1, big ? Math.max(8, Math.round(sides / 2)) : sides, 1, true));
  return geoCache.get(k)!;
}

let toonRamp: THREE.DataTexture | null = null;
function ramp() {
  if (!toonRamp) {
    toonRamp = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
    toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.needsUpdate = true;
  }
  return toonRamp;
}

/** The atom/bond material for the chosen look. */
function LookMaterial({ bond = false, vertexColors = false }: { bond?: boolean; vertexColors?: boolean }) {
  const material = useDisplay((s) => s.material);
  const opacity = useDisplay((s) => s.opacity);
  const transparent = opacity < 0.995;
  const common = { transparent, opacity, depthWrite: !transparent || opacity > 0.6, ...(vertexColors ? { vertexColors: true, side: THREE.DoubleSide } : {}) };
  const pbr = MATERIAL_PBR[material];
  const k = vertexColors ? '-v' : '';
  if (material === 'toon') return <meshToonMaterial key={`toon${k}`} gradientMap={ramp()} {...common} />;
  if (material === 'glossy') return <meshPhysicalMaterial key={`glossy${k}`} roughness={pbr.roughness} metalness={pbr.metalness} clearcoat={1} clearcoatRoughness={0.06} {...common} />;
  return <meshStandardMaterial key={`${material}${k}`} roughness={bond ? Math.min(1, pbr.roughness + 0.05) : pbr.roughness} metalness={pbr.metalness} {...common} />;
}


/** A molecule drawn read-only (the second view of a split screen) instead of the shown tab's: no picking, no labels. */
const Fixed = createContext<{ mol: Molecule; style: RenderStyle } | null>(null);

/** The shown tab's molecule and style, or the fixed one of a second view. */
function useShown(): { mol: Molecule; style: RenderStyle; fixed: boolean } {
  const fixed = useContext(Fixed);
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  return fixed ? { ...fixed, fixed: true } : { mol, style, fixed: false };
}

/** Atoms and bonds of a molecule that is not the shown tab's, for a second view. */
export function FixedMolecule({ mol, style }: { mol: Molecule; style: RenderStyle }) {
  const bonds = useDisplay((s) => s.bonds);
  const value = useMemo(() => ({ mol, style }), [mol, style]);
  return (
    <Fixed.Provider value={value}>
      <Atoms />
      {bonds && <Bonds />}
      <Cartoon />
    </Fixed.Provider>
  );
}

/** How each atom of the shown molecule is drawn (its own look, the cartoon, the shown site), or null when it is not. */
function useLooks(): (RenderStyle | null)[] {
  const { mol, style, fixed } = useShown();
  const zone = useZone();
  const tab = useEditor((s) => s.activeTab);
  return useMemo(() => atomLooks(mol, style, fixed ? null : zoneAtoms(mol, zone, tab)), [mol, style, zone, tab, fixed]);
}

/** Helices, sheets and loops of the residues drawn as cartoon. */
function Cartoon() {
  const { mol, fixed } = useShown();
  const color = useDisplay((s) => s.cartoonColor);
  const quality = useDisplay((s) => s.quality);
  const zone = useZone();
  const tab = useEditor((s) => s.activeTab);
  const hideRest = !fixed && zone.on && zone.tab === tab && !zone.keepCartoon && zone.center.length > 0;
  const shown = !fixed ? zoneAtoms(mol, zone, tab) : null;
  const built = useMemo(() => {
    if (!mol.atoms.some((a) => a.look === 'cartoon')) return null;
    return buildCartoon(mol, color, quality, hideRest && shown ? (g) => g.atoms.some((i) => shown.has(i)) : undefined);
  }, [mol, color, quality, hideRest, shown]);
  const ref = useRef<THREE.Mesh>(null!);
  useLayoutEffect(() => {
    if (fixed) return;
    pickTargets.cartoon = built ? ref.current : null;
    pickTargets.residueOfVertex = built?.residueOfVertex ?? null;
    return () => {
      pickTargets.cartoon = null;
      pickTargets.residueOfVertex = null;
    };
  }, [built, fixed]);
  useLayoutEffect(() => () => built?.geometry.dispose(), [built]);
  if (!built) return null;
  return (
    <mesh ref={ref} geometry={built.geometry} frustumCulled={false}>
      <LookMaterial vertexColors />
    </mesh>
  );
}
void isBiomolecule;
void residueGroups;

const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
const UP = new THREE.Vector3(0, 1, 0);

function Atoms() {
  const { mol, style, fixed } = useShown();
  const { hidden, colors, atomScale, bondScale, quality } = useDisplay();
  const shownTint = useShownAnnotations()?.colors;
  const tint = fixed ? undefined : shownTint;
  const looks = useLooks();
  const ref = useRef<THREE.InstancedMesh>(null!);
  const n = mol.atoms.length;
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    mol.atoms.forEach((a, i) => {
      const look = looks[i];
      const r = a.hidden || hidden.includes(a.element) || !look ? 0 : atomRadius(a.element, look);
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(tint?.[i] ?? atomColor(a.element)));
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    if (!fixed) pickTargets.atoms = mesh;
  }, [mol, style, n, hidden, colors, atomScale, bondScale, quality, tint, fixed, looks]);
  return (
    <instancedMesh key={`${quality}-${Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))}${n > BIG ? 'b' : ''}`} ref={ref} args={[sphereFor(quality, n), undefined, Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))]} frustumCulled={false}>
      <LookMaterial />
    </instancedMesh>
  );
}

function Bonds() {
  const { mol, style, fixed } = useShown();
  const { hidden, colors, bondScale, quality } = useDisplay();
  const shownTint = useShownAnnotations()?.colors;
  const tint = fixed ? undefined : shownTint;
  const looks = useLooks();
  const segs = useMemo(
    () => bondSegments(mol, style, tint, looks).filter((s) => !s.ends.flat().some((j) => mol.atoms[j]?.hidden || hidden.includes(mol.atoms[j]?.element))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mol, style, hidden, colors, bondScale, tint, looks],
  );
  const ref = useRef<THREE.InstancedMesh>(null!);
  const cap = Math.max(16, 2 ** Math.ceil(Math.log2(segs.length + 1)));
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const d = new THREE.Vector3();
    segs.forEach((s, i) => {
      a.set(...s.from);
      b.set(...s.to);
      d.subVectors(b, a);
      const len = d.length();
      q.setFromUnitVectors(UP, d.normalize());
      m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(s.radius, len, s.radius));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(s.color));
    });
    mesh.count = segs.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    // clicking a bond selects its two atoms
    if (fixed) return;
    pickTargets.bonds = mesh;
    pickTargets.bondOf = segs.map((s) => s.bond);
  }, [segs, quality, cap, fixed]);
  useLayoutEffect(
    () => () => {
      if (fixed) return;
      pickTargets.bonds = null;
      pickTargets.bondOf = [];
    },
    [fixed],
  );
  return (
    <instancedMesh key={`${quality}-${cap}${mol.atoms.length > BIG ? 'b' : ''}`} ref={ref} args={[cylinderFor(quality, mol.atoms.length), undefined, cap]} frustumCulled={false}>
      <LookMaterial bond />
    </instancedMesh>
  );
}

/** Amber glow on the selected atoms, only on those drawn as atoms (an atom inside the cartoon gets the ribbon's glow). */
function SelectionHalo() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const selection = useEditor((s) => s.selection);
  const hidden = useDisplay((s) => s.hidden);
  const looks = useLooks();
  const ref = useRef<THREE.InstancedMesh>(null!);
  const cap = Math.max(16, 2 ** Math.ceil(Math.log2(selection.length + 1)));
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    let k = 0;
    for (const i of selection) {
      const a = mol.atoms[i];
      const look = looks[i];
      if (!a || a.hidden || !look || hidden.includes(a.element)) continue;
      const r = atomRadius(a.element, look) * 1.18 + 0.12;
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(k++, m);
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    document.documentElement.dataset.selectionHalo = String(k);
  }, [mol, style, selection, looks, hidden]);
  useLayoutEffect(() => () => void (document.documentElement.dataset.selectionHalo = '0'), []);
  return (
    <instancedMesh key={cap} ref={ref} args={[sphereGeo, undefined, cap]} frustumCulled={false} raycast={() => null} renderOrder={2}>
      <meshBasicMaterial color="#ffb000" transparent opacity={0.35} depthWrite={false} />
    </instancedMesh>
  );
}

/**
 * The selected residues that are drawn as cartoon, outlined in the selection's amber: a slightly wider copy of their
 * ribbon of which only the inside faces are drawn, so it shows round the edges of the ribbon (and through it when the
 * cartoon is see-through). On a chain that says what is selected, where a dot on every atom inside it only clutters.
 */
function CartoonHighlight() {
  const mol = useEditor((s) => s.mol);
  const selection = useEditor((s) => s.selection);
  const quality = useDisplay((s) => s.quality);
  const opacity = useDisplay((s) => s.opacity);
  const zone = useZone();
  const tab = useEditor((s) => s.activeTab);
  const hideRest = zone.on && zone.tab === tab && !zone.keepCartoon && zone.center.length > 0;
  const shown = zoneAtoms(mol, zone, tab);
  const built = useMemo(() => {
    if (!selection.length || !mol.atoms.some((a) => a.look === 'cartoon')) return null;
    const sel = new Set(selection);
    return buildCartoon(mol, 'ss', quality, (g) => g.atoms.some((i) => sel.has(i)) && (!hideRest || !shown || g.atoms.some((i) => shown.has(i))), { grow: 0.32, tight: true });
  }, [mol, selection, quality, hideRest, shown]);
  useLayoutEffect(() => {
    document.documentElement.dataset.cartoonHighlight = built ? String(built.geometry.index?.count ?? 0) : '0';
    return () => {
      built?.geometry.dispose();
      document.documentElement.dataset.cartoonHighlight = '0';
    };
  }, [built]);
  if (!built) return null;
  return (
    <mesh geometry={built.geometry} frustumCulled={false} raycast={() => null} renderOrder={2}>
      <meshBasicMaterial color="#ffb000" transparent opacity={Math.min(0.95, 0.35 + 0.6 * opacity)} depthWrite={false} />
    </mesh>
  );
}

/** Atoms that a choice under the pointer would move (what moves when a distance or angle changes), in teal. */
function MovingHint() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const atoms = useMoveOptions((o) => o.highlight);
  const ref = useRef<THREE.InstancedMesh>(null!);
  const n = atoms?.length ?? 0;
  const cap = Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)));
  useLayoutEffect(() => {
    const mesh = ref.current;
    document.documentElement.dataset.movingHint = '0';
    if (!mesh) return;
    const m = new THREE.Matrix4();
    let k = 0;
    for (const i of atoms ?? []) {
      const a = mol.atoms[i];
      if (!a || a.hidden) continue;
      const r = atomRadius(a.element, style) * 1.32 + 0.16;
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(k++, m);
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    document.documentElement.dataset.movingHint = String(k);
  }, [mol, style, atoms]);
  if (!n) return null;
  return (
    <instancedMesh key={cap} ref={ref} args={[sphereGeo, undefined, cap]} frustumCulled={false} raycast={() => null} renderOrder={3}>
      <meshBasicMaterial color="#19c6b4" transparent opacity={0.4} depthWrite={false} />
    </instancedMesh>
  );
}

function FrozenMarkers() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const frozen = useMemo(() => mol.atoms.flatMap((a, i) => (a.frozen && !a.hidden ? [i] : [])), [mol]);
  const ref = useRef<THREE.InstancedMesh>(null!);
  const cap = Math.max(16, 2 ** Math.ceil(Math.log2(frozen.length + 1)));
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    frozen.forEach((i, k) => {
      const a = mol.atoms[i];
      const r = atomRadius(a.element, style) * 1.05 + 0.06;
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(k, m);
    });
    mesh.count = frozen.length;
    mesh.instanceMatrix.needsUpdate = true;
  }, [mol, style, frozen]);
  return (
    <instancedMesh key={cap} ref={ref} args={[sphereGeo, undefined, cap]} frustumCulled={false} raycast={() => null} renderOrder={1}>
      <meshBasicMaterial color="#4fc3ff" wireframe transparent opacity={0.6} />
    </instancedMesh>
  );
}

export function MoleculeView() {
  const style = useEditor((s) => s.style);
  const hasLooks = useEditor((s) => s.mol.atoms.some((a) => a.look));
  const recording = useEditor((s) => s.recording);
  const bonds = useDisplay((s) => s.bonds);
  const axes = useDisplay((s) => s.axes);
  const stereo = useDisplay((s) => s.stereo);
  const hbonds = useDisplay((s) => s.hbonds);
  const cellBox = useDisplay((s) => s.cellBox);
  const highlightOn = useDisplay((s) => s.highlight);
  // working on one part alone: it stays selected, and lighting up everything there is to see says nothing
  const focus = useFocus();
  const focused = useEditor((s) => selectionIsFocus(focus, s.activeTab, s.mol, s.selection));
  const highlight = highlightOn && (!focused || focus.highlight);
  const stage = useRef<THREE.Group>(null!);
  // an orbital show turns everything together about the vertical axis through the molecule's centre
  useFrame(() => {
    const g = stage.current;
    if (!g) return;
    const { spin, center } = useStage.getState();
    if (spin === 0) {
      if (g.position.lengthSq() || g.rotation.y) (g.position.set(0, 0, 0), g.rotation.set(0, 0, 0));
      return;
    }
    // x' = R(x − c) + c, so the group sits at c − R·c
    const c = Math.cos(spin);
    const sn = Math.sin(spin);
    const [cx, , cz] = center;
    g.rotation.set(0, spin, 0);
    g.position.set(cx - (c * cx + sn * cz), 0, cz - (-sn * cx + c * cz));
  });
  return (
    <group ref={stage}>
      <Atoms />
      {(showsBonds(style) || hasLooks) && bonds && <Bonds />}
      <Cartoon />
      {axes && <CartesianAxes />}
      {!recording && <FrozenMarkers />}
      {!recording && highlight && <SelectionHalo />}
      {!recording && highlight && <CartoonHighlight />}
      {!recording && <MovingHint />}
      <AtomLabels />
      <ResidueLabels />
      <MeasureOverlay />
      {hbonds && <HBondOverlay />}
      {cellBox && <CellBox />}
      {stereo && <StereoOverlay />}
      <VolumeView />
    </group>
  );
}
