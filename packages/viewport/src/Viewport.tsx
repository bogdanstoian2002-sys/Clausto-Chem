import { Canvas } from '@react-three/fiber';
import { OrbitControls, GizmoHelper, GizmoViewport } from '@react-three/drei';
import { MoleculeView } from './MoleculeView';
import { Controller } from './Controller';
import { ModeAnimator, AnimationPlayer } from './ModeAnimator';
import { useEditor } from './store';

export function Viewport({ background = '#14161b', autoRotate = false, gizmo = true }: { background?: string; autoRotate?: boolean; gizmo?: boolean }) {
  const recording = useEditor((s) => s.recording);
  return (
    <Canvas
      camera={{ position: [6, 4, 10], fov: 40, near: 0.05, far: 2000 }}
      dpr={[1, 2]}
      gl={{ antialias: true, preserveDrawingBuffer: true }}
      style={{ background }}
    >
      <color attach="background" args={[background]} />
      <hemisphereLight args={['#ffffff', '#40444f', 1.1]} />
      <directionalLight position={[5, 8, 10]} intensity={1.6} />
      <directionalLight position={[-6, -3, -8]} intensity={0.5} />
      <MoleculeView />
      <Controller />
      <ModeAnimator />
      <AnimationPlayer />
      <OrbitControls makeDefault enableDamping={false} autoRotate={autoRotate && !recording} autoRotateSpeed={1.2} />
      {gizmo && !recording && (
        <GizmoHelper alignment="bottom-left" margin={[64, 64]}>
          <GizmoViewport axisColors={['#ff3352', '#8bdc00', '#2890ff']} labelColor="#111" />
        </GizmoHelper>
      )}
    </Canvas>
  );
}
