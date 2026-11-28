import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useEditor } from './store';
import { atomColor, atomRadius, bondSegments, showsBonds } from './appearance';

export { atomColor, atomRadius, bondSegments };
import { pickTargets } from './pick';
import { AtomLabels, CartesianAxes, MeasureOverlay, StereoOverlay } from './Labels';
import { MATERIAL_PBR, QUALITY_DETAIL, useDisplay } from './display';
import { useShownAnnotations } from './annotations';
import { VolumeView } from './VolumeView';

const geoCache = new Map<string, THREE.BufferGeometry>();
function sphereFor(q: keyof typeof QUALITY_DETAIL) {
  const k = `s${q}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.SphereGeometry(1, ...QUALITY_DETAIL[q].sphere));
  return geoCache.get(k)!;
}
function cylinderFor(q: keyof typeof QUALITY_DETAIL) {
  const k = `c${q}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.CylinderGeometry(1, 1, 1, QUALITY_DETAIL[q].cylinder, 1, true));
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
function LookMaterial({ bond = false }: { bond?: boolean }) {
  const material = useDisplay((s) => s.material);
  const opacity = useDisplay((s) => s.opacity);
  const transparent = opacity < 0.995;
  const common = { transparent, opacity, depthWrite: !transparent || opacity > 0.6 };
  const pbr = MATERIAL_PBR[material];
  if (material === 'toon') return <meshToonMaterial key="toon" gradientMap={ramp()} {...common} />;
  if (material === 'glossy') return <meshPhysicalMaterial key="glossy" roughness={pbr.roughness} metalness={pbr.metalness} clearcoat={1} clearcoatRoughness={0.06} {...common} />;
  return <meshStandardMaterial key={material} roughness={bond ? Math.min(1, pbr.roughness + 0.05) : pbr.roughness} metalness={pbr.metalness} {...common} />;
}


const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
const UP = new THREE.Vector3(0, 1, 0);

function Atoms() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const { hidden, colors, atomScale, bondScale, quality } = useDisplay();
  const tint = useShownAnnotations()?.colors;
  const ref = useRef<THREE.InstancedMesh>(null!);
  const n = mol.atoms.length;
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    mol.atoms.forEach((a, i) => {
      const r = a.hidden || hidden.includes(a.element) ? 0 : atomRadius(a.element, style);
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(tint?.[i] ?? atomColor(a.element)));
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    pickTargets.atoms = mesh;
  }, [mol, style, n, hidden, colors, atomScale, bondScale, quality, tint]);
  return (
    <instancedMesh key={`${quality}-${Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))}`} ref={ref} args={[sphereFor(quality), undefined, Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))]} frustumCulled={false}>
      <LookMaterial />
    </instancedMesh>
  );
}

function Bonds() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const { hidden, colors, bondScale, quality } = useDisplay();
  const tint = useShownAnnotations()?.colors;
  const segs = useMemo(
    () => bondSegments(mol, style, tint).filter((s) => !s.ends.flat().some((j) => mol.atoms[j]?.hidden || hidden.includes(mol.atoms[j]?.element))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mol, style, hidden, colors, bondScale, tint],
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
    pickTargets.bonds = mesh;
    pickTargets.bondOf = segs.map((s) => s.bond);
  }, [segs, quality, cap]);
  useLayoutEffect(
    () => () => {
      pickTargets.bonds = null;
      pickTargets.bondOf = [];
    },
    [],
  );
  return (
    <instancedMesh key={`${quality}-${cap}`} ref={ref} args={[cylinderFor(quality), undefined, cap]} frustumCulled={false}>
      <LookMaterial bond />
    </instancedMesh>
  );
}

function SelectionHalo() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const selection = useEditor((s) => s.selection);
  const ref = useRef<THREE.InstancedMesh>(null!);
  const cap = Math.max(16, 2 ** Math.ceil(Math.log2(selection.length + 1)));
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    let k = 0;
    for (const i of selection) {
      const a = mol.atoms[i];
      if (!a || a.hidden) continue;
      const r = atomRadius(a.element, style) * 1.18 + 0.12;
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(k++, m);
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
  }, [mol, style, selection]);
  return (
    <instancedMesh key={cap} ref={ref} args={[sphereGeo, undefined, cap]} frustumCulled={false} raycast={() => null} renderOrder={2}>
      <meshBasicMaterial color="#ffb000" transparent opacity={0.35} depthWrite={false} />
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
  const recording = useEditor((s) => s.recording);
  const bonds = useDisplay((s) => s.bonds);
  const axes = useDisplay((s) => s.axes);
  const stereo = useDisplay((s) => s.stereo);
  return (
    <group>
      <Atoms />
      {showsBonds(style) && bonds && <Bonds />}
      {axes && <CartesianAxes />}
      {!recording && <FrozenMarkers />}
      {!recording && <SelectionHalo />}
      <AtomLabels />
      <MeasureOverlay />
      {stereo && <StereoOverlay />}
      <VolumeView />
    </group>
  );
}
