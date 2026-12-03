import { useMemo } from 'react';
import * as THREE from 'three';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { PES_UNIT_LABEL, axisName, axisUnit, relative, type PesPath, type Surface } from '@clausto/core';
import { useEditor } from '@clausto/viewport';
import { rampRgb } from './ramp';


/**
 * A text label that sits in the scene and always faces the camera: the text drawn on a small canvas and shown as a
 * sprite. (A DOM overlay would be simpler to style, but it outlives the canvas when the window switches views.)
 */
function Label({ text, position, size = 0.045 }: { text: string; position: [number, number, number]; size?: number }) {
  const sprite = useMemo(() => {
    const scale = 4;
    const font = `600 ${12 * scale}px system-ui, sans-serif`;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 10 * scale;
    c.width = w;
    c.height = 20 * scale;
    ctx.font = font;
    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.beginPath();
    ctx.roundRect(0, 0, c.width, c.height, 5 * scale);
    ctx.fill();
    ctx.fillStyle = '#191919';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 5 * scale, c.height / 2 + scale);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sp = new THREE.Sprite(m);
    sp.scale.set((size * c.width) / c.height, size, 1);
    sp.renderOrder = 10;
    return sp;
  }, [text, size]);
  return <primitive object={sprite} position={position} />;
}

const HEIGHT = 0.42;
const fmtTop = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toPrecision(2));
// from in front and well above, so the walls nearest the eye hide as little of the valleys as they can
const CAMERA: [number, number, number] = [0.55, 1.6, 1.0];

/** An axis on the floor: an arrow from the low end of the scanned coordinate to the high end, named beside it. */
function Axis({ from, to, text, out }: { from: [number, number, number]; to: [number, number, number]; text: string; out: [number, number, number] }) {
  const dir = new THREE.Vector3(...to).sub(new THREE.Vector3(...from)).normalize();
  const tip = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir), [dir.x, dir.y, dir.z]); // eslint-disable-line react-hooks/exhaustive-deps
  const mid: [number, number, number] = [(from[0] + to[0]) / 2 + out[0], out[1], (from[2] + to[2]) / 2 + out[2]];
  return (
    <group>
      <Line points={[from, to]} color="#9a9a9a" lineWidth={1.5} />
      <mesh position={to} quaternion={tip}>
        <coneGeometry args={[0.012, 0.035, 12]} />
        <meshBasicMaterial color="#9a9a9a" />
      </mesh>
      <Label text={text} position={mid} size={0.045} />
    </group>
  );
}

/**
 * The energy surface as a landscape: the two scanned coordinates across the floor, the energy as height and as the
 * same colours as the map, cut off at the top of the colour scale so the walls do not hide the valleys. Drag to
 * turn it, scroll to zoom, click it to show the geometry at that point.
 */
export default function Surface3D({ s, unit, top, path, frame, onPick }: { s: Surface; unit: 'kcal' | 'kj' | 'ev'; top: number; path: PesPath | null; frame: number; onPick: (f: number) => void }) {
  // the heights go on to twice the top of the colour scale, so the ground above it keeps its shape instead of
  // being cut flat; the colours stop where the map's do
  const ceiling = 2 * top;
  const atoms = useEditor((st) => st.log?.frames[0]?.atoms);
  const nx = s.xs.length;
  const ny = s.ys.length;
  // grid point → place on the floor (x across, z into the screen) and height
  const at = (ix: number, iy: number, e: number): [number, number, number] => [ix / (nx - 1) - 0.5, (Math.min(relative(s, e, unit), ceiling) / ceiling) * HEIGHT, 0.5 - iy / (ny - 1)];
  const geometry = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    const index: number[] = [];
    const id = (ix: number, iy: number) => iy * nx + ix;
    for (let iy = 0; iy < ny; iy++)
      for (let ix = 0; ix < nx; ix++) {
        const e = s.energy[iy][ix];
        const p = at(ix, iy, e ?? s.lowest);
        pos.push(...p);
        const [r, g, b] = rampRgb(e === null ? 1 : relative(s, e, unit) / top);
        col.push(r / 255, g / 255, b / 255);
      }
    for (let iy = 0; iy + 1 < ny; iy++)
      for (let ix = 0; ix + 1 < nx; ix++) {
        const c = [s.energy[iy][ix], s.energy[iy][ix + 1], s.energy[iy + 1][ix], s.energy[iy + 1][ix + 1]];
        if (c.some((v) => v === null)) continue;
        index.push(id(ix, iy), id(ix + 1, iy), id(ix, iy + 1), id(ix + 1, iy), id(ix + 1, iy + 1), id(ix, iy + 1));
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    // the four sides walled down to the floor, so a raised edge reads as the edge of a solid and not as a sheet
    // the floor shows under
    const wp: number[] = [];
    const wc: number[] = [];
    const side = (a: [number, number], b: [number, number]) => {
      const ea = s.energy[a[1]][a[0]];
      const eb = s.energy[b[1]][b[0]];
      if (ea === null || eb === null) return;
      const p = at(a[0], a[1], ea);
      const q = at(b[0], b[1], eb);
      const fa = rampRgb(relative(s, ea, unit) / top).map((v) => (v / 255) * 0.62);
      const fb = rampRgb(relative(s, eb, unit) / top).map((v) => (v / 255) * 0.62);
      const pf = [p[0], 0, p[2]];
      const qf = [q[0], 0, q[2]];
      wp.push(...p, ...q, ...qf, ...p, ...qf, ...pf);
      wc.push(...fa, ...fb, ...fb, ...fa, ...fb, ...fa);
    };
    for (let ix = 0; ix + 1 < nx; ix++) {
      side([ix, 0], [ix + 1, 0]);
      side([ix, ny - 1], [ix + 1, ny - 1]);
    }
    for (let iy = 0; iy + 1 < ny; iy++) {
      side([0, iy], [0, iy + 1]);
      side([nx - 1, iy], [nx - 1, iy + 1]);
    }
    const w = new THREE.BufferGeometry();
    w.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    w.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
    w.computeVertexNormals();
    return { surface: g, walls: w };
  }, [s, unit, top]); // eslint-disable-line react-hooks/exhaustive-deps

  const cam = CAMERA;
  // the axes go along the two floor edges nearest the camera, where nothing stands in front of them
  const zEdge = cam[2] >= 0 ? 0.54 : -0.54;
  const xEdge = cam[0] >= 0 ? 0.54 : -0.54;
  const lift = 0.006;
  const pathPts = path?.steps.map((p) => {
    const [x, y, z] = at(p.ix, p.iy, p.energy);
    return [x, y + lift, z] as [number, number, number];
  });
  const shown = (() => {
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) if (s.frame[iy][ix] === frame) return at(ix, iy, s.energy[iy][ix]!);
    return null;
  })();
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const ix = Math.round((e.point.x + 0.5) * (nx - 1));
    const iy = Math.round((0.5 - e.point.z) * (ny - 1));
    const f = s.frame[iy]?.[ix];
    if (f !== null && f !== undefined) onPick(f);
  };
  return (
    <div className="pes-3d" id="pes-3d" aria-label="The energy surface as a landscape: drag to turn it, scroll to zoom, click to show that geometry">
      <Canvas camera={{ position: cam, fov: 40, near: 0.01, far: 20 }} dpr={[1, 2]}>
        <hemisphereLight args={['#ffffff', '#445566', 0.6]} />
        <ambientLight intensity={0.45} />
        <directionalLight position={[1, 2, 1.5]} intensity={1.1} />
        <mesh geometry={geometry.surface} onClick={click}>
          <meshStandardMaterial vertexColors side={THREE.DoubleSide} roughness={0.85} metalness={0} />
        </mesh>
        <mesh geometry={geometry.walls}>
          <meshStandardMaterial vertexColors side={THREE.DoubleSide} roughness={0.95} metalness={0} />
        </mesh>
        <gridHelper args={[1, 10, '#888888', '#888888']} position={[0, -0.001, 0]} material-opacity={0.25} material-transparent />
        {pathPts && pathPts.length > 1 && <Line points={pathPts} color="#f47230" lineWidth={3} />}
        {s.stationary.map((p) => {
          const [x, y, z] = at(p.ix, p.iy, s.energy[p.iy][p.ix]!);
          return (
            <group key={p.label} position={[x, y + 0.02, z]}>
              <mesh>
                <sphereGeometry args={[0.014, 16, 12]} />
                <meshStandardMaterial color={p.kind === 'saddle' || p.kind === 'maximum' ? '#f47230' : '#ffffff'} />
              </mesh>
              <Label text={p.label} position={[0, 0.05, 0]} />
            </group>
          );
        })}
        {shown && (
          <mesh position={[shown[0], shown[1] + 0.02, shown[2]]}>
            <torusGeometry args={[0.022, 0.005, 8, 24]} />
            <meshBasicMaterial color="#191919" />
          </mesh>
        )}
        <Axis from={[-0.5, 0, zEdge]} to={[0.5, 0, zEdge]} text={`${axisName(s.axes[0], atoms)}  ${s.xs[0].toFixed(2)} → ${s.xs[nx - 1].toFixed(2)} ${axisUnit(s.axes[0])}`} out={[0, 0, Math.sign(zEdge) * 0.06]} />
        <Axis from={[xEdge, 0, 0.5]} to={[xEdge, 0, -0.5]} text={`${axisName(s.axes[1], atoms)}  ${s.ys[0].toFixed(2)} → ${s.ys[ny - 1].toFixed(2)} ${axisUnit(s.axes[1])}`} out={[Math.sign(xEdge) * 0.06, 0, 0]} />
        <OrbitControls makeDefault target={[0, 0.05, 0]} enableDamping={false} />
      </Canvas>
      <p className="pes-readout small text-muted-foreground">Drag to turn, scroll or pinch to zoom, click the surface to show that geometry. Heights stop at {fmtTop(ceiling)} {PES_UNIT_LABEL[unit]}.</p>
    </div>
  );
}
