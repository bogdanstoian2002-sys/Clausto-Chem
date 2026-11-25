import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { moleculeFromAtoms, vibrationAnimation, type Vec3 } from '@clausto/core';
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
