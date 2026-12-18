import { DrawBar } from './DrawBar';
import { DrawCanvas } from './DrawCanvas';
import { Draw3dPane, useSideViews } from './SideViews';

/** The 2D workspace that takes the place of the 3D view while a drawing tab is shown (with its 3D view beside it, if asked for). */
export function DrawWorkspace() {
  const view3d = useSideViews((s) => s.draw3d);
  return (
    <div className="draw-workspace absolute inset-0 z-10 flex flex-col" data-tour="draw-workspace">
      <DrawBar />
      <div className="flex min-h-0 flex-1 max-md:flex-col [[data-phone]_&]:flex-col">
        <div className="relative min-h-0 min-w-0 flex-1">
          <DrawCanvas />
        </div>
        {view3d && <Draw3dPane />}
      </div>
    </div>
  );
}
