/** Half the angle the camera sees, in radians, along the narrower of its two directions (a tall view is narrow). */
export function fitHalfAngle(fovDeg: number, aspect: number): number {
  const half = (fovDeg * Math.PI) / 360;
  return aspect < 1 ? Math.atan(Math.tan(half) * aspect) : half;
}
