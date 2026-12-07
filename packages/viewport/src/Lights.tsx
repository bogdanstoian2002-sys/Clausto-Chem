import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useDisplay, type Lighting } from './display';

/**
 * Lights that travel with the camera, so the side you look at is always lit (from below as well as above),
 * plus a soft room environment for reflections.
 */
const RIG: Record<Lighting, { key: number; fill: number; rim: number; hemi: number; env: number }> = {
  studio: { key: 2.1, fill: 0.9, rim: 0.8, hemi: 0.55, env: 0.45 },
  soft: { key: 1.2, fill: 1.0, rim: 0.4, hemi: 1.0, env: 0.7 },
  dramatic: { key: 2.8, fill: 0.25, rim: 1.4, hemi: 0.15, env: 0.25 },
  flat: { key: 0.6, fill: 0.6, rim: 0, hemi: 2.2, env: 0.3 },
};

export function Lights() {
  const lighting = useDisplay((s) => s.lighting);
  const { camera, scene, gl, controls } = useThree();
  const key = useRef<THREE.DirectionalLight>(null!);
  const fill = useRef<THREE.DirectionalLight>(null!);
  const rim = useRef<THREE.DirectionalLight>(null!);
  const rig = RIG[lighting];

  const env = useMemo(() => {
    const pm = new THREE.PMREMGenerator(gl);
    const tex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    return tex;
  }, [gl]);
  useEffect(() => {
    scene.environment = env;
    return () => void (scene.environment = null);
  }, [scene, env]);
  useEffect(() => void (scene.environmentIntensity = rig.env), [scene, rig.env]);

  const off = useMemo(() => ({ key: new THREE.Vector3(-0.6, 0.8, 1), fill: new THREE.Vector3(0.9, -0.35, 0.6), rim: new THREE.Vector3(0.2, 0.5, -1) }), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const target = ((controls as unknown as { target?: THREE.Vector3 })?.target ?? new THREE.Vector3()) as THREE.Vector3;
    const dist = Math.max(5, camera.position.distanceTo(target));
    for (const [ref, o] of [
      [key, off.key],
      [fill, off.fill],
      [rim, off.rim],
    ] as const) {
      const l = ref.current;
      if (!l) continue;
      tmp.copy(o).normalize().applyQuaternion(camera.quaternion).multiplyScalar(dist).add(target);
      l.position.copy(tmp);
      l.target.position.copy(target);
      l.target.updateMatrixWorld();
    }
  });
  return (
    <>
      {/* sky/ground both fairly bright, so nothing goes black */}
      <hemisphereLight args={['#ffffff', '#8a8f9c', rig.hemi]} />
      <directionalLight ref={key} intensity={rig.key} />
      <directionalLight ref={fill} intensity={rig.fill} />
      <directionalLight ref={rim} intensity={rig.rim} />
    </>
  );
}
