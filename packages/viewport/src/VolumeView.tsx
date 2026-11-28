import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { isosurface } from './isosurface';
import { useShownVolume } from './volume';

/** Positive lobe blue, negative red (density: one translucent surface). */
const COLORS = { plus: '#3b7ddd', minus: '#e0453a', density: '#7fb2ff' };

function geometryFor(mesh: { positions: Float32Array; indices: Uint32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeVertexNormals();
  return g;
}

/** The shown tab's orbital or density surface (from a .cube file). */
export function VolumeView() {
  const shown = useShownVolume();
  const v = shown?.volume;
  const geoms = useMemo(() => {
    if (!v) return null;
    const values = v.cube.fields[v.field] ?? v.cube.fields[0];
    const make = (sign: 1 | -1) => geometryFor(isosurface(values, v.cube.n, v.iso, v.cube.origin, v.cube.axes, sign));
    return { plus: make(1), minus: v.signed ? make(-1) : null };
  }, [v?.cube, v?.field, v?.iso, v?.signed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // how many triangles are drawn (tests read it)
    document.documentElement.dataset.surfaceTriangles = String(geoms ? ((geoms.plus.index?.count ?? 0) + (geoms.minus?.index?.count ?? 0)) / 3 : 0);
    return () => {
      geoms?.plus.dispose();
      geoms?.minus?.dispose();
    };
  }, [geoms]);
  if (!v || !geoms || !v.visible) return null;
  const transparent = v.opacity < 0.99;
  const material = (color: string) => (
    <meshStandardMaterial color={color} roughness={0.35} metalness={0.05} side={THREE.DoubleSide} transparent={transparent} opacity={v.opacity} depthWrite={!transparent} />
  );
  return (
    <group>
      <mesh geometry={geoms.plus} renderOrder={transparent ? 2 : 0}>
        {material(v.signed ? COLORS.plus : COLORS.density)}
      </mesh>
      {geoms.minus && (
        <mesh geometry={geoms.minus} renderOrder={transparent ? 2 : 0}>
          {material(COLORS.minus)}
        </mesh>
      )}
    </group>
  );
}
