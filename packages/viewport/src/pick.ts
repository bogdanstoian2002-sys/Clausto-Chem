import type * as THREE from 'three';
/** Objects the input controller raycasts against. Filled in by the render components. */
export const pickTargets: { atoms: THREE.InstancedMesh | null } = { atoms: null };
