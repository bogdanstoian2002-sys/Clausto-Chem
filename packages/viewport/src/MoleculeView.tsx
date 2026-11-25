import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { element, isDummySymbol, type Molecule, type Vec3, perpendicular, normalize, sub, cross, neighbors } from '@clausto/core';
import { useEditor, type RenderStyle } from './store';
import { pickTargets } from './pick';

export function atomRadius(symbol: string, style: RenderStyle): number {
  if (isDummySymbol(symbol)) return style === 'spacefill' ? 0.35 : 0.18;
  const vdw = element(symbol)?.vdwRadius ?? 1.7;
  return style === 'spacefill' ? vdw : vdw * 0.24;
}

export function atomColor(symbol: string): string {
  return element(symbol)?.color ?? '#ff1493';
}

const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);
const UP = new THREE.Vector3(0, 1, 0);

function Atoms() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const ref = useRef<THREE.InstancedMesh>(null!);
  const n = mol.atoms.length;
  useLayoutEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    mol.atoms.forEach((a, i) => {
      const r = atomRadius(a.element, style);
      m.makeScale(r, r, r).setPosition(a.position[0], a.position[1], a.position[2]);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(atomColor(a.element)));
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    pickTargets.atoms = mesh;
  }, [mol, style, n]);
  return (
    <instancedMesh key={Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))} ref={ref} args={[sphereGeo, undefined, Math.max(16, 2 ** Math.ceil(Math.log2(n + 1)))]} frustumCulled={false}>
      <meshStandardMaterial roughness={0.32} metalness={0.05} />
    </instancedMesh>
  );
}

interface Segment {
  from: Vec3;
  to: Vec3;
  radius: number;
  color: string;
}

/** Split each bond into two half-cylinders coloured by atom, with parallel tubes for double/triple bonds. */
export function bondSegments(mol: Molecule): Segment[] {
  const out: Segment[] = [];
  for (const b of mol.bonds) {
    const A = mol.atoms[b.a];
    const B = mol.atoms[b.b];
    if (!A || !B) continue;
    const dir = sub(B.position, A.position);
    const count = b.order === 3 ? 3 : b.order === 1 || b.order === 'dative' ? 1 : 2;
    // offset direction: in the plane of a neighbouring atom when there is one, so double bonds lie in the ring plane
    let off = perpendicular(dir);
    const nb = neighbors(mol, b.a).find((j) => j !== b.b) ?? neighbors(mol, b.b).find((j) => j !== b.a);
    if (nb !== undefined) {
      const n = cross(dir, sub(mol.atoms[nb].position, A.position));
      if (Math.hypot(...n) > 1e-6) off = normalize(cross(n, dir));
    }
    const radius = b.order === 'dative' ? 0.045 : count === 1 ? 0.11 : 0.065;
    const spread = count === 3 ? 0.17 : 0.11;
    const offsets = count === 1 ? [0] : count === 2 ? [-spread, spread] : [-spread, 0, spread];
    offsets.forEach((o, k) => {
      const shift: Vec3 = [off[0] * o, off[1] * o, off[2] * o];
      const p: Vec3 = [A.position[0] + shift[0], A.position[1] + shift[1], A.position[2] + shift[2]];
      const q: Vec3 = [B.position[0] + shift[0], B.position[1] + shift[1], B.position[2] + shift[2]];
      const mid: Vec3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
      // aromatic: second tube thinner
      const r = b.order === 1.5 && k === 1 ? radius * 0.6 : radius;
      out.push({ from: p, to: mid, radius: r, color: atomColor(A.element) });
      out.push({ from: mid, to: q, radius: r, color: atomColor(B.element) });
    });
  }
  return out;
}

function Bonds() {
  const mol = useEditor((s) => s.mol);
  const segs = useMemo(() => bondSegments(mol), [mol]);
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
  }, [segs]);
  return (
    <instancedMesh key={cap} ref={ref} args={[cylGeo, undefined, cap]} frustumCulled={false} raycast={() => null}>
      <meshStandardMaterial roughness={0.4} metalness={0.05} />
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
      if (!a) continue;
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
  const frozen = useMemo(() => mol.atoms.flatMap((a, i) => (a.frozen ? [i] : [])), [mol]);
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
  return (
    <group>
      <Atoms />
      {style === 'ballstick' && <Bonds />}
      <FrozenMarkers />
      <SelectionHalo />
    </group>
  );
}
