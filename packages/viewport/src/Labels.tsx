import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { angleDeg, dihedralDeg, distance, type Vec3 } from '@clausto/core';
import { useEditor } from './store';
import { useDisplay } from './display';
import { atomRadius } from './appearance';

// Text drawn into a canvas texture: it shows up in pictures and videos (which record the canvas) and needs no font download.
const cache = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();
function textTexture(text: string, color: string, bg: string | null) {
  const key = `${text}|${color}|${bg}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const px = 64;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = `600 ${px}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + px * 0.6;
  c.width = w;
  c.height = Math.ceil(px * 1.35);
  ctx.font = `600 ${px}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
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
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  if (!bg) ctx.strokeText(text, c.width / 2, c.height / 2 + px * 0.04);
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
function Label({ text, position, height = 0.32, color = '#ffffff', bg = null, offset = 0 }: { text: string; position: Vec3; height?: number; color?: string; bg?: string | null; offset?: number }) {
  const { tex, aspect } = textTexture(text, color, bg);
  const w = height * aspect;
  const center = useMemo(() => new THREE.Vector2(offset ? -offset / w : 0.5, offset ? -offset / height : 0.5), [offset, w, height]);
  return (
    <sprite position={position} center={center} scale={[w, height, 1]} renderOrder={10}>
      <spriteMaterial map={tex} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

/** Element / number labels next to the atoms. */
export function AtomLabels() {
  const mol = useEditor((s) => s.mol);
  const style = useEditor((s) => s.style);
  const { labels, hidden, atomScale } = useDisplay();
  const items = useMemo(() => {
    if (labels === 'none') return [];
    return mol.atoms.flatMap((a, i) => {
      if (hidden.includes(a.element)) return [];
      const text = labels === 'element' ? a.element : labels === 'number' ? `${i + 1}` : `${a.element}${i + 1}`;
      // beside the atom on screen, just outside its sphere
      const r = atomRadius(a.element, style) * 0.62;
      return [{ key: i, text, p: a.position, r, light: a.element === 'H' }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mol, style, labels, hidden, atomScale]);
  if (!items.length) return null;
  return (
    <group>
      {items.map((it) => (
        <Label key={it.key} text={it.text} position={it.p} offset={it.r} height={it.light ? 0.22 : 0.27} bg="rgba(12,14,18,0.62)" />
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
