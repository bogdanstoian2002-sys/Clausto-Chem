import { useEffect, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import {
  type Axis,
  type Molecule,
  type PieceKind,
  type Vec3,
  AXIS_VECTORS,
  MOVE_SCOPE_LABEL,
  MOVE_SCOPES,
  centroid,
  distance,
  endAtoms,
  localAxes,
  normalize,
  rigidPieces,
  scalePieces,
  scopeAtoms,
  selectedBond,
  separatePair,
  slideAtoms,
  slideBonds,
  sub,
  translateAtoms,
  rotateAtoms,
  scaleAtoms,
  residueFullName,
  residueGroups,
  residueLabel,
} from '@clausto/core';
import { cameraBridge, useEditor } from './store';
import { fitHalfAngle } from './fit';
import { pickTargets } from './pick';
import { atomRadius } from './MoleculeView';
import { useDisplay } from './display';
import { useMoveOptions } from './moveOptions';
import { selectedPart, selectionIsFocus, useFocus, usePartOffer } from './focus';

/**
 * G then B: slide the selection along one of its bonds, or stretch the bond between two selected atoms
 * (or pull apart two selected atoms of separate molecules, each with its whole molecule).
 */
type Slide = { kind: 'bond'; fixed: number; moving: number } | { kind: 'stretch'; a: number; b: number; bonded: boolean };

type Mode = 'grab' | 'rotate' | 'scale';

interface ActiveTransform {
  mode: Mode;
  startMol: Molecule;
  /** The selected atoms when the move started. */
  selection: number[];
  /** The atoms that move (the selection plus whatever the "what moves" option takes along). */
  indices: number[];
  /** Bonds B can slide along, and which one is in use (-1: none). */
  slides: Slide[];
  slide: number;
  /** For a stretch: the atoms each end takes along. */
  ends: [number[], number[]];
  /** S on a pair of atoms or on separate molecules: the pieces that move apart whole (each keeps its shape). */
  pieces: { kind: PieceKind; pieces: number[][] } | null;
  /** The pieces are in use (M switches to scaling the atoms themselves, and back). */
  whole: boolean;
  center: Vec3;
  startPx: [number, number];
  axis: Axis | null;
  /** true: Shift+axis, move in the plane perpendicular to `axis`. */
  plane: boolean;
  /** true: the axis key was pressed twice, so `axis` means the selection's own (local) axis. */
  local: boolean;
  frame: Record<Axis, Vec3>;
  numeric: string;
  /** accumulated rotation angle (radians) for smooth unwrapping */
  angle: number;
  lastAngle: number;
  /** Shift+D started this move: cancelling it also takes the duplicate back. */
  undoOnCancel?: boolean;
}

const AXIS_COLORS: Record<Axis, string> = { x: '#ff3352', y: '#8bdc00', z: '#2890ff' };
const MODE_LABEL: Record<Mode, string> = { grab: 'Move', rotate: 'Rotate', scale: 'Scale' };

const atomName = (mol: Molecule, i: number) => `${mol.atoms[i]?.element}${i + 1}`;

/** Atoms that can be picked: not hidden one by one, and their element not hidden. */
function pickable(mol: Molecule, i: number | undefined): i is number {
  if (i === undefined) return false;
  const a = mol.atoms[i];
  return !!a && !a.hidden && !useDisplay.getState().hidden.includes(a.element);
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) return true;
  // letters typed in an open menu or popup (menu type-ahead, a focused switch) are not view shortcuts; Ctrl/Cmd ones still are
  return !e.ctrlKey && !e.metaKey && !!t.closest?.('[role=menu], [role=dialog], [role=listbox], [role=alertdialog]');
}

/** Keyboard + mouse handling: picking, box select, add atoms, and Blender-style modal transforms. */
export function Controller() {
  const { camera, gl, controls, size } = useThree();
  const pointer = useRef<[number, number]>([0, 0]);
  /** The mouse is over the 3D view: Tab then switches Object/Edit mode instead of moving focus. */
  const overView = useRef(false);
  const active = useRef<ActiveTransform | null>(null);
  const down = useRef<{ x: number; y: number; button: number } | null>(null);
  /** Add tool: pressed on an atom, dragging out a new bonded atom. */
  const dragFrom = useRef<number | null>(null);
  const ghost = useEditor((s) => s.ghost);
  const [guide, setGuide] = useState<{ center: Vec3; axes: Axis[]; frame: Record<Axis, Vec3>; color?: string } | null>(null);
  const frameRequest = useEditor((s) => s.frameRequest);
  const boxSelecting = useEditor((s) => s.boxSelecting);
  const transformStatus = useEditor((s) => s.transform);

  // Orbit controls are off while a modal operation runs.
  useEffect(() => {
    const c = controls as unknown as { enabled: boolean } | null;
    if (c) c.enabled = !boxSelecting && !transformStatus;
  }, [controls, boxSelecting, transformStatus]);

  // ---------- helpers ----------
  const toScreen = (v: Vec3): [number, number] => {
    const p = new THREE.Vector3(...v).project(camera);
    return [((p.x + 1) / 2) * size.width, ((1 - p.y) / 2) * size.height];
  };
  const rayAt = (px: [number, number]) => {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px[0] / size.width) * 2 - 1, -(px[1] / size.height) * 2 + 1), camera);
    return rc;
  };
  const camForward = (): Vec3 => {
    const d = new THREE.Vector3();
    camera.getWorldDirection(d);
    return [d.x, d.y, d.z];
  };
  const hitPlane = (px: [number, number], point: Vec3, normal: Vec3): Vec3 | null => {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...normal).normalize(), new THREE.Vector3(...point));
    const out = new THREE.Vector3();
    return rayAt(px).ray.intersectPlane(plane, out) ? [out.x, out.y, out.z] : null;
  };
  const relPx = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = gl.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  /** The nearest visible atom or bond under a pixel. */
  const pickAt = (px: [number, number]): { atom?: number; bond?: number; residue?: number } => {
    const { mol } = useEditor.getState();
    const rc = rayAt(px);
    const atom = pickTargets.atoms ? rc.intersectObject(pickTargets.atoms, false).find((h) => pickable(mol, h.instanceId)) : undefined;
    const bondHit = pickTargets.bonds ? rc.intersectObject(pickTargets.bonds, false).find((h) => h.instanceId !== undefined && h.instanceId < pickTargets.bondOf.length) : undefined;
    // the cartoon: a click on a helix, sheet or loop picks its residue
    const ribbon = pickTargets.cartoon && pickTargets.residueOfVertex ? rc.intersectObject(pickTargets.cartoon, false)[0] : undefined;
    const nearest = Math.min(atom?.distance ?? Infinity, bondHit?.distance ?? Infinity);
    if (ribbon?.face && ribbon.distance < nearest - 1e-6) {
      const r = pickTargets.residueOfVertex![ribbon.face.a];
      if (r >= 0) return { residue: r };
    }
    if (bondHit && (!atom || bondHit.distance < atom.distance - 1e-6)) return { bond: pickTargets.bondOf[bondHit.instanceId!] };
    return atom ? { atom: atom.instanceId } : {};
  };

  // ---------- framing ----------
  useEffect(() => {
    const { mol, frameOn } = useEditor.getState();
    const target = new THREE.Vector3();
    let radius = 3;
    if (mol.atoms.length) {
      // the asked atoms, else the shown ones (hidden waters far away should not shrink a protein)
      let keys = frameOn?.filter((i) => i < mol.atoms.length) ?? [];
      if (!keys.length) keys = mol.atoms.flatMap((a, i) => (a.hidden ? [] : [i]));
      if (!keys.length) keys = [...mol.atoms.keys()];
      const c = centroid(mol.atoms, keys);
      target.set(...c);
      radius = 2;
      for (const i of keys) radius = Math.max(radius, new THREE.Vector3(...mol.atoms[i].position).distanceTo(target) + 1.5);
    }
    const cam = camera as THREE.PerspectiveCamera;
    // a tall, narrow view (half of a split screen, a phone) fits the molecule across its width
    const dist = radius / Math.sin(fitHalfAngle(cam.fov ?? 40, size.width / (size.height || 1)));
    const want = useEditor.getState().viewDir;
    const dir = want ? new THREE.Vector3(...want).normalize() : new THREE.Vector3().subVectors(camera.position, (controls as any)?.target ?? new THREE.Vector3()).normalize();
    if (want) useEditor.setState({ viewDir: null });
    if (dir.lengthSq() < 0.5) dir.set(0, 0, 1);
    camera.position.copy(target).addScaledVector(dir, dist);
    cam.near = 0.05;
    cam.far = dist * 20 + 100;
    cam.updateProjectionMatrix();
    const ctl = controls as any;
    if (ctl?.target) {
      ctl.target.copy(target);
      ctl.update();
    }
  }, [frameRequest, controls]); // eslint-disable-line react-hooks/exhaustive-deps

  // each tab keeps its own view: the store reads the camera when a tab is set aside and puts it back when shown
  useEffect(() => {
    cameraBridge.get = () => {
      const t: THREE.Vector3 = (controls as any)?.target ?? new THREE.Vector3();
      return { position: [camera.position.x, camera.position.y, camera.position.z], target: [t.x, t.y, t.z] };
    };
    cameraBridge.set = (c) => {
      camera.position.set(...c.position);
      const ctl = controls as any;
      if (ctl?.target) {
        ctl.target.set(...c.target);
        ctl.update();
      } else camera.lookAt(...c.target);
    };
    return () => {
      cameraBridge.get = null;
      cameraBridge.set = null;
    };
  }, [camera, controls]);

  // switching tabs in the middle of a grab drops it (the other tab's molecule is shown as it is)
  const activeTab = useEditor((s) => s.activeTab);
  useEffect(() => {
    if (!active.current) return;
    active.current = null;
    setGuide(null);
    useEditor.getState().setTransform(null);
    useEditor.getState().revert();
  }, [activeTab]);

  // ---------- modal transforms ----------
  const statusText = (t: ActiveTransform, value: string) => {
    const s = t.slide >= 0 ? t.slides[t.slide] : null;
    if (s) {
      const m = t.startMol;
      const count = t.slides.length > 1 ? ` (${t.slide + 1} of ${t.slides.length})` : '';
      if (s.kind === 'stretch') return s.bonded ? `Stretch bond ${atomName(m, s.a)}–${atomName(m, s.b)}${count}: ${value}` : `Pull apart ${atomName(m, s.a)}···${atomName(m, s.b)}${count}: ${value}`;
      return `Move along bond ${atomName(m, s.fixed)}–${atomName(m, s.moving)}${count}: ${value}`;
    }
    const name = t.axis ? `${t.local ? 'local ' : ''}${t.axis.toUpperCase()}` : '';
    const axisText = t.axis ? (t.plane ? ` plane ⟂${name}` : ` along ${name}`) : '';
    if (t.pieces && t.whole) {
      const what = t.pieces.kind === 'sides' ? `${atomName(t.startMol, t.selection[0])}···${atomName(t.startMol, t.selection[1])}` : `${t.pieces.pieces.length} ${t.pieces.kind}`;
      return `Scale apart ${what}${axisText}: ${value}`;
    }
    return `${MODE_LABEL[t.mode]}${axisText}: ${value}`;
  };
  const hintText = (t: ActiveTransform) => {
    const s = t.slide >= 0 ? t.slides[t.slide] : null;
    const bond = t.mode !== 'grab' ? '' : s ? (t.slides.length > 1 ? 'B next bond · ' : 'B off the bond · ') : t.slides.length ? (t.slides[0].kind === 'stretch' && !t.slides[0].bonded ? 'B pull apart · ' : 'B along a bond · ') : '';
    // a stretch moves each end as set under Selection, so M does not apply there
    const label = t.pieces && t.whole ? (t.pieces.kind === 'sides' ? 'each side whole' : `each of the ${t.pieces.kind} whole`) : MOVE_SCOPE_LABEL[useMoveOptions.getState().scope].toLowerCase();
    const scope = s?.kind === 'stretch' ? '' : `M takes along: ${label} · `;
    return `${bond}${scope}${s ? 'type the length' : 'type a number'} · Enter confirm · Esc cancel`;
  };
  /** Work out which atoms move, after the start or a change of bond or "what moves". */
  const recompute = (t: ActiveTransform) => {
    const s = t.slide >= 0 ? t.slides[t.slide] : null;
    const scope = useMoveOptions.getState().scope;
    if (s?.kind === 'stretch') {
      t.ends = endAtoms(t.startMol, [s.a, s.b], useMoveOptions.getState().ends);
      t.indices = [...t.ends[0], ...t.ends[1]];
    } else if (s) t.indices = slideAtoms(t.startMol, t.selection, s, scope);
    else if (t.pieces && t.whole) t.indices = t.pieces.pieces.flat();
    else t.indices = scopeAtoms(t.startMol, t.selection, scope);
  };

  const update = () => {
    const t = active.current;
    if (!t) return;
    const st = useEditor.getState();
    const px = pointer.current;
    const num = t.numeric === '' || t.numeric === '-' || t.numeric === '.' ? null : Number.parseFloat(t.numeric);
    const axisVec = t.axis ? (t.local ? t.frame[t.axis] : AXIS_VECTORS[t.axis]) : null;
    let mol = t.startMol;
    let value = '';

    const slide = t.slide >= 0 ? t.slides[t.slide] : null;
    if (t.mode === 'grab' && slide) {
      const P = (i: number) => t.startMol.atoms[i].position;
      const [from, to] = slide.kind === 'stretch' ? [slide.a, slide.b] : [slide.fixed, slide.moving];
      const u = normalize(sub(P(to), P(from)));
      const cur = distance(P(from), P(to));
      const anchor = slide.kind === 'stretch' ? centroid(t.startMol.atoms, [from, to]) : P(to);
      let k: number;
      if (num !== null && Number.isFinite(num)) k = num - cur;
      else {
        // mouse travel along the bond on screen, as for an axis lock
        const s0 = toScreen(anchor);
        const s1 = toScreen([anchor[0] + u[0], anchor[1] + u[1], anchor[2] + u[2]]);
        const sd = [s1[0] - s0[0], s1[1] - s0[1]];
        const len = Math.hypot(sd[0], sd[1]);
        k = len < 1e-6 ? 0 : ((px[0] - t.startPx[0]) * sd[0] + (px[1] - t.startPx[1]) * sd[1]) / (len * Math.max(len, 25));
      }
      // never through or onto the other atom
      k = Math.max(k, 0.3 - cur);
      if (slide.kind === 'stretch') {
        const [A, B] = t.ends;
        const sa = A.length ? (B.length ? 0.5 : 1) : 0;
        const sb = B.length ? (A.length ? 0.5 : 1) : 0;
        mol = translateAtoms(t.startMol, A, [-u[0] * k * sa, -u[1] * k * sa, -u[2] * k * sa]);
        mol = translateAtoms(mol, B, [u[0] * k * sb, u[1] * k * sb, u[2] * k * sb]);
        if (!sa && !sb) k = 0;
      } else mol = translateAtoms(t.startMol, t.indices, [u[0] * k, u[1] * k, u[2] * k]);
      value = `${(cur + k).toFixed(3)} Å${num !== null && Number.isFinite(num) ? ' (typed)' : ''}`;
    } else if (t.mode === 'grab') {
      let delta: Vec3 = [0, 0, 0];
      if (num !== null && Number.isFinite(num)) {
        const a = axisVec && !t.plane ? axisVec : AXIS_VECTORS.x;
        delta = [a[0] * num, a[1] * num, a[2] * num];
        value = `${num} Å (typed)${!axisVec ? ' along X' : ''}`;
      } else if (axisVec && !t.plane) {
        const s0 = toScreen(t.center);
        const s1 = toScreen([t.center[0] + axisVec[0], t.center[1] + axisVec[1], t.center[2] + axisVec[2]]);
        const sd = [s1[0] - s0[0], s1[1] - s0[1]];
        const len = Math.hypot(sd[0], sd[1]);
        // When the axis points almost at the camera, its on-screen length shrinks and tiny mouse moves
        // would mean huge distances. Treat it as at least MIN_PX pixels per Å so it stays controllable.
        const MIN_PX = 25;
        const k = len < 1e-6 ? 0 : ((px[0] - t.startPx[0]) * sd[0] + (px[1] - t.startPx[1]) * sd[1]) / (len * Math.max(len, MIN_PX));
        delta = [axisVec[0] * k, axisVec[1] * k, axisVec[2] * k];
        value = `${k.toFixed(3)} Å`;
      } else {
        const normal = axisVec && t.plane ? axisVec : camForward();
        const h0 = hitPlane(t.startPx, t.center, normal);
        const h1 = hitPlane(px, t.center, normal);
        if (h0 && h1) delta = [h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]];
        value = `Δ ${delta.map((v) => v.toFixed(3)).join(', ')} Å`;
      }
      mol = translateAtoms(t.startMol, t.indices, delta);
    } else if (t.mode === 'rotate') {
      const fwd = camForward();
      const axis: Vec3 = axisVec ?? fwd;
      const c = toScreen(t.center);
      const a = Math.atan2(px[1] - c[1], px[0] - c[0]);
      let d = a - t.lastAngle;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      t.angle += d;
      t.lastAngle = a;
      const sign = axisVec ? Math.sign(axis[0] * fwd[0] + axis[1] * fwd[1] + axis[2] * fwd[2]) || 1 : 1;
      let angle = t.angle * sign;
      if (num !== null && Number.isFinite(num)) {
        angle = (num * Math.PI) / 180;
        value = `${num}° (typed)`;
      } else value = `${((angle * 180) / Math.PI).toFixed(1)}°`;
      mol = rotateAtoms(t.startMol, t.indices, t.center, axis, angle);
    } else {
      const c = toScreen(t.center);
      const d0 = Math.hypot(t.startPx[0] - c[0], t.startPx[1] - c[1]) || 1;
      let f = Math.hypot(px[0] - c[0], px[1] - c[1]) / d0;
      if (num !== null && Number.isFinite(num)) {
        f = num;
        value = `×${num} (typed)`;
      } else value = `×${f.toFixed(3)}`;
      const along = axisVec && !t.plane ? axisVec : undefined;
      mol = t.pieces && t.whole ? scalePieces(t.startMol, t.pieces.pieces, t.selection, t.center, f, along) : scaleAtoms(t.startMol, t.indices, t.center, f, along);
      // two atoms: show the length they end up at
      if (t.selection.length === 2) value += ` · ${distance(mol.atoms[t.selection[0]].position, mol.atoms[t.selection[1]].position).toFixed(3)} Å`;
    }
    st.preview(mol);
    st.setTransform({ mode: t.mode, text: statusText(t, value), hint: hintText(t) });
  };

  const start = (mode: Mode, undoOnCancel = false) => {
    const st = useEditor.getState();
    if (!st.selection.length) {
      st.say('Select atoms first (click, Shift+click, A for all, or B for box select)');
      return;
    }
    const moving = scopeAtoms(st.mol, st.selection, useMoveOptions.getState().scope);
    if (mode !== 'grab' && moving.length === 1) {
      st.say(`${MODE_LABEL[mode]} needs at least 2 atoms selected (or set what moves to take attached atoms along: M)`);
      return;
    }
    const pair = selectedBond(st.mol, st.selection);
    const apart = separatePair(st.mol, st.selection);
    // two bonded atoms: B stretches their bond; two atoms of separate molecules: B pulls the molecules apart;
    // otherwise B walks through the bonds to the rest of the molecule
    const slides: Slide[] = pair
      ? [{ kind: 'stretch', a: pair[0], b: pair[1], bonded: true }]
      : [...(apart ? [{ kind: 'stretch' as const, a: apart[0], b: apart[1], bonded: false }] : []), ...slideBonds(st.mol, st.selection).map((b) => ({ kind: 'bond' as const, ...b }))];
    // S on two atoms, or on atoms of separate molecules: each side moves whole, no group needed
    const pieces = mode === 'scale' ? rigidPieces(st.mol, st.selection, useMoveOptions.getState().scope) : null;
    const center = centroid(st.mol.atoms, st.selection);
    const c = toScreen(center);
    let startPx = pointer.current;
    // rotation/scale need the pointer away from the centre to be usable
    if (mode !== 'grab' && Math.hypot(startPx[0] - c[0], startPx[1] - c[1]) < 20) startPx = [c[0] + 80, c[1]];
    pointer.current = startPx;
    const a0 = Math.atan2(startPx[1] - c[1], startPx[0] - c[0]);
    active.current = {
      mode,
      startMol: st.mol,
      selection: [...st.selection],
      indices: moving,
      slides,
      slide: -1,
      ends: [[], []],
      pieces,
      whole: !!pieces,
      center,
      startPx,
      axis: null,
      plane: false,
      local: false,
      frame: localAxes(st.mol, st.selection),
      numeric: '',
      angle: 0,
      lastAngle: a0,
      undoOnCancel,
    };
    setGuide(null);
    update();
  };

  /** B during a move: slide along the next bond; after the last one, back to a free move. */
  const nextSlide = () => {
    const t = active.current;
    if (!t) return;
    if (t.mode !== 'grab') return useEditor.getState().say('B slides along a bond while moving (G)');
    if (!t.slides.length) return useEditor.getState().say('No bond to move along: the selection is not bonded to anything else');
    t.slide = t.slide + 1 < t.slides.length ? t.slide + 1 : -1;
    t.axis = null;
    t.plane = false;
    t.local = false;
    t.numeric = '';
    t.startPx = pointer.current;
    recompute(t);
    const s = t.slide >= 0 ? t.slides[t.slide] : null;
    if (s) {
      const P = (i: number) => t.startMol.atoms[i].position;
      const [from, to] = s.kind === 'stretch' ? [s.a, s.b] : [s.fixed, s.moving];
      const u = normalize(sub(P(to), P(from)));
      setGuide({ center: P(from), axes: ['x'], frame: { x: u, y: AXIS_VECTORS.y, z: AXIS_VECTORS.z }, color: '#ffb454' });
    } else setGuide(null);
    update();
  };

  /** M: change what moves along with the selection, during a move or before one. */
  const cycleScope = () => {
    const t = active.current;
    if (t?.pieces && t.slide < 0) {
      // with pieces, M goes: each piece whole → only the atoms → their group → everything attached → each piece whole
      const opts = useMoveOptions.getState();
      if (t.whole) {
        t.whole = false;
        opts.setScope('atoms');
      } else if (opts.scope === MOVE_SCOPES[MOVE_SCOPES.length - 1]) t.whole = true;
      else opts.cycleScope();
      recompute(t);
      if (!t.whole && t.indices.length < 2) return cycleScope();
      return update();
    }
    const scope = useMoveOptions.getState().cycleScope();
    if (t) {
      recompute(t);
      if (t.mode !== 'grab' && t.indices.length < 2) {
        // rotating or scaling a single atom does nothing: skip that choice
        return cycleScope();
      }
      return update();
    }
    useEditor.getState().say(`Moving takes along: ${MOVE_SCOPE_LABEL[scope].toLowerCase()} (M changes it)`);
  };

  const finish = (confirm: boolean) => {
    const t = active.current;
    if (!t) return;
    const st = useEditor.getState();
    active.current = null;
    setGuide(null);
    st.setTransform(null);
    if (confirm && st.mol !== t.startMol) st.commit(st.mol, `${MODE_LABEL[t.mode]} applied`);
    else {
      st.revert();
      if (t.undoOnCancel) {
        st.undo();
        st.say('Duplicate cancelled');
      }
    }
  };

  const setAxis = (axis: Axis, plane: boolean) => {
    const t = active.current;
    if (!t) return;
    if (t.slide >= 0) {
      // an axis key leaves the bond
      t.slide = -1;
      recompute(t);
    }
    // Blender cycle: first press global axis, second press local axis, third press off
    if (t.axis === axis && t.plane === plane && !t.local) t.local = true;
    else if (t.axis === axis && t.plane === plane) {
      t.axis = null;
      t.plane = false;
      t.local = false;
    } else {
      t.axis = axis;
      t.plane = plane;
      t.local = false;
    }
    const axes: Axis[] = !t.axis ? [] : t.plane ? (['x', 'y', 'z'] as Axis[]).filter((a) => a !== t.axis) : [t.axis];
    setGuide(axes.length ? { center: t.center, axes, frame: t.local ? t.frame : AXIS_VECTORS } : null);
    update();
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const st = useEditor.getState();
      // a 2D drawing tab has keys of its own
      if (st.drawing != null) return;
      const k = e.key.toLowerCase();
      const t = active.current;
      if (t) {
        e.preventDefault();
        if (k === 'escape') return finish(false);
        if (k === 'enter' || k === ' ') return finish(true);
        if (k === 'x' || k === 'y' || k === 'z') return setAxis(k, e.shiftKey);
        if (k === 'b') return nextSlide();
        if (k === 'm') return cycleScope();
        if (k === 'backspace') {
          t.numeric = t.numeric.slice(0, -1);
          return update();
        }
        if (/^[0-9.]$/.test(e.key) || (e.key === '-' && t.numeric === '')) {
          t.numeric += e.key;
          return update();
        }
        if (k === '-') {
          t.numeric = t.numeric.startsWith('-') ? t.numeric.slice(1) : '-' + t.numeric;
          return update();
        }
        if (k === 'g' || k === 'r' || k === 's') {
          // switch mode, Blender-style
          const mode: Mode = k === 'g' ? 'grab' : k === 'r' ? 'rotate' : 'scale';
          active.current = null;
          st.preview(t.startMol);
          setGuide(null);
          start(mode, t.undoOnCancel);
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault();
          return st.undo();
        }
        if ((k === 'z' && e.shiftKey) || k === 'y') {
          e.preventDefault();
          return st.redo();
        }
        if (k === 'a') {
          e.preventDefault();
          return st.selectAll();
        }
        if (k === 'g') {
          e.preventDefault();
          return st.groupSelected();
        }
        if (k === 'm' && !e.shiftKey) {
          // mirror image, left to right on screen (Blender's Ctrl+M mirrors too)
          e.preventDefault();
          return st.mirror();
        }
        return;
      }
      if (e.altKey && (k === 'a' || e.code === 'KeyA')) {
        e.preventDefault();
        return st.clearSelection();
      }
      if (e.altKey && (k === 'h' || e.code === 'KeyH')) {
        e.preventDefault();
        return st.revealAll();
      }
      if (k === 'tab') {
        // Blender-style mode switch only while the mouse is over the view and no control has focus;
        // otherwise Tab moves between controls as usual, so the app works from the keyboard.
        const focused = document.activeElement;
        if (e.shiftKey || !overView.current || (focused && focused !== document.body && focused !== gl.domElement)) return;
        e.preventDefault();
        return st.toggleEditMode();
      }
      switch (k) {
        case 'g':
          return start('grab');
        case 'd':
          // Shift+D (Blender): duplicate the selection and move the copy (it is bonded to nothing, so only it moves)
          if (e.shiftKey && st.duplicateSelected()) start('grab', true);
          return;
        case 'r':
          return start('rotate');
        case 's':
          return start('scale');
        case 'a':
          return st.selection.length && st.selection.length >= st.mol.atoms.filter((a) => !a.hidden).length ? st.clearSelection() : st.selectAll();
        case 'h':
          return st.hideSelected(e.shiftKey);
        case 'm':
          return cycleScope();
        case 'b':
          st.setBoxSelecting(true);
          return st.say('Box select: drag a rectangle (Shift adds to the selection)');
        case 'x':
        case 'delete':
          return st.deleteSelected();
        case 'escape':
          st.setBoxSelecting(false);
          return st.setTool('select');
        case 'home':
        case '.':
          return st.requestFrame();
        case 'f':
          return st.cycleSelectedBond();
        case '1':
          return st.setStyle('ballstick');
        case '2':
          return st.setStyle('spacefill');
        case '3':
          return st.setStyle('tube');
        case '4':
          return st.setStyle('wireframe');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // re-bind every render so closures see the current camera/size

  // ---------- mouse ----------
  useEffect(() => {
    const el = gl.domElement;
    const onMove = (e: PointerEvent) => {
      overView.current = true;
      pointer.current = relPx(e);
      if (active.current) update();
      const d = down.current;
      if (d && dragFrom.current !== null && Math.hypot(pointer.current[0] - d.x, pointer.current[1] - d.y) > 4) {
        const st = useEditor.getState();
        const from = st.mol.atoms[dragFrom.current]?.position;
        // over another atom: snap to it, releasing there bonds the two
        const over = pickTargets.atoms ? rayAt(pointer.current).intersectObject(pickTargets.atoms, false).find((h) => pickable(st.mol, h.instanceId))?.instanceId : undefined;
        if (from && over !== undefined && over !== dragFrom.current && st.mol.atoms[over]) {
          useEditor.setState({ ghost: { from, to: st.mol.atoms[over].position, element: st.addElement, target: over } });
        } else {
          const to = from && hitPlane(pointer.current, from, camForward());
          if (from && to) useEditor.setState({ ghost: { from, to, element: st.addElement } });
        }
      }
      if (d && useEditor.getState().boxSelecting) {
        const [x, y] = pointer.current;
        useEditor.setState({ box: { x0: d.x, y0: d.y, x1: x, y1: y } });
      }
    };
    const onDown = (e: PointerEvent) => {
      const p = relPx(e);
      pointer.current = p;
      if (active.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish(e.button === 0);
        return;
      }
      down.current = { x: p[0], y: p[1], button: e.button };
      dragFrom.current = null;
      const st = useEditor.getState();
      if (e.button === 0 && st.tool === 'add' && !st.boxSelecting && pickTargets.atoms) {
        const hit = rayAt(p).intersectObject(pickTargets.atoms, false).find((h) => pickable(st.mol, h.instanceId));
        if (hit?.instanceId !== undefined) {
          // press on an atom with the Add tool: drag out a bonded atom instead of orbiting
          dragFrom.current = hit.instanceId;
          const c = controls as unknown as { enabled: boolean } | null;
          if (c) c.enabled = false;
        }
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = down.current;
      down.current = null;
      if (!d) return;
      const st = useEditor.getState();
      const p = relPx(e);
      const from = dragFrom.current;
      dragFrom.current = null;
      if (from !== null) {
        const c = controls as unknown as { enabled: boolean } | null;
        if (c) c.enabled = true;
        const g = st.ghost;
        if (g && Math.hypot(p[0] - d.x, p[1] - d.y) > 4) {
          if (g.target !== undefined) st.joinAtoms(from, g.target);
          else st.dragAtom(from, g.to);
          return;
        }
        useEditor.setState({ ghost: null });
      }
      if (st.boxSelecting) {
        const [x0, x1] = [Math.min(d.x, p[0]), Math.max(d.x, p[0])];
        const [y0, y1] = [Math.min(d.y, p[1]), Math.max(d.y, p[1])];
        const inside = st.mol.atoms
          .map((a, i) => ({ i, s: toScreen(a.position), ok: pickable(st.mol, i) }))
          .filter(({ ok }) => ok)
          .filter(({ s }) => s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1)
          .map(({ i }) => i);
        st.setSelection(inside, e.shiftKey);
        st.setBoxSelecting(false);
        useEditor.setState({ box: null });
        st.say(`Selected ${inside.length} atom${inside.length === 1 ? '' : 's'}`);
        return;
      }
      if (e.target !== el) return; // released over a panel or popup, not a click in the scene
      if (d.button !== 0 || Math.hypot(p[0] - d.x, p[1] - d.y) > 4) return; // a drag, not a click
      const picked = pickAt(p);
      const idx = picked.atom;
      if (st.tool === 'bond') {
        if (idx !== undefined) st.bondClick(idx);
        else if (picked.bond !== undefined) {
          // clicking an existing bond cycles its type
          const b = st.mol.bonds[picked.bond];
          useEditor.setState({ selection: [b.a, b.b] });
          st.cycleSelectedBond();
        } else st.clearSelection();
        return;
      }
      if (st.tool === 'add') {
        if (idx !== undefined) st.addAtomNear(idx);
        else if (picked.bond !== undefined) return;
        else {
          const target = ((controls as any)?.target as THREE.Vector3 | undefined) ?? new THREE.Vector3();
          const pos = hitPlane(p, [target.x, target.y, target.z], camForward());
          if (pos) st.addAtomAt(pos);
        }
        return;
      }
      if (idx !== undefined) st.select(idx, e.shiftKey || e.ctrlKey || e.metaKey);
      else if (picked.residue !== undefined) {
        const g = residueGroups(st.mol)[picked.residue];
        if (g) {
          st.setSelection(g.atoms, e.shiftKey || e.ctrlKey || e.metaKey);
          st.say(`Selected ${residueLabel(g.res, true)} (${residueFullName(g.res.name)}, ${g.atoms.length} atoms)`);
        }
      } else if (picked.bond !== undefined) st.selectBond(picked.bond, e.shiftKey || e.ctrlKey || e.metaKey);
      else if (!e.shiftKey) {
        // a whole chain, ligand or molecule selected: ask whether to work on it alone rather than just dropping it
        // (a second click on the empty view, or a part already worked on alone, deselects as usual)
        const offer = usePartOffer.getState();
        if (!offer.offer && !selectionIsFocus(useFocus.getState(), st.activeTab, st.mol, st.selection)) {
          const part = selectedPart(st.mol, st.selection);
          if (part) return offer.set({ ...part, x: e.clientX, y: e.clientY, tab: st.activeTab });
        }
        offer.set(null);
        st.clearSelection();
      }
    };
    const onContext = (e: Event) => {
      if (active.current) {
        e.preventDefault();
        finish(false);
      }
    };
    const onLeave = () => (overView.current = false);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('pointerdown', onDown, { capture: true });
    window.addEventListener('pointerup', onUp);
    el.addEventListener('contextmenu', onContext);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('pointerup', onUp);
      el.removeEventListener('contextmenu', onContext);
    };
  });

  // Toolbar buttons can start transforms through this event.
  useEffect(() => {
    const onStart = (e: Event) => start((e as CustomEvent<Mode>).detail);
    window.addEventListener('clausto:transform', onStart);
    return () => window.removeEventListener('clausto:transform', onStart);
  });

  if (!guide && !ghost) return null;
  if (!guide && ghost)
    return (
      <group>
        <Line points={[ghost.from, ghost.to]} color={ghost.target !== undefined ? '#4ade80' : '#ffb454'} lineWidth={ghost.target !== undefined ? 4 : 3} dashed={ghost.target === undefined} dashSize={0.12} gapSize={0.08} depthTest={false} renderOrder={3} />
        {ghost.target === undefined ? (
          <mesh position={ghost.to} renderOrder={3}>
            <sphereGeometry args={[atomRadius(ghost.element, 'ballstick'), 24, 16]} />
            <meshStandardMaterial color="#ffb454" transparent opacity={0.6} depthTest={false} />
          </mesh>
        ) : (
          <mesh position={ghost.to} renderOrder={3}>
            <sphereGeometry args={[0.45, 24, 16]} />
            <meshBasicMaterial color="#4ade80" transparent opacity={0.35} depthTest={false} />
          </mesh>
        )}
      </group>
    );
  if (!guide) return null;
  return (
    <group>
      {guide.axes.map((a) => {
        const v = guide.frame[a];
        const c = guide.center;
        const L = 200;
        return (
          <Line
            key={a}
            points={[
              [c[0] - v[0] * L, c[1] - v[1] * L, c[2] - v[2] * L],
              [c[0] + v[0] * L, c[1] + v[1] * L, c[2] + v[2] * L],
            ]}
            color={guide.color ?? AXIS_COLORS[a]}
            lineWidth={2}
            depthTest={false}
            renderOrder={3}
          />
        );
      })}
    </group>
  );
}

export { atomRadius };
