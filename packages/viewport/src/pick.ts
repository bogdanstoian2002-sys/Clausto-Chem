import type * as THREE from 'three';
/** Objects the input controller raycasts against. Filled in by the render components. */
export const pickTargets: {
  atoms: THREE.InstancedMesh | null;
  /** Bond cylinders (null when bonds are not drawn); `bondOf[instance]` is the bond index in mol.bonds. */
  bonds: THREE.InstancedMesh | null;
  bondOf: number[];
  /** The protein cartoon; `residueOfVertex[vertex]` is the residue (index into residueGroups) it draws. */
  cartoon: THREE.Mesh | null;
  residueOfVertex: Int32Array | null;
} = { atoms: null, bonds: null, bondOf: [], cartoon: null, residueOfVertex: null };
