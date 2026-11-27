import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, GizmoHelper, GizmoViewport } from '@react-three/drei';
import { MoleculeView } from './MoleculeView';
import { Controller } from './Controller';
import { ModeAnimator, AnimationPlayer } from './ModeAnimator';
import { useEditor } from './store';
import { Lights } from './Lights';
import { QUALITY_DETAIL, useDisplay } from './display';

export function Viewport({ background: forced, autoRotate = false, gizmo = true }: { background?: string; autoRotate?: boolean; gizmo?: boolean }) {
  const recording = useEditor((s) => s.recording);
  const chosen = useDisplay((s) => s.background);
  const quality = useDisplay((s) => s.quality);
  const renderDpr = useDisplay((s) => s.renderDpr);
  const transparent = useDisplay((s) => s.transparent);
  const background = forced ?? chosen;
  const maxDpr = Math.min(QUALITY_DETAIL[quality].dpr, typeof devicePixelRatio === 'number' ? Math.max(devicePixelRatio, quality === 'ultra' ? 2 : 1) : 2);
  return (
    <Canvas
      camera={{ position: [6, 4, 10], fov: 40, near: 0.05, far: 2000 }}
      dpr={renderDpr ?? [1, maxDpr]}
      gl={{ antialias: true, preserveDrawingBuffer: true }}
      style={{ background: transparent ? 'transparent' : background }}
    >
      {!transparent && <color attach="background" args={[background]} />}
      <Lights />
      <MoleculeView />
      <Controller />
      <ModeAnimator />
      <AnimationPlayer />
      <OrbitControls makeDefault enableDamping={false} autoRotate={autoRotate && !recording} autoRotateSpeed={1.2} />
      {gizmo && !recording && (
        <AxisGizmo />
      )}
    </Canvas>
  );
}

/** Axis gizmo: bottom-left, or top-right on narrow views where the bottom toolbar would cover it. */
function AxisGizmo() {
  const narrow = useThree((s) => s.size.width < 640);
  return (
    <GizmoHelper alignment={narrow ? 'top-right' : 'bottom-left'} margin={narrow ? [44, 44] : [64, 64]}>
      <GizmoViewport axisColors={['#ff3352', '#8bdc00', '#2890ff']} labelColor="#111" />
    </GizmoHelper>
  );
}
