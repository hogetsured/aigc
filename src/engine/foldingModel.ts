import { distance, dot, lerp, solveFoldingScene, sub, unit, vec } from './geometryEngine.ts'
import type { Vec3, VertexDictionary } from './geometryEngine.ts'
import type { DslFoldingMode, DslGeometry, SceneDSL } from './sceneDsl.ts'
import type { GuideLevel, GuideStep, ParameterStop, PresetDefinition, PresetSceneModel } from '../data/presets.ts'
import type { SceneModel } from './scenes.ts'

type FoldGeometry = Extract<DslGeometry, { type: 'rectangle' | 'rhombus' }>

function angleOfRay(p: Vec3) {
  return Math.hypot(p.y, p.z) > 1e-9 ? Math.atan2(Math.abs(p.z), p.y) * 180 / Math.PI : undefined
}

/** With BD on the x-axis, the transverse projection is (y,z). Intersect the
 * projected segment with either ray forming the prescribed angle with +y. */
function solveAngleParameters(a: Vec3, b: Vec3, degrees: number, min: number, max: number): { values: number[]; continuous: boolean } {
  const alpha = degrees * Math.PI / 180
  const values: number[] = []
  let continuous = false
  for (const sign of [1, -1]) {
    const cross = (p: Vec3) => p.z * Math.cos(alpha) - sign * p.y * Math.sin(alpha)
    const start = cross(a), end = cross(b)
    if (Math.abs(end - start) < 1e-10) {
      if (Math.abs(start) < 1e-10 && [min, max].some(t => Math.abs((angleOfRay(lerp(a, b, t)) ?? -360) - degrees) < 1e-7)) continuous = true
      continue
    }
    const t = start / (start - end)
    if (t < min - 1e-9 || t > max + 1e-9) continue
    const clamped = Math.max(min, Math.min(max, t))
    const angle = angleOfRay(lerp(a, b, clamped))
    if (angle !== undefined && Math.abs(angle - degrees) < 1e-7 && values.every(value => Math.abs(value - clamped) > 1e-9)) values.push(clamped)
  }
  return { values, continuous }
}

export function buildFoldingModel(dsl: SceneDSL, g: FoldGeometry, mode: DslFoldingMode, value: number, id: string): PresetSceneModel {
  const diagonal = g.type === 'rhombus' ? 2 * g.side * Math.sin(g.angleDegrees * Math.PI / 360) : Math.hypot(g.width, g.depth)
  const altitude = g.type === 'rhombus' ? g.side * Math.cos(g.angleDegrees * Math.PI / 360) : g.width * g.depth / diagonal
  const projection = g.type === 'rhombus' ? 0 : (g.width ** 2 - g.depth ** 2) / (2 * diagonal)
  const { min, max, initial } = dsl.parameter
  const folded = mode.foldedVertex ?? 'A'
  if (['B', 'C', 'D'].includes(folded)) throw new Error('翻折后顶点不能与 B、C、D 重名。')
  const source: VertexDictionary = { B: vec(diagonal / 2, 0, 0), D: vec(-diagonal / 2, 0, 0), C: vec(projection, altitude, 0), [folded]: vec(-projection, altitude, 0) }
  let theta = value
  if (mode.foldDistance) {
    const cosine = 1 - (mode.foldDistance.length ** 2 - (2 * projection) ** 2) / (2 * altitude ** 2)
    if (cosine < -1 - 1e-9 || cosine > 1 + 1e-9) throw new Error('题设距离无法由当前矩形或菱形沿 BD 翻折得到。')
    theta = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI
  }
  const folding = solveFoldingScene({ points: source, movingPoints: [folded], hinge: [source.D, source.B], angleDegrees: theta, fixedReference: source.C, movingReference: folded, armLength: .65 })
  const points = { ...folding.points }
  const reserved = new Set([folded, 'A', 'B', 'C', 'D', ...dsl.fixedPoints.map(p => p.name), ...(dsl.movingPoint ? [dsl.movingPoint.name] : [])])
  const fresh = (base: string) => {
    let n = base
    for (let i = 1; reserved.has(n); i++) n = base + i
    reserved.add(n)
    return n
  }
  const originName = fresh('O')
  const namedPoint = (n: string) => {
    if (!Object.hasOwn(points, n)) throw new Error(`翻折构造引用未知点 ${n}。`)
    return points[n]
  }
  for (const p of dsl.fixedPoints) {
    if (Object.hasOwn(points, p.name)) throw new Error('题设比例点与已有顶点重名。')
    points[p.name] = lerp(namedPoint(p.from), namedPoint(p.to), p.t)
  }
  const moving = dsl.movingPoint
  if (moving) {
    if (Object.hasOwn(points, moving.name) || distance(namedPoint(moving.from), namedPoint(moving.to)) < 1e-9) throw new Error('动点路径退化或点名重复。')
    points[moving.name] = lerp(points[moving.from], points[moving.to], value)
  }
  points[originName] = vec()
  let foldedArm = folded, fixedArm = 'C'
  if (g.type === 'rectangle') {
    foldedArm = fresh(reserved.has('E') ? 'U' : 'E')
    fixedArm = fresh(reserved.has('F') ? 'V' : 'F')
    points[foldedArm] = vec(0, points[folded].y * .35, points[folded].z * .35)
    points[fixedArm] = vec(0, altitude * .35, 0)
  }
  const measurements: PresetSceneModel['measurements'] = [
    { label: `二面角 ${folded}-BD-C`, value: folding.dihedralDegrees, unit: '°', digits: 1 },
    { label: folded + 'C', value: distance(points[folded], points.C) },
  ]
  const featureLines: NonNullable<SceneModel['featureLines']>[number][] = []
  const movingAngle = mode.angleTarget && moving ? angleOfRay(points[moving.name]) : undefined
  const movingDihedral: SceneModel['movingDihedral'] = mode.angleTarget && moving ? {
    label: `${moving.name}-BD-C`,
    angle: movingAngle === undefined ? undefined : solveFoldingScene({
      points: { [moving.name]: points[moving.name] }, movingPoints: [moving.name], hinge: folding.hinge,
      angleDegrees: 0, fixedReference: points.C, movingReference: moving.name, armLength: .65,
    }),
  } : undefined
  const stops: ParameterStop[] = []
  let solved: number | undefined
  let targetStatus: string | undefined
  if (moving) {
    featureLines.push({ from: moving.from, to: moving.to, color: '#818CF8' })
    stops.push({ value: min, label: min === 0 ? moving.from : '起点' }, { value: max, label: max === 1 ? moving.to : '终点' })
    if (mode.angleTarget) {
      if (movingAngle !== undefined) measurements.push({ label: `二面角 ${moving.name}-BD-C`, value: movingAngle, unit: '°', digits: 2 })
      const { values, continuous } = solveAngleParameters(points[moving.from], points[moving.to], mode.angleTarget.degrees, min, max)
      solved = continuous ? undefined : values[0]
      targetStatus = continuous ? `目标 ${mode.angleTarget.degrees}° 有多个解` : values.length ? `目标 ${mode.angleTarget.degrees}° 可达` : `线段上无法达到 ${mode.angleTarget.degrees}°`
      for (const t of continuous ? [] : values) {
        const label = `达到 ${mode.angleTarget.degrees}°`
        const endpoint = stops.find(stop => Math.abs(stop.value - t) < 1e-9)
        if (endpoint) endpoint.label = label
        else stops.push({ value: t, display: Number(t.toFixed(6)).toString(), label })
      }
    }
  }
  if (mode.perpendicular) {
    const [one, two] = mode.perpendicular.map(([a, b]) => unit(sub(namedPoint(b), namedPoint(a))))
    measurements.push({ label: '垂直检验残差', value: Math.abs(dot(one, two)), digits: 6 })
    featureLines.push(...mode.perpendicular.map(([from, to]) => ({ from, to, color: '#38BDF8' })))
  }
  const parameter = {
    min, max, default: initial, symbol: moving ? 't' : mode.foldDistance ? '' : 'θ',
    label: moving ? `动点 ${moving.name} 参数` : mode.foldDistance ? '固定翻折姿态' : '二面角',
    step: moving ? .001 : .5, unit: moving || mode.foldDistance ? '' : '°',
    location: moving ? `${moving.name} ∈ ${moving.from}${moving.to}` : '沿 BD 翻折',
  }
  const formula = '\\theta=\\angle ' + foldedArm + originName + fixedArm
  const angleLines = [[originName, foldedArm], [originName, fixedArm]]
  const targetValues = [initial, moving ? (min + max) / 2 : mode.foldDistance ? initial : Math.max(min, Math.min(max, 90)), solved ?? initial]
  const makeStep = (index: 0 | 1 | 2): GuideStep => {
    const { title, question } = dsl.exploration[index]
    const proof = index === 0 && mode.perpendicular
    const lines = proof || (movingDihedral && moving ? [[moving.from, moving.to]] : angleLines)
    return {
      level: (index + 1) as GuideLevel, title, question, explanation: question, formula,
      directive: {
        cameraPreset: index === 1 ? 'front' : 'iso', toggleAxes: index === 2, setParamValue: targetValues[index], durationMs: 1200,
        highlightPoints: [...new Set([...lines.flat(), ...(moving ? [moving.name] : []), ...dsl.fixedPoints.map(p => p.name)])],
        drawAuxLines: lines.map(([from, to]) => ({ from, to, label: from + to })),
      },
    }
  }
  const steps: PresetDefinition['steps'] = [makeStep(0), makeStep(1), makeStep(2)]
  if (!moving && !mode.foldDistance) {
    for (const t of new Set(targetValues)) stops.push({ value: t, label: t === initial ? '题设位置' : '对比位置' })
  }
  stops.sort((a, b) => a.value - b.value)
  const subtitle = moving ? '固定折叠姿态，沿题设路径移动动点。' : '沿 BD 翻折，观察两个半平面的夹角。'
  const customDefinition: PresetDefinition = {
    id: 'rhombus-fold', number: 0, tab: 1, title: dsl.title, shortTitle: '翻折实验室', subtitle, statement: dsl.statement,
    parameter, stops, steps, extensions: ['观察与折痕垂直的截面。', '用向量检验两条直线。'],
  }
  const status = moving && mode.angleTarget ? movingAngle === undefined ? '动点在折痕上' : `${movingAngle.toFixed(2)}°` : `${theta.toFixed(1)}°`
  return {
    id, presetId: 'rhombus-fold', kind: 'folding', title: dsl.title, subtitle, value, parameter, points, folding, movingDihedral, featureLines,
    polyhedron: { vertices: folding.points, edges: [[folded, 'B'], [folded, 'D'], ['B', 'C'], ['C', 'D'], ['B', 'D']], faces: [[folded, 'B', 'D'], ['C', 'B', 'D']] },
    movingNames: moving ? [moving.name] : mode.foldDistance ? [] : [folded], originName, origin: points[originName], center: vec(0, 0, altitude / 3),
    status, tags: ['AI 题干重构', g.type === 'rectangle' ? '矩形翻折' : '菱形翻折', `折叠二面角 ${theta.toFixed(1)}°`, ...(targetStatus ? [targetStatus] : [])],
    statement: dsl.statement, formula, guidance: steps[0].question, demo: steps[1].directive, measurements,
    coordinateNames: [...new Set([folded, ...dsl.fixedPoints.map(p => p.name), ...(moving ? [moving.name] : [])])],
    stops, sceneDsl: dsl, pedagogyPlan: dsl.pedagogyPlan, customDefinition,
  }
}
