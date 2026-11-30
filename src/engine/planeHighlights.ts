import { add, cross, dot, norm, orthogonalBasis, scale, sub, vec } from './geometryEngine.ts'
import type { VertexDictionary } from './geometryEngine.ts'

const normalizeName = (value: string) => value.replace(/[₀-₉]/g, digit => String(digit.charCodeAt(0) - '₀'.charCodeAt(0)))
  .replace(/′/g, "'").replace(/\s/g, '').replace(/_(?=\d)/g, '')
const compactReference = (value: string) => normalizeName(value).replace(/^(?:平面|底面|顶面|侧面|三角形|四边形|截面|面)/, '')
  .replace(/[^\p{L}\p{N}_']/gu, '').replace(/^'(.+)'$/, '$1')

export function planePointNames(reference: unknown, points: VertexDictionary): string[] {
  if (Array.isArray(reference)) {
    const names = reference.map(name => typeof name === 'string' ? normalizeName(name) : '')
    if (names.every(name => Object.hasOwn(points, name))) return names
  } else if (typeof reference === 'string') {
    let remaining = compactReference(reference)
    const keys = Object.keys(points).sort((a, b) => b.length - a.length)
    const names: string[] = []
    while (remaining) {
      const name = keys.find(key => key && remaining.startsWith(key))
      if (!name) break
      names.push(name)
      remaining = remaining.slice(name.length)
    }
    if (!remaining && names.length) return names
  }
  throw new Error('Invalid plane highlight: reference contains unknown point names')
}

const pointSet = (names: readonly string[]) => JSON.stringify([...names].sort())

export function canonicalFace(faces: readonly (readonly string[])[], reference: string | readonly string[], points: VertexDictionary) {
  // A boundary such as ABCD can still be unambiguous when an auxiliary point is named AB.
  if (typeof reference === 'string') {
    const compact = compactReference(reference)
    const cyclic = faces.filter(face => [face, [...face].reverse()].some(order =>
      order.some((_, i) => [...order.slice(i), ...order.slice(0, i)].join('') === compact),
    ))
    if (cyclic.length === 1) return cyclic[0].join('')
  }
  const signature = pointSet([...new Set(planePointNames(reference, points))])
  return faces.find(face => pointSet(face) === signature)?.join('')
}

export function normalizePlane(reference: unknown, points: VertexDictionary) {
  const names = [...new Set(planePointNames(reference, points))]
  if (names.length < 3 || names.length > 8) throw new Error('Invalid plane highlight: expected 3–8 distinct points')
  const vertices = names.map(name => points[name])
  const spans = (['x', 'y', 'z'] as const).map(axis => {
    const coordinates = vertices.map(point => point[axis])
    return Math.max(...coordinates) - Math.min(...coordinates)
  })
  const size = Math.max(1, Math.hypot(...spans))
  let normal = vec(), origin = vertices[0], maxArea = 0
  for (let i = 0; i < vertices.length - 2; i++) {
    for (let j = i + 1; j < vertices.length - 1; j++) {
      for (let k = j + 1; k < vertices.length; k++) {
        const candidate = cross(sub(vertices[j], vertices[i]), sub(vertices[k], vertices[i]))
        const area = norm(candidate)
        if (area > maxArea) { maxArea = area; normal = candidate; origin = vertices[i] }
      }
    }
  }
  if (!(maxArea > 1e-5 * size ** 2)) throw new Error('Invalid plane highlight: points are collinear or coincident')
  const unitNormal = scale(normal, 1 / maxArea)
  if (vertices.length > 3 && vertices.some(point => Math.abs(dot(sub(point, origin), unitNormal)) > 1e-3 * size)) {
    throw new Error('Invalid plane highlight: points are not coplanar')
  }
  const centroid = scale(vertices.reduce(add, vec()), 1 / vertices.length)
  const { u, v } = orthogonalBasis(unitNormal)
  const projected = names.map(name => {
    const relative = sub(points[name], centroid)
    return { name, x: dot(relative, u), y: dot(relative, v) }
  }).sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x) || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
  const first = projected.findIndex(point => point.name === names[0])
  const boundary = [...projected.slice(first), ...projected.slice(0, first)]
  return { names: boundary.map(point => point.name), boundary, centroid }
}

function isFlatPointList(items: readonly unknown[], points: VertexDictionary): items is string[] {
  return items.length >= 3 && items.length <= 8
    && items.every(item => typeof item === 'string' && Object.hasOwn(points, normalizeName(item)))
}

export function normalizePlaneHighlights(faceRefs: unknown, planeRefs: unknown, faces: readonly (readonly string[])[], points: VertexDictionary) {
  if (faceRefs != null && (!Array.isArray(faceRefs) || faceRefs.length > 8)) throw new Error('Invalid face highlight: expected up to 8 faces')
  if (planeRefs != null && !Array.isArray(planeRefs)) throw new Error('Invalid custom plane highlights: expected an array')
  const normalizedFaces = Array.isArray(faceRefs) && isFlatPointList(faceRefs, points) ? [faceRefs] : (faceRefs as unknown[] | null | undefined)
  const normalizedPlanes = Array.isArray(planeRefs) && isFlatPointList(planeRefs, points) ? [planeRefs] : (planeRefs as unknown[] | null | undefined)
  const exterior = new Set<string>(), custom = new Map<string, string[]>()
  const addPlane = (reference: unknown) => {
    const { names } = normalizePlane(reference, points)
    const signature = pointSet(names)
    if (!custom.has(signature)) custom.set(signature, names)
    if (custom.size > 4) throw new Error('Invalid custom plane highlights: expected up to 4 distinct planes')
  }
  for (const reference of normalizedPlanes ?? []) addPlane(reference)
  for (const reference of normalizedFaces ?? []) {
    if (typeof reference !== 'string' && !Array.isArray(reference)) throw new Error('Invalid face highlight: expected a face name or vertex list')
    const face = canonicalFace(faces, reference, points)
    if (face) exterior.add(face)
    else addPlane(reference)
  }
  return {
    ...(faceRefs != null ? { highlightFaces: [...exterior] } : {}),
    ...(planeRefs != null || custom.size ? { highlightCustomPlanes: [...custom.values()] } : {}),
  }
}
