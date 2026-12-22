import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { type Vec3, grownPoints, isDummySymbol, surfaceAnchors } from '@clausto/core';
import { isosurface, sampleGrid } from './isosurface';
import { type VolumeEntry, useShownVolume } from './volume';
import { rainbow, rampRange } from './ramp';
import type { SurfaceMesh } from './glb';
import { useStage } from './stage';
import { useEditor } from './store';

/** Positive lobe blue, negative red (density: one translucent surface). */
const COLORS = { plus: '#3b7ddd', minus: '#e0453a', density: '#7fb2ff' };

const geo = (g: THREE.BufferGeometry) => g.getAttribute('position') as THREE.BufferAttribute;

function geometryFor(mesh: { positions: Float32Array; indices: Uint32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeVertexNormals();
  return g;
}

function colorsFor(values: Float32Array, range: number): THREE.BufferAttribute {
  const c = new THREE.Color();
  const out = new Float32Array(values.length * 3);
  values.forEach((v, i) => {
    rainbow(v, range, c);
    out[3 * i] = c.r;
    out[3 * i + 1] = c.g;
    out[3 * i + 2] = c.b;
  });
  return new THREE.BufferAttribute(out, 3);
}

/** A tab's surface as meshes for a 3D file (.glb, .obj, .stl): the lobes, or the density with its potential colours. */
export function surfaceMeshes(v: VolumeEntry | undefined): SurfaceMesh[] {
  if (!v || !v.visible) return [];
  const values = v.cube.fields[v.field] ?? v.cube.fields[0];
  const out: SurfaceMesh[] = [];
  const plus = isosurface(values, v.cube.n, v.iso, v.cube.origin, v.cube.axes, 1);
  let colors: Float32Array | undefined;
  const g = v.mapGrid;
  const m = v.mapped;
  const mapped = !v.signed && g ? sampleGrid(g.values, v.cube.n, v.cube.origin, v.cube.axes, plus.positions) : !v.signed && m && m.iso === v.iso && m.values.length === plus.positions.length / 3 ? m.values : null;
  if (mapped) {
    const attr = colorsFor(mapped, g ? rampRange(g) : m?.range ?? 0.05);
    colors = attr.array as Float32Array;
  }
  out.push({ name: v.signed ? 'surface_plus' : mapped ? 'density_potential' : 'density', ...plus, color: v.signed ? COLORS.plus : COLORS.density, colors, opacity: v.opacity });
  if (v.signed) out.push({ name: 'surface_minus', ...isosurface(values, v.cube.n, v.iso, v.cube.origin, v.cube.axes, -1), color: COLORS.minus, opacity: v.opacity });
  return out;
}

/** The shown tab's orbital or density surface (from a .cube file). */
export function VolumeView() {
  const shown = useShownVolume();
  const v = shown?.volume;
  const geoms = useMemo(() => {
    if (!v) return null;
    const values = v.cube.fields[v.field] ?? v.cube.fields[0];
    const make = (sign: 1 | -1) => geometryFor(isosurface(values, v.cube.n, v.iso, v.cube.origin, v.cube.axes, sign));
    const plus = make(1);
    // a value per vertex (the potential on the density) colours the surface, when it was computed for this isovalue
    const m = v.mapped;
    const g = v.mapGrid;
    let colored = false;
    if (!v.signed && g) {
      // a potential cube on the same grid: read it at each vertex
      plus.setAttribute('color', colorsFor(sampleGrid(g.values, v.cube.n, v.cube.origin, v.cube.axes, plus.getAttribute('position').array as Float32Array), rampRange(g)));
      colored = true;
    } else if (!v.signed && m && m.iso === v.iso && m.values.length === plus.getAttribute('position').count) {
      plus.setAttribute('color', colorsFor(m.values, m.range));
      colored = true;
    }
    return { plus, minus: v.signed ? make(-1) : null, colored };
  }, [v?.cube, v?.field, v?.iso, v?.signed, v?.mapped, v?.mapGrid]); // eslint-disable-line react-hooks/exhaustive-deps
  // an orbital show grows the surface out of the atoms: each point moves in from a blend of its nearest atoms
  const group = useRef<THREE.Group>(null);
  const grown = useRef<{ g: number; atoms?: Vec3[]; parts?: { geo: THREE.BufferGeometry; full: Float32Array; anchors: ReturnType<typeof surfaceAnchors> }[] }>({ g: 1 });
  useEffect(() => {
    grown.current = { g: 1 };
  }, [geoms]);
  useFrame(() => {
    if (!geoms) return;
    const g = useStage.getState().grow;
    const st = grown.current;
    if (g === st.g) return;
    if (!st.parts) {
      const atoms = useEditor
        .getState()
        .mol.atoms.filter((a) => !a.hidden && !isDummySymbol(a.element))
        .map((a) => a.position);
      if (!atoms.length) return;
      st.atoms = atoms;
      st.parts = [geoms.plus, geoms.minus].filter((x): x is THREE.BufferGeometry => !!x).map((geo) => {
        const full = (geo.getAttribute('position').array as Float32Array).slice();
        return { geo, full, anchors: surfaceAnchors(full, atoms) };
      });
    }
    for (const p of st.parts) {
      const attr = geo(p.geo);
      grownPoints(p.full, st.atoms!, p.anchors, g, attr.array as Float32Array);
      attr.needsUpdate = true;
    }
    if (group.current) group.current.visible = g > 0.003;
    st.g = g;
    // how far the surface has grown (tests read it)
    document.documentElement.dataset.surfaceGrow = g.toFixed(2);
  });
  useEffect(() => {
    // how many triangles are drawn (tests read it)
    document.documentElement.dataset.surfaceTriangles = String(geoms ? ((geoms.plus.index?.count ?? 0) + (geoms.minus?.index?.count ?? 0)) / 3 : 0);
    document.documentElement.dataset.surfaceColored = String(!!geoms?.colored);
    return () => {
      geoms?.plus.dispose();
      geoms?.minus?.dispose();
    };
  }, [geoms]);
  if (!v || !geoms || !v.visible) return null;
  const transparent = v.opacity < 0.99;
  const material = (color: string, side: THREE.Side, vertexColors = false) => (
    <meshStandardMaterial
      key={`${vertexColors ? 'mapped' : 'plain'}:${side}`}
      color={color}
      vertexColors={vertexColors}
      roughness={0.35}
      metalness={0.05}
      side={side}
      transparent={transparent}
      opacity={v.opacity}
      // a transparent surface still writes depth: without it the lobe behind paints over the one in front,
      // and the red half of an orbital covers the blue half (the two lobes are one surface, drawn in any order)
      depthWrite
    />
  );
  // back faces first, then front faces: each lobe is a closed surface, so this draws it from the inside out
  // and what is nearer always ends up on top, whatever order the triangles are in
  const passes: THREE.Side[] = transparent ? [THREE.BackSide, THREE.FrontSide] : [THREE.DoubleSide];
  return (
    <group ref={group}>
      {passes.map((side, pass) => (
        <group key={pass}>
          <mesh geometry={geoms.plus} renderOrder={transparent ? 2 + pass : 0}>
            {geoms.colored ? material('#ffffff', side, true) : material(v.signed ? COLORS.plus : COLORS.density, side)}
          </mesh>
          {geoms.minus && (
            <mesh geometry={geoms.minus} renderOrder={transparent ? 2 + pass : 0}>
              {material(COLORS.minus, side)}
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}
