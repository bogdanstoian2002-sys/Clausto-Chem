import { useEffect, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import {
  type Axis,
  type Molecule,
  type Vec3,
  AXIS_VECTORS,
  centroid,
  localAxes,
  translateAtoms,
  rotateAtoms,
  scaleAtoms,
} from '@clausto/core';
import { useEditor } from './store';
import { pickTargets } from './pick';
import { atomRadius } from './MoleculeView';

type Mode = 'grab' | 'rotate' | 'scale';

interface ActiveTransform {
  mode: Mode;
  startMol: Molecule;
  indices: number[];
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
}

const AXIS_COLORS: Record<Axis, string> = { x: '#ff3352', y: '#8bdc00', z: '#2890ff' };
const MODE_LABEL: Record<Mode, string> = { grab: 'Move', rotate: 'Rotate', scale: 'Scale' };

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
  const [guide, setGuide] = useState<{ center: Vec3; axes: Axis[]; frame: Record<Axis, Vec3> } | null>(null);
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

  // ---------- framing ----------
  useEffect(() => {
    const { mol } = useEditor.getState();
    const target = new THREE.Vector3();
    let radius = 3;
    if (mol.atoms.length) {
      const c = centroid(mol.atoms, mol.atoms.keys());
      target.set(...c);
      radius = Math.max(2, ...mol.atoms.map((a) => new THREE.Vector3(...a.position).distanceTo(target) + 1.5));
    }
    const cam = camera as THREE.PerspectiveCamera;
    const dist = radius / Math.sin(((cam.fov ?? 40) * Math.PI) / 360);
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

  // ---------- modal transforms ----------
  const statusText = (t: ActiveTransform, value: string) => {
    const name = t.axis ? `${t.local ? 'local ' : ''}${t.axis.toUpperCase()}` : '';
    const axisText = t.axis ? (t.plane ? ` plane ⟂${name}` : ` along ${name}`) : '';
    return `${MODE_LABEL[t.mode]}${axisText}: ${value}`;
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

    if (t.mode === 'grab') {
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
      mol = scaleAtoms(t.startMol, t.indices, t.center, f, axisVec && !t.plane ? axisVec : undefined);
    }
    st.preview(mol);
    st.setTransform({ mode: t.mode, text: statusText(t, value) });
  };

  const start = (mode: Mode) => {
    const st = useEditor.getState();
    if (!st.selection.length) {
      st.say('Select atoms first (click, Shift+click, A for all, or B for box select)');
      return;
    }
    if (mode !== 'grab' && st.selection.length === 1) {
      st.say(`${MODE_LABEL[mode]} needs at least 2 atoms selected`);
      return;
    }
    const center = centroid(st.mol.atoms, st.selection);
    const c = toScreen(center);
    let startPx = pointer.current;
    // rotation/scale need the pointer away from the centre to be usable
    if (mode !== 'grab' && Math.hypot(startPx[0] - c[0], startPx[1] - c[1]) < 20) startPx = [c[0] + 80, c[1]];
    pointer.current = startPx;
    const a0 = Math.atan2(startPx[1] - c[1], startPx[0] - c[0]);
    active.current = { mode, startMol: st.mol, indices: [...st.selection], center, startPx, axis: null, plane: false, local: false, frame: localAxes(st.mol, st.selection), numeric: '', angle: 0, lastAngle: a0 };
    setGuide(null);
    update();
  };

  const finish = (confirm: boolean) => {
    const t = active.current;
    if (!t) return;
    const st = useEditor.getState();
    active.current = null;
    setGuide(null);
    st.setTransform(null);
    if (confirm && st.mol !== t.startMol) st.commit(st.mol, `${MODE_LABEL[t.mode]} applied`);
    else st.revert();
  };

  const setAxis = (axis: Axis, plane: boolean) => {
    const t = active.current;
    if (!t) return;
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
      const k = e.key.toLowerCase();
      const t = active.current;
      if (t) {
        e.preventDefault();
        if (k === 'escape') return finish(false);
        if (k === 'enter' || k === ' ') return finish(true);
        if (k === 'x' || k === 'y' || k === 'z') return setAxis(k, e.shiftKey);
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
          start(mode);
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
        return;
      }
      if (e.altKey && k === 'a') {
        e.preventDefault();
        return st.clearSelection();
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
        case 'r':
          return start('rotate');
        case 's':
          return start('scale');
        case 'a':
          return st.selection.length === st.mol.atoms.length ? st.clearSelection() : st.selectAll();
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
        const over = pickTargets.atoms ? rayAt(pointer.current).intersectObject(pickTargets.atoms, false)[0]?.instanceId : undefined;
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
        const hit = rayAt(p).intersectObject(pickTargets.atoms, false)[0];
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
          .map((a, i) => ({ i, s: toScreen(a.position) }))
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
      const hit = pickTargets.atoms ? rayAt(p).intersectObject(pickTargets.atoms, false)[0] : undefined;
      const idx = hit?.instanceId;
      if (st.tool === 'bond') {
        if (idx !== undefined) st.bondClick(idx);
        else st.clearSelection();
        return;
      }
      if (st.tool === 'add') {
        if (idx !== undefined) st.addAtomNear(idx);
        else {
          const target = ((controls as any)?.target as THREE.Vector3 | undefined) ?? new THREE.Vector3();
          const pos = hitPlane(p, [target.x, target.y, target.z], camForward());
          if (pos) st.addAtomAt(pos);
        }
        return;
      }
      if (idx !== undefined) st.select(idx, e.shiftKey || e.ctrlKey || e.metaKey);
      else if (!e.shiftKey) st.clearSelection();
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
            color={AXIS_COLORS[a]}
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
