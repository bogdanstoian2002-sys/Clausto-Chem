import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { angleDeg, dihedralDeg, distance, hydrogenBonds, residueGroups, residueLabel, type Vec3 } from '@clausto/core';
import { cellEdges, cellVectors } from '@clausto/io';
import { stereoOf, useEditor } from './store';
import { useDisplay } from './display';
import { atomColor, atomRadius } from './appearance';
import { useShownAnnotations } from './annotations';
import { atomLooks, useZone, zoneAtoms } from './bio';

// Text drawn into a canvas texture: it shows up in pictures and videos (which record the canvas) and needs no font download.
const cache = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();
const SANS = `system-ui, -apple-system, 'Segoe UI', sans-serif`;
/** GaussView labels its atoms in a bold fixed-width face. */
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace`;
function textTexture(text: string, color: string, bg: string | null, stroke: string | null = 'rgba(0,0,0,0.75)', mono = false) {
  const key = `${text}|${color}|${bg}|${stroke}|${mono}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const px = 64;
  const font = mono ? `700 ${px}px ${MONO}` : `600 ${px}px ${SANS}`;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + px * (mono ? 0.35 : 0.6);
  c.width = w;
  c.height = Math.ceil(px * 1.35);
  ctx.font = font;
  if (bg) {
    ctx.fillStyle = bg;
    const r = c.height / 2.2;
    ctx.beginPath();
    ctx.roundRect(0, 0, c.width, c.height, r);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = px / 7;
  ctx.lineJoin = 'round';
  if (!bg && stroke) {
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, c.width / 2, c.height / 2 + px * 0.04);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, c.width / 2, c.height / 2 + px * 0.04);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const out = { tex, aspect: c.width / c.height };
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}

/**
 * A text sprite. `offset` (in Å, at the label's distance) moves it up and to the right on screen,
 * so it sits beside its atom whichever way the molecule is turned.
 */
function Label({
  text,
  position,
  height = 0.32,
  color = '#ffffff',
  bg = null,
  offset = 0,
  stroke,
  mono = false,
  depthTest = false,
}: {
  text: string;
  position: Vec3;
  height?: number;
  color?: string;
  bg?: string | null;
  offset?: number;
  stroke?: string | null;
  mono?: boolean;
  depthTest?: boolean;
}) {
  const { tex, aspect } = textTexture(text, color, bg, stroke, mono);
  const w = height * aspect;
  const center = useMemo(() => new THREE.Vector2(offset ? -offset / w : 0.5, offset ? -offset / height : 0.5), [offset, w, height]);
  return (
    <sprite position={position} center={center} scale={[w, height, 1]} renderOrder={10}>
      <spriteMaterial map={tex} depthTest={depthTest} depthWrite={false} transparent />
    </sprite>
  );
}

/** Black text on light atoms, white on dark ones, as on GaussView's labels. */
function inkFor(color: string): { ink: string; halo: string } {
  const c = new THREE.Color(color);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum > 0.32 ? { ink: '#000000', halo: 'rgba(255,255,255,0.18)' } : { ink: '#ffffff', halo: 'rgba(0,0,0,0.45)' };
}

/**
 * GaussView-style atom labels: the symbol (C), the number (11) or both (C11), written on the atom itself.
 * Each label sits on the front of its sphere, so atoms in front still cover the labels behind them.
 */
export function AtomLabels() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const { labels, hidden, atomScale, bondScale, colors } = useDisplay();
  const notes = useShownAnnotations();
  const items = useMemo(() => {
    if (labels === 'none' && !notes) return [];
    // tubes and wireframes have tiny atoms: write white with a dark outline instead of on the sphere
    const small = style === 'tube' || style === 'wireframe';
    return mol.atoms.flatMap((a, i) => {
      if (a.hidden || hidden.includes(a.element)) return [];
      const name = labels === 'none' ? '' : labels === 'element' ? a.element : labels === 'number' ? `${i + 1}` : `${a.element}${i + 1}`;
      const note = notes?.text[i] ?? null;
      if (!name && note === null) return [];
      const text = note === null ? name : name ? `${name} ${note}` : note;
      const r = atomRadius(a.element, style);
      const { ink, halo } = small ? { ink: '#ffffff', halo: 'rgba(0,0,0,0.8)' } : inkFor(notes?.colors?.[i] ?? atomColor(a.element));
      // values are longer than a symbol: keep them readable on small atoms
      const height = small ? 0.24 : Math.min(0.62, Math.max(note === null ? 0.17 : 0.22, r * 0.92));
      return [{ key: i, text, p: a.position, lift: Math.max(r, 0.12) * 1.02, height, ink, halo }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mol, style, labels, hidden, atomScale, bondScale, colors, notes]);
  const group = useRef<THREE.Group>(null);
  const v = useMemo(() => ({ toCam: new THREE.Vector3(), eye: new THREE.Vector3(), ahead: new THREE.Vector3(), inv: new THREE.Matrix4() }), []);
  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    // the camera in the labels' own frame (the molecule may be turned, as in the orbital show)
    v.inv.copy(g.matrixWorld).invert();
    v.eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(v.inv);
    camera.getWorldDirection(v.ahead).transformDirection(v.inv);
    g.children.forEach((spr, k) => {
      const it = items[k];
      if (!it) return;
      v.toCam.set(v.eye.x - it.p[0], v.eye.y - it.p[1], v.eye.z - it.p[2]).normalize();
      // A label is a flat card facing the screen. Placed just in front of its sphere along the line to the camera,
      // the card tilts into the sphere for atoms off to the side (close up, in perspective), and the sphere cut off
      // part of the text, leaving a stray dot. Going further along that line until the whole card is in front of the
      // sphere's nearest depth keeps every letter, and the label stays centred on its atom.
      const facing = Math.max(0.35, -v.toCam.dot(v.ahead));
      const lift = it.lift / facing;
      spr.position.set(it.p[0] + v.toCam.x * lift, it.p[1] + v.toCam.y * lift, it.p[2] + v.toCam.z * lift);
    });
  });
  if (!items.length) return null;
  return (
    <group ref={group}>
      {items.map((it) => (
        <Label key={it.key} text={it.text} position={it.p} height={it.height} color={it.ink} stroke={it.halo} mono depthTest />
      ))}
    </group>
  );
}

/**
 * Residue labels (His57, Ser195, GBS 704) on the residues drawn as atoms: the site, the ligands, the parts shown as
 * balls and sticks. When the whole chain is a cartoon, every tenth residue is labelled along it instead.
 */
export function ResidueLabels() {
  const on = useDisplay((s) => s.residueLabels);
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const tab = useEditor((s) => s.activeTab);
  const zone = useZone();
  const items = useMemo(() => {
    if (!on) return [];
    const groups = residueGroups(mol).filter((g) => g.kind !== 'water');
    if (!groups.length) return [];
    const looks = atomLooks(mol, style, zoneAtoms(mol, zone, tab));
    const drawn = groups.filter((g) => g.atoms.some((i) => looks[i] && !mol.atoms[i].hidden));
    const polymerDrawn = drawn.some((g) => g.kind === 'protein' || g.kind === 'nucleic');
    const out: { key: string; text: string; p: Vec3 }[] = [];
    const place = (atoms: number[]): Vec3 => {
      const p: Vec3 = [0, 0, 0];
      for (const i of atoms) for (let k = 0; k < 3; k++) p[k] += mol.atoms[i].position[k] / atoms.length;
      return p;
    };
    for (const g of drawn) {
      const side = g.atoms.filter((i) => looks[i] && !mol.atoms[i].hidden && !['N', 'C', 'O', 'CA'].includes(mol.atoms[i].name ?? '') && mol.atoms[i].element !== 'H');
      const at = side.length ? side : g.atoms.filter((i) => looks[i]);
      out.push({ key: g.key, text: residueLabel(g.res), p: place(at) });
    }
    if (!polymerDrawn)
      groups.forEach((g) => {
        if ((g.kind !== 'protein' && g.kind !== 'nucleic') || g.res.seq % 10 !== 0) return;
        const ca = g.atoms.find((i) => mol.atoms[i].name === 'CA' || mol.atoms[i].name === 'P');
        if (ca !== undefined && !mol.atoms[ca].hidden) out.push({ key: g.key, text: residueLabel(g.res), p: mol.atoms[ca].position });
      });
    return out.slice(0, 400);
  }, [on, mol, style, zone, tab]);
  if (!items.length) return null;
  return (
    <group>
      {items.map((it) => (
        <Label key={it.key} text={it.text} position={it.p} height={0.42} color="#ffffff" bg="rgba(24,24,34,0.72)" offset={0.25} />
      ))}
    </group>
  );
}

const AXIS_COLOR = { x: '#ff3352', y: '#8bdc00', z: '#2890ff' } as const;

/** X, Y and Z axes through the origin, long enough to reach past the molecule (GaussView's Cartesian Axes). */
export function CartesianAxes() {
  const mol = useEditor((s) => s.mol);
  const L = useMemo(() => Math.max(3, ...mol.atoms.flatMap((a) => a.position.map(Math.abs))) + 1.5, [mol]);
  const axes: [keyof typeof AXIS_COLOR, Vec3][] = [
    ['x', [1, 0, 0]],
    ['y', [0, 1, 0]],
    ['z', [0, 0, 1]],
  ];
  return (
    <group>
      {axes.map(([name, v]) => (
        <group key={name}>
          <Line points={[[0, 0, 0], [v[0] * L, v[1] * L, v[2] * L]]} color={AXIS_COLOR[name]} lineWidth={2} />
          <Line points={[[0, 0, 0], [-v[0] * L, -v[1] * L, -v[2] * L]]} color={AXIS_COLOR[name]} lineWidth={1} transparent opacity={0.35} dashed dashSize={0.25} gapSize={0.15} />
          <Label text={name.toUpperCase()} position={[v[0] * (L + 0.35), v[1] * (L + 0.35), v[2] * (L + 0.35)]} height={0.42} color={AXIS_COLOR[name]} stroke="rgba(0,0,0,0.7)" />
        </group>
      ))}
    </group>
  );
}

/**
 * The box of a structure that came out of a crystal file: twelve edges, with **a**, **b** and **c** labelled.
 *
 * A unit cell without its box is a pile of molecules with nothing to say how they sit in the crystal. With the
 * box, and with several cells next to each other, the packing is the thing you are looking at: the stacks, the
 * hydrogen-bonded chains, the layers.
 */
export function CellBox() {
  const cell = useEditor((s) => s.mol.cell);
  const recording = useEditor((s) => s.recording);
  const box = useMemo(() => (cell ? { edges: cellEdges(cell), axes: cellVectors(cell) } : null), [cell]);
  if (!box) return null;
  const names = ['a', 'b', 'c'];
  return (
    <group>
      {box.edges.map(([p, q], i) => (
        <Line key={i} points={[p, q]} color="#8b9bb4" lineWidth={1} transparent opacity={0.5} />
      ))}
      {!recording &&
        box.axes.map((v, i) => (
          <Label key={names[i]} text={names[i]} position={[v[0] * 1.07, v[1] * 1.07, v[2] * 1.07]} height={0.45} color="#8b9bb4" stroke="rgba(0,0,0,0.7)" />
        ))}
    </group>
  );
}

/** Dashed lines and the value for 2 (distance), 3 (angle) or 4 (dihedral) selected atoms. */
export function MeasureOverlay() {
  const mol = useEditor((s) => s.mol);
  const sel = useEditor((s) => s.selection);
  const recording = useEditor((s) => s.recording);
  const measure = useDisplay((s) => s.measure);
  const data = useMemo(() => {
    if (!measure || sel.length < 2 || sel.length > 4) return null;
    if (sel.some((i) => mol.atoms[i]?.hidden)) return null;
    const p = sel.map((i) => mol.atoms[i]?.position);
    if (p.some((x) => !x)) return null;
    const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    let text = '';
    let at: Vec3;
    if (p.length === 2) {
      text = `${distance(p[0], p[1]).toFixed(3)} Å`;
      at = mid(p[0], p[1]);
    } else if (p.length === 3) {
      text = `${angleDeg(p[0], p[1], p[2]).toFixed(1)}°`;
      at = mid(mid(p[0], p[2]), p[1]);
    } else {
      text = `${dihedralDeg(p[0], p[1], p[2], p[3]).toFixed(1)}°`;
      at = mid(p[1], p[2]);
    }
    const pts = p.flatMap((x, k) => (k ? [p[k - 1], x] : [])).flat() as number[];
    return { text, at, pts: new Float32Array(pts) };
  }, [mol, sel, measure]);
  // Built by hand so the dash distances are computed after the points are set.
  const line = useMemo(() => {
    if (!data) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.pts, 3));
    const m = new THREE.LineDashedMaterial({ color: '#ffb454', dashSize: 0.12, gapSize: 0.08, depthTest: false, transparent: true });
    const l = new THREE.LineSegments(g, m);
    l.computeLineDistances();
    l.renderOrder = 9;
    return l;
  }, [data]);
  useEffect(
    () => () => {
      line?.geometry.dispose();
      (line?.material as THREE.Material | undefined)?.dispose();
    },
    [line],
  );
  if (!data || !line || recording) return null;
  return (
    <group>
      <primitive object={line} />
      <Label text={data.text} position={data.at} height={0.34} color="#1a1203" bg="#ffb454" />
    </group>
  );
}

/**
 * Hydrogen bonds as dashed lines (View › Hydrogen bonds), from the geometry: a donor N, O or S with its hydrogen,
 * an acceptor with a lone pair, within 3.5 Å and at a D–H···A angle of at least 120°.
 *
 * Only the ones with an end that is drawn as an atom, which is what makes this usable on a protein: with the chains
 * as a cartoon you get the bonds that hold the ligand in its pocket, and with the chains as atoms the whole network.
 * It waits while something is animating, since every frame would mean finding them again.
 */
export function HBondOverlay() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const selection = useEditor((s) => s.selection);
  const recording = useEditor((s) => s.recording);
  const moving = useEditor((s) => !!s.playing || s.mode !== null || !!s.transform);
  const tab = useEditor((s) => s.activeTab);
  const zone = useZone();
  const found = useMemo(() => {
    if (moving) return null;
    const looks = atomLooks(mol, style, zoneAtoms(mol, zone, tab));
    const drawn = mol.atoms.map((_, i) => !!looks[i]);
    if (!drawn.some(Boolean)) return null;
    const shown = mol.atoms.flatMap((_, i) => (drawn[i] ? [i] : []));
    const bonds = hydrogenBonds(mol, { among: shown, limit: 400 });
    if (!bonds.length) return null;
    const pts: number[] = [];
    for (const b of bonds) pts.push(...mol.atoms[b.donor].position, ...mol.atoms[b.acceptor].position);
    return { bonds, pts: new Float32Array(pts) };
  }, [mol, style, zone, tab, moving]);
  // Built by hand so the dash distances are computed after the points are set.
  const line = useMemo(() => {
    if (!found) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(found.pts, 3));
    const m = new THREE.LineDashedMaterial({ color: '#67e8f9', dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.9 });
    const l = new THREE.LineSegments(g, m);
    l.computeLineDistances();
    l.renderOrder = 8;
    return l;
  }, [found]);
  useEffect(
    () => () => {
      line?.geometry.dispose();
      (line?.material as THREE.Material | undefined)?.dispose();
    },
    [line],
  );
  if (!found || !line || recording) return null;
  // the distance is written on the short lists, where it does not turn into a wall of numbers, and on a selected one
  const sel = new Set(selection);
  const labelled = found.bonds.length <= 6 ? found.bonds : found.bonds.filter((b) => sel.has(b.donor) || sel.has(b.acceptor)).slice(0, 6);
  return (
    <group>
      <primitive object={line} />
      {labelled.map((b) => {
        const p = mol.atoms[b.donor].position;
        const q = mol.atoms[b.acceptor].position;
        return <Label key={`${b.donor}-${b.acceptor}`} text={`${b.distance.toFixed(2)} Å`} position={[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]} height={0.28} color="#06323a" bg="#67e8f9" />;
      })}
    </group>
  );
}

/**
 * R / S on stereocentres and E / Z on double bonds (View > Stereo labels), worked out from the 3D structure a
 * moment after the molecule stops changing, so they follow edits (a mirror image flips them).
 */
export function StereoOverlay() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const moving = useEditor((s) => !!s.playing || s.mode !== null || !!s.transform);
  const [found, setFound] = useState<{ mol: typeof mol; centers: { atom: number; label: string }[]; bonds: { bond: number; label: string }[] } | null>(null);
  useEffect(() => {
    if (moving) return;
    let live = true;
    const t = setTimeout(() => {
      stereoOf(mol).then(
        (r) => {
          if (!live) return;
          setFound({ mol, ...r });
          // what is labelled, for tests and assistive tools ("1S 3=4E")
          document.documentElement.dataset.stereo = [...r.centers.map((c) => `${c.atom + 1}${c.label}`), ...r.bonds.map((b) => `${mol.bonds[b.bond].a + 1}=${mol.bonds[b.bond].b + 1}${b.label}`)].join(' ');
        },
        () => live && setFound(null),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [mol, moving]);
  if (!found || moving || found.mol.atoms.length !== mol.atoms.length) return null;
  return (
    <group>
      {found.centers.map(({ atom, label }) => {
        const a = mol.atoms[atom];
        if (!a || a.hidden) return null;
        return <Label key={`c${atom}`} text={label} position={a.position} height={0.5} color="#ffffff" bg="#7c3aed" offset={Math.max(0.25, atomRadius(a.element, style) * 0.85)} />;
      })}
      {found.bonds.map(({ bond, label }) => {
        const b = mol.bonds[bond];
        const p = b && mol.atoms[b.a]?.position;
        const q = b && mol.atoms[b.b]?.position;
        if (!p || !q) return null;
        return <Label key={`b${bond}`} text={label} position={[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]} height={0.5} color="#ffffff" bg="#0f766e" offset={0.22} />;
      })}
    </group>
  );
}
