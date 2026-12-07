import { useEffect, useState } from 'react';
import { FilmIcon, InfoIcon } from 'lucide-react';
import { moleculeFromAtoms } from '@clausto/core';
import { logFromTrajectory, readTrajectory, type Trajectory } from '@clausto/io';
import { useEditor } from '@clausto/viewport';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';
import { baseName } from './modeTools';

/**
 * What to do with an XYZ file that holds more than one structure.
 *
 * Two different files look identical from the outside: a path (one molecule moving, frame by frame) and a set
 * (different structures sharing a file). Nothing in the format says which, and a conformer set's frames share
 * their atoms just as an optimization's do, so the file is opened as a path — the common case, and the one
 * that was being silently thrown away before — and this offers the other reading rather than guessing twice.
 */
interface Opened {
  name: string;
  traj: Trajectory;
}

export const openTrajectoryChoice = (name: string, text: string) => window.dispatchEvent(new CustomEvent('clausto:trajectory', { detail: { name, text } }));

export function TrajectoryDialog() {
  const [open, setOpen] = useState(false);
  const [it, setIt] = useState<Opened | null>(null);

  useEffect(() => {
    const show = (e: Event) => {
      const { name, text } = (e as CustomEvent<{ name: string; text: string }>).detail;
      try {
        setIt({ name, traj: readTrajectory(text) });
        setOpen(true);
      } catch {
        /* the file has already been opened or refused by then; nothing to add */
      }
    };
    window.addEventListener('clausto:trajectory', show);
    return () => window.removeEventListener('clausto:trajectory', show);
  }, []);

  if (!it) return null;
  const { traj, name } = it;
  const stem = baseName(name);
  const withEnergy = traj.energies.filter((e) => e !== undefined).length;

  const asPath = () => {
    useEditor.getState().loadLog(logFromTrajectory(traj, stem), name, { replace: true });
    setOpen(false);
  };

  const asTabs = () => {
    const s = useEditor.getState();
    traj.frames.forEach((f, i) => {
      const n = String(i + 1).padStart(String(traj.frames.length).length, '0');
      s.load(moleculeFromAtoms(f.atoms, { title: f.comment.trim() || `${stem} ${n}` }), `${stem}-${n}.gjf`, { replace: i === 0 });
    });
    s.say(`${traj.frames.length} structures from ${name}, one per tab. "All tabs…" in the job panel runs the same calculation on all of them.`);
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg gap-0 p-0" aria-describedby="traj-desc" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <FilmIcon className="size-4 text-primary" /> {traj.frames.length} structures in {name}
          </DialogTitle>
          <DialogDescription id="traj-desc" className="mt-1 text-xs">
            An XYZ file can hold one molecule moving or several different molecules, and nothing in the file says which. It is open as a path; take the other reading if that is what it is.
          </DialogDescription>
        </div>
        <div className="panel space-y-3 p-4" id="trajectory-body">
          <ul className="muted small list-disc space-y-1 pl-4" id="traj-notes">
            {traj.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <div className="chips">
            <button type="button" id="traj-path" className="chip-primary" onClick={asPath} title="One molecule moving: the step slider walks the frames, and the energies are plotted">
              Keep it as a path
            </button>
            <button type="button" id="traj-tabs" onClick={asTabs} title="Different structures: each frame opens in its own tab, ready to run">
              Open {traj.frames.length} tabs instead
            </button>
          </div>
          <p className="muted small flex gap-1.5">
            <InfoIcon className="mt-px size-3.5 shrink-0" />
            {withEnergy === traj.frames.length
              ? 'A path shows the energies on the step plot; separate tabs let you run the same job on all of them at once.'
              : 'A path puts the frames on the step slider; separate tabs let you run the same job on all of them at once.'}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
