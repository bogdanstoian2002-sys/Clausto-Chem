import { useEffect, useState } from 'react';
import { exportGlb, exportStill, useEditor } from '@clausto/viewport';
import { canRecordVideo, canSaveMp4, recordAnimation, renderGif, renderMp4 } from './video';
import { saveFile } from './save';
import { components, keyframeBonds, rigidKeyframeAnimation, trajectoryAnimation, vibrationAnimation, type AtomAnimation, type Bond, type Molecule } from '@clausto/core';

export type AnimSource = 'keyframes' | 'vibration' | 'optimisation' | 'still';

const baseName = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';

/**
 * Pieces that should turn as one between keyframes: your groups, then each remaining separate molecule.
 * Pass `bonds` (e.g. the bonds every keyframe shares) so fragments that split or join move on their own.
 */
export function rigidGroups(mol: Molecule, bonds: Bond[] = mol.bonds): number[][] {
  const used = new Set(mol.groups.flatMap((g) => g.atoms));
  const rest = components({ ...mol, bonds })
    .map((c) => c.filter((i) => !used.has(i)))
    .filter((c) => c.length > 1);
  return [...mol.groups.map((g) => g.atoms), ...rest];
}

/** Build the animation for a source from the current editor state (throws with a readable message when it can't). */
export function animationFor(source: AnimSource, opts: { secondsPerStep: number; modeIndex: number | null }): AtomAnimation | null {
  const s = useEditor.getState();
  if (source === 'still') return null;
  if (source === 'keyframes') {
    const changing = keyframeBonds(s.keyframes);
    const kept = changing ? changing.filter((b) => b.visibility.every((v) => v === 1)) : s.mol.bonds;
    return rigidKeyframeAnimation(s.keyframes, rigidGroups(s.mol, kept));
  }
  if (!s.log) throw new Error('Open a Gaussian .log first');
  if (source === 'optimisation') {
    if (s.log.frames.length < 2) throw new Error('This .log has only one geometry');
    return trajectoryAnimation(s.log.frames.map((f) => f.atoms.map((a) => a.position)), opts.secondsPerStep, s.log.irc ? 'Reaction path' : 'Optimisation');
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
  // file-name part: an IRC plays its reaction path through the same "steps" source
  const tag = effective === 'optimisation' && log?.irc ? 'reaction-path' : effective;
  const [mp4, setMp4] = useState(false);
  useEffect(() => void canSaveMp4().then(setMp4), []);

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
      const suffix = r.anim ? `-${tag}` : '';
      const note = await saveFile(`${baseName(st.fileName)}${suffix}.glb`, data);
      say(`${note}: ${(data.byteLength / 1024).toFixed(0)} KB .glb${r.anim ? ` with a ${r.anim.times[r.anim.times.length - 1].toFixed(2)} s animation` : ''}. In PowerPoint: Insert > 3D Models > This Device.`);
    } catch (e) {
      say(`Export failed: ${(e as Error).message}`);
    } finally {
      useEditor.setState({ busy: false });
    }
  };

  const run = async (label: string, job: () => Promise<string>) => {
    try {
      useEditor.setState({ busy: true });
      say(await job());
    } catch (e) {
      say(`${label} failed: ${(e as Error).message}`);
    } finally {
      useEditor.setState({ busy: false });
    }
  };

  const onVideo = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.webm`;
    return run('Recording', async () => {
      say(`Recording ${name}… keep this tab visible`);
      const blob = await recordAnimation(r.anim!, { loops: 2 });
      const note = await saveFile(name, await blob.arrayBuffer());
      return `${note} (${(blob.size / 1024 / 1024).toFixed(1)} MB). PowerPoint: Insert > Video > This Device.`;
    });
  };

  const onMp4 = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.mp4`;
    return run('Video', async () => {
      const mp4 = await renderMp4(r.anim!, { onProgress: (f) => say(`Rendering ${name}… ${Math.round(f * 100)}%`) });
      const note = await saveFile(name, mp4.buffer.slice(mp4.byteOffset, mp4.byteOffset + mp4.byteLength) as ArrayBuffer);
      return `${note} (${(mp4.length / 1024 / 1024).toFixed(1)} MB). PowerPoint: Insert > Video > This Device, then Playback > Loop.`;
    });
  };

  const onGif = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.gif`;
    return run('GIF', async () => {
      const gif = await renderGif(r.anim!, { onProgress: (f) => say(`Rendering ${name}… ${Math.round(f * 100)}%`) });
      const note = await saveFile(name, gif.buffer.slice(gif.byteOffset, gif.byteOffset + gif.byteLength) as ArrayBuffer);
      return `${note} (${(gif.length / 1024).toFixed(0)} KB). Works in any PowerPoint or Google Slides: Insert > Pictures.`;
    });
  };

  const onStill = (format: 'obj' | 'stl') =>
    run('Export', async () => {
      play(null);
      const data = await exportStill(useEditor.getState().mol, format, { style });
      const note = await saveFile(`${baseName(useEditor.getState().fileName)}.${format}`, data);
      return format === 'stl' ? `${note}: shape only, STL has no colours (good for 3D printing)` : `${note}: one object per element`;
    });

  return (
    <section>
      <h3>Animate and export</h3>
      <label>
        Animation
        <select id="anim-source" value={effective} onChange={(e) => setSource(e.target.value as AnimSource)} style={{ display: 'block', width: '100%', marginTop: 3 }}>
          <option value="keyframes">My keyframes</option>
          <option value="vibration" disabled={!hasModes}>Vibration{hasModes ? ` ${modeIndex + 1} (${log!.modes[modeIndex].frequency.toFixed(0)} cm⁻¹)` : ' (open a freq .log)'}</option>
          <option value="optimisation" disabled={!hasSteps}>{log?.irc ? `Reaction path (IRC, ${log.frames.length} points)` : `Optimisation steps${hasSteps ? ` (${log!.frames.length})` : ' (open an opt .log)'}`}</option>
          <option value="still">No animation (still model)</option>
        </select>
      </label>

      {effective === 'keyframes' && (
        <>
          <p className="muted small">Pose the molecule, add a keyframe (I), move or rotate atoms (G/R), add another. Each molecule or group turns as one piece between keyframes, so rotations don't squash it.</p>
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
          {log?.irc ? 'Seconds per IRC point' : 'Seconds per step'}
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
      <div className="row-inline" style={{ marginTop: 6 }}>
        {effective !== 'still' && (
          <button id="export-gif" onClick={onGif} disabled={busy} title="Animated GIF: plays everywhere, including Google Slides and older PowerPoint">
            Save GIF
          </button>
        )}
        {effective !== 'still' && mp4 && (
          <button id="export-mp4" onClick={onMp4} disabled={busy} title="H.264 video, rendered frame by frame: plays in PowerPoint, Keynote and Google Slides">
            Save video (.mp4)
          </button>
        )}
        {effective !== 'still' && !mp4 && canRecordVideo() && (
          <button id="record-video" onClick={onVideo} disabled={busy} title="Records the viewport while the animation plays twice (real time)">
            Record video (.webm)
          </button>
        )}
        {effective === 'still' && (
          <>
            <button id="export-obj" onClick={() => onStill('obj')} disabled={busy}>Save .obj</button>
            <button id="export-stl" onClick={() => onStill('stl')} disabled={busy}>Save .stl</button>
          </>
        )}
      </div>
      <p className="muted small">The .glb gives every atom its own bone, the kind of animation PowerPoint plays. In PowerPoint the motion appears as a Scene effect on the Animations tab; set Repeat under Timing to loop it.</p>
    </section>
  );
}
