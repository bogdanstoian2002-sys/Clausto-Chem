import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isDummySymbol, surfaceAnchors, type AtomAnimation, type Molecule, type Vec3 } from '@clausto/core';
import { atomColor, atomRadius, bondSegments, showsBonds } from './appearance';
import type { RenderStyle } from './store';
import { MATERIAL_PBR, useDisplay, type Material } from './display';

/**
 * Animated glTF for PowerPoint.
 *
 * PowerPoint only plays skeletal (skinned) animation, not plain node animation, so every atom gets its own bone.
 * Each element is one skinned mesh (one material, as PowerPoint likes): its spheres follow their atom's bone, and
 * half-bonds follow one atom at the atom end and both atoms (50/50) at the midpoint, so bonds stretch with the motion.
 * A bond that forms or breaks during the animation gets a bone of its own instead, placed at the bond's midpoint,
 * turned along it and scaled: its length follows the atoms and its thickness follows the bond's visibility.
 */
export interface GlbOptions {
  style?: RenderStyle;
  /** Include bonds (ball and stick only). */
  bonds?: boolean;
  /** Sphere detail; lower it for big systems to keep the file small. */
  detail?: 'low' | 'medium' | 'high' | 'ultra';
  /** Move the molecule's centre to the origin (PowerPoint rotates models around the origin). */
  center?: boolean;
  /** Element symbols to leave out of the file (e.g. show only the metal). */
  exclude?: string[];
  /** Surface look; PowerPoint reads roughness/metalness. Defaults to the display settings. */
  material?: Material;
  /** 0.1 to 1; below 1 the materials are exported as transparent (alpha blend). */
  opacity?: number;
  /** Orbital or density surfaces to put in the file too (in the molecule's coordinates, Å). */
  surfaces?: SurfaceMesh[];
}

/** A surface as triangles, with one colour or a colour per vertex (a mapped potential). */
export interface SurfaceMesh {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
  color: string;
  /** rgb per vertex, linear, 0…1. */
  colors?: Float32Array;
  opacity: number;
}

const DETAIL = { low: [12, 8, 8], medium: [20, 14, 12], high: [32, 22, 16], ultra: [48, 32, 24] } as const;

function skinned(geo: THREE.BufferGeometry, ends: (v: THREE.Vector3) => { joints: number[]; weights: number[] }) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const idx = new Uint16Array(n * 4);
  const wt = new Float32Array(n * 4);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    const { joints, weights } = ends(v);
    joints.forEach((j, k) => {
      idx[i * 4 + k] = j;
      wt[i * 4 + k] = weights[k];
    });
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wt, 4));
  geo.clearGroups();
  return geo;
}

/** Build a three.js scene (one bone per atom) and the matching clip. Dummy atoms are left out. */
export function buildSkinnedScene(mol: Molecule, anim: AtomAnimation | null, opts: GlbOptions = {}): { scene: THREE.Scene; clip: THREE.AnimationClip | null } {
  const style = opts.style ?? 'ballstick';
  const detail = DETAIL[opts.detail ?? (mol.atoms.length > 150 ? 'low' : mol.atoms.length > 40 ? 'medium' : 'high')];
  const skip = new Set(opts.exclude ?? []);
  // hidden atoms (the outliner's eye) stay out of the file, like hidden elements
  const real = mol.atoms.map((a, i) => (isDummySymbol(a.element) || skip.has(a.element) || a.hidden ? -1 : i)).filter((i) => i >= 0);
  if (!real.length) throw new Error(skip.size || mol.atoms.some((a) => a.hidden) ? 'Nothing to export: every atom is hidden or unticked' : 'Nothing to export: the molecule has no real atoms');
  if (anim && anim.frames.some((f) => f.length !== mol.atoms.length)) throw new Error('The animation and the molecule have different atom counts');

  const first: Vec3[] = anim ? anim.frames[0] : mol.atoms.map((a) => a.position);
  const shift: Vec3 = [0, 0, 0];
  if (opts.center ?? true) {
    for (const i of real) for (let k = 0; k < 3; k++) shift[k] -= first[i][k] / real.length;
  }
  const at = (p: Vec3): Vec3 => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]];

  const scene = new THREE.Scene();
  scene.name = 'Clausto';
  const root = new THREE.Bone();
  root.name = 'molecule';
  scene.add(root);
  // bone index 0 is the root; atom i has bone boneOf[i]
  const bones: THREE.Bone[] = [root];
  const boneOf = new Map<number, number>();
  for (const i of real) {
    const b = new THREE.Bone();
    b.name = `atom_${i + 1}_${mol.atoms[i].element}`;
    b.position.set(...at(first[i]));
    root.add(b);
    boneOf.set(i, bones.length);
    bones.push(b);
  }
  // bonds that form or break: one bone each (midpoint, turned along the bond, scaled by length and visibility)
  const up = new THREE.Vector3(0, 1, 0);
  const animBonds = anim?.bonds?.filter((b) => boneOf.has(b.a) && boneOf.has(b.b));
  const changing = new Map<number, number>(); // index in posed.bonds -> bone index
  const bondPose = (f: Vec3[], a: number, b: number) => {
    const A = new THREE.Vector3(...at(f[a]));
    const B = new THREE.Vector3(...at(f[b]));
    const dir = B.clone().sub(A);
    const len = dir.length();
    return { mid: A.add(B).multiplyScalar(0.5), q: new THREE.Quaternion().setFromUnitVectors(up, len > 1e-9 ? dir.divideScalar(len) : up), len };
  };
  animBonds?.forEach((b, j) => {
    if (b.visibility.every((v) => v >= 0.999)) return;
    const bone = new THREE.Bone();
    bone.name = `bond_${b.a + 1}_${b.b + 1}`;
    const p0 = bondPose(first, b.a, b.b);
    bone.position.copy(p0.mid);
    bone.quaternion.copy(p0.q);
    root.add(bone);
    changing.set(j, bones.length);
    bones.push(bone);
  });
  // an orbital show grows the surface out of the atoms: a bone per atom for the surface, scaled from 0 to 1
  const stage = anim?.stage;
  const surfaceBone = new Map<number, number>();
  if (stage && opts.surfaces?.some((sf) => sf.indices.length)) {
    for (const i of real) {
      const b = new THREE.Bone();
      b.name = `surface_${i + 1}`;
      b.position.set(...at(first[i]));
      root.add(b);
      surfaceBone.set(i, bones.length);
      bones.push(b);
    }
  }
  scene.updateMatrixWorld(true);
  // bind pose: every bond fully drawn; the rest pose below then matches the animation's first frame
  const skeleton = new THREE.Skeleton(bones);

  // geometry in bind pose (world space), grouped by colour
  const parts = new Map<string, THREE.BufferGeometry[]>();
  const add = (color: string, g: THREE.BufferGeometry) => (parts.get(color) ?? parts.set(color, []).get(color)!).push(g);
  const posed = {
    ...mol,
    atoms: mol.atoms.map((a, i) => ({ ...a, position: at(first[i]) })),
    bonds: animBonds ? animBonds.map(({ a, b, order }) => ({ a, b, order })) : mol.bonds,
  };

  for (const i of real) {
    const a = posed.atoms[i];
    const g = new THREE.SphereGeometry(atomRadius(a.element, style), detail[0], detail[1]).translate(...a.position);
    add(atomColor(a.element), skinned(g, () => ({ joints: [boneOf.get(i)!], weights: [1] })));
  }
  if ((opts.bonds ?? true) && showsBonds(style)) {
    for (const s of bondSegments(posed, style)) {
      if (s.ends.flat().some((j) => !boneOf.has(j))) continue;
      const from = new THREE.Vector3(...s.from);
      const to = new THREE.Vector3(...s.to);
      const len = from.distanceTo(to);
      if (len < 1e-6) continue;
      const g = new THREE.CylinderGeometry(s.radius, s.radius, len, detail[2], 1, true);
      // y = -len/2 is the "from" end, +len/2 the "to" end (decide before moving it into place)
      const endOf = new Float32Array((g.getAttribute('position') as THREE.BufferAttribute).count);
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let v = 0; v < p.count; v++) endOf[v] = p.getY(v) > 0 ? 1 : 0;
      const q = new THREE.Quaternion().setFromUnitVectors(up, to.clone().sub(from).normalize());
      g.applyMatrix4(new THREE.Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
      const own = changing.get(s.bond);
      if (own !== undefined) {
        add(s.color, skinned(g, () => ({ joints: [own], weights: [1] })));
        continue;
      }
      let v = 0;
      add(
        s.color,
        skinned(g, () => {
          const atoms = s.ends[endOf[v++]];
          return { joints: atoms.map((j) => boneOf.get(j)!), weights: atoms.map(() => 1 / atoms.length) };
        }),
      );
    }
  }
  // tracks for the bond bones, and a rest pose equal to the first frame (a bond that forms starts hidden)
  const MIN = 1e-3;
  const bondTracks: THREE.KeyframeTrack[] = [];
  if (anim && changing.size) {
    const t0 = anim.times[0];
    const times = anim.times.map((t) => t - t0);
    for (const [j, bi] of changing) {
      const b = animBonds![j];
      const bone = bones[bi];
      const len0 = bondPose(first, b.a, b.b).len || 1;
      const P = new Float32Array(times.length * 3);
      const Q = new Float32Array(times.length * 4);
      const S = new Float32Array(times.length * 3);
      let prev: THREE.Quaternion | null = null;
      anim.frames.forEach((f, k) => {
        const { mid, q, len } = bondPose(f, b.a, b.b);
        if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w); // keep the shortest way round between keys
        prev = q;
        const w = Math.max(MIN, b.visibility[k]);
        P.set([mid.x, mid.y, mid.z], k * 3);
        Q.set([q.x, q.y, q.z, q.w], k * 4);
        S.set([w, Math.max(MIN, len / len0), w], k * 3);
      });
      bondTracks.push(
        new THREE.VectorKeyframeTrack(`${bone.name}.position`, times, P),
        new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, Q),
        new THREE.VectorKeyframeTrack(`${bone.name}.scale`, times, S),
      );
      bone.scale.set(S[0], S[1], S[2]);
    }
    scene.updateMatrixWorld(true);
  }

  for (const [color, geos] of parts) {
    const geo = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!geo) continue;
    const look = MATERIAL_PBR[opts.material ?? useDisplay.getState().material];
    const opacity = opts.opacity ?? useDisplay.getState().opacity;
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: look.roughness, metalness: look.metalness, transparent: opacity < 0.995, opacity });
    const mesh = new THREE.SkinnedMesh(geo, mat);
    const sym = mol.atoms.find((a) => atomColor(a.element) === color)?.element ?? 'part';
    mesh.name = sym;
    mesh.frustumCulled = false;
    scene.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
  }

  // surfaces: plain meshes moved with the molecule's centring, or, in an orbital show, skinned to the surface bones
  const anchorAtoms = real.map((i) => at(first[i]));
  for (const sf of opts.surfaces ?? []) {
    if (!sf.indices.length) continue;
    const g = new THREE.BufferGeometry();
    const pos = Float32Array.from(sf.positions, (v, k) => v + shift[k % 3]);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(sf.indices, 1));
    if (sf.colors) g.setAttribute('color', new THREE.BufferAttribute(sf.colors, 3));
    g.computeVertexNormals();
    const skin = surfaceBone.size ? surfaceAnchors(pos, anchorAtoms) : null;
    if (skin) {
      const joints = Uint16Array.from(skin.joints, (j) => surfaceBone.get(real[j])!);
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skin.weights, 4));
    }
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(sf.colors ? '#ffffff' : sf.color),
      vertexColors: !!sf.colors,
      roughness: 0.35,
      metalness: 0.05,
      side: THREE.DoubleSide,
      transparent: sf.opacity < 0.995,
      opacity: sf.opacity,
    });
    const mesh = skin ? new THREE.SkinnedMesh(g, mat) : new THREE.Mesh(g, mat);
    mesh.name = sf.name;
    scene.add(mesh);
    if (mesh instanceof THREE.SkinnedMesh) {
      mesh.frustumCulled = false;
      mesh.bind(skeleton, new THREE.Matrix4());
    }
  }

  let clip: THREE.AnimationClip | null = null;
  if (anim && anim.frames.length > 1) {
    const t0 = anim.times[0];
    const times = anim.times.map((t) => t - t0);
    // in an orbital show the atoms keep their places: the whole model turns and the surface grows
    const still = anim.frames.every((f) => f === anim.frames[0]);
    const tracks: THREE.KeyframeTrack[] = still
      ? []
      : real.map((i) => {
          const values = new Float32Array(anim.frames.length * 3);
          anim.frames.forEach((f, k) => values.set(at(f[i]), k * 3));
          return new THREE.VectorKeyframeTrack(`${bones[boneOf.get(i)!].name}.position`, times, values);
        });
    if (stage) {
      const Q = new Float32Array(times.length * 4);
      stage.spin.forEach((a, k) => Q.set([0, Math.sin(a / 2), 0, Math.cos(a / 2)], k * 4));
      // the same turn either way round: keep each key on the side of the one before
      for (let k = 1; k < times.length; k++) {
        if (Q[k * 4 + 1] * Q[k * 4 - 3] + Q[k * 4 + 3] * Q[k * 4 - 1] < 0) for (let c = 0; c < 4; c++) Q[k * 4 + c] = -Q[k * 4 + c];
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${root.name}.quaternion`, times, Q));
      const S = new Float32Array(times.length * 3);
      stage.grow.forEach((w, k) => S.fill(Math.max(MIN, w), k * 3, k * 3 + 3));
      for (const bi of surfaceBone.values()) tracks.push(new THREE.VectorKeyframeTrack(`${bones[bi].name}.scale`, times, S));
    }
    clip = new THREE.AnimationClip(anim.name, times[times.length - 1], [...tracks, ...bondTracks]);
  }
  return { scene, clip };
}

/** Export as binary glTF (.glb). Runs in the browser (GLTFExporter needs FileReader). */
export async function exportGlb(mol: Molecule, anim: AtomAnimation | null, opts: GlbOptions = {}): Promise<ArrayBuffer> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const { scene, clip } = buildSkinnedScene(mol, anim, opts);
  const out = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clip ? [clip] : [], onlyVisible: true });
  return out as ArrayBuffer;
}

/** Still model as .obj (text, one object per element) or binary .stl (geometry only, no colours). */
export async function exportStill(mol: Molecule, format: 'obj' | 'stl', opts: GlbOptions = {}): Promise<string | ArrayBuffer> {
  const { scene } = buildSkinnedScene(mol, null, opts);
  if (format === 'obj') {
    const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
    return new OBJExporter().parse(scene);
  }
  const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  const view = new STLExporter().parse(scene, { binary: true }) as DataView;
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}
