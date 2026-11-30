import { validatePedagogyPlan } from './pedagogyPlan.ts'
import { add, buildCircumsphereVisual, cross, distance, dot, lerp, norm, orthogonalBasis, scale, solveCustomPolyhedron, sub, unit, vec } from './geometryEngine.ts'
import type { CustomPolyhedronInput, HighlightPlane, HighlightTargets, Polyhedron, Vec3 } from './geometryEngine.ts'
import type { DslFixedPoint, SceneDSL } from './sceneDsl.ts'
import type { DirectorDirective } from './scenes.ts'
import { formatLineLabel } from './studentConstruction.ts'
import { formatPointNameLatex } from './exactMath.ts'
import { detectRequestedAngleMetric } from './answerCheck.ts'
import type { GuideLevel, GuideStep, Measurement, ParameterStop, PresetDefinition, PresetSceneModel } from '../data/presets.ts'

const object = (v: unknown, fieldName: string, description = 'JSON 对象'): Record<string, unknown> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${fieldName} 必须是${description}。`); return v as Record<string, unknown> }
const name = (v: unknown) => {
  const normalized = typeof v === 'string' ? v.replaceAll('′', "'") : ''
  if (!/^[A-Z][A-Za-z0-9]{0,8}'?$/.test(normalized)) throw new Error("顶点名称请使用 A、A1、P' 等格式。")
  return normalized
}
const namedVertices = (input: unknown) => {
  const entries = Object.entries(object(input, 'geometry.vertices', '点名字典')).map(([key, value]) => [name(key), value] as const)
  if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('顶点名称重复。')
  return Object.fromEntries(entries)
}
const text = (v: unknown, max: number) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('请提供有效的题干、标签与探究问题。'); return v.trim() }
const pairKey = (a: string, b: string) => [a, b].sort().join(':')
export function customPolyhedron(geometry: CustomPolyhedronInput): Polyhedron {
  return { vertices: Object.fromEntries(Object.entries(geometry.vertices).map(([n, p]) => [n, vec(...p)])), edges: geometry.edges, faces: geometry.faces }
}
/** Normalize a bounded closed convex mesh, including consistent outward winding.
 * Extra named points are allowed for midpoints / feet, but do not alter the boundary topology. */
export function validateCustomGeometry(input: unknown): CustomPolyhedronInput {
  const raw = object(input, 'sceneDsl.geometry'), vertexData = namedVertices(raw.vertices)
  const t = object(raw.highlightTargets, 'geometry.highlightTargets', '对象')
  const names = Object.keys(vertexData)
  if (names.length < 4 || names.length > 40) throw new Error('支持 4～40 个顶点及辅助点。')
  const vertices: CustomPolyhedronInput['vertices'] = {}
  for (const n of names) {
    const p = vertexData[n]
    if (!Array.isArray(p) || p.length !== 3 || !p.every(c => typeof c === 'number' && Number.isFinite(c) && Math.abs(c) <= 1000)) throw new Error(`点 ${n} 坐标 ${JSON.stringify(p)} 无效：须为三个有限数且绝对值不超过 1000；根式请转换为数值。`)
    vertices[n] = [...p] as [number, number, number]
  }
  const ref = (v: unknown) => { const n = name(v); if (!Object.hasOwn(vertices, n)) throw new Error(`目标引用了不存在的点 ${n}。`); return n }
  const pair = (v: unknown): [string, string] => {
    if (!Array.isArray(v) || v.length !== 2) throw new Error(`棱/直线 ${JSON.stringify(v)} 须由两个点名定义。`)
    const a = ref(v[0]), b = ref(v[1]), length = distance(vec(...vertices[a]), vec(...vertices[b]))
    if (a === b || length < 1e-10) throw new Error(`线段 ${a}-${b} 端点重合，长度 ${length.toPrecision(8)}`)
    return [a, b]
  }
  if (!Array.isArray(raw.faces) || raw.faces.length < 4 || raw.faces.length > 64) throw new Error('请提供完整的多面体面。')
  const faces = raw.faces.map((f, i) => { if (!Array.isArray(f) || f.length < 3 || f.length > 16) throw new Error(`第 ${i + 1} 个面 ${JSON.stringify(f)} 需包含 3～16 个点。`); const names = f.map(ref); if (new Set(names).size !== names.length) throw new Error(`面 [${names.join(',')}] 重复引用同一点。`); return names })
  const faceKeys = faces.map(f => [...f].sort().join(':'))
  const repeatedFace = faceKeys.find((key, i) => faceKeys.indexOf(key) !== i)
  if (repeatedFace) throw new Error(`多面体重复引用面 [${repeatedFace.replaceAll(':', ',')}]`)
  const used = [...new Set(faces.flat())], points = Object.fromEntries(names.map(n => [n, vec(...vertices[n])]))
  const center = scale(used.reduce((sum, n) => add(sum, points[n]), vec()), 1 / used.length)
  const size = Math.max(...used.map(a => Math.max(...used.map(b => distance(points[a], points[b])))))
  if (size < 1e-6) throw new Error('实体不能退化。')
  const tolerance = size * 5e-4
  for (let i = 0; i < used.length; i++) for (let j = i + 1; j < used.length; j++) if (distance(points[used[i]], points[used[j]]) < tolerance) throw new Error(`边界顶点 ${used[i]} 与 ${used[j]} 重合，距离 ${distance(points[used[i]], points[used[j]]).toPrecision(8)}`)
  const boundary = new Map<string, number>()
  for (const face of faces) {
    let normal: Vec3 | undefined
    let largestArea = size * size * 1e-12
    for (let i = 1; i < face.length - 1; i++) for (let j = i + 1; j < face.length; j++) {
      const n = cross(sub(points[face[i]], points[face[0]]), sub(points[face[j]], points[face[0]])), area = norm(n)
      if (area > largestArea) { normal = unit(n); largestArea = area }
    }
    if (!normal) throw new Error(`面 [${face.join(',')}] 退化为直线，法向量为零。`)
    const a = points[face[0]]
    const deviation = Math.max(...face.map(n => Math.abs(dot(normal!, sub(points[n], a)))))
    if (deviation > tolerance) throw new Error(`面 [${face.join(',')}] 不共面，最大偏离 ${deviation.toPrecision(8)}，容差 ${tolerance.toPrecision(8)}`)
    if (face.length >= 4) {
      const centroid = scale(face.reduce((sum, n) => add(sum, points[n]), vec()), 1 / face.length)
      const { u, v } = orthogonalBasis(normal)
      const angle = (n: string) => { const p = sub(points[n], centroid); return Math.atan2(dot(p, v), dot(p, u)) }
      face.sort((a, b) => angle(a) - angle(b))
    }
    if (dot(normal, sub(center, a)) > 0) { face.reverse(); normal = scale(normal, -1) }
    // Canonical first vertex makes normalization idempotent under reversed input winding.
    const first = face.indexOf([...face].sort()[0])
    face.push(...face.splice(0, first))
    const outside = used.find(n => dot(normal!, sub(points[n], a)) > tolerance)
    if (outside) throw new Error(`面 [${face.join(',')}] 非凸：点 ${outside} 越出面外 ${dot(normal, sub(points[outside], a)).toPrecision(8)}。请检查是否误将内部对角面/目标平面或辅助点写进了外表面 faces；faces 只能包含闭合凸壳外表面。`)
    for (let i = 0; i < face.length; i++) {
      const previous = points[face[(i + face.length - 1) % face.length]], b = points[face[i]], c = points[face[(i + 1) % face.length]]
      const turn = dot(cross(sub(b, previous), sub(c, b)), normal)
      if (turn < -size * tolerance) throw new Error(`面 [${face.join(',')}] 在点 ${face[i]} 处非凸，有向叉积 ${turn.toPrecision(8)}`)
      const key = pairKey(face[i], face[(i + 1) % face.length]); boundary.set(key, (boundary.get(key) ?? 0) + 1)
    }
  }
  const edgeInput = raw.edges === undefined ? [...boundary.keys()].map(key => key.split(':')) : raw.edges
  if (!Array.isArray(edgeInput) || edgeInput.length > 100) throw new Error('多面体最多支持 100 条棱。')
  const edges = edgeInput.map(pair), edgeKeys = edges.map(([a, b]) => pairKey(a, b))
  for (const [key, count] of boundary) if (count !== 2) throw new Error(`棱面未形成闭合实体：边 ${key.replace(':', '-')} 被 ${count} 个面引用，应为 2`)
  const duplicate = edgeKeys.find((key, i) => edgeKeys.indexOf(key) !== i)
  if (duplicate) throw new Error(`棱表重复引用边 ${duplicate.replace(':', '-')}`)
  for (const key of edgeKeys) if (!boundary.has(key)) throw new Error(`棱表中的边 ${key.replace(':', '-')} 不属于任何面边界`)
  for (const key of boundary.keys()) if (!edgeKeys.includes(key)) throw new Error(`棱表缺少面边界：边 ${key.replace(':', '-')}`)
  if (used.length - edges.length + faces.length !== 2) throw new Error(`闭合拓扑不满足 V-E+F=2：${used.length}-${edges.length}+${faces.length}`)
  let volume = 0
  for (const face of faces) for (let i = 1; i < face.length - 1; i++) volume += dot(sub(points[face[0]], center), cross(sub(points[face[i]], center), sub(points[face[i + 1]], center))) / 6
  if (Math.abs(volume) < size ** 3 * 1e-10) throw new Error(`实体体积 ${volume.toPrecision(8)} 为零或过于退化，尺度 ${size.toPrecision(8)}`)
  if (!['dihedral', 'line_plane_angle', 'line_line_angle', 'point_plane_dist', 'line_plane_dist', 'volume', 'perpendicular', 'circumsphere', 'section'].includes(t.taskType as string)) throw new Error('请选择二面角、线面角、线线角、点面距、线面距、体积、垂直检验、外接球或截面。')
  const plane = (p: unknown, field: 'plane1' | 'plane2'): HighlightPlane => { const d = object(p, `geometry.highlightTargets.${field}`); if (!Array.isArray(d.points) || d.points.length < 3 || d.points.length > 16) throw new Error('目标平面需要至少三个点。'); const ns = d.points.map(ref); if (new Set(ns).size !== ns.length) throw new Error('目标平面不能重复点名。'); return { label: text(d.label, 40), points: ns } }
  let sphereVertices: string[] | undefined
  if (t.taskType === 'circumsphere' && t.sphereVertices !== undefined) {
    const ns = t.sphereVertices
    if (!Array.isArray(ns) || ns.length < 4 || ns.length > names.length || new Set(ns).size !== ns.length) throw new Error('geometry.highlightTargets.sphereVertices 必须包含至少四个不重复的已知点名。')
    sphereVertices = ns.map(ref)
  }
  let volumeVertices: string[] | undefined
  if (t.taskType === 'volume' && t.volumeVertices !== undefined) {
    const ns = t.volumeVertices
    if (!Array.isArray(ns) || ns.length < 4 || ns.length > Math.min(20, names.length) || new Set(ns).size !== ns.length) throw new Error('geometry.highlightTargets.volumeVertices 必须包含 4～20 个不重复的已知点名。')
    volumeVertices = ns.map(ref)
  }
  let sidePoints: [string, string] | undefined
  if (t.sidePoints != null) {
    if (!Array.isArray(t.sidePoints) || t.sidePoints.length !== 2 || !t.sidePoints.every(n => typeof n === 'string' && Object.hasOwn(points, n.replaceAll('′', "'")))) {
      throw new Error('sidePoints 须为两个已有点名的数组，如 ["B","D"]。')
    }
    const [a, b] = t.sidePoints.map(name)
    if (distance(points[a], points[b]) < 1e-10) throw new Error(`sidePoints 的两个侧点 ${a}、${b} 重合。`)
    sidePoints = [a, b]
  }
  let sectionPlane: HighlightTargets['sectionPlane']
  if (t.sectionPlane !== undefined) {
    if (t.taskType !== 'section') throw new Error('sectionPlane 仅用于截面任务。')
    const p = object(t.sectionPlane, 'geometry.highlightTargets.sectionPlane')
    if (p.kind !== 'normal') throw new Error('sectionPlane 需要 normal 类型。')
    const n = Array.isArray(p.normal) ? p.normal : (() => { const n = object(p.normal, 'sectionPlane.normal'); return [n.x, n.y, n.z] })()
    if (n.length !== 3 || !n.every(v => typeof v === 'number' && Number.isFinite(v)) || Math.hypot(...n as number[]) === 0) throw new Error('截面法向量须为三个有限数且非零。')
    sectionPlane = { kind: 'normal', normal: vec(...n as [number, number, number]), point: ref(p.point) }
  }
  const highlightTargets: HighlightTargets = { taskType: t.taskType as HighlightTargets['taskType'], ...(t.plane1 ? { plane1: plane(t.plane1, 'plane1') } : {}), ...(t.plane2 ? { plane2: plane(t.plane2, 'plane2') } : {}), ...(t.line ? { line: pair(t.line) } : {}), ...(t.line2 ? { line2: pair(t.line2) } : {}), ...(t.point ? { point: ref(t.point) } : {}), ...(t.hinge ? { hinge: pair(t.hinge) } : {}), ...(sidePoints ? { sidePoints } : {}), ...(sphereVertices ? { sphereVertices } : {}), ...(volumeVertices ? { volumeVertices } : {}), ...(sectionPlane ? { sectionPlane } : {}) }
  const assumptions = raw.assumptions === undefined ? [] : Array.isArray(raw.assumptions) && raw.assumptions.length <= 10 ? raw.assumptions.map(v => text(v, 240)) : (() => { throw new Error('代表性取值说明格式有误。') })()
  if (raw.representative !== undefined && typeof raw.representative !== 'boolean') throw new Error('representative 应为布尔值。')
  const representative = raw.representative === true
  if (representative && !assumptions.length) throw new Error('使用代表性尺寸时必须说明所作选择。')
  const verifiedFacts = Array.isArray(raw.verifiedFacts)
    ? [...new Set(raw.verifiedFacts.filter((v): v is string => typeof v === 'string').map(v => v.trim().slice(0, 80)).filter(Boolean))].slice(0, 32)
    : []
  const geometry: CustomPolyhedronInput = { type: 'custom_polyhedron', vertices, edges, faces, originVertex: ref(raw.originVertex), highlightTargets, representative, assumptions, ...(verifiedFacts.length ? { verifiedFacts } : {}) }
  const initialResult = solveCustomPolyhedron(customPolyhedron(geometry), highlightTargets)
  if (highlightTargets.taskType === 'volume' && !(initialResult.volume && initialResult.volume > 1e-10)) {
    throw new Error(`体积目标顶点 [${(highlightTargets.volumeVertices ?? []).join(',')}] 共面或退化，体积为零。`)
  }
  return geometry
}

function constructPoints(points: Polyhedron['vertices'], movingPoint: SceneDSL['movingPoint'], fixedPoints: DslFixedPoint[], value: number) {
  if (movingPoint) points[movingPoint.name] = lerp(points[movingPoint.from], points[movingPoint.to], value)
  for (const p of fixedPoints) points[p.name] = lerp(points[p.from], points[p.to], p.t)
  return points
}

function dependentNames(moving: SceneDSL['movingPoint'], fixedPoints: DslFixedPoint[]) {
  const names = new Set(moving ? [moving.name] : [])
  for (const p of fixedPoints) if (names.has(p.from) || names.has(p.to)) names.add(p.name)
  return names
}

/** Fraction of the interval at which an affine vector has its smallest norm. */
function closestVectorFraction(start: Vec3, end: Vec3) {
  const change = sub(end, start), squared = dot(change, change)
  return squared === 0 ? 0 : Math.max(0, Math.min(1, -dot(start, change) / squared))
}

function validateMovingDihedral(
  polyhedron: Polyhedron, targets: HighlightTargets, dynamicNames: Set<string>,
  start: Polyhedron['vertices'], end: Polyhedron['vertices'], pointsAt: (value: number) => Polyhedron['vertices'],
  parameter: SceneDSL['parameter'],
) {
  const planes = [targets.plane1!, targets.plane2!]
  const oriented = Boolean(targets.hinge || targets.sidePoints)
  const hinge = targets.hinge ?? planes[0].points.filter(n => planes[1].points.includes(n)).slice(0, 2)
  if (hinge.some(n => dynamicNames.has(n))) throw new Error('动态二面角的公共棱必须固定。')
  const samples = new Map([[parameter.min, start], [parameter.initial, polyhedron.vertices], [parameter.max, end]])
  const includeFraction = (fraction: number) => {
    const t = parameter.min + fraction * (parameter.max - parameter.min)
    if (!samples.has(t)) samples.set(t, pointsAt(t))
  }
  for (const [i, plane] of planes.entries()) {
    const moving = plane.points.filter(n => dynamicNames.has(n))
    const side = targets.sidePoints?.[i]
    if (moving.length > 1) throw new Error('动态二面角每个半平面最多允许一个动点。')
    if (side && dynamicNames.has(side) && !moving.includes(side)) throw new Error('二面角侧点为动点时，须将其写入对应的目标平面。')
    if (moving.length === 0) continue
    if (plane.points.length !== 3 || (oriented && hinge.length !== 2)) throw new Error('含动点的二面角目标平面须由三点定义；指定半平面二面角还须使用固定公共棱。')
    const [a, b] = plane.points.filter(n => !dynamicNames.has(n)), [point] = moving
    const base = sub(start[b], start[a])
    const u = cross(base, sub(start[point], start[a])), v = cross(base, sub(end[point], start[a]))
    const closest = closestVectorFraction(u, v)
    if (Math.min(norm(u), norm(v), norm(lerp(u, v, closest))) <= 1e-7) {
      throw new Error('动点区间内二面角目标平面的三点共线或过于接近共线。')
    }
    includeFraction(closest)
    if (hinge.length === 2) {
      // The moving side ray can approach the hinge most closely at a different parameter.
      const origin = start[hinge[0]], axis = unit(sub(start[hinge[1]], origin))
      const sideRay = (p: Vec3) => { const delta = sub(p, origin); return sub(delta, scale(axis, dot(delta, axis))) }
      includeFraction(closestVectorFraction(sideRay(start[point]), sideRay(end[point])))
    }
  }
  for (const vertices of samples.values()) {
    const result = solveCustomPolyhedron({ ...polyhedron, vertices }, targets)
    if (!Number.isFinite(result.dihedralDegrees)) throw new Error('动点区间内二面角必须有有限角度。')
  }
}

export function validateCustomDSL(raw: Record<string, unknown>): SceneDSL {
  if (raw.version !== 1) throw new Error('暂不支持此配置版本。')
  const g = object(raw.geometry, 'sceneDsl.geometry'), vertices = namedVertices(g.vertices)
  let movingPoint: SceneDSL['movingPoint']
  let parameter = { min: 0, max: 1, initial: 0 }
  if (raw.movingPoint != null) {
    const moving = object(raw.movingPoint, 'sceneDsl.movingPoint'), p = object(raw.parameter, 'sceneDsl.parameter')
    if (moving.kind !== 'lerp') throw new Error('动点需用线段比例 lerp 定义。')
    movingPoint = { name: name(moving.name), kind: 'lerp', from: name(moving.from), to: name(moving.to) }
    if (movingPoint.name === movingPoint.from || movingPoint.name === movingPoint.to) throw new Error('动点不能与路径端点同名。')
    const ratio = (value: unknown) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error('线段动点参数必须在 [0,1] 内。')
      return value
    }
    parameter = { min: ratio(p.min), max: ratio(p.max), initial: ratio(p.initial) }
    if (parameter.max <= parameter.min || parameter.initial < parameter.min || parameter.initial > parameter.max) throw new Error('动点区间或初值无效。')
    const endpoint = (n: string) => {
      const v = vertices[n]
      if (!Array.isArray(v) || v.length !== 3 || !v.every(x => typeof x === 'number' && Number.isFinite(x))) throw new Error('动点路径引用无效端点。')
      return vec(...v as [number, number, number])
    }
    const a = endpoint(movingPoint.from), b = endpoint(movingPoint.to)
    if (distance(a, b) < 1e-8) throw new Error('动点路径的端点不能重合。')
    const initial = lerp(a, b, parameter.initial)
    vertices[movingPoint.name] = [initial.x, initial.y, initial.z]
  }
  if (raw.fixedPoints != null && (!Array.isArray(raw.fixedPoints) || raw.fixedPoints.length > 8)) throw new Error('通用模式最多支持 8 个线段比例辅助点。')
  const fixedPoints = (Array.isArray(raw.fixedPoints) ? raw.fixedPoints : []).map((input): DslFixedPoint => {
    const p = object(input, 'sceneDsl.fixedPoints[]')
    if (p.kind !== 'lerp' || typeof p.t !== 'number' || !Number.isFinite(p.t) || p.t < 0 || p.t > 1) throw new Error('辅助点需用 [0,1] 内的线段比例定义。')
    return { name: name(p.name), kind: 'lerp', from: name(p.from), to: name(p.to), t: p.t }
  })
  const defined = new Set(fixedPoints.map(p => p.name))
  if (defined.size !== fixedPoints.length || (movingPoint && [movingPoint.name, movingPoint.from, movingPoint.to].some(n => defined.has(n)))) throw new Error('构造点重名，或动点路径使用了构造点。')
  for (const n of defined) delete vertices[n]
  for (const p of fixedPoints) {
    const a = vertices[p.from], b = vertices[p.to]
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 3 || b.length !== 3 || ![...a, ...b].every(x => typeof x === 'number' && Number.isFinite(x))) throw new Error('辅助点端点须为已有点，请按依赖顺序定义。')
    const point = lerp(vec(...a as [number, number, number]), vec(...b as [number, number, number]), p.t)
    vertices[p.name] = [point.x, point.y, point.z]
  }
  const dynamicNames = dependentNames(movingPoint, fixedPoints)
  const targetInput = object(g.highlightTargets, 'geometry.highlightTargets', '对象')
  if (targetInput.taskType === 'circumsphere' && Array.isArray(targetInput.sphereVertices) && targetInput.sphereVertices.some(n => dynamicNames.has(name(n)))) throw new Error('外接球顶点必须为固定点。')
  const geometry = validateCustomGeometry({ ...g, vertices })
  if (object(raw.mode, 'sceneDsl.mode').kind !== 'custom_polyhedron') throw new Error('通用多面体需使用 custom_polyhedron 模式。')
  const constructionNames = [...defined, ...dynamicNames]
  if ([geometry.originVertex, ...geometry.faces.flat(), ...geometry.edges.flat()].some(n => constructionNames.includes(n))) throw new Error('构造点不能改变实体边界或坐标原点。')
  if (movingPoint) {
    const targets = geometry.highlightTargets
    const polyhedron = customPolyhedron(geometry)
    const pointsAt = (value: number) => constructPoints({ ...polyhedron.vertices }, movingPoint, fixedPoints, value)
    const start = pointsAt(parameter.min), end = pointsAt(parameter.max)
    if (targets.taskType === 'dihedral') {
      validateMovingDihedral(polyhedron, targets, dynamicNames, start, end, pointsAt, parameter)
    } else if ([...(targets.plane1?.points ?? []), ...(targets.plane2?.points ?? []), ...(targets.hinge ?? []), ...(targets.sidePoints ?? []), ...(targets.sectionPlane ? [targets.sectionPlane.point] : [])].some(n => dynamicNames.has(n))) {
      throw new Error('此构造需要固定目标平面与二面角棱。')
    }
    if (targets.taskType === 'volume' && targets.volumeVertices?.some(n => dynamicNames.has(n))) {
      const volumes = [start, polyhedron.vertices, end].map(v => solveCustomPolyhedron({ ...polyhedron, vertices: v }, targets).volume ?? 0)
      if (Math.max(...volumes) <= 1e-10) throw new Error('动点区间内目标几何体体积恒为零。')
    }
    for (const line of [targets.line, targets.line2]) {
      if (!line?.some(n => dynamicNames.has(n))) continue
      const [a, b] = line
      const u = sub(start[b], start[a]), v = sub(end[b], end[a])
      const closest = closestVectorFraction(u, v)
      if (norm(lerp(u, v, closest)) < 1e-7) throw new Error('动点区间内目标直线退化，请检查路径或区间。')
    }
  }
  if (!Array.isArray(raw.exploration) || raw.exploration.length !== 3) throw new Error('请提供三步探究问题。')
  const exploration = raw.exploration.map((s, i) => {
    const path = `sceneDsl.exploration[${i}]`
    const step = object(s, path), d = step.directive == null ? undefined : object(step.directive, `${path}.directive`)
    let directive: Omit<DirectorDirective, 'id'> | undefined
    if (d) {
      if (d.cameraPreset != null && !['iso', 'front', 'top', 'side'].includes(d.cameraPreset as string)) throw new Error('无效导播相机。')
      const refs = (v: unknown): string[] => { if (!Array.isArray(v) || v.length > 20) throw new Error('导播引用未知点。'); const names = v.map(name); if (!names.every(n => Object.hasOwn(geometry.vertices, n))) throw new Error('导播引用未知点。'); return names }
      const highlightPlanes = d.highlightPlanes == null ? undefined : refsPlanes(d.highlightPlanes, geometry.highlightTargets)
      let drawAuxLines: { from: string; to: string; label?: string }[] | undefined
      if (d.drawAuxLines != null) { if (!Array.isArray(d.drawAuxLines) || d.drawAuxLines.length > 16) throw new Error('辅助线格式错误。'); drawAuxLines = d.drawAuxLines.map(l => { const line: Record<string, unknown> = Array.isArray(l) && l.length === 2 ? { from: l[0], to: l[1] } : object(l, `${path}.directive.drawAuxLines[]`), [from, to] = refs([line.from, line.to]); if (from === to) throw new Error('辅助线端点不能相同。'); return { from, to, ...(line.label ? { label: text(line.label, 40) } : {}) } }) }
      if (d.setParamValue != null && (typeof d.setParamValue !== 'number' || !Number.isFinite(d.setParamValue) || d.setParamValue < parameter.min || d.setParamValue > (movingPoint ? parameter.max : 0))) throw new Error('导播参数超出本题定义域。')
      for (const key of ['toggleAxes', 'toggleNormals']) if (d[key] != null && typeof d[key] !== 'boolean') throw new Error('导播开关应为布尔值。')
      directive = { ...(d.cameraPreset ? { cameraPreset: d.cameraPreset as 'iso' } : {}), ...(d.highlightPoints ? { highlightPoints: refs(d.highlightPoints) } : {}), ...(drawAuxLines ? { drawAuxLines } : {}), ...(highlightPlanes ? { highlightPlanes } : {}), ...(typeof d.setParamValue === 'number' ? { setParamValue: d.setParamValue } : {}), ...(typeof d.toggleAxes === 'boolean' ? { toggleAxes: d.toggleAxes } : {}), ...(typeof d.toggleNormals === 'boolean' ? { toggleNormals: d.toggleNormals } : {}) }
    }
    return { title: text(step.title, 40), question: text(step.question, 240), ...(directive ? { directive } : {}) }
  }) as SceneDSL['exploration']
  return { pedagogyPlan: validatePedagogyPlan(raw.pedagogyPlan), version: 1, title: text(raw.title, 80), statement: text(raw.statement, 4000), geometry, parameter, ...(movingPoint ? { movingPoint } : {}), fixedPoints, mode: { kind: 'custom_polyhedron' }, exploration }
}
export function refsPlanes(value: unknown, targets: Pick<HighlightTargets, 'plane1' | 'plane2'> = {}): ('plane1' | 'plane2')[] {
  if (!Array.isArray(value) || value.length > 4) throw new Error('高亮平面应引用已定义的 plane1 / plane2。')
  const planeKeys = (['plane1', 'plane2'] as const).filter(key => targets[key])
  const normalized = value.map(v => {
    if (typeof v !== 'string') throw new Error('高亮平面名格式有误。')
    const input = v.trim()
    const direct = planeKeys.find(key => input.toLowerCase() === key) ?? planeKeys.find(key => input === targets[key]!.label)
    if (direct) return direct
    const compact = input.replace(/^(?:平面|面)\s*/, '').replace(/\s+/g, '').replaceAll('′', "'")
    const names = compact.match(/[A-Z][a-z0-9]*'?/g) ?? []
    const signature = [...names].sort().join(':')
    const matches = names.join('') === compact ? planeKeys.filter(key => [...targets[key]!.points].sort().join(':') === signature) : []
    if (matches.length !== 1) throw new Error(`高亮平面 ${JSON.stringify(v)} 应引用已定义的 plane1 / plane2。`)
    return matches[0]
  })
  return [...new Set(normalized)]
}

export function buildCustomScene(dsl: SceneDSL, value: number): PresetSceneModel {
  if (dsl.geometry.type !== 'custom_polyhedron') throw new Error('不是通用多面体配置。')
  const geometry = dsl.geometry, polyhedron = customPolyhedron(geometry), target = geometry.highlightTargets
  let points = polyhedron.vertices
  const moving = dsl.movingPoint
  if (!Number.isFinite(value) || (moving ? value < dsl.parameter.min || value > dsl.parameter.max : value !== 0)) throw new Error('参数超出本题定义域。')
  const stableCenter = (['x', 'y', 'z'] as const).map(k => {
    const values = [...new Set(geometry.faces.flat())].map(n => points[n][k])
    return (Math.min(...values) + Math.max(...values)) / 2
  })
  constructPoints(points, moving, dsl.fixedPoints, value)
  const movingNames = dependentNames(moving, dsl.fixedPoints)
  const custom = solveCustomPolyhedron(polyhedron, target)
  const sphere = custom.circumsphere && buildCircumsphereVisual(polyhedron, custom.circumsphere)
  const sphereCenterName = sphere ? Object.hasOwn(points, 'O') ? 'O_sphere' : 'O' : undefined
  if (sphere && sphereCenterName) points = { ...points, [sphereCenterName]: sphere.center }
  const plan = dsl.pedagogyPlan, modeled = plan?.subQuestionScopes?.find(scope => scope.modeled)
  const modeledStatement = modeled ? [plan?.sharedStem, plan?.subQuestions?.[modeled.index]].join('\n') : dsl.statement
  const measurements: Measurement[] = []
  const addMetric = (label: string, value: number | undefined, unit?: string) => { if (value !== undefined) measurements.push({ label, value, ...(unit ? { unit } : {}), digits: 6 }) }
  addMetric(custom.isPlaneAngle ? '平面夹角 cosφ' : '二面角 cosφ', custom.dihedralCosine); addMetric(custom.isPlaneAngle ? '平面夹角 φ' : '二面角 φ', custom.dihedralDegrees, '°')
  if (custom.dihedralCosine !== undefined) {
    const requested = detectRequestedAngleMetric(modeledStatement, 'dihedral')
    const prefix = custom.isPlaneAngle ? '平面夹角' : '二面角'
    const sinVal = Math.sqrt(Math.max(0, 1 - custom.dihedralCosine * custom.dihedralCosine))
    if (requested === 'sine') addMetric(`${prefix} sinφ`, sinVal)
    else if (requested === 'tangent' && Math.abs(custom.dihedralCosine) > 1e-6) addMetric(`${prefix} tanφ`, sinVal / custom.dihedralCosine)
  }
  addMetric('线面角 sinα', custom.linePlaneSine); addMetric('线面角 α', custom.linePlaneDegrees, '°')
  if (custom.linePlaneSine !== undefined) {
    const requested = detectRequestedAngleMetric(modeledStatement, 'line_plane_angle')
    const cosVal = Math.sqrt(Math.max(0, 1 - custom.linePlaneSine * custom.linePlaneSine))
    if (requested === 'cosine') addMetric('线面角 cosα', cosVal)
    else if (requested === 'tangent' && cosVal > 1e-6) addMetric('线面角 tanα', custom.linePlaneSine / cosVal)
  }
  addMetric('线线角 cosθ', custom.lineLineCosine); addMetric('线线角 θ', custom.lineLineDegrees, '°')
  if (custom.lineLineCosine !== undefined) {
    const requested = detectRequestedAngleMetric(modeledStatement, 'line_line_angle')
    const sinVal = Math.sqrt(Math.max(0, 1 - custom.lineLineCosine * custom.lineLineCosine))
    if (requested === 'sine') addMetric('线线角 sinθ', sinVal)
    else if (requested === 'tangent' && custom.lineLineCosine > 1e-6) addMetric('线线角 tanθ', sinVal / custom.lineLineCosine)
  }
  addMetric('点面距 d', custom.pointPlaneDistance); addMetric('线面距 d', custom.linePlaneDistance)
  addMetric(custom.volumeVertices?.length ? '子几何体体积 V' : '几何体体积 V', custom.volume)
  addMetric('垂直检验残差', custom.perpendicularResidual)
  if (custom.section) {
    addMetric('截面面积 S', custom.section.area)
    addMetric('周长 L', custom.section.perimeter)
  }
  if (sphere) {
    addMetric('外接球半径 R', sphere.radius)
    addMetric('球径 2R', sphere.radius * 2)
  }
  const stops: ParameterStop[] = []
  if (moving) {
    const statement = modeledStatement
    const { min, max } = dsl.parameter
    stops.push({ value: min, label: min === 0 ? `在 ${moving.from} 点` : '区间起点' })
    if (target.taskType === 'line_plane_angle' && target.line?.some(n => movingNames.has(n)) && custom.plane1 && /最大|最小/.test(statement)) {
      const start = constructPoints(customPolyhedron(geometry).vertices, moving, dsl.fixedPoints, 0)
      const end = constructPoints(customPolyhedron(geometry).vertices, moving, dsl.fixedPoints, 1)
      const [from, to] = target.line
      const u = sub(start[to], start[from]), v = sub(sub(end[to], end[from]), u)
      const n = custom.plane1.unitNormal, a = dot(n, u), b = dot(n, v)
      const c = dot(u, u), d = dot(u, v), e = dot(v, v)
      // For sin²α=(a+bt)²/(c+2dt+et²), extrema occur at the endpoints or these roots.
      const sine = (t: number) => Math.min(1, Math.abs(dot(add(u, scale(v, t)), n)) / norm(add(u, scale(v, t))))
      const candidates = [min, max, -a / b, (a * d - b * c) / (b * d - a * e)].filter(t => Number.isFinite(t) && t >= min && t <= max)
      const largest = !/最小/.test(statement)
      const extreme = candidates.reduce((best, t) => (largest ? sine(t) > sine(best) : sine(t) < sine(best)) ? t : best)
      addMetric(largest ? 'sinα 最大值' : 'sinα 最小值', sine(extreme))
      if (extreme === min) stops[0].label += ' · 取极值'
      else if (extreme !== max) stops.push({ value: extreme, display: Number(extreme.toFixed(6)).toString(), label: '取极值' })
      stops.push({ value: max, label: `${max === 1 ? `在 ${moving.to} 点` : '区间终点'}${extreme === max ? ' · 取极值' : ''}` })
    } else {
      stops.push({ value: max, label: max === 1 ? `在 ${moving.to} 点` : '区间终点' })
    }
  }
  const labels = {
    dihedral: custom.isPlaneAngle ? '平面夹角' : '二面角',
    line_plane_angle: '线面角',
    line_line_angle: '异面直线夹角',
    point_plane_dist: '点面距离',
    line_plane_dist: '线面距离',
    volume: '几何体体积',
    perpendicular: `${custom.perpendicularKind ?? ''}垂直检验`,
    circumsphere: '外接球半径',
    section: '平面截面',
  }
  const planeNames = (['plane1', 'plane2'] as const).filter(k => Boolean(custom[k]))
  const names = [...new Set([...(target.plane1?.points ?? []), ...(target.plane2?.points ?? []), ...(target.line ?? []), ...(target.line2 ?? []), ...(target.point ? [target.point] : []), ...(target.sectionPlane ? [target.sectionPlane.point] : []), ...(custom.circumsphere?.vertices.slice(0, 20) ?? []), ...(custom.volumeVertices?.slice(0, 20) ?? [])])]
  const lines = [...(custom.intersection ? [custom.intersection.names] : []), ...(target.line ? [target.line] : []), ...(target.line2 ? [target.line2] : [])]
  const sphereFormula = sphereCenterName && custom.circumsphere
    ? [...custom.circumsphere.vertices.slice(0, 3).map(n => formatPointNameLatex(sphereCenterName) + formatPointNameLatex(n)), 'R'].join('=') : undefined
  const formula = sphereFormula ?? (custom.isPlaneAngle ? String.raw`\cos\varphi=\frac{|\vec n_1\cdot\vec n_2|}{|\vec n_1||\vec n_2|}`
    : target.taskType === 'dihedral' ? String.raw`\cos\varphi=\frac{\vec u_1\cdot\vec u_2}{|\vec u_1||\vec u_2|}`
    : target.taskType === 'line_plane_angle' ? String.raw`\sin\alpha=\frac{|\vec v\cdot\vec n|}{|\vec v||\vec n|}`
    : target.taskType === 'line_line_angle' ? String.raw`\cos\theta=\frac{|\vec u\cdot\vec v|}{|\vec u||\vec v|}`
    : target.taskType === 'point_plane_dist' || target.taskType === 'line_plane_dist' ? String.raw`d=\frac{|\overrightarrow{XQ}\cdot\vec n|}{|\vec n|}`
    : target.taskType === 'section' ? String.raw`S=\frac12\left|\sum_i\vec{OP_i}\times\vec{OP_{i+1}}\right|`
    : target.taskType === 'volume' ? String.raw`V=\frac{1}{3}Sh`
    : String.raw`\vec u\cdot\vec v=0\quad\text{or}\quad\vec v\parallel\vec n`)
  const parameter = { label: moving ? `动点 ${moving.name} 参数` : '当前空间度量', symbol: moving ? 't' : '', ...dsl.parameter, step: moving ? .001 : 1, default: dsl.parameter.initial, unit: '', location: moving ? `${moving.name} ∈ ${moving.from}${moving.to}` : labels[target.taskType] }
  const makeStep = (i: 0 | 1 | 2): GuideStep => ({ level: i + 1 as GuideLevel, title: dsl.exploration[i].title, question: dsl.exploration[i].question, explanation: dsl.exploration[i].question, formula, directive: { cameraPreset: i === 1 ? 'front' : 'iso', toggleAxes: target.taskType !== 'section' && i === 2, toggleNormals: i === 2 && planeNames.length > 0, highlightPoints: names, highlightPlanes: planeNames, drawAuxLines: lines.map(([from, to]) => ({ from, to, label: formatLineLabel(from, to) })), durationMs: 1200, ...dsl.exploration[i].directive } })
  const steps: [GuideStep, GuideStep, GuideStep] = [makeStep(0), makeStep(1), makeStep(2)]
  const customDefinition: PresetDefinition = { id: 'cube-mnp', number: 0, tab: 0, title: dsl.title, shortTitle: '通用多面体', subtitle: '坐标重构 · 确定性度量 · 三步向量验证', statement: dsl.statement, parameter, stops, steps, extensions: ['先辨认目标平面。', '用向量关系检验观察。'] }
  let hash = 0; for (const ch of JSON.stringify(dsl)) hash = Math.imul(hash, 31) + ch.charCodeAt(0) | 0
  const coordinateNames = [...(sphereCenterName ? [sphereCenterName] : []), ...Object.keys(polyhedron.vertices)]
  return { id: `custom-${hash >>> 0}`, presetId: 'cube-mnp', kind: 'custom_polyhedron', value, title: dsl.title, subtitle: customDefinition.subtitle, parameter, polyhedron, points, movingNames: [...movingNames], originName: geometry.originVertex, origin: points[geometry.originVertex], center: vec(stableCenter[0], stableCenter[1], stableCenter[2]), ...(custom.section ? { section: custom.section } : {}), custom, customTargets: target, ...(sphere ? { sphere, sphereOpacity: .08 } : {}), status: target.taskType === 'perpendicular' ? custom.perpendicular ? '当前坐标满足垂直' : '当前坐标不满足垂直' : labels[target.taskType], tags: ['通用高考多面体', labels[target.taskType], geometry.representative ? '代表性构型' : '题设坐标度量'], statement: dsl.statement, formula, guidance: steps[0].question, demo: steps[1].directive, measurements, coordinateNames, stops, sceneDsl: dsl, pedagogyPlan: dsl.pedagogyPlan, customDefinition }
}
