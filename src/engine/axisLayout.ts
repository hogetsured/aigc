import type { Vec3 } from './geometryEngine.ts'

export function axisLayout(vertices: readonly Vec3[], origin: Vec3) {
  const extent = (axis: keyof Vec3) => {
    const values = vertices.map(point => point[axis])
    return { min: Math.min(...values), max: Math.max(...values) }
  }
  const x = extent('x'), y = extent('y'), z = extent('z')
  const span = Math.max(x.max - x.min, y.max - y.min, z.max - z.min)
  const axisLen = (positiveExtent: number) => Math.max(positiveExtent, span * 0.65, 1.8) * 1.25 + 0.55
  return {
    lengths: [axisLen(x.max - origin.x), axisLen(y.max - origin.y), axisLen(z.max - origin.z)] as const,
    scale: Math.max(0.75, span / 3),
  }
}
