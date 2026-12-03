import { useEffect, useState } from 'react';
import { PlayIcon, SquareIcon, XIcon } from 'lucide-react';
import { LIGHTING_LABEL, MATERIAL_LABEL, QUALITY_LABEL, useDisplay } from '@clausto/viewport';
import { ElementList, useElementsPresent } from './DisplayPanel';
import { HARTREE_TO_KCAL } from '@clausto/io';
import { exportGlb, exportStill, surfaceMeshes, useEditor, useVolumes } from '@clausto/viewport';
import { canRecordVideo, canSaveMp4, recordAnimation, renderGif, renderMp4 } from './video';
import { baseName, saveFile } from './save';
import { components, keyframeBonds, orbitalShowAnimation, rigidKeyframeAnimation, trajectoryAnimation, vibrationAnimation, type AtomAnimation, type Bond, type Molecule } from '@clausto/core';

export type AnimSource = 'keyframes' | 'vibration' | 'optimisation' | 'orbital' | 'still';

/** The shown tab has an orbital or density surface on (what an orbital show grows). */
function surfaceShown(): boolean {
  const v = useVolumes.getState().byTab[useEditor.getState().activeTab];
  return !!v?.visible;
}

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

/** What to animate when the tab opens or a file loads: your keyframes if any, else what the open output has. */
function defaultSource(): AnimSource {
  const { keyframes, log } = useEditor.getState();
  if (!keyframes.length && !log?.modes.length && surfaceShown()) return 'orbital';
  if (keyframes.length || !log) return 'keyframes';
  return log.modes.length ? 'vibration' : log.frames.length > 1 ? 'optimisation' : 'keyframes';
}

/** Build the animation for a source from the current editor state (throws with a readable message when it can't). */
export function animationFor(source: AnimSource, opts: { secondsPerStep: number; modeIndex: number | null; skipSteps?: Set<number>; spinSeconds?: number; growSeconds?: number }): AtomAnimation | null {
  const s = useEditor.getState();
  if (source === 'still') return null;
  if (source === 'orbital') {
    if (!surfaceShown()) throw new Error('Show an orbital or density first: open a .fchk or .cube and pick the orbital in the energy ladder');
    return orbitalShowAnimation(
      s.mol.atoms.map((a) => a.position),
      { spinSeconds: opts.spinSeconds, growSeconds: opts.growSeconds },
    );
  }
  if (source === 'keyframes') {
    const changing = keyframeBonds(s.keyframes);
    const kept = changing ? changing.filter((b) => b.visibility.every((v) => v === 1)) : s.mol.bonds;
    return rigidKeyframeAnimation(s.keyframes, rigidGroups(s.mol, kept));
  }
  if (!s.log) throw new Error('Open a Gaussian .log first');
  if (source === 'optimisation') {
    if (s.log.frames.length < 2) throw new Error('This .log has only one geometry');
    const kept = s.log.frames.filter((_, k) => !opts.skipSteps?.has(k));
    if (kept.length < 2) throw new Error('Tick at least two steps to animate');
    return trajectoryAnimation(kept.map((f) => f.atoms.map((a) => a.position)), opts.secondsPerStep, s.log.irc ? 'Reaction path' : 'Optimisation');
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
  const amp = useEditor((s) => s.modeAmplitude);
  const { addKeyframe, removeKeyframe, setKeyframeTime, clearKeyframes, goToKeyframe, play, say } = useEditor.getState();
  const hasModes = !!log?.modes.length;
  const hasSteps = (log?.frames.length ?? 0) > 1;
  const lastEnergy = log?.frames.map((x) => x.energy).filter((e) => e !== undefined).at(-1);
  const [source, setSource] = useState<AnimSource>(defaultSource);
  const [secondsPerStep, setSecondsPerStep] = useState(0.25);
  const [spinSeconds, setSpinSeconds] = useState(4);
  const [growSeconds, setGrowSeconds] = useState(2.5);
  const activeTab = useEditor((s) => s.activeTab);
  const hasSurface = useVolumes((v) => !!v.byTab[activeTab]?.visible);
  const [skipSteps, setSkipSteps] = useState<Set<number>>(new Set());
  useEffect(() => {
    setSkipSteps(new Set());
    setSource(defaultSource());
  }, [log]);
  const display = useDisplay();
  const present = useElementsPresent();
  // elements left out of exports: starts as whatever is hidden in the view
  const [exclude, setExclude] = useState<string[] | null>(null);
  const excluded = exclude ?? display.hidden;
  const [videoWidth, setVideoWidth] = useState(1920);
  const [fps, setFps] = useState(30);
  const [detail, setDetail] = useState<'auto' | 'low' | 'medium' | 'high' | 'ultra'>('auto');
  const effective: AnimSource = (source === 'vibration' && !hasModes) || (source === 'optimisation' && !hasSteps) || (source === 'orbital' && !hasSurface) ? 'keyframes' : source;
  const modeIndex = mode ?? 0;
  // file-name part: an IRC plays its reaction path through the same "steps" source
  const tag = effective === 'optimisation' && log?.irc ? 'reaction-path' : effective === 'orbital' ? 'orbital-show' : effective;
  // a surface shown later (a .fchk opened in this tab): offer the show
  useEffect(() => {
    if (hasSurface && !useEditor.getState().keyframes.length && !useEditor.getState().log?.modes.length) setSource('orbital');
  }, [hasSurface]);
  const [mp4, setMp4] = useState(false);
  useEffect(() => void canSaveMp4().then(setMp4), []);

  const build = () => {
    try {
      return { anim: animationFor(effective, { secondsPerStep, modeIndex, skipSteps, spinSeconds, growSeconds }) };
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
      // the orbital or density surface goes along when it is shown (hide it with its eye to leave it out)
      const surfaces = surfaceMeshes(useVolumes.getState().byTab[st.activeTab]);
      const data = await exportGlb(mol, r.anim, { style, exclude: excluded, detail: detail === 'auto' ? undefined : detail, surfaces });
      const suffix = r.anim ? `-${tag}` : '';
      const note = await saveFile(`${baseName(st.fileName)}${suffix}.glb`, data);
      say(`${note}: ${(data.byteLength / 1024).toFixed(0)} KB .glb${r.anim ? ` with a ${r.anim.times[r.anim.times.length - 1].toFixed(2)} s animation` : ''}${surfaces.length ? ' and the surface' : ''}. In PowerPoint: Insert > 3D Models > This Device.`);
    } catch (e) {
      say(`Export failed: ${(e as Error).message}`);
    } finally {
      useEditor.setState({ busy: false });
    }
  };

  const run = async (label: string, job: () => Promise<string>) => {
    const before = useDisplay.getState().hidden;
    try {
      useEditor.setState({ busy: true });
      useDisplay.setState({ hidden: excluded });
      say(await job());
    } catch (e) {
      say(`${label} failed: ${(e as Error).message}`);
    } finally {
      useDisplay.setState({ hidden: before });
      useEditor.setState({ busy: false });
    }
  };

  const onVideo = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.webm`;
    return run('Recording', async () => {
      say(`Recording ${name}… keep this tab visible`);
      const blob = await recordAnimation(r.anim!, { loops: r.anim!.stage ? 1 : 2 });
      const note = await saveFile(name, await blob.arrayBuffer());
      return `${note} (${(blob.size / 1024 / 1024).toFixed(1)} MB). PowerPoint: Insert > Video > This Device.`;
    });
  };

  const onMp4 = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.mp4`;
    return run('Video', async () => {
      const mp4 = await renderMp4(r.anim!, { width: videoWidth, fps, onProgress: (f) => say(`Rendering ${name}… ${Math.round(f * 100)}%`) });
      const note = await saveFile(name, mp4.buffer.slice(mp4.byteOffset, mp4.byteOffset + mp4.byteLength) as ArrayBuffer);
      return `${note} (${(mp4.length / 1024 / 1024).toFixed(1)} MB). PowerPoint: Insert > Video > This Device, then Playback > Loop.`;
    });
  };

  const onGif = () => {
    const r = build();
    if (!r?.anim) return;
    const name = `${baseName(useEditor.getState().fileName)}-${tag}.gif`;
    return run('GIF', async () => {
      // an orbital show is long: a smaller, calmer GIF keeps the file and the memory it takes reasonable
      const show = !!r.anim!.stage;
      const gif = await renderGif(r.anim!, { width: Math.min(videoWidth, show ? 640 : 960), fps: show ? 15 : undefined, onProgress: (f) => say(`Rendering ${name}… ${Math.round(f * 100)}%`) });
      const note = await saveFile(name, gif.buffer.slice(gif.byteOffset, gif.byteOffset + gif.byteLength) as ArrayBuffer);
      return `${note} (${(gif.length / 1024).toFixed(0)} KB). Works in any PowerPoint or Google Slides: Insert > Pictures.`;
    });
  };

  const onStill = (format: 'obj' | 'stl') =>
    run('Export', async () => {
      play(null);
      const surfaces = surfaceMeshes(useVolumes.getState().byTab[useEditor.getState().activeTab]);
      const data = await exportStill(useEditor.getState().mol, format, { style, exclude: excluded, surfaces });
      const note = await saveFile(`${baseName(useEditor.getState().fileName)}.${format}`, data);
      return format === 'stl' ? `${note}: shape only, STL has no colours (good for 3D printing)` : `${note}: one object per element`;
    });

  return (
    <section>
      <h2>Animate and export</h2>
      <label>
        Animation
        <select id="anim-source" value={effective} onChange={(e) => setSource(e.target.value as AnimSource)} style={{ display: 'block', width: '100%', marginTop: 3 }}>
          <option value="keyframes">My keyframes</option>
          <option value="vibration" disabled={!hasModes}>Vibration{hasModes ? ` ${modeIndex + 1} (${log!.modes[modeIndex].frequency.toFixed(0)} cm⁻¹)` : ' (open a freq .log)'}</option>
          <option value="orbital" disabled={!hasSurface}>Orbital show: turn, grow the surface, turn{hasSurface ? '' : ' (show an orbital first)'}</option>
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
                <button className="x" onClick={() => removeKeyframe(i)} title="Remove keyframe" aria-label={`Remove keyframe ${i + 1}`}><XIcon className="size-3.5" /></button>
              </li>
            ))}
          </ul>
          <div className="row-inline">
            <button id="add-keyframe" onClick={() => addKeyframe()}>+ Keyframe</button>
            {keyframes.length > 0 && <button onClick={clearKeyframes}>Clear</button>}
          </div>
        </>
      )}
      {effective === 'orbital' && (
        <>
          <p className="muted small">The molecule turns a full circle, the surface grows out of every atom, then it turns again with the surface on. Pick the orbital (HOMO, LUMO…) first in the energy ladder on the 3D view; a density coloured by the potential works too.</p>
          <div className="row">
            <label>
              Seconds per turn
              <input id="show-spin" type="number" min={1} max={30} step={0.5} value={spinSeconds} onChange={(e) => setSpinSeconds(Math.min(30, Math.max(1, Number.parseFloat(e.target.value) || 4)))} />
            </label>
            <label>
              Seconds to grow
              <input id="show-grow" type="number" min={0.5} max={20} step={0.5} value={growSeconds} onChange={(e) => setGrowSeconds(Math.min(20, Math.max(0.5, Number.parseFloat(e.target.value) || 2.5)))} />
            </label>
          </div>
        </>
      )}
      {effective === 'optimisation' && (
        <label>
          {log?.irc ? 'Seconds per IRC point' : 'Seconds per step'}
          <input type="number" min={0.02} step={0.05} value={secondsPerStep} onChange={(e) => setSecondsPerStep(Math.max(0.02, Number.parseFloat(e.target.value) || 0.25))} />
        </label>
      )}
      {effective === 'vibration' && log && (
        <>
          <p className="muted small">Pick the vibration to animate and export.</p>
          <div className="mode-table" id="anim-modes">
            <table>
              <thead>
                <tr><th><span className="sr-only">Pick</span></th><th>#</th><th>cm⁻¹</th><th>Sym.</th><th>IR</th></tr>
              </thead>
              <tbody>
                {log.modes.map((m, i) => (
                  <tr key={i} className={`${modeIndex === i ? 'on' : ''} ${m.frequency < 0 ? 'imag' : ''}`} onClick={() => useEditor.getState().setMode(i)}>
                    <td><input type="radio" name="anim-mode" checked={modeIndex === i} onChange={() => useEditor.getState().setMode(i)} aria-label={`Vibration ${i + 1}`} /></td>
                    <td>{i + 1}</td>
                    <td>{m.frequency < 0 ? `${Math.abs(m.frequency).toFixed(1)}i` : m.frequency.toFixed(1)}</td>
                    <td>{m.symmetry}</td>
                    <td>{m.irIntensity?.toFixed(1) ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="row-inline small">
            Amplitude
            <input type="range" min={0.1} max={1.5} step={0.05} value={amp} onChange={(e) => useEditor.getState().setModeAmplitude(+e.target.value)} />
            <span className="mono w-11 shrink-0 whitespace-nowrap text-right tabular-nums">{amp.toFixed(2)}×</span>
          </label>
        </>
      )}
      {effective === 'optimisation' && log && (
        <>
          <div className="row-inline small" style={{ justifyContent: 'space-between' }}>
            <span className="muted">
              {log.frames.length - skipSteps.size} of {log.frames.length} {log.irc ? 'points' : 'steps'} in the animation
            </span>
            <span className="row-inline">
              <button className="link small" onClick={() => setSkipSteps(new Set())}>All</button>
              <button className="link small" onClick={() => setSkipSteps(new Set(log.frames.map((_, k) => k).filter((k) => k !== 0 && k !== log.frames.length - 1)))}>First + last</button>
            </span>
          </div>
          <div className="mode-table" id="anim-steps">
            <table>
              <thead>
                <tr><th><span className="sr-only">Include</span></th><th>{log.irc ? 'Point' : 'Step'}</th><th>ΔE kcal/mol</th><th><span className="sr-only">Note</span></th></tr>
              </thead>
              <tbody>
                {log.frames.map((f, k) => {
                  const on = !skipSteps.has(k);
                  const toggle = () => setSkipSteps((prev) => {
                    const next = new Set(prev);
                    if (next.has(k)) next.delete(k);
                    else next.add(k);
                    return next;
                  });
                  return (
                    <tr key={k} className={on ? '' : 'off'} onClick={toggle}>
                      <td><input type="checkbox" checked={on} onChange={toggle} onClick={(e) => e.stopPropagation()} aria-label={`Include ${log.irc ? 'point' : 'step'} ${k + 1}`} /></td>
                      <td>{k + 1}</td>
                      <td>{f.energy !== undefined && lastEnergy !== undefined ? ((f.energy - lastEnergy) * HARTREE_TO_KCAL).toFixed(2) : ''}</td>
                      <td>{f.optimized ? <span className="tag">optimised</span> : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <details className="export-settings" open>
        <summary>Render settings</summary>
        <div className="look">
          <span>
            Look: <b>{MATERIAL_LABEL[display.material]}</b> material · {LIGHTING_LABEL[display.lighting]} light · {QUALITY_LABEL[display.quality]} quality{display.opacity < 1 ? ` · ${Math.round(display.opacity * 100)}% opacity` : ''}
          </span>
          <button className="link small" onClick={() => window.dispatchEvent(new Event('clausto:display'))}>Change…</button>
        </div>
        <div className="row">
          <label>
            Video size
            <select id="video-size" value={videoWidth} onChange={(e) => setVideoWidth(+e.target.value)}>
              <option value={1280}>720p</option>
              <option value={1920}>1080p (Full HD)</option>
              <option value={2560}>1440p (2K)</option>
              <option value={3840}>2160p (4K)</option>
            </select>
          </label>
          <label>
            Frame rate
            <select id="video-fps" value={fps} onChange={(e) => setFps(+e.target.value)}>
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </label>
        </div>
        <label>
          .glb detail
          <select id="glb-detail" value={detail} onChange={(e) => setDetail(e.target.value as typeof detail)}>
            <option value="auto">Automatic (by molecule size)</option>
            <option value="low">Low (small file)</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="ultra">Ultra (smoothest)</option>
          </select>
        </label>
        <div className="small muted" style={{ marginBottom: 4 }}>
          Elements in the export ({present.length - present.filter((p) => excluded.includes(p.symbol)).length} of {present.length})
          {exclude && (
            <button className="link small" style={{ marginLeft: 8 }} onClick={() => setExclude(null)}>Same as view</button>
          )}
        </div>
        <ElementList
          colors={false}
          checked={(sym) => !excluded.includes(sym)}
          onToggle={(sym) => setExclude(excluded.includes(sym) ? excluded.filter((x) => x !== sym) : [...excluded, sym])}
          onOnly={(sym) => setExclude(present.map((p) => p.symbol).filter((p) => p !== sym))}
        />
      </details>

      <div className="row-inline" style={{ marginTop: 8 }}>
        {effective !== 'still' && (
          <button id="anim-play" onClick={() => (playing ? play(null) : build()?.anim && play(build()!.anim))}>{playing ? <><SquareIcon className="size-3 fill-current" /> Stop</> : <><PlayIcon className="size-3 fill-current" /> Preview</>}</button>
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
      <p className="muted small mt-2.5">The .glb gives every atom its own bone, the kind of animation PowerPoint plays. In PowerPoint the motion appears as a Scene effect on the Animations tab; set Repeat under Timing to loop it.</p>
    </section>
  );
}
