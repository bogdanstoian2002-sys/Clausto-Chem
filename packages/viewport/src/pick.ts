import type * as THREE from 'three';
/** Objects the input controller raycasts against. Filled in by the render components. */
export const pickTargets: {
  atoms: THREE.InstancedMesh | null;
  /** Bond cylinders (null when bonds are not drawn); `bondOf[instance]` is the bond index in mol.bonds. */
  bonds: THREE.InstancedMesh | null;
  bondOf: number[];
} = { atoms: null, bonds: null, bondOf: [] };
