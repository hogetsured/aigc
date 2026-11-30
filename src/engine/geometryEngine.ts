/** Deterministic Euclidean geometry in textbook coordinates. No Three.js / DOM dependencies.
 * Calculations use IEEE-754 doubles, scale-relative tolerances, and never round intermediate results.
 */
export interface Vec3 { x: number; y: number; z: number }
export type VertexDictionary = Record<string, Vec3>
export type Edge = readonly [string, string]
export interface Polyhedron { vertices: VertexDictionary; edges: readonly Edge[]; faces: readonly (readonly string[])[] }
export type PointReference = Vec3 | string
export type PointDefinition = PointReference | { kind: 'lerp'; u: PointReference; v: PointReference; t: number }
export type PlaneDefinition =
  | { kind: 'points'; points: readonly [PointDefinition, PointDefinition, PointDefinition] }
  | { kind: 'normal'; normal: Vec3; point: PointDefinition }
export interface Plane { normal: Vec3; point: Vec3; constant: number }
export interface HighlightPlane { label: string; points: string[] }
export interface HighlightTargets {
  taskType: 'dihedral' | 'line_plane_angle' | 'line_line_angle' | 'point_plane_dist' | 'line_plane_dist' | 'volume' | 'perpendicular' | 'circumsphere' | 'section'
  plane1?: HighlightPlane; plane2?: HighlightPlane
  line?: [string, string]; line2?: [string, string]; point?: string
  hinge?: [string, string]; sidePoints?: [string, string]
  sphereVertices?: string[]
  volumeVertices?: string[]
  sectionPlane?: { kind: 'normal'; normal: Vec3; point: string }
}
export interface CustomPolyhedronInput {
  type: 'custom_polyhedron'
  vertices: Record<string, [number, number, number]>
  edges: [string, string][]; faces: string[][]; originVertex: string
  highlightTargets: HighlightTargets
  representative: boolean; assumptions: string[]
  verifiedFacts?: string[]
}
export interface CustomPlaneResult { label: string; names: string[]; points: Vec3[]; normal: Vec3; unitNormal: Vec3; centroid: Vec3 }
export interface CircumsphereResult { center: Vec3; radius: number; vertices: string[]; maxResidual: number }
export interface CustomPolyhedronResult {
  taskType: HighlightTargets['taskType']; plane1?: CustomPlaneResult; plane2?: CustomPlaneResult
  intersection?: { from: Vec3; to: Vec3; names: [string, string] }
  normalCosine?: number; planeAcuteDegrees?: number
  dihedralCosine?: number; dihedralDegrees?: number; isPlaneAngle?: boolean
  linePlaneSine?: number; linePlaneDegrees?: number
  lineLineCosine?: number; lineLineDegrees?: number
  pointPlaneDistance?: number
  linePlaneDistance?: number; linePlaneParallelResidual?: number
  volume?: number; volumeVertices?: string[]
  perpendicular?: boolean; perpendicularResidual?: number; perpendicularKind?: '线线' | '线面' | '面面'
  section?: SectionResult
  circumsphere?: CircumsphereResult
}
export type SectionShape = '空截面' | '点' | '线段' | '三角形' | '正三角形' | '梯形' | '等腰梯形' | '矩形' | '四边形' | '五边形' | '正六边形' | '六边形' | `${number}边形`
export interface SectionVertex { point: Vec3; sourceEdges: Edge[] }
export interface SectionResult {
  kind: 'empty' | 'point' | 'segment' | 'polygon'
  plane: Plane
  vertices: SectionVertex[]
  edgeLengths: number[]
  perimeter: number
  area: number
  shape: SectionShape
  centroid: Vec3
  basis: { u: Vec3; v: Vec3 }
  tolerance: number
}

export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
export const add = (a: Vec3, b: Vec3): Vec3 => vec(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub = (a: Vec3, b: Vec3): Vec3 => vec(a.x - b.x, a.y - b.y, a.z - b.z)
export const scale = (a: Vec3, s: number): Vec3 => vec(a.x * s, a.y * s, a.z * s)
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
export const cross = (a: Vec3, b: Vec3): Vec3 => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
export const norm = (a: Vec3) => Math.hypot(a.x, a.y, a.z)
export const distance = (a: Vec3, b: Vec3) => norm(sub(a, b))
export const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t))
export function unit(a: Vec3): Vec3 {
  const length = norm(a)
  if (!Number.isFinite(length) || length === 0) throw new Error('方向向量必须非零且有限')
  return scale(a, 1 / length)
}
function finite(p: Vec3): Vec3 {
  if (![p.x, p.y, p.z].every(Number.isFinite)) throw new Error('坐标必须是有限实数')
  return p
}
function inRange(value: number, min: number, max: number, label: string) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label} 必须位于 [${min}, ${max}]`)
}
export function resolvePoint(point: PointDefinition, vertices: VertexDictionary): Vec3 {
  if (typeof point === 'string') {
    if (!Object.hasOwn(vertices, point)) throw new Error(`未知点：${point}`)
    return finite(vertices[point])
  }
  if ('kind' in point) {
    inRange(point.t, 0, 1, '线段参数 t')
    return lerp(resolvePoint(point.u, vertices), resolvePoint(point.v, vertices), point.t)
  }
  return finite(point)
}
export function mathToScene(point: Vec3, center: Vec3 = vec()): [number, number, number] {
  return [point.y - center.y, point.z - center.z, point.x - center.x]
}
export function sceneToMath(point: readonly [number, number, number], center: Vec3 = vec()): Vec3 {
  return vec(point[2] + center.x, point[0] + center.y, point[1] + center.z)
}
export const relativeCoordinates = (point: Vec3, origin: Vec3) => sub(point, origin)
export interface SurfaceConnectionResult { valid: boolean; kind: 'face' | 'section' | 'none' | 'coincident'; faces: string[][]; explanation: string }
/** Two points always lie in infinitely many planes. This checks a SHARED bounded surface,
 * or the current bounded section, not the mathematically incorrect notion of two skew points. */
export function checkSurfaceConnection(polyhedron: Polyhedron, first: Vec3, second: Vec3, section?: SectionResult): SurfaceConnectionResult {
  finite(first); finite(second)
  const tolerance = geometryScale(Object.values(polyhedron.vertices)) * 1e-8
  if (distance(first, second) <= tolerance) return { valid: false, kind: 'coincident', faces: [], explanation: '两点重合，请选择另一个位置。' }
  const inside = (p: Vec3, polygon: Vec3[], normal: Vec3) => {
    if (polygon.length < 3 || Math.abs(dot(normal, sub(p, polygon[0]))) > tolerance) return false
    const signs = polygon.map((a, i) => { const edge = sub(polygon[(i + 1) % polygon.length], a); return dot(cross(edge, sub(p, a)), normal) / Math.max(norm(edge), tolerance) })
    return signs.every(s => s >= -tolerance) || signs.every(s => s <= tolerance)
  }
  const groups: { normal: Vec3; point: Vec3; faces: string[][]; polygons: Vec3[][] }[] = []
  for (const face of polyhedron.faces) {
    const polygon = face.map(name => resolvePoint(name, polyhedron.vertices))
    const plane = makePlane({ kind: 'points', points: [polygon[0], polygon[1], polygon[2]] }, {})
    let group = groups.find(g => norm(cross(g.normal, plane.normal)) < 1e-8 && Math.abs(dot(g.normal, sub(plane.point, g.point))) <= tolerance)
    if (!group) { group = { normal: plane.normal, point: plane.point, faces: [], polygons: [] }; groups.push(group) }
    group.faces.push([...face]); group.polygons.push(polygon)
  }
  const shared = groups.filter(g => g.polygons.some(p => inside(first, p, g.normal)) && g.polygons.some(p => inside(second, p, g.normal)))
  if (shared.length) return { valid: true, kind: 'face', faces: shared.flatMap(g => g.faces), explanation: '共面有效：两点位于同一表面内。' }
  if (section?.kind === 'polygon' && [first, second].every(p => inside(p, section.vertices.map(v => v.point), section.plane.normal))) return { valid: true, kind: 'section', faces: [], explanation: '共面有效：两点位于当前截面内。' }
  return { valid: false, kind: 'none', faces: [], explanation: '未找到共同表面或当前截面；这条线可以连接两点，但不能直接视作该表面的交线。' }
}
export function formatCoordinates(point: Vec3, decimals = 3): string {
  const format = (n: number) => Math.abs(n) < 0.5 * 10 ** -decimals ? '0' : Number(n.toFixed(decimals)).toString()
  return `(${format(point.x)}, ${format(point.y)}, ${format(point.z)})`
}
export function orthogonalBasis(normal: Vec3): { u: Vec3; v: Vec3 } {
  const n = unit(normal)
  const reference = Math.abs(n.x) <= Math.abs(n.y) && Math.abs(n.x) <= Math.abs(n.z) ? vec(1, 0, 0) : Math.abs(n.y) <= Math.abs(n.z) ? vec(0, 1, 0) : vec(0, 0, 1)
  const u = unit(cross(reference, n))
  return { u, v: cross(n, u) }
}
/** Plane normals and all angle/distance values are computed here, never supplied by an LLM. */
export function solveCustomPolyhedron(polyhedron: Polyhedron, targets: HighlightTargets): CustomPolyhedronResult {
  const points = polyhedron.vertices, result: CustomPolyhedronResult = { taskType: targets.taskType }
  if (targets.taskType === 'circumsphere') result.circumsphere = solveCircumsphere(polyhedron, targets.sphereVertices)
  const plane = (definition: HighlightPlane): CustomPlaneResult => {
    const vertices = definition.points.map(n => resolvePoint(n, points))
    if (vertices.length < 3) throw new Error('目标平面至少需要三个不共线点。')
    const origin = vertices[0]
    let normal: Vec3 | undefined
    for (let i = 1; i < vertices.length - 1; i++) {
      const candidate = cross(sub(vertices[i], origin), sub(vertices[i + 1], origin))
      if (norm(candidate) > norm(sub(vertices[i], origin)) * norm(sub(vertices[i + 1], origin)) * 1e-10) { normal = candidate; break }
    }
    if (!normal) throw new Error(`目标平面 ${definition.label} [${definition.points.join(',')}] 的点共线，法向量模长为零。`)
    const unitNormal = unit(normal), size = Math.max(...vertices.map(p => distance(p, origin)), 1e-6)
    const deviation = Math.max(...vertices.map(p => Math.abs(dot(unitNormal, sub(p, origin)))))
    if (deviation > size * 5e-4) throw new Error(`目标面 [${definition.points.join(',')}] 不共面，最大偏离 ${deviation.toPrecision(8)}`)
    return { label: definition.label, names: definition.points, points: vertices, normal, unitNormal, centroid: scale(vertices.reduce(add, vec()), 1 / vertices.length) }
  }
  if (targets.taskType === 'section') {
    if (targets.sectionPlane && targets.plane1) throw new Error('截面只能指定 plane1 或 sectionPlane 其中一种。')
    let definition: PlaneDefinition
    if (targets.sectionPlane) definition = targets.sectionPlane
    else if (targets.plane1) {
      const p = plane(targets.plane1)
      definition = { kind: 'normal', normal: p.normal, point: p.points[0] }
    } else throw new Error('截面需要 plane1 三点或 sectionPlane 法向量与过点。')
    result.section = solvePolyhedronSection(polyhedron, definition)
    // The cutting plane is input to the section solver, not a normal-vector exercise target.
    return result
  }
  if (targets.plane1) result.plane1 = plane(targets.plane1)
  if (targets.plane2) result.plane2 = plane(targets.plane2)
  const p1 = result.plane1, p2 = result.plane2
  if (p1 && p2) {
    result.normalCosine = Math.max(-1, Math.min(1, dot(p1.unitNormal, p2.unitNormal)))
    result.planeAcuteDegrees = Math.atan2(norm(cross(p1.unitNormal, p2.unitNormal)), Math.abs(result.normalCosine)) * 180 / Math.PI
    const shared = p1.names.filter(n => p2.names.includes(n))
    const hinge = targets.hinge ?? (shared.length >= 2 ? [shared[0], shared[1]] as [string, string] : undefined)
    if (hinge) {
      const from = resolvePoint(hinge[0], points), to = resolvePoint(hinge[1], points), axis = unit(sub(to, from))
      const tolerance = Math.max(...[...p1.points, ...p2.points].map(p => distance(p, from)), distance(from, to), 1e-6) * 5e-4
      for (const p of [p1, p2]) {
        const deviation = Math.max(...[from, to].map(v => Math.abs(dot(p.unitNormal, sub(v, p.points[0])))))
        if (deviation > tolerance) throw new Error(`指定二面角棱 ${hinge.join('-')} 未位于面 [${p.names.join(',')}] 内，最大偏离 ${deviation.toPrecision(8)}`)
      }
      result.intersection = { from, to, names: hinge }
      if (targets.taskType === 'dihedral' && (targets.hinge || targets.sidePoints)) {
        const side = (p: CustomPlaneResult, specified?: string) => {
          const candidates = specified ? [resolvePoint(specified, points)] : p.points
          const deviation = Math.abs(dot(p.unitNormal, sub(candidates[0], p.points[0])))
          if (specified && deviation > tolerance) throw new Error(`二面角侧点 ${specified} 不在面 [${p.names.join(',')}] 上，偏离 ${deviation.toPrecision(8)}`)
          for (const v of candidates) { const relative = sub(v, from), perpendicular = sub(relative, scale(axis, dot(relative, axis))); if (norm(perpendicular) > tolerance) return unit(perpendicular) }
          throw new Error(`二面角面 [${p.names.join(',')}] 的侧点 ${specified ?? p.names.join(',')} 均落在棱 ${hinge.join('-')} 上，垂直分量不超过 ${tolerance.toPrecision(8)}`)
        }
        const u = side(p1, targets.sidePoints?.[0]), v = side(p2, targets.sidePoints?.[1])
        result.dihedralCosine = Math.max(-1, Math.min(1, dot(u, v)))
        result.dihedralDegrees = Math.atan2(norm(cross(u, v)), result.dihedralCosine) * 180 / Math.PI
      }
    }
    // Shared vertices locate the intersection; only explicit half-planes orient the angle.
    if (targets.taskType === 'dihedral' && !targets.hinge && !targets.sidePoints) {
      result.dihedralCosine = Math.abs(result.normalCosine)
      result.dihedralDegrees = result.planeAcuteDegrees
      result.isPlaneAngle = true
    }
  }
  if (targets.taskType === 'dihedral' && (!p1 || !p2 || result.dihedralDegrees === undefined)) throw new Error('二面角需要两个非退化目标平面。')
  const direction = (line: [string, string]) => unit(sub(resolvePoint(line[1], points), resolvePoint(line[0], points)))
  if (targets.taskType === 'line_plane_angle') {
    if (!p1 || !targets.line) throw new Error('线面角需要目标直线与平面。')
    const d = direction(targets.line)
    result.linePlaneSine = Math.min(1, Math.abs(dot(d, p1.unitNormal)))
    result.linePlaneDegrees = Math.atan2(result.linePlaneSine, norm(cross(d, p1.unitNormal))) * 180 / Math.PI
  }
  if (targets.taskType === 'line_line_angle') {
    if (!targets.line || !targets.line2) throw new Error('线线角需要两条目标直线。')
    const u = direction(targets.line), v = direction(targets.line2)
    result.lineLineCosine = Math.min(1, Math.abs(dot(u, v)))
    result.lineLineDegrees = Math.atan2(norm(cross(u, v)), result.lineLineCosine) * 180 / Math.PI
  }
  if (targets.taskType === 'point_plane_dist') {
    if (!p1 || !targets.point) throw new Error('点面距需要目标点与平面。')
    result.pointPlaneDistance = Math.abs(dot(sub(resolvePoint(targets.point, points), p1.points[0]), p1.unitNormal))
  }
  if (targets.taskType === 'line_plane_dist') {
    if (!p1 || !targets.line) throw new Error('线面距需要目标直线与平面。')
    const d = direction(targets.line)
    const parallelResidual = Math.abs(dot(d, p1.unitNormal))
    if (parallelResidual > 1e-2) throw new Error(`直线 ${targets.line.join('')} 与目标平面不平行，无法定义线面距离（方向与法向点积 ${parallelResidual.toPrecision(6)}）。`)
    result.linePlaneParallelResidual = parallelResidual
    const d0 = Math.abs(dot(sub(resolvePoint(targets.line[0], points), p1.points[0]), p1.unitNormal))
    const d1 = Math.abs(dot(sub(resolvePoint(targets.line[1], points), p1.points[0]), p1.unitNormal))
    result.linePlaneDistance = (d0 + d1) / 2
  }
  if (targets.taskType === 'volume') {
    if (targets.volumeVertices?.length) {
      const names = targets.volumeVertices
      const pts = names.map(name => resolvePoint(name, points))
      result.volume = convexHullVolume(pts)
      result.volumeVertices = [...names]
    } else {
      const vol = polyhedronVolume(polyhedron)
      if (!(vol > 1e-10)) throw new Error('多面体体积为零或退化。')
      result.volume = vol
    }
  }
  if (targets.taskType === 'perpendicular') {
    if (targets.line && targets.line2) { result.perpendicularKind = '线线'; result.perpendicularResidual = Math.abs(dot(direction(targets.line), direction(targets.line2))) }
    else if (targets.line && p1) { result.perpendicularKind = '线面'; result.perpendicularResidual = norm(cross(direction(targets.line), p1.unitNormal)) }
    else if (p1 && p2) { result.perpendicularKind = '面面'; result.perpendicularResidual = Math.abs(dot(p1.unitNormal, p2.unitNormal)) }
    else throw new Error('请指定线线、线面或面面的垂直检验对象。')
    result.perpendicular = result.perpendicularResidual <= 1e-8
  }
  return result
}
function polyhedronVolume(polyhedron: Polyhedron): number {
  const used = [...new Set(polyhedron.faces.flat())]
  const pts = used.map(name => resolvePoint(name, polyhedron.vertices))
  const center = scale(pts.reduce((sum, p) => add(sum, p), vec()), 1 / pts.length)
  let total = 0
  for (const face of polyhedron.faces) {
    const p0 = resolvePoint(face[0], polyhedron.vertices)
    for (let i = 1; i < face.length - 1; i++) {
      const pi = resolvePoint(face[i], polyhedron.vertices), pj = resolvePoint(face[i + 1], polyhedron.vertices)
      total += dot(sub(p0, center), cross(sub(pi, center), sub(pj, center))) / 6
    }
  }
  return Math.abs(total)
}
function convexPolygonArea2D(coords: [number, number][]): number {
  if (coords.length < 3) return 0
  const sorted = [...coords].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross2 = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)]
  let area2 = 0
  for (let i = 0; i < hull.length; i++) {
    const [x1, y1] = hull[i], [x2, y2] = hull[(i + 1) % hull.length]
    area2 += x1 * y2 - x2 * y1
  }
  return Math.abs(area2) / 2
}
function convexHullVolume(pts: Vec3[]): number {
  if (pts.length < 4) return 0
  if (pts.length === 4) return Math.abs(dot(sub(pts[0], pts[3]), cross(sub(pts[1], pts[3]), sub(pts[2], pts[3])))) / 6
  const size = geometryScale(pts)
  const tol = size * 1e-5
  const center = scale(pts.reduce((sum, p) => add(sum, p), vec()), 1 / pts.length)
  const planes: { normal: Vec3; origin: Vec3 }[] = []
  let total = 0
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      for (let k = j + 1; k < pts.length; k++) {
        const rawNormal = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i]))
        if (norm(rawNormal) <= size * size * 1e-10) continue
        let normal = unit(rawNormal)
        let minS = Infinity, maxS = -Infinity
        for (const p of pts) {
          const s = dot(normal, sub(p, pts[i]))
          if (s < minS) minS = s
          if (s > maxS) maxS = s
        }
        if (minS < -tol && maxS > tol) continue
        if (minS >= -tol) normal = scale(normal, -1)
        if (planes.some(existing => dot(existing.normal, normal) > 1 - 1e-5 && Math.abs(dot(normal, sub(existing.origin, pts[i]))) <= tol)) continue
        planes.push({ normal, origin: pts[i] })
        const onFace = pts.filter(p => Math.abs(dot(normal, sub(p, pts[i]))) <= tol)
        const { u, v } = orthogonalBasis(normal)
        const coords: [number, number][] = onFace.map(p => { const d = sub(p, pts[i]); return [dot(d, u), dot(d, v)] })
        const area = convexPolygonArea2D(coords)
        const height = Math.max(0, dot(normal, sub(pts[i], center)))
        total += area * height / 3
      }
    }
  }
  return total
}
function geometryScale(points: Vec3[]) {
  if (!points.length) throw new Error('顶点集合不能为空')
  points.forEach(finite)
  const lo = vec(...(['x', 'y', 'z'] as const).map(key => Math.min(...points.map(p => p[key]))) as [number, number, number])
  const hi = vec(...(['x', 'y', 'z'] as const).map(key => Math.max(...points.map(p => p[key]))) as [number, number, number])
  const size = distance(lo, hi)
  if (!size) throw new Error('几何体不能退化为单点')
  return size
}
export function makePlane(definition: PlaneDefinition, vertices: VertexDictionary): Plane {
  let point: Vec3
  let normal: Vec3
  if (definition.kind === 'normal') {
    point = resolvePoint(definition.point, vertices)
    normal = unit(finite(definition.normal))
  } else {
    const [a, b, c] = definition.points.map(p => resolvePoint(p, vertices))
    const ab = sub(b, a), ac = sub(c, a)
    const n = cross(ab, ac)
    if (norm(n) <= norm(ab) * norm(ac) * 1e-12) throw new Error('确定平面的三点不能重合或共线')
    point = a
    normal = unit(n)
  }
  // Canonical normal direction makes vertex order deterministic for reversed plane inputs.
  const first = [normal.x, normal.y, normal.z].find(n => Math.abs(n) > 1e-12)!
  if (first < 0) normal = scale(normal, -1)
  return { point, normal, constant: dot(normal, point) }
}

function classifyPolygon(points: Vec3[], lengths: number[], tolerance: number): SectionShape {
  const n = points.length
  if (n <= 2) return (['空截面', '点', '线段'] as const)[n]
  if (n === 3) return lengths.every(length => Math.abs(length - lengths[0]) <= tolerance * 8) ? '正三角形' : '三角形'
  const directions = points.map((p, i) => unit(sub(points[(i + 1) % n], p)))
  const angleTolerance = 1e-8
  if (n === 4) {
    const parallelA = norm(cross(directions[0], directions[2])) < angleTolerance
    const parallelB = norm(cross(directions[1], directions[3])) < angleTolerance
    if (parallelA && parallelB && directions.every((d, i) => Math.abs(dot(d, directions[(i + 1) % n])) < angleTolerance)) return '矩形'
    if (parallelA !== parallelB) return Math.abs(lengths[parallelA ? 1 : 0] - lengths[parallelA ? 3 : 2]) <= tolerance * 8 ? '等腰梯形' : '梯形'
    return '四边形'
  }
  if (n === 5) return '五边形'
  if (n === 6) {
    const equilateral = lengths.every(length => Math.abs(length - lengths[0]) <= tolerance * 8)
    const equiangular = directions.every((d, i) => Math.abs(dot(d, directions[(i + 1) % n]) - 0.5) < angleTolerance)
    return equilateral && equiangular ? '正六边形' : '六边形'
  }
  return `${n}边形`
}

/** Intersect every edge, merge incident-edge hits, sort in a right-handed plane basis,
 * and remove collinear boundary vertices. Coplanar edges/faces and tangencies are valid.
 * Input contract: a closed convex polyhedron with complete boundary edges and ordered faces.
 */
export function solvePolyhedronSection(polyhedron: Polyhedron, definition: PlaneDefinition): SectionResult {
  const size = geometryScale(Object.values(polyhedron.vertices))
  const tolerance = size * 1e-9
  const plane = makePlane(definition, polyhedron.vertices)
  const basis = orthogonalBasis(plane.normal)
  const hits: SectionVertex[] = []
  const addHit = (point: Vec3, edge: Edge) => {
    const hit = hits.find(existing => distance(existing.point, point) <= tolerance)
    if (hit) hit.sourceEdges.push(edge)
    else hits.push({ point, sourceEdges: [edge] })
  }
  for (const face of polyhedron.faces) {
    if (face.length < 3) throw new Error('多面体的面至少包含三个顶点')
    face.forEach(name => resolvePoint(name, polyhedron.vertices))
  }
  for (const edge of polyhedron.edges) {
    const a = resolvePoint(edge[0], polyhedron.vertices), b = resolvePoint(edge[1], polyhedron.vertices)
    const da = dot(plane.normal, sub(a, plane.point)), db = dot(plane.normal, sub(b, plane.point))
    if (Math.abs(da) <= tolerance) addHit(a, edge)
    if (Math.abs(db) <= tolerance) addHit(b, edge)
    if (da > tolerance && db < -tolerance || da < -tolerance && db > tolerance) addHit(lerp(a, b, da / (da - db)), edge)
  }
  const centroid = hits.length ? scale(hits.reduce((sum, hit) => add(sum, hit.point), vec()), 1 / hits.length) : vec()
  hits.sort((a, b) => {
    const pa = sub(a.point, centroid), pb = sub(b.point, centroid)
    return Math.atan2(dot(pa, basis.v), dot(pa, basis.u)) - Math.atan2(dot(pb, basis.v), dot(pb, basis.u))
  })
  let vertices = hits
  let changed = true
  while (vertices.length > 2 && changed) {
    changed = false
    for (let i = 0; i < vertices.length; i++) {
      const a = sub(vertices[i].point, vertices[(i - 1 + vertices.length) % vertices.length].point)
      const b = sub(vertices[(i + 1) % vertices.length].point, vertices[i].point)
      if (norm(cross(a, b)) <= tolerance * (norm(a) + norm(b)) && dot(a, b) >= 0) {
        vertices = vertices.filter((_, index) => index !== i)
        changed = true
        break
      }
    }
  }
  // Choose a stable first point without changing winding.
  if (vertices.length) {
    const start = vertices.reduce((best, hit, i) => {
      const p = hit.point, b = vertices[best].point
      return p.x < b.x - tolerance || Math.abs(p.x - b.x) <= tolerance && (p.y < b.y - tolerance || Math.abs(p.y - b.y) <= tolerance && p.z < b.z) ? i : best
    }, 0)
    vertices = [...vertices.slice(start), ...vertices.slice(0, start)]
  }
  const n = vertices.length
  const points = vertices.map(hit => hit.point)
  const edgeLengths = n >= 3 ? points.map((point, i) => distance(point, points[(i + 1) % n])) : n === 2 ? [distance(points[0], points[1])] : []
  const areaVector = n >= 3 ? points.reduce((sum, point, i) => add(sum, cross(sub(point, centroid), sub(points[(i + 1) % n], centroid))), vec()) : vec()
  return {
    kind: n === 0 ? 'empty' : n === 1 ? 'point' : n === 2 ? 'segment' : 'polygon',
    plane, vertices, edgeLengths,
    perimeter: n >= 3 ? edgeLengths.reduce((a, b) => a + b, 0) : 0,
    area: Math.abs(dot(areaVector, plane.normal)) / 2,
    shape: classifyPolygon(points, edgeLengths, tolerance), centroid, basis, tolerance,
  }
}

/** Rodrigues' formula about an arbitrary oriented hinge line. */
export function rotateAroundLine(point: Vec3, h1: Vec3, h2: Vec3, radians: number): Vec3 {
  finite(point); finite(h1); finite(h2)
  if (!Number.isFinite(radians)) throw new Error('旋转角必须有限')
  const axis = unit(sub(h2, h1)), r = sub(point, h1)
  return add(h1, add(add(scale(r, Math.cos(radians)), scale(cross(axis, r), Math.sin(radians))), scale(axis, dot(axis, r) * (1 - Math.cos(radians)))))
}
export interface FoldingInput {
  points: VertexDictionary
  movingPoints: readonly string[]
  hinge: readonly [Vec3, Vec3]
  angleDegrees: number
  fixedReference: Vec3
  movingReference?: string
  armLength?: number
  samples?: number
}
export interface FoldingResult {
  points: VertexDictionary
  trajectories: Record<string, Vec3[]>
  hinge: readonly [Vec3, Vec3]
  hingeMidpoint: Vec3
  arms: readonly [Vec3, Vec3]
  angleArc: Vec3[]
  rotationDegrees: number
  dihedralDegrees: number
}
export function solveFoldingScene(input: FoldingInput): FoldingResult {
  inRange(input.angleDegrees, 0, 180, '翻折角 θ')
  const [h1, h2] = input.hinge
  const axis = unit(sub(h2, h1)), midpoint = lerp(h1, h2, 0.5)
  const samples = input.samples ?? 64
  if (!Number.isInteger(samples) || samples < 2 || samples > 4096) throw new Error('轨迹采样数必须为 2 到 4096 的整数')
  const points = Object.fromEntries(Object.entries(input.points).map(([name, point]) => [name, { ...finite(point) }]))
  const trajectories: Record<string, Vec3[]> = {}
  for (const name of input.movingPoints) {
    const original = resolvePoint(name, input.points)
    points[name] = rotateAroundLine(original, h1, h2, input.angleDegrees * Math.PI / 180)
    trajectories[name] = Array.from({ length: samples + 1 }, (_, i) => rotateAroundLine(original, h1, h2, Math.PI * i / samples))
  }
  const radial = (point: Vec3) => {
    const r = sub(point, midpoint)
    return sub(r, scale(axis, dot(r, axis)))
  }
  const movingName = input.movingReference ?? input.movingPoints.find(name => norm(radial(resolvePoint(name, input.points))) > 1e-10)
  if (!movingName || !input.movingPoints.includes(movingName)) throw new Error('需要一个不在折痕上的动点作为平面角参考')
  const fixedArm = unit(radial(finite(input.fixedReference)))
  const movingArm = unit(radial(points[movingName]))
  const angle = Math.atan2(norm(cross(fixedArm, movingArm)), dot(fixedArm, movingArm))
  const length = input.armLength ?? 0.7
  if (!Number.isFinite(length) || length <= 0) throw new Error('平面角臂长必须为正数')
  const perpendicular = sub(movingArm, scale(fixedArm, dot(fixedArm, movingArm)))
  const initialMoving = unit(radial(resolvePoint(movingName, input.points)))
  const fallback = cross(axis, fixedArm)
  const tangent = norm(perpendicular) > 1e-10 ? unit(perpendicular) : dot(cross(fixedArm, initialMoving), axis) < -1e-10 ? scale(fallback, -1) : fallback
  const angleArc = Array.from({ length: samples + 1 }, (_, i) => {
    const a = angle * i / samples
    return add(midpoint, scale(add(scale(fixedArm, Math.cos(a)), scale(tangent, Math.sin(a))), length * 0.55))
  })
  return { points, trajectories, hinge: input.hinge, hingeMidpoint: midpoint, arms: [add(midpoint, scale(fixedArm, length)), add(midpoint, scale(movingArm, length))], angleArc, rotationDegrees: input.angleDegrees, dihedralDegrees: angle * 180 / Math.PI }
}

export function circlePoints(center: Vec3, normal: Vec3, radius: number, samples = 96): Vec3[] {
  finite(center)
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isInteger(samples) || samples < 3 || samples > 4096) throw new Error('圆半径或采样数无效')
  const { u, v } = orthogonalBasis(normal)
  return Array.from({ length: samples + 1 }, (_, i) => {
    const a = i / samples * 2 * Math.PI
    return add(center, scale(add(scale(u, Math.cos(a)), scale(v, Math.sin(a))), radius))
  })
}
function solveLinear3(rows: Vec3[], rhs: number[]): Vec3 | null {
  const matrix = rows.map((r, i) => [r.x, r.y, r.z, rhs[i]])
  const max = Math.max(...rows.map(norm))
  for (let col = 0; col < 3; col++) {
    let pivot = col
    for (let r = col + 1; r < 3; r++) if (Math.abs(matrix[r][col]) > Math.abs(matrix[pivot][col])) pivot = r
    if (Math.abs(matrix[pivot][col]) < max * 1e-12) return null
    ;[matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]]
    const divisor = matrix[col][col]
    for (let j = col; j < 4; j++) matrix[col][j] /= divisor
    for (let r = 0; r < 3; r++) if (r !== col) {
      const factor = matrix[r][col]
      for (let j = col; j < 4; j++) matrix[r][j] -= factor * matrix[col][j]
    }
  }
  return vec(matrix[0][3], matrix[1][3], matrix[2][3])
}
function solveCircumsphere(polyhedron: Polyhedron, names?: string[]): CircumsphereResult {
  const vertices = names ? [...names] : [...new Set(polyhedron.faces.flat())].sort()
  if (vertices.length < 4 || new Set(vertices).size !== vertices.length) throw new Error('外接球至少需要四个不重复且不共面的点。')
  const points = vertices.map(n => resolvePoint(n, polyhedron.vertices))
  const size = geometryScale(points)
  let maxDeterminant = size ** 3 * 1e-12
  let origin = points[0], rows: Vec3[] = []
  for (let i = 0; i < points.length - 3; i++) {
    for (let j = i + 1; j < points.length - 2; j++) {
      const u = sub(points[j], points[i])
      for (let k = j + 1; k < points.length - 1; k++) {
        const v = sub(points[k], points[i]), normal = cross(u, v)
        for (let l = k + 1; l < points.length; l++) {
          const w = sub(points[l], points[i]), determinant = Math.abs(dot(normal, w))
          if (determinant > maxDeterminant) { maxDeterminant = determinant; origin = points[i]; rows = [u, v, w] }
        }
      }
    }
  }
  // Subtract the reference vertex's squared distance equation before solving for the translated center.
  const offset = rows.length ? solveLinear3(rows, rows.map(r => dot(r, r) / 2)) : null
  if (!offset) throw new Error('外接球顶点共面或过于退化，不能确定唯一外接球。')
  const center = add(origin, offset), radius = norm(offset)
  const residuals = points.map(p => Math.abs(distance(p, center) - radius))
  const maxResidual = Math.max(...residuals), tolerance = Math.max(1e-4, radius * 1e-3)
  if (maxResidual > tolerance) throw new Error(`外接球顶点不共球：点 ${vertices[residuals.indexOf(maxResidual)]} 的球面距离残差 ${maxResidual.toPrecision(8)} 超过容差 ${tolerance.toPrecision(8)}。`)
  return { center, radius, vertices, maxResidual }
}

export interface SphereInput { vertices: VertexDictionary; baseFace: readonly string[]; completeRightTetrahedron?: boolean }
export interface SphereResult {
  center: Vec3
  radius: number
  baseCenter: Vec3
  baseRadius: number
  baseNormal: Vec3
  baseCircle: Vec3[]
  equator: Vec3[]
  latitudeCircles: Vec3[][]
  longitudeCircles: Vec3[][]
  characteristicTriangle: readonly [Vec3, Vec3, Vec3]
  completionBox: Polyhedron | null
  maxResidual: number
}

export function buildCircumsphereVisual(polyhedron: Polyhedron, { center, radius, vertices, maxResidual }: CircumsphereResult): SphereResult {
  const selected = new Set(vertices)
  // Prefer a lower horizontal face when present. A subset may require a different section plane.
  const elevation = (face: readonly string[]) => {
    const heights = face.map(n => polyhedron.vertices[n].z)
    return heights.every(z => z === heights[0]) ? heights[0] : Infinity
  }
  const candidates = [...polyhedron.faces].sort((a, b) => elevation(a) - elevation(b)).map(face => face.filter(n => selected.has(n)))
  for (const names of [...candidates, vertices]) {
    if (names.length < 3) continue
    const base = names.map(n => polyhedron.vertices[n]), vertex = base[0]
    let normal = vec(), triangle = [vertex], area = 0
    for (let i = 1; i < base.length - 1; i++) for (let j = i + 1; j < base.length; j++) {
      const candidate = cross(sub(base[i], vertex), sub(base[j], vertex))
      const candidateArea = norm(candidate)
      if (candidateArea > area) { normal = candidate; triangle = [vertex, base[i], base[j]]; area = candidateArea }
    }
    if (area === 0) continue
    const baseNormal = unit(normal), height = dot(sub(center, vertex), baseNormal)
    const baseCenter = sub(center, scale(baseNormal, height))
    const baseVertex = triangle.reduce((best, p) => distance(p, baseCenter) > distance(best, baseCenter) ? p : best)
    const baseRadius = distance(baseVertex, baseCenter)
    return sphereVisual(center, radius, baseCenter, baseRadius, baseNormal, baseVertex, null, maxResidual)
  }
  throw new Error('外接球点集无法确定用于展示的外接圆。')
}

export function solveSphereScene(input: SphereInput): SphereResult {
  const entries = Object.entries(input.vertices)
  if (entries.length < 4) throw new Error('唯一外接球至少需要四个不共面的点')
  const size = geometryScale(entries.map(([, point]) => point))
  const tolerance = size * 1e-8
  const origin = entries[0][1]
  const offsets = entries.slice(1).map(([, point]) => sub(point, origin))
  let centerOffset: Vec3 | null = null
  search: for (let i = 0; i < offsets.length - 2; i++) for (let j = i + 1; j < offsets.length - 1; j++) for (let k = j + 1; k < offsets.length; k++) {
    const rows = [offsets[i], offsets[j], offsets[k]]
    centerOffset = solveLinear3(rows, rows.map(r => dot(r, r) / 2))
    if (centerOffset) break search
  }
  if (!centerOffset) throw new Error('共面或退化点集不能确定唯一外接球')
  const center = add(origin, centerOffset), radius = norm(centerOffset)
  const maxResidual = Math.max(...entries.map(([, p]) => Math.abs(distance(p, center) - radius)))
  if (maxResidual > tolerance) throw new Error('给定顶点不共球，不能构造外接球')
  if (input.baseFace.length < 3) throw new Error('底面外接圆至少需要三个不共线的点')
  const base = input.baseFace.map(name => resolvePoint(name, input.vertices))
  let baseCenter: Vec3 | null = null, baseNormal = vec()
  baseSearch: for (let i = 1; i < base.length - 1; i++) for (let j = i + 1; j < base.length; j++) {
    const a = sub(base[i], base[0]), b = sub(base[j], base[0]), n = cross(a, b)
    if (norm(n) <= norm(a) * norm(b) * 1e-12) continue
    baseCenter = add(base[0], scale(add(scale(cross(b, n), dot(a, a)), scale(cross(n, a), dot(b, b))), 1 / (2 * dot(n, n))))
    baseNormal = unit(n)
    break baseSearch
  }
  if (!baseCenter) throw new Error('底面点共线，不能确定外接圆')
  const baseRadius = distance(baseCenter, base[0])
  if (base.some(p => Math.abs(dot(sub(p, baseCenter!), baseNormal)) > tolerance || Math.abs(distance(p, baseCenter!) - baseRadius) > tolerance)) throw new Error('底面点不共面或不共圆')
  let completionBox: Polyhedron | null = null
  if (input.completeRightTetrahedron && entries.length === 4) {
    for (const [, candidate] of entries) {
      const arms = entries.filter(([, p]) => p !== candidate).map(([, p]) => sub(p, candidate))
      if (arms.some(a => norm(a) <= tolerance) || Math.abs(dot(unit(arms[0]), unit(arms[1]))) > 1e-9 || Math.abs(dot(unit(arms[0]), unit(arms[2]))) > 1e-9 || Math.abs(dot(unit(arms[1]), unit(arms[2]))) > 1e-9) continue
      const vertices: VertexDictionary = {}, edges: Edge[] = [], faces: string[][] = []
      for (let bits = 0; bits < 8; bits++) {
        vertices[`Q${bits}`] = arms.reduce((p, arm, i) => bits & (1 << i) ? add(p, arm) : p, candidate)
        for (let axis = 0; axis < 3; axis++) if (!(bits & (1 << axis))) edges.push([`Q${bits}`, `Q${bits | (1 << axis)}`])
      }
      for (let axis = 0; axis < 3; axis++) for (let side = 0; side < 2; side++) {
        const other = [0, 1, 2].filter(i => i !== axis), start = side << axis
        faces.push([start, start | (1 << other[0]), start | (1 << other[0]) | (1 << other[1]), start | (1 << other[1])].map(b => `Q${b}`))
      }
      completionBox = { vertices, edges, faces }
      break
    }
  }
  return sphereVisual(center, radius, baseCenter, baseRadius, baseNormal, base[0], completionBox, maxResidual)
}

function sphereVisual(center: Vec3, radius: number, baseCenter: Vec3, baseRadius: number, baseNormal: Vec3, baseVertex: Vec3, completionBox: Polyhedron | null, maxResidual: number): SphereResult {
  return {
    center, radius, baseCenter, baseRadius, baseNormal,
    baseCircle: circlePoints(baseCenter, baseNormal, baseRadius), equator: circlePoints(center, vec(0, 0, 1), radius),
    latitudeCircles: [-Math.PI / 3, -Math.PI / 6, Math.PI / 6, Math.PI / 3].map(angle => circlePoints(add(center, vec(0, 0, radius * Math.sin(angle))), vec(0, 0, 1), radius * Math.cos(angle))),
    longitudeCircles: Array.from({ length: 8 }, (_, i) => circlePoints(center, vec(Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8), 0), radius)),
    characteristicTriangle: [center, baseCenter, baseVertex], completionBox, maxResidual,
  }
}
