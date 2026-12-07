import { useEffect } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { centroid, type Molecule } from '@clausto/core';
import { FixedMolecule } from './MoleculeView';
import { Lights } from './Lights';
import { QUALITY_DETAIL, useDisplay } from './display';
import type { RenderStyle } from './store';
import { fitHalfAngle } from './fit';

/** Point the camera at the whole molecule (again when `frameKey` changes). */
function Fit({ mol, frameKey }: { mol: Molecule; frameKey: unknown }) {
  const { camera, controls, size } = useThree();
  const ready = size.width > 0 && size.height > 0;
  useEffect(() => {
    const target = new THREE.Vector3();
    let radius = 3;
    if (mol.atoms.length) {
      target.set(...centroid(mol.atoms, mol.atoms.keys()));
      radius = Math.max(2, ...mol.atoms.map((a) => new THREE.Vector3(...a.position).distanceTo(target) + 1.5));
    }
    const cam = camera as THREE.PerspectiveCamera;
    const dist = radius / Math.sin(fitHalfAngle(cam.fov ?? 40, size.width / (size.height || 1)));
    const dir = new THREE.Vector3(6, 4, 10).normalize();
    camera.position.copy(target).addScaledVector(dir, dist);
    cam.near = 0.05;
    cam.far = dist * 20 + 100;
    cam.updateProjectionMatrix();
    const ctl = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null;
    if (ctl?.target) {
      ctl.target.copy(target);
      ctl.update?.();
    }
  }, [frameKey, controls, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * A second, read-only 3D view of a molecule (split screen): turn and zoom it with the mouse, with the same look as
 * the main view. Editing happens in the main view.
 */
export function MoleculePreview({ mol, style, frameKey }: { mol: Molecule; style: RenderStyle; frameKey?: unknown }) {
  const background = useDisplay((s) => s.background);
  const quality = useDisplay((s) => s.quality);
  const maxDpr = Math.min(QUALITY_DETAIL[quality].dpr, typeof devicePixelRatio === 'number' ? Math.max(devicePixelRatio, 1) : 2);
  return (
    <Canvas camera={{ position: [6, 4, 10], fov: 40, near: 0.05, far: 2000 }} dpr={[1, maxDpr]} gl={{ antialias: true }} style={{ background }}>
      <color attach="background" args={[background]} />
      <Lights />
      <FixedMolecule mol={mol} style={style} />
      <OrbitControls makeDefault enableDamping={false} />
      <Fit mol={mol} frameKey={frameKey ?? mol} />
    </Canvas>
  );
}
