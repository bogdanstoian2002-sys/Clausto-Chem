import { MountainIcon } from 'lucide-react';
import { axisName, relative } from '@clausto/core';
import type { GaussianLog } from '@clausto/io';
import { Button } from '../components/ui/button';
import { openPes, surfaceOf } from './surface';

/** In Results, for an output that is a scan: what its energy surface holds, and the button that opens it. */
export function PesEntry({ log }: { log: GaussianLog }) {
  const s = surfaceOf(log);
  if (!s) return null;
  const atoms = log.frames[0]?.atoms;
  const ts = s.stationary.filter((p) => p.kind === 'saddle' || p.kind === 'maximum').sort((a, b) => a.energy - b.energy)[0];
  const valleys = s.stationary.filter((p) => p.kind === 'minimum' || p.kind === 'edge').map((p) => p.label);
  return (
    <div className="pes-entry" id="pes-entry">
      <MountainIcon className="mt-0.5 size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{s.dims === 2 ? `A 2D scan: ${s.xs.length} × ${s.ys.length} points` : `A scan of ${axisName(s.axes[0], atoms)}: ${s.points.length} points`}</div>
        <div className="muted small">
          {s.dims === 2 ? `${axisName(s.axes[0], atoms)} against ${axisName(s.axes[1], atoms)}. ` : ''}
          {valleys.length > 1 ? `${valleys.length} valleys (${valleys.join(', ')})` : valleys.length ? `One valley (${valleys[0]})` : 'No valley inside the scan'}
          {ts ? `, ${ts.label} ${relative(s, ts.energy).toFixed(1)} kcal/mol above the lowest point` : ''}.
        </div>
      </div>
      <Button size="sm" variant="default" id="pes-open" onClick={openPes} title="The energy over the scanned coordinates: a map, a 3D landscape, the minima, the saddle points and the lowest path between them">
        Energy surface
      </Button>
    </div>
  );
}
