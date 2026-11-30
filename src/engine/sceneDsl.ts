import { validatePedagogyPlan } from './pedagogyPlan.ts'
import type { PedagogyPlan } from './pedagogyPlan.ts'
export type { PedagogyPlan } from './pedagogyPlan.ts'

import { CUBE } from './scenes.ts'
import { add, cross, distance, dot, lerp, solvePolyhedronSection, solveSphereScene, sub, vec } from './geometryEngine.ts'
import type { CustomPolyhedronInput, Polyhedron, Vec3, VertexDictionary } from './geometryEngine.ts'
import type { DirectorDirective } from './scenes.ts'
import { buildCustomScene, validateCustomDSL } from './customPolyhedron.ts'
import { buildFoldingModel } from './foldingModel.ts'
import { formatLineLabel } from './studentConstruction.ts'
import type { GuideLevel, GuideStep, PresetDefinition, PresetId, PresetSceneModel } from '../data/presets.ts'

export type DslGeometry = { type: 'box'; width: number; depth: number; height: number }
  | { type: 'rhombus'; side: number; angleDegrees: number }
  | { type: 'rectangle'; width: number; depth: number }
  | { type: 'rightTetrahedron'; a: number; b: number }
  | { type: 'squarePyramid'; side: number }
  | CustomPolyhedronInput
export interface DslFixedPoint { name: string; kind: 'lerp'; from: string; to: string; t: number }
export interface DslFoldingMode {
  kind: 'folding'
  hinge: ['B', 'D']
  movingPoints: ['A']
  foldedVertex?: string
  foldDistance?: { to: 'C'; length: number }
  angleTarget?: { point: string; degrees: number }
  perpendicular?: [[string, string], [string, string]]
}
export type DslMode = { kind: 'section'; plane: { kind: 'points'; points: [string, string, string] } | { kind: 'normal'; normal: Vec3; point: string } }
  | DslFoldingMode | { kind: 'sphere' } | { kind: 'custom_polyhedron' }
export interface DslExplorationStep { title: string; question: string; directive?: Omit<DirectorDirective, 'id'> }
export interface SceneDSL {
  pedagogyPlan?: PedagogyPlan
  version: 1; title: string; statement: string; geometry: DslGeometry
  parameter: { min: number; max: number; initial: number }
  fixedPoints: DslFixedPoint[]
  movingPoint?: { name: string; kind: 'lerp'; from: string; to: string }
  mode: DslMode
  exploration: [DslExplorationStep, DslExplorationStep, DslExplorationStep]
}
const obj = (x: unknown, field?: string): Record<string, unknown> => { if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(field ? `${field} 必须是 JSON 对象。` : '配置格式需要调整。'); return x as Record<string, unknown> }
const text = (x: unknown, max = 160) => { if (typeof x !== 'string' || !x.trim() || x.length > max) throw new Error('缺少有效的题干或探究指引。'); return x.trim() }
const number = (x: unknown, min = .25, max = 6) => { if (typeof x !== 'number' || !Number.isFinite(x) || x < min || x > max) throw new Error(`尺寸或参数需在 ${min}～${max} 内。`); return x }
const name = (x: unknown) => { const s = text(x, 10).replaceAll('′', "'"); if (!/^[A-Z][A-Za-z0-9]{0,8}'?$/.test(s)) throw new Error("点名请使用 A、A1、P' 等格式。"); return s }
const digest = (dsl: SceneDSL) => { let h = 2166136261; for (const c of JSON.stringify(dsl)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(16) }
export const DSL_EXPLORATION: SceneDSL['exploration'] = [
  { title: '审题识图', question: '哪些点固定，哪个点随参数改变？先找到题干指定的几何关系。' },
  { title: '辅助构造', question: '试着连接同一表面上的两个已知点，观察构造能否帮助寻找下一交点。' },
  { title: '论证与建系', question: '开启坐标系后，怎样用向量或等距关系检验刚才的观察？' },
]

function boxPoints(dsl: SceneDSL, value: number): VertexDictionary {
  if (dsl.geometry.type !== 'box') throw new Error('截面模式需要长方体。')
  const { width: x, depth: y, height: z } = dsl.geometry
  const points: VertexDictionary = { D: vec(), A: vec(x, 0, 0), B: vec(x, y, 0), C: vec(0, y, 0), D1: vec(0, 0, z), A1: vec(x, 0, z), B1: vec(x, y, z), C1: vec(0, y, z) }
  for (const p of dsl.fixedPoints) {
    if (!Object.hasOwn(points, p.from) || !Object.hasOwn(points, p.to) || Object.hasOwn(points, p.name)) throw new Error('固定点引用或点名重复，请按构造先后定义。')
    points[p.name] = lerp(points[p.from], points[p.to], p.t)
  }
  if (dsl.movingPoint) {
    const p = dsl.movingPoint
    if (!Object.hasOwn(points, p.from) || !Object.hasOwn(points, p.to) || Object.hasOwn(points, p.name) || distance(points[p.from], points[p.to]) < 1e-8) throw new Error('动点路径需要两个不同的已知点，且点名不能重复。')
    points[p.name] = lerp(points[p.from], points[p.to], value)
  }
  return points
}

/** Strict declarative schema: no eval, expressions, arbitrary topology or model-supplied measurements. */
export function validateSceneDSL(input: unknown): SceneDSL {
  const body = obj(input, 'sceneDsl'), g = obj(body.geometry, 'sceneDsl.geometry')
  if (g.type === 'custom_polyhedron') return validateCustomDSL(body)
  const p = obj(body.parameter), m = obj(body.mode)
  if (body.version !== 1) throw new Error('暂不支持此配置版本。')
  let geometry: DslGeometry
  if (g.type === 'box') geometry = { type: g.type, width: number(g.width, .25, 20), depth: number(g.depth, .25, 20), height: number(g.height, .25, 20) }
  else if (g.type === 'rhombus') geometry = { type: g.type, side: number(g.side), angleDegrees: number(g.angleDegrees, 20, 160) }
  else if (g.type === 'rectangle') geometry = { type: g.type, width: number(g.width), depth: number(g.depth) }
  else if (g.type === 'rightTetrahedron') geometry = { type: g.type, a: number(g.a), b: number(g.b) }
  else if (g.type === 'squarePyramid') geometry = { type: g.type, side: number(g.side) }
  else throw new Error('目前支持长方体截面、菱形/矩形沿 BD 翻折、墙角三棱锥与正四棱锥外接球。请将题干调整为其中一种。')
  const section = geometry.type === 'box', folding = geometry.type === 'rectangle' || geometry.type === 'rhombus'
  const fixedFold = folding && m.foldDistance != null
  const fixedSection = section && body.movingPoint == null
  const fixedParameter = fixedSection || (fixedFold && body.movingPoint == null)
  const lineParameter = section || fixedFold
  const min = fixedParameter ? 0 : number(p.min, lineParameter ? 0 : folding ? 15 : .3, lineParameter ? 1 : folding ? 180 : 6)
  const max = fixedParameter ? 0 : number(p.max, min, lineParameter ? 1 : folding ? 180 : 6)
  if (max - min < .01 && !fixedParameter) throw new Error('参数区间需要保留可探索的范围。')
  const parameter = { min, max, initial: number(p.initial, min, max) }
  if (!Array.isArray(body.fixedPoints) || body.fixedPoints.length > 8) throw new Error('最多支持 8 个线段比例固定点。')
  const fixedPoints = body.fixedPoints.map(x => { const d = obj(x); if (d.kind !== 'lerp') throw new Error('固定点只支持线段比例构造。'); return { name: name(d.name), kind: 'lerp' as const, from: name(d.from), to: name(d.to), t: number(d.t, 0, 1) } })
  let mode: DslMode, movingPoint: SceneDSL['movingPoint']
  if (section && m.kind === 'section') {
    const plane = obj(m.plane)
    if (plane.kind === 'points' && Array.isArray(plane.points) && plane.points.length === 3) mode = { kind: 'section', plane: { kind: 'points', points: plane.points.map(name) as [string, string, string] } }
    else if (plane.kind === 'normal') { const n = obj(plane.normal); mode = { kind: 'section', plane: { kind: 'normal', point: name(plane.point), normal: vec(number(n.x, -100, 100), number(n.y, -100, 100), number(n.z, -100, 100)) } } }
    else throw new Error('请用三个不共线点或法向量与过点定义截面。')
  } else if (folding && m.kind === 'folding') {
    if (!Array.isArray(m.hinge) || [...m.hinge].sort().join() !== 'B,D' || JSON.stringify(m.movingPoints) !== '["A"]') throw new Error('翻折须以 BD 为折痕、A 为翻折前的顶点。')
    mode = { kind: 'folding', hinge: ['B', 'D'], movingPoints: ['A'] }
    if (m.foldedVertex != null) mode.foldedVertex = name(m.foldedVertex)
    if (m.foldDistance != null) {
      const length = obj(m.foldDistance)
      if (length.to !== 'C') throw new Error('请用翻折后顶点到 C 的距离约束折叠姿态。')
      mode.foldDistance = { to: 'C', length: number(length.length, 0, 20) }
    }
    if (m.angleTarget != null) {
      const target = obj(m.angleTarget)
      if (!fixedFold || body.movingPoint == null) throw new Error('求线段动点的目标二面角时须先锁定翻折姿态。')
      mode.angleTarget = { point: name(target.point), degrees: number(target.degrees, 0, 180) }
    }
    if (m.perpendicular != null) {
      const lines = m.perpendicular
      if (!Array.isArray(lines) || lines.length !== 2 || !lines.every(pair => Array.isArray(pair) && pair.length === 2)) throw new Error('垂直检验须引用两条直线。')
      mode.perpendicular = lines.map(pair => pair.map(name)) as DslFoldingMode['perpendicular']
    }
  } else if (!section && !folding && m.kind === 'sphere') mode = { kind: 'sphere' }
  else throw new Error('几何体与截面/翻折/外接球模式不匹配。')
  if ((section || fixedFold) && body.movingPoint != null) {
    const moving = obj(body.movingPoint)
    if (moving.kind !== 'lerp') throw new Error('动点需在线段上参数化。')
    movingPoint = { name: name(moving.name), kind: 'lerp', from: name(moving.from), to: name(moving.to) }
    if (mode.kind === 'folding' && mode.angleTarget && mode.angleTarget.point !== movingPoint.name) throw new Error('目标二面角必须引用所声明的线段动点。')
  }
  if ((!section && !folding && fixedPoints.length) || (body.movingPoint != null && !movingPoint)) throw new Error('此构型无法同时控制该动点，请明确翻折姿态和动点路径。')
  if (!Array.isArray(body.exploration) || body.exploration.length !== 3) throw new Error('需要完整的三步探究指引。')
  const exploration = body.exploration.map(x => { const step = obj(x); return { title: text(step.title, 32), question: text(step.question, 240) } }) as SceneDSL['exploration']
  const dsl: SceneDSL = { pedagogyPlan: validatePedagogyPlan(body.pedagogyPlan), version: 1, title: text(body.title, 80), statement: text(body.statement, 4000), geometry, parameter, fixedPoints, ...(movingPoint ? { movingPoint } : {}), mode, exploration }
  // For a plane through two fixed points and ONE linear moving point its normal is affine in t.
  // Check the analytic minimum of |normal(t)| as well as endpoints, catching unsampled collinearity.
  const samples = [min, parameter.initial, max]
  if (mode.kind === 'section') {
    const start = boxPoints(dsl, min), end = boxPoints(dsl, max)
    if (mode.plane.kind === 'points') {
      if (new Set(mode.plane.points).size !== 3 || mode.plane.points.some(n => !Object.hasOwn(start, n))) throw new Error('截面三点需为不同的已知点。')
      const normal = (points: VertexDictionary) => { const [a, b, c] = mode.plane.kind === 'points' ? mode.plane.points.map(n => points[n]) : []; return cross(sub(b, a), sub(c, a)) }
      const a = normal(start), delta = sub(normal(end), a), squared = dot(delta, delta)
      if (squared > 0) samples.push(min + (max - min) * Math.max(0, Math.min(1, -dot(a, delta) / squared)))
    }
  }
  for (const sample of samples) buildSceneDSL(dsl, sample)
  for (const step of buildSceneDSL(dsl, parameter.initial).customDefinition!.steps) {
    const target = buildSceneDSL(dsl, step.directive.setParamValue ?? parameter.initial)
    if (!target.measurements.every(x => Number.isFinite(x.value))) throw new Error('此配置产生退化计算，请调整尺寸或动点路径。')
  }
  return dsl
}

export function buildSceneDSL(dsl: SceneDSL, value: number): PresetSceneModel {
  if (dsl.geometry.type === 'custom_polyhedron') {
    return buildCustomScene(dsl, value)
  }
  const { min, max } = dsl.parameter
  if (!Number.isFinite(value) || value < min - 1e-10 || value > max + 1e-10) throw new Error('参数超出本题定义域。')
  value = Math.min(max, Math.max(min, value))
  if (dsl.mode.kind === 'folding' && (dsl.geometry.type === 'rectangle' || dsl.geometry.type === 'rhombus')) {
    return buildFoldingModel(dsl, dsl.geometry, dsl.mode, value, `dsl-${digest(dsl)}`)
  }
  const g = dsl.geometry, kind = dsl.mode.kind
  let points: VertexDictionary, polyhedron: Polyhedron, center = vec(), originName = 'D'
  let section: PresetSceneModel['section'], sphere: PresetSceneModel['sphere']
  let presetId: PresetId, movingNames: string[], measurements: PresetSceneModel['measurements'], status: string
  if (g.type === 'box' && dsl.mode.kind === 'section') {
    points = boxPoints(dsl, value)
    const baseNames = Object.keys(CUBE.vertices)
    polyhedron = { vertices: Object.fromEntries(baseNames.map(n => [n, points[n]])), edges: CUBE.edges, faces: CUBE.faces }
    const plane = dsl.mode.plane
    section = solvePolyhedronSection(polyhedron, plane.kind === 'points' ? { kind: 'points', points: plane.points.map(n => points[n]) as [Vec3, Vec3, Vec3] } : { kind: 'normal', point: points[plane.point], normal: plane.normal })
    center = vec(g.width / 2, g.depth / 2, g.height / 2); presetId = 'cube-mnp'; movingNames = dsl.movingPoint ? [dsl.movingPoint.name] : []
    measurements = [{ label: '面积 S', value: section.area }, { label: '周长 L', value: section.perimeter }]; status = section.shape
  } else if ((g.type === 'rightTetrahedron' || g.type === 'squarePyramid') && dsl.mode.kind === 'sphere') {
    const right = g.type === 'rightTetrahedron'
    const vertices: VertexDictionary = right ? { P: vec(), A: vec(g.a, 0, 0), B: vec(0, g.b, 0), C: vec(0, 0, value) } : { A: vec(g.side / 2, g.side / 2, 0), B: vec(-g.side / 2, g.side / 2, 0), C: vec(-g.side / 2, -g.side / 2, 0), D: vec(g.side / 2, -g.side / 2, 0), P: vec(0, 0, value) }
    const base = right ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D']
    polyhedron = { vertices, edges: right ? [['P', 'A'], ['P', 'B'], ['P', 'C'], ['A', 'B'], ['B', 'C'], ['C', 'A']] : [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'A'], ['P', 'A'], ['P', 'B'], ['P', 'C'], ['P', 'D']], faces: right ? [['A', 'B', 'C'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'A']] : [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']] }
    sphere = solveSphereScene({ vertices, baseFace: base, completeRightTetrahedron: right })
    points = { ...vertices, O: sphere.center, O1: sphere.baseCenter, ...(right ? { T: add(add(vertices.A, vertices.B), vertices.C) } : {}) }
    center = sphere.center; originName = right ? 'P' : 'O1'; presetId = right ? 'corner-sphere' : 'pyramid-sphere'; movingNames = [right ? 'C' : 'P']
    measurements = [{ label: '半径 R', value: sphere.radius }, { label: right ? '直径 PT' : '球心 z_O', value: right ? sphere.radius * 2 : sphere.center.z }]; status = `R ≈ ${sphere.radius.toFixed(4)}`
  } else throw new Error('配置模式不受支持。')
  const parameter = { label: kind === 'section' ? dsl.movingPoint ? '动点参数' : '固定截面' : '竖直高度', symbol: kind === 'section' ? dsl.movingPoint ? 't' : '' : 'h', min, max, default: dsl.parameter.initial, step: .001, unit: '', location: kind === 'section' ? dsl.movingPoint ? `${dsl.movingPoint.name} ∈ ${dsl.movingPoint.from}${dsl.movingPoint.to}` : '题设固定平面' : '高度参数 h' }
  const highlights = kind === 'section' ? dsl.mode.kind === 'section' ? dsl.mode.plane.kind === 'points' ? dsl.mode.plane.points : [dsl.mode.plane.point] : [] : ['O', 'O1', 'A']
  const lines = kind === 'section' ? highlights.slice(1).map(n => [highlights[0], n]) : g.type === 'rightTetrahedron' ? [['P', 'T']] : [['O', 'O1'], ['O1', 'A']]
  const targets = [dsl.parameter.initial, (min + max) / 2, dsl.parameter.initial]
  const formula = kind === 'section' ? String.raw`\vec n\cdot(\vec X-\vec P)=0` : 'OA=OB=OC=OP=R'
  const makeStep = (i: 0 | 1 | 2): GuideStep => { const step = dsl.exploration[i]; return { level: i + 1 as GuideLevel, title: step.title, question: step.question, explanation: step.question, formula,
    directive: { cameraPreset: i === 1 ? 'front' as const : 'iso' as const, setParamValue: targets[i], toggleAxes: i === 2, durationMs: 1200, highlightPoints: highlights,
      drawAuxLines: lines.filter(([a, b]) => a !== b).map(([from, to]) => ({ from, to, label: formatLineLabel(from, to) })), showCompletionBox: g.type === 'rightTetrahedron' && i > 0 } } }
  const steps: [GuideStep, GuideStep, GuideStep] = [makeStep(0), makeStep(1), makeStep(2)]
  const customDefinition: PresetDefinition = { id: presetId, number: 0, tab: kind === 'section' ? 0 : 2, title: dsl.title, shortTitle: 'AI 重构实验室', subtitle: '从题干重构，用确定性引擎检验每一次观察。', statement: dsl.statement, parameter, stops: targets.filter((t, i, a) => a.indexOf(t) === i).map((t, i) => ({ value: t, label: i ? '对比位置' : '题设位置' })), steps, extensions: ['继续观察同一表面上的点。', '用坐标验证你的构造。'] }
  return { id: `dsl-${digest(dsl)}`, presetId, kind, value, title: dsl.title, subtitle: customDefinition.subtitle, parameter, polyhedron, points, movingNames, originName, origin: points[originName] ?? vec(), center, section, sphere, sphereOpacity: .055, status, tags: ['AI 题干重构', geometryLabel(g), status], statement: dsl.statement, formula, guidance: steps[0].question, demo: steps[1].directive, measurements, coordinateNames: [...new Set([...movingNames, ...dsl.fixedPoints.map(p => p.name), ...(kind === 'section' ? highlights : []), ...(sphere ? ['O'] : [])])], stops: customDefinition.stops, sceneDsl: dsl, pedagogyPlan: dsl.pedagogyPlan, customDefinition }
}
function geometryLabel(g: DslGeometry) { return g.type === 'box' ? `${g.width} × ${g.depth} × ${g.height}` : g.type === 'rectangle' ? `${g.width} × ${g.depth} 矩形` : g.type === 'rhombus' ? `边长 ${g.side} · ${g.angleDegrees}°` : g.type === 'rightTetrahedron' ? `PA=${g.a} · PB=${g.b}` : g.type === 'squarePyramid' ? `底边 ${g.side}` : '通用多面体' }
