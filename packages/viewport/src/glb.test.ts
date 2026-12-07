import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { moleculeFromAtoms, orbitalShowAnimation, vibrationAnimation, type Vec3 } from '@clausto/core';
import { buildSkinnedScene } from './glb';

const water = moleculeFromAtoms([
  { element: 'O', position: [0, 0, 0] },
  { element: 'H', position: [0.76, 0.59, 0] },
  { element: 'H', position: [-0.76, 0.59, 0] },
]);
const disp: Vec3[] = [
  [0, -0.07, 0],
  [0.43, 0.56, 0],
  [-0.43, 0.56, 0],
];

describe('skinned glb scene', () => {
  it('has one bone per atom, one skinned mesh per element and one track per atom', () => {
    const anim = vibrationAnimation(water.atoms.map((a) => a.position), disp, 0.3, { steps: 8 });
    const { scene, clip } = buildSkinnedScene(water, anim);
    const meshes = scene.children.filter((c): c is THREE.SkinnedMesh => (c as THREE.SkinnedMesh).isSkinnedMesh);
    expect(meshes.map((m) => m.name).sort()).toEqual(['H', 'O']);
    expect(meshes[0].skeleton.bones).toHaveLength(4);
    expect(clip!.tracks).toHaveLength(3);
    expect(clip!.duration).toBeCloseTo(1);
    expect(clip!.tracks[0].name).toMatch(/^atom_1_O\.position$/);
  });

  it('bond midpoints follow both atoms equally', () => {
    const { scene } = buildSkinnedScene(water, null);
    const o = scene.children.find((c) => c.name === 'O') as THREE.SkinnedMesh;
    const w = o.geometry.getAttribute('skinWeight');
    const halves = new Set<number>();
    for (let i = 0; i < w.count; i++) halves.add(Math.round(w.getX(i) * 100));
    expect([...halves].sort((a, b) => a - b)).toEqual([50, 100]);
  });

  it('moves skinned vertices with the bones', () => {
    const anim = vibrationAnimation(water.atoms.map((a) => a.position), disp, 0.3, { steps: 4 });
    const { scene, clip } = buildSkinnedScene(water, anim, { bonds: false });
    const h = scene.children.find((c) => c.name === 'H') as THREE.SkinnedMesh;
    const mixer = new THREE.AnimationMixer(scene);
    mixer.clipAction(clip!).play();
    const centre = () => {
      scene.updateMatrixWorld(true);
      h.skeleton.update();
      const v = new THREE.Vector3();
      const sum = new THREE.Vector3();
      const n = h.geometry.getAttribute('position').count / 2; // first H sphere
      for (let i = 0; i < n; i++) sum.add(h.getVertexPosition(i, v));
      return sum.divideScalar(n);
    };
    mixer.setTime(0);
    const c0 = centre();
    mixer.setTime(0.25); // peak of the sine
    const c1 = centre();
    expect(c1.x - c0.x).toBeCloseTo(0.3 * 0.43, 3);
    expect(c1.y - c0.y).toBeCloseTo(0.3 * 0.56, 3);
  });
});

describe('still export', () => {
  it('writes an OBJ with one object per element', async () => {
    const { exportStill } = await import('./glb');
    const obj = (await exportStill(water, 'obj')) as string;
    expect(obj.match(/^o /gm)).toHaveLength(2);
    expect(obj).toMatch(/^v /m);
  });
  it('writes a binary STL with the right triangle count header', async () => {
    const { exportStill } = await import('./glb');
    const buf = (await exportStill(water, 'stl')) as ArrayBuffer;
    const n = new DataView(buf).getUint32(80, true);
    expect(buf.byteLength).toBe(84 + n * 50);
    expect(n).toBeGreaterThan(100);
  });
});

describe('bonds that form or break in the .glb', () => {
  it('gets its own bone, scaled by visibility, while kept bonds stay on the atom bones', async () => {
    const { rigidKeyframeAnimation } = await import('@clausto/core');
    const p0: Vec3[] = [[0, 0, 0], [0.96, 0, 0], [3, 0, 0]];
    const p1: Vec3[] = [[0, 0, 0], [2.04, 0, 0], [3, 0, 0]];
    const mol = moleculeFromAtoms(p0.map((position, i) => ({ element: i === 1 ? 'H' : 'O', position })));
    const anim = rigidKeyframeAnimation(
      [
        { time: 0, positions: p0, bonds: [{ a: 0, b: 1, order: 1 }] },
        { time: 1, positions: p1, bonds: [{ a: 1, b: 2, order: 1 }] },
      ],
      [],
      { fps: 2 },
    );
    const { scene, clip } = buildSkinnedScene(mol, anim);
    const mesh = scene.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    const names = mesh.skeleton.bones.map((b) => b.name);
    expect(names).toEqual(['molecule', 'atom_1_O', 'atom_2_H', 'atom_3_O', 'bond_1_2', 'bond_2_3']);
    const scale = clip!.tracks.find((t) => t.name === 'bond_2_3.scale')!;
    expect(Array.from(scale.values.slice(0, 3)).map((v) => +v.toFixed(3))).toEqual([0.001, 1, 0.001]); // hidden at the start
    expect(scale.values[6]).toBeCloseTo(1); // fully drawn at the end
    // rest pose = first frame: the forming bond starts hidden, the breaking one drawn
    expect(mesh.skeleton.bones[5].scale.x).toBeCloseTo(0.001);
    expect(mesh.skeleton.bones[4].scale.x).toBeCloseTo(1);
    // the bond's vertices move with the bond bone: at the end, H-O(3) is drawn between x = 2.04 and 3
    const mixer = new THREE.AnimationMixer(scene);
    mixer.clipAction(clip!).play();
    mixer.setTime(0.999);
    scene.updateMatrixWorld(true);
    const xs: number[] = [];
    for (const m of scene.children.filter((c): c is THREE.SkinnedMesh => (c as THREE.SkinnedMesh).isSkinnedMesh)) {
      m.skeleton.update();
      const idx = m.geometry.getAttribute('skinIndex');
      const v = new THREE.Vector3();
      for (let i = 0; i < idx.count; i++) if (idx.getX(i) === 5) xs.push(m.getVertexPosition(i, v).x);
    }
    const shift = -(p0[0][0] + p0[1][0] + p0[2][0]) / 3;
    expect(Math.min(...xs) - shift).toBeCloseTo(2.04, 1);
    expect(Math.max(...xs) - shift).toBeCloseTo(3, 1);
  });
});

describe('export options', () => {
  it('leaves out unticked elements (and their bonds), and uses the chosen look', () => {
    const { scene } = buildSkinnedScene(water, null, { exclude: ['H'], material: 'metallic', opacity: 0.5 });
    const meshes = scene.children.filter((c): c is THREE.SkinnedMesh => (c as THREE.SkinnedMesh).isSkinnedMesh);
    expect(meshes.map((m) => m.name)).toEqual(['O']);
    const mat = meshes[0].material as THREE.MeshStandardMaterial;
    expect(mat.metalness).toBeGreaterThan(0.5);
    expect(mat.transparent).toBe(true);
    expect(mat.opacity).toBeCloseTo(0.5);
    expect(() => buildSkinnedScene(water, null, { exclude: ['H', 'O'] })).toThrow(/unticked/);
  });

  it('carries orbital surfaces as plain meshes, centred with the molecule', () => {
    const positions = Float32Array.from([0, 0, 1, 1, 0, 1, 0, 1, 1]);
    const indices = Uint32Array.from([0, 1, 2]);
    const { scene } = buildSkinnedScene(water, null, {
      surfaces: [
        { name: 'surface_plus', positions, indices, color: '#3b7ddd', opacity: 0.8 },
        { name: 'density_potential', positions, indices, color: '#ffffff', colors: new Float32Array(9).fill(0.5), opacity: 1 },
      ],
    });
    const plus = scene.children.find((c) => c.name === 'surface_plus') as THREE.Mesh;
    const pot = scene.children.find((c) => c.name === 'density_potential') as THREE.Mesh;
    expect((plus as THREE.SkinnedMesh).isSkinnedMesh).toBeFalsy();
    expect((plus.material as THREE.MeshStandardMaterial).transparent).toBe(true);
    expect((pot.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    // the molecule's centre (y = 0.393) moved to the origin, and the surface with it
    expect(plus.geometry.getAttribute('position').getY(2)).toBeCloseTo(1 - 1.18 / 3, 5);
  });

  it('turns the whole model and grows the surface out of the atoms in an orbital show', () => {
    const anim = orbitalShowAnimation(water.atoms.map((a) => a.position), { spinSeconds: 1, growSeconds: 1, hold: 0.2, fps: 10 });
    // a small lobe above the oxygen
    const positions = Float32Array.from([-0.3, 0.2, 0.9, 0.3, 0.2, 0.9, 0, 0.5, 0.9]);
    const indices = Uint32Array.from([0, 1, 2]);
    const { scene, clip } = buildSkinnedScene(water, anim, { bonds: false, surfaces: [{ name: 'surface_plus', positions, indices, color: '#3b7ddd', opacity: 1 }] });
    const lobe = scene.children.find((c) => c.name === 'surface_plus') as THREE.SkinnedMesh;
    expect(lobe.isSkinnedMesh).toBe(true);
    // atoms keep their places: no atom tracks, a turn on the root and a growth per surface bone
    expect(clip!.tracks.map((t) => t.name)).toEqual(['molecule.quaternion', 'surface_1.scale', 'surface_2.scale', 'surface_3.scale']);
    const mixer = new THREE.AnimationMixer(scene);
    mixer.clipAction(clip!).play();
    const at = (t: number) => {
      mixer.setTime(t);
      scene.updateMatrixWorld(true);
      lobe.skeleton.update();
      return lobe.getVertexPosition(2, new THREE.Vector3());
    };
    const shift = -1.18 / 3;
    // before growing: shrunk into the oxygen (at the origin, after centring)
    const start = at(0);
    expect(start.distanceTo(new THREE.Vector3(0, shift, 0))).toBeLessThan(0.3);
    // after the first full turn and the growth: back at full size, where it was
    const T = clip!.duration;
    const end = at(T - 0.001);
    expect(end.x).toBeCloseTo(0, 2);
    expect(end.y).toBeCloseTo(0.5 + shift, 2);
    expect(end.z).toBeCloseTo(0.9, 2);
    // halfway through the second turn the lobe is on the other side
    const half = at(0.2 + 1 + 0.12 + 1 + 0.2 + 0.5);
    expect(half.z).toBeCloseTo(-0.9, 1);
  });
});
