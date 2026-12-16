import { DrawBar } from './DrawBar';
import { DrawCanvas } from './DrawCanvas';

/** The 2D workspace that takes the place of the 3D view while a drawing tab is shown. */
export function DrawWorkspace() {
  return (
    <div className="draw-workspace absolute inset-0 z-10 flex flex-col" data-tour="draw-workspace">
      <DrawBar />
      <div className="relative min-h-0 flex-1">
        <DrawCanvas />
      </div>
    </div>
  );
}
