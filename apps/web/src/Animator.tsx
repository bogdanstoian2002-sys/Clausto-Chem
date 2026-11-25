import { useState } from 'react';
import { exportGlb, useEditor } from '@clausto/viewport';
import { keyframeAnimation, trajectoryAnimation, vibrationAnimation, type AtomAnimation } from '@clausto/core';

export type AnimSource = 'keyframes' | 'vibration' | 'optimisation' | 'still';

function downloadBytes(name: string, data: ArrayBuffer, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const baseName = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';

/** Build the animation for a source from the current editor state (throws with a readable message when it can't). */
export function animationFor(source: AnimSource, opts: { secondsPerStep: number; modeIndex: number | null }): AtomAnimation | null {
  const s = useEditor.getState();
  if (source === 'still') return null;
  if (source === 'keyframes') return keyframeAnimation(s.keyframes);
  if (!s.log) throw new Error('Open a Gaussian .log first');
  if (source === 'optimisation') {
    if (s.log.frames.length < 2) throw new Error('This .log has only one geometry');
    return trajectoryAnimation(s.log.frames.map((f) => f.atoms.map((a) => a.position)), opts.secondsPerStep, 'Optimisation');
  }
  const m = opts.modeIndex ?? s.mode ?? 0;
  const mode = s.log.modes[m];
  if (!mode) throw new Error('This .log has no vibrational modes (run a freq job)');
  const final = s.log.frames[s.log.frames.length - 1].atoms.map((a) => a.position);
  return vibrationAnimation(final, mode.displacements, s.modeAmplitude, { name: `Vibration ${m + 1} (${mode.frequency.toFixed(0)} cm-1)` });
}

/** Keyframe animator plus animated .glb export for PowerPoint. */
export function Animator() {
  const keyframes = useEditor((s) => s.keyframes);
  const playing = useEditor((s) => s.playing);
  const log = useEditor((s) => s.log);
  const mode = useEditor((s) => s.mode);
  const style = useEditor((s) => s.style);
  const busy = useEditor((s) => s.busy);
  const { addKeyframe, removeKeyframe, setKeyframeTime, clearKeyframes, goToKeyframe, play, say } = useEditor.getState();
  const hasModes = !!log?.modes.length;
  const hasSteps = (log?.frames.length ?? 0) > 1;
  const [source, setSource] = useState<AnimSource>('keyframes');
  const [secondsPerStep, setSecondsPerStep] = useState(0.25);
  const effective: AnimSource = (source === 'vibration' && !hasModes) || (source === 'optimisation' && !hasSteps) ? 'keyframes' : source;
  const modeIndex = mode ?? 0;

  const build = () => {
    try {
      return { anim: animationFor(effective, { secondsPerStep, modeIndex }) };
    } catch (e) {
      say((e as Error).message);
      return null;
    }
  };

  const onExport = async () => {
    const r = build();
    if (!r) return;
    const st = useEditor.getState();
    try {
      useEditor.setState({ busy: true });
      play(null);
      const mol = useEditor.getState().mol;
      const data = await exportGlb(mol, r.anim, { style });
      const suffix = r.anim ? `-${effective}` : '';
      downloadBytes(`${baseName(st.fileName)}${suffix}.glb`, data, 'model/gltf-binary');
      say(`Exported ${(data.byteLength / 1024).toFixed(0)} KB .glb${r.anim ? ` with a ${r.anim.times[r.anim.times.length - 1].toFixed(2)} s animation` : ''}. In PowerPoint: Insert > 3D Models > This Device.`);
    } catch (e) {
      say(`Export failed: ${(e as Error).message}`);
    } finally {
      useEditor.setState({ busy: false });
    }
  };

  return (
    <section>
      <h3>Animate and export</h3>
      <label>
        Animation
        <select id="anim-source" value={effective} onChange={(e) => setSource(e.target.value as AnimSource)} style={{ display: 'block', width: '100%', marginTop: 3 }}>
          <option value="keyframes">My keyframes</option>
          <option value="vibration" disabled={!hasModes}>Vibration{hasModes ? ` ${modeIndex + 1} (${log!.modes[modeIndex].frequency.toFixed(0)} cm⁻¹)` : ' (open a freq .log)'}</option>
          <option value="optimisation" disabled={!hasSteps}>Optimisation steps{hasSteps ? ` (${log!.frames.length})` : ' (open an opt .log)'}</option>
          <option value="still">No animation (still model)</option>
        </select>
      </label>

      {effective === 'keyframes' && (
        <>
          <p className="muted small">Pose the molecule, add a keyframe, move atoms (G/R), add another. Playback blends between them.</p>
          <ul className="keyframes">
            {keyframes.map((k, i) => (
              <li key={`${i}-${k.time}`}>
                <span className="muted small">#{i + 1}</span>
                <input
                  aria-label={`Keyframe ${i + 1} time`}
                  type="number"
                  min={0}
                  step={0.1}
                  defaultValue={k.time}
                  onBlur={(e) => setKeyframeTime(i, Number.parseFloat(e.target.value))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                <span className="muted small">s</span>
                <button onClick={() => goToKeyframe(i)} title="Put the molecule in this pose to adjust it">Go</button>
                <button className="x" onClick={() => removeKeyframe(i)} title="Remove keyframe">×</button>
              </li>
            ))}
          </ul>
          <div className="row-inline">
            <button id="add-keyframe" onClick={() => addKeyframe()}>+ Keyframe</button>
            {keyframes.length > 0 && <button onClick={clearKeyframes}>Clear</button>}
          </div>
        </>
      )}
      {effective === 'optimisation' && (
        <label>
          Seconds per step
          <input type="number" min={0.02} step={0.05} value={secondsPerStep} onChange={(e) => setSecondsPerStep(Math.max(0.02, Number.parseFloat(e.target.value) || 0.25))} />
        </label>
      )}
      {effective === 'vibration' && <p className="muted small">Pick the mode in the Gaussian output list above; the amplitude slider there sets how far atoms move.</p>}

      <div className="row-inline" style={{ marginTop: 8 }}>
        {effective !== 'still' && (
          <button id="anim-play" onClick={() => (playing ? play(null) : build()?.anim && play(build()!.anim))}>{playing ? '■ Stop' : '▶ Preview'}</button>
        )}
        <button id="export-glb" className="broom" onClick={onExport} disabled={busy}>
          Export .glb for PowerPoint
        </button>
      </div>
      <p className="muted small">The .glb gives every atom its own bone, the kind of animation PowerPoint plays. In PowerPoint the motion appears as a Scene effect on the Animations tab; set Repeat under Timing to loop it.</p>
    </section>
  );
}
