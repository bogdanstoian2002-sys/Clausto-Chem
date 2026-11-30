import { useRef, type ReactNode } from 'react';
import { useEditor } from '@clausto/viewport';
import { parseSpectrumFile, type MeasuredSpectrum, type SpectrumKind } from '@clausto/io';

/**
 * Open your own measured spectrum and lay it over the calculated one. A calculation is only worth something if it
 * agrees with the experiment, and the comparison is usually done by exporting both into Excel and squinting; this
 * does it on the chart that is already there.
 *
 * Reads what the instrument writes: JCAMP-DX (.jdx, .dx) from any FT-IR, UV-Vis or NMR, or two columns of numbers
 * from anything else. A transmittance spectrum is turned over so its dips line up with the calculated peaks.
 */

/** Open a measured spectrum, check it is the right kind, and say what was read. Returns null when it could not be. */
export async function readMeasured(file: File, want: SpectrumKind[], what: string, unit: string): Promise<MeasuredSpectrum | null> {
  try {
    const m = parseSpectrumFile(file.name, await file.text());
    if (m.kind !== 'unknown' && !want.includes(m.kind)) throw new Error(`that file holds a ${m.kind.toUpperCase()} spectrum, not ${what}`);
    useEditor
      .getState()
      .say(`${file.name}: ${m.points.length} points, ${m.points[0][0].toFixed(0)}–${m.points.at(-1)![0].toFixed(0)} ${unit}${m.transmittance ? ', transmittance (turned over to match)' : ''}.`);
    return m;
  } catch (e) {
    useEditor.getState().say(`Could not read ${file.name}: ${(e as Error).message}`);
    return null;
  }
}

/** The row under a chart: open a measurement, or, once there is one, its name, whatever `children` adds, and remove. */
export function MeasuredRow({ id, measured, label, onOpen, onRemove, children }: { id: string; measured: MeasuredSpectrum | null; label: string; onOpen: (f: File) => void; onRemove: () => void; children?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="row-inline small ir-controls" id={id}>
      <input
        ref={input}
        type="file"
        accept=".jdx,.dx,.jcm,.jcamp,.csv,.tsv,.txt,.dpt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpen(f);
          e.target.value = '';
        }}
      />
      {!measured ? (
        <button type="button" className="link small" id={`${id}-open`} onClick={() => input.current?.click()} title="Open your measured spectrum (a .jdx from the instrument, or two columns of numbers) and lay it over this one">
          {label}
        </button>
      ) : (
        <>
          <span className="measured-key" aria-hidden />
          <span className="truncate" title={`${measured.title || 'measured'} · ${measured.points.length} points · ${measured.xUnits || ''}${measured.transmittance ? ' · transmittance, turned over to match' : ''}`}>
            {measured.title || 'measured'}
          </span>
          {children}
          <button type="button" className="link small ml-auto" id={`${id}-remove`} onClick={onRemove}>
            remove
          </button>
        </>
      )}
    </div>
  );
}

/** The agreement, coloured: a real spectrum of the right molecule usually gets past 60%. */
export function MatchBadge({ id, overlap, title }: { id: string; overlap: number; title: string }) {
  return (
    <span id={id} className={overlap > 0.6 ? 'good-text' : overlap > 0.35 ? '' : 'bad-text'} title={title}>
      {(overlap * 100).toFixed(0)}% match
    </span>
  );
}

/**
 * What a signed comparison (VCD, ECD) actually answers. Matching the calculation means the sample is the enantiomer
 * you drew; matching its mirror means it is the other one, which is the whole reason the spectrum was measured.
 */
export function MirrorVerdict({ id, overlap, what }: { id: string; overlap: number; what: string }) {
  const strong = Math.abs(overlap) > 0.4;
  return (
    <span
      id={id}
      className={!strong ? '' : overlap > 0 ? 'good-text' : 'bad-text'}
      title={
        !strong
          ? `The two ${what} spectra are not alike either way (${(overlap * 100).toFixed(0)}%), so this says nothing about which enantiomer it is. Check that the bands line up at all before reading anything into the signs.`
          : overlap > 0
            ? `The measured bands point the same way as the calculated ones (${(overlap * 100).toFixed(0)}%), so the sample is the enantiomer you drew.`
            : `The measured bands point the opposite way to the calculated ones (${(overlap * 100).toFixed(0)}%), so the sample is the mirror image — the other enantiomer. Ctrl+M makes it, and running the job again on that one should turn the calculated bands over to match.`
      }
    >
      {!strong ? `${(Math.abs(overlap) * 100).toFixed(0)}% either way` : overlap > 0 ? `${(overlap * 100).toFixed(0)}% — this enantiomer` : `${(-overlap * 100).toFixed(0)}% mirrored — the other enantiomer`}
    </span>
  );
}
