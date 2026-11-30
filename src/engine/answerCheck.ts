import { normalizeStudentBoundExpr } from '../../shared/surfaceBoundsCheck.ts'
import { compileSurfaceExpr } from '../../shared/surfaceMath.ts'
import { solveGeneralRevolution, solveRevolutionSolid } from '../../shared/surfaceCompiler.ts'
import type { SurfaceDSL } from '../../shared/surfaceCompiler.ts'
import type { PresetSceneModel } from '../data/presets.ts'

export interface VerifiableTarget {
  id: string
  label: string
  expected: number
  kind: 'cosine' | 'sine' | 'tangent' | 'distance' | 'area' | 'volume' | 'radius' | 'angle_deg'
  unit?: string
  scaleDependent?: boolean
  representativeOnly?: boolean
}

export type AngleMetricKind = 'cosine' | 'sine' | 'tangent' | 'angle_deg'
type AngleTaskType = 'dihedral' | 'line_plane_angle' | 'line_line_angle'

const TASK_AFFINITY: Record<AngleTaskType, RegExp> = {
  dihedral: /二面角|平面.*(?:夹角|所成)|两面.*(?:夹角|所成)|面.*与.*面.*(?:夹角|所成)/,
  line_plane_angle: /线面角|(?:直线|侧棱|棱|[A-Z][0-9₁₂]*[A-Z][0-9₁₂]*).*与.*(?:平面|底面|侧面|面).*(?:所成|夹角)/,
  line_line_angle: /异面|线线角|(?:直线|侧棱|棱).*与.*(?:直线|侧棱|棱).*(?:所成|夹角)/,
}

function lastMatchIndex(text: string, pattern: RegExp): number {
  let last = -1
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const re = new RegExp(pattern.source, flags)
  for (const match of text.matchAll(re)) {
    if (match.index !== undefined) last = match.index
  }
  return last
}

function parseMetricFromPhrase(phrase: string): AngleMetricKind | null {
  const cosIdx = lastMatchIndex(phrase, /(?:余弦|\\cos|\bcos\b)/gi)
  const sinIdx = lastMatchIndex(phrase, /(?:正弦|\\sin|\bsin\b)/gi)
  const tanIdx = lastMatchIndex(phrase, /(?:正切|\\tan|\btan\b)/gi)
  const bestIdx = Math.max(cosIdx, sinIdx, tanIdx)
  if (bestIdx >= 0) {
    if (bestIdx === tanIdx) return 'tangent'
    if (bestIdx === sinIdx) return 'sine'
    return 'cosine'
  }
  if (/(?:所成(?:的)?(?:锐|钝)?角|夹角|二面角|线面角|线线角|角度|度数|多少度|角的大小|的大小)/.test(phrase)) {
    return 'angle_deg'
  }
  return null
}

/**
 * Inspect a question or problem statement to determine which angle quantity
 * the student is expected to submit (`cosine`, `sine`, `tangent`, or `angle_deg`).
 */
export function detectRequestedAngleMetric(text: string | undefined, taskType: AngleTaskType): AngleMetricKind | null {
  const normalized = text?.trim()
  if (!normalized) return null
  const clauses = normalized
    .split(/[。！？；;\n]+/)
    .map(c => c.trim())
    .filter(Boolean)
  if (!clauses.length) return null

  const questionVerbRe = /(?:求(?!证)|计算|算出|是多少|多大|多少度|试问|问)/
  const explicitQuestions = clauses.filter(c => questionVerbRe.test(c) || /[?？]$/.test(c))
  const candidates = explicitQuestions.length > 0 ? explicitQuestions : clauses
  const affinityRe = TASK_AFFINITY[taskType]

  const extractAskedPhrase = (clause: string) => {
    const askRe = /(?:并)?(?:求(?!证)|计算|算出|试问|问)/g
    let lastEnd = -1
    for (const m of clause.matchAll(askRe)) {
      if (m.index !== undefined) lastEnd = m.index + m[0].length
    }
    return lastEnd >= 0 ? clause.slice(lastEnd).trim() : clause
  }

  const ordered = [
    ...candidates.filter(c => affinityRe.test(extractAskedPhrase(c)) || affinityRe.test(c)).toReversed(),
    ...candidates.filter(c => !affinityRe.test(extractAskedPhrase(c)) && !affinityRe.test(c)).toReversed(),
  ]

  for (const clause of ordered) {
    const metric = parseMetricFromPhrase(extractAskedPhrase(clause))
    if (metric) return metric
  }
  return null
}

export type AnswerCheckResult =
  | { status: 'invalid'; error: string }
  | {
      status: 'match' | 'mismatch'
      studentValue: number
      expectedValue: number
      diagnostics: string[]
    }

export function extractPolyhedronTargets(model: PresetSceneModel, activeQuestionText?: string): VerifiableTarget[] {
  const targets: VerifiableTarget[] = []
  const customGeo = model.sceneDsl?.geometry.type === 'custom_polyhedron' ? model.sceneDsl.geometry : undefined
  const representative = Boolean(customGeo?.representative)
  const hasNonScaleAssumption = Boolean(customGeo?.assumptions.some(note => /(投影|顶点|位置|角度|夹角|垂直|高|标号)/.test(note)))
  const mark = (target: VerifiableTarget): VerifiableTarget => {
    const scaleDependent = ['distance', 'area', 'volume', 'radius'].includes(target.kind)
    const representativeOnly = representative && (hasNonScaleAssumption || scaleDependent)
    return {
      ...target,
      ...(scaleDependent ? { scaleDependent: true } : {}),
      ...(representativeOnly ? { representativeOnly: true } : {}),
    }
  }
  const modeledScope = model.pedagogyPlan?.subQuestionScopes?.find(scope => scope.modeled)
  const modeledSubQuestion = modeledScope ? model.pedagogyPlan?.subQuestions?.[modeledScope.index] : undefined
  const resolveAngleMetric = (taskType: AngleTaskType, fallback: AngleMetricKind): AngleMetricKind => {
    const affinity = TASK_AFFINITY[taskType]
    const subQuestions = model.pedagogyPlan?.subQuestions ?? []
    const matchingSub = subQuestions.find(q => affinity.test(q))
    const sources = [activeQuestionText, modeledSubQuestion, matchingSub, model.statement]
    for (const source of sources) {
      const detected = detectRequestedAngleMetric(source, taskType)
      if (detected) return detected
    }
    return fallback
  }

  if (model.custom) {
    if (typeof model.custom.dihedralCosine === 'number' && Number.isFinite(model.custom.dihedralCosine)) {
      const cosVal = Math.max(-1, Math.min(1, model.custom.dihedralCosine))
      const sinVal = Math.sqrt(Math.max(0, 1 - cosVal * cosVal))
      const degVal = typeof model.custom.dihedralDegrees === 'number' && Number.isFinite(model.custom.dihedralDegrees)
        ? model.custom.dihedralDegrees
        : Math.acos(cosVal) * 180 / Math.PI
      const prefix = model.custom.isPlaneAngle ? '两平面夹角' : '二面角'
      let metric = resolveAngleMetric('dihedral', 'cosine')
      if (metric === 'tangent' && Math.abs(cosVal) <= 1e-6) metric = 'angle_deg'
      if (metric === 'angle_deg') {
        targets.push(mark({ id: 'dihedral-deg', label: `${prefix}大小 θ（°）`, expected: degVal, kind: 'angle_deg', unit: '°' }))
      } else if (metric === 'sine') {
        targets.push(mark({ id: 'dihedral-sin', label: `${prefix}正弦值 sinθ`, expected: sinVal, kind: 'sine' }))
      } else if (metric === 'tangent') {
        targets.push(mark({ id: 'dihedral-tan', label: `${prefix}正切值 tanθ`, expected: sinVal / cosVal, kind: 'tangent' }))
      } else {
        targets.push(mark({ id: 'dihedral-cos', label: `${prefix}余弦值 cosθ`, expected: cosVal, kind: 'cosine' }))
      }
    }
    if (typeof model.custom.linePlaneSine === 'number' && Number.isFinite(model.custom.linePlaneSine)) {
      const sinVal = Math.max(0, Math.min(1, model.custom.linePlaneSine))
      const cosVal = Math.sqrt(Math.max(0, 1 - sinVal * sinVal))
      const degVal = typeof model.custom.linePlaneDegrees === 'number' && Number.isFinite(model.custom.linePlaneDegrees)
        ? model.custom.linePlaneDegrees
        : Math.asin(sinVal) * 180 / Math.PI
      let metric = resolveAngleMetric('line_plane_angle', 'sine')
      if (metric === 'tangent' && cosVal <= 1e-6) metric = 'angle_deg'
      if (metric === 'angle_deg') {
        targets.push(mark({ id: 'lp-deg', label: '线面角大小 α（°）', expected: degVal, kind: 'angle_deg', unit: '°' }))
      } else if (metric === 'cosine') {
        targets.push(mark({ id: 'lp-cos', label: '线面角余弦值 cosα', expected: cosVal, kind: 'cosine' }))
      } else if (metric === 'tangent') {
        targets.push(mark({ id: 'lp-tan', label: '线面角正切值 tanα', expected: sinVal / cosVal, kind: 'tangent' }))
      } else {
        targets.push(mark({ id: 'lp-sin', label: '线面角正弦值 sinα', expected: sinVal, kind: 'sine' }))
      }
    }
    if (typeof model.custom.lineLineCosine === 'number' && Number.isFinite(model.custom.lineLineCosine)) {
      const cosVal = Math.max(0, Math.min(1, model.custom.lineLineCosine))
      const sinVal = Math.sqrt(Math.max(0, 1 - cosVal * cosVal))
      const degVal = typeof model.custom.lineLineDegrees === 'number' && Number.isFinite(model.custom.lineLineDegrees)
        ? model.custom.lineLineDegrees
        : Math.acos(cosVal) * 180 / Math.PI
      let metric = resolveAngleMetric('line_line_angle', 'cosine')
      if (metric === 'tangent' && cosVal <= 1e-6) metric = 'angle_deg'
      if (metric === 'angle_deg') {
        targets.push(mark({ id: 'll-deg', label: '异面直线夹角 θ（°）', expected: degVal, kind: 'angle_deg', unit: '°' }))
      } else if (metric === 'sine') {
        targets.push(mark({ id: 'll-sin', label: '异面直线夹角正弦值 sinθ', expected: sinVal, kind: 'sine' }))
      } else if (metric === 'tangent') {
        targets.push(mark({ id: 'll-tan', label: '异面直线夹角正切值 tanθ', expected: sinVal / cosVal, kind: 'tangent' }))
      } else {
        targets.push(mark({ id: 'll-cos', label: '异面直线夹角余弦值 cosθ', expected: cosVal, kind: 'cosine' }))
      }
    }
    if (typeof model.custom.pointPlaneDistance === 'number' && Number.isFinite(model.custom.pointPlaneDistance)) {
      targets.push(mark({ id: 'pp-dist', label: '点到平面距离 d', expected: model.custom.pointPlaneDistance, kind: 'distance' }))
    }
    if (typeof model.custom.linePlaneDistance === 'number' && Number.isFinite(model.custom.linePlaneDistance)) {
      targets.push(mark({ id: 'lp-dist', label: '线面距离 d', expected: model.custom.linePlaneDistance, kind: 'distance' }))
    }
    if (typeof model.custom.volume === 'number' && Number.isFinite(model.custom.volume)) {
      targets.push(mark({ id: 'volume', label: '几何体体积 V', expected: model.custom.volume, kind: 'volume' }))
    }
    if (typeof model.custom.circumsphere?.radius === 'number' && Number.isFinite(model.custom.circumsphere.radius)) {
      targets.push(mark({ id: 'circum-r', label: '外接球半径 R', expected: model.custom.circumsphere.radius, kind: 'radius' }))
    }
  }

  if (model.section && model.section.kind === 'polygon' && Number.isFinite(model.section.area)) {
    targets.push(mark({
      id: 'section-area',
      label: `当前截面（${model.section.shape}）面积 S`,
      expected: model.section.area,
      kind: 'area',
    }))
    return targets
  }

  if (model.custom) return targets

  if (model.sphere && Number.isFinite(model.sphere.radius)) {
    targets.push({ id: 'sphere-r', label: '外接球半径 R', expected: model.sphere.radius, kind: 'radius' })
    return targets
  }

  if (model.folding && model.measurements.length > 0) {
    const primary = model.measurements.find(m => m.unit !== '°') ?? model.measurements[0]
    if (Number.isFinite(primary.value)) {
      const kind: VerifiableTarget['kind'] = primary.unit === '°' ? 'angle_deg'
        : primary.label.includes('体积') ? 'volume'
          : 'distance'
      targets.push({
        id: `fold-${primary.label}`,
        label: primary.label,
        expected: primary.value,
        kind,
        ...(primary.unit ? { unit: primary.unit } : {}),
      })
    }
  }

  return targets
}

export function extractSurfaceTargets(dsl: SurfaceDSL): VerifiableTarget[] {
  if (dsl.kind === 'integral_region') return []
  const rep = Boolean(dsl.symbolicAssumptions?.length)
  if (dsl.kind === 'revolution_solid') {
    const solved = solveRevolutionSolid(dsl, dsl.parameter.initial)
    const targets: VerifiableTarget[] = [
      { id: 'rev-vol', label: '旋转体体积 V', expected: solved.volume, kind: 'volume', scaleDependent: true, ...(rep ? { representativeOnly: true } : {}) },
    ]
    if (dsl.showInscribedSphere) {
      targets.push({ id: 'rev-rin', label: '内切球半径 r', expected: solved.inscribedSphere.radius, kind: 'radius', scaleDependent: true, ...(rep ? { representativeOnly: true } : {}) })
    }
    if (dsl.showCircumscribedSphere && dsl.shape !== 'sphere') {
      targets.push({ id: 'rev-rout', label: '外接球半径 R', expected: solved.circumscribedSphere.radius, kind: 'radius', scaleDependent: true, ...(rep ? { representativeOnly: true } : {}) })
    }
    return targets
  }
  const solved = solveGeneralRevolution(dsl, dsl.parameter.initial)
  return [{ id: 'gen-vol', label: '旋转体体积 V', expected: solved.volume, kind: 'volume', scaleDependent: true, ...(rep ? { representativeOnly: true } : {}) }]
}

export function evaluateStudentAnswer(target: VerifiableTarget, raw: string): AnswerCheckResult {
  const rawTrimmed = raw.trim()
  const hasDegreeSuffix = /(?:°|度)$/.test(rawTrimmed)
  const cleaned = rawTrimmed.replace(/(?:°|度)$/, '')
  const expr = normalizeStudentBoundExpr(cleaned)
  if (!expr) return { status: 'invalid', error: '请先输入你的计算结果。' }

  let studentValue: number
  try {
    studentValue = compileSurfaceExpr(expr, [])()
    if (!Number.isFinite(studentValue)) {
      return { status: 'invalid', error: '表达式计算结果不是有限实数，请检查除数或根号内数值。' }
    }
  } catch (error) {
    return { status: 'invalid', error: error instanceof Error ? error.message : '无法解析你输入的数学表达式。' }
  }

  if (target.kind === 'angle_deg' && !hasDegreeSuffix && /(?:π|\bpi\b)/i.test(rawTrimmed)) {
    studentValue = studentValue * 180 / Math.PI
  }

  const expected = target.expected
  const tol = Math.max(1e-3, Math.abs(expected) * 0.005)
  if (Math.abs(studentValue - expected) <= tol) {
    return {
      status: 'match',
      studentValue,
      expectedValue: expected,
      diagnostics: [`校验通过！你算出的 ${studentValue.toFixed(4)}${target.unit ?? ''} 与确定性精确值完全吻合。`],
    }
  }

  const diagnostics: string[] = []
  if (Math.abs(expected) > 1e-4 && Math.abs(studentValue + expected) <= tol) {
    diagnostics.push(
      target.kind === 'cosine' || target.kind === 'tangent'
        ? '数值绝对值完全正确，但正负号相反！请核对题设二面角是锐角还是钝角（或异面直线夹角余弦须取非负）。'
        : '数值绝对值正确，但正负号相反，几何长度/面积/体积/半径应取正数。',
    )
  } else if ((target.kind === 'cosine' || target.kind === 'sine')
    && Math.abs(studentValue ** 2 + expected ** 2 - 1) < 0.015
    && Math.abs(studentValue) <= 1.001) {
    diagnostics.push('你算出的数值满足 sin²+cos²=1，疑似把正弦值与余弦值算混了！')
  } else if ((target.kind === 'cosine' || target.kind === 'sine')
    && studentValue > 1.001
    && studentValue <= 180
    && Math.abs((target.kind === 'cosine' ? Math.cos : Math.sin)(studentValue * Math.PI / 180) - expected) < 0.015) {
    diagnostics.push('本题验算目标是三角函数值，你似乎直接填写了角度度数。')
  } else if (target.kind === 'tangent' && Math.abs(expected) > 1e-4
    && Math.abs(studentValue * expected - 1) < 0.02) {
    diagnostics.push('你的结果与正确值的乘积接近 1，疑似把正切值与余切值算反了！')
  } else if (target.kind === 'angle_deg'
    && Math.abs(studentValue) <= 1.001
    && (Math.abs(studentValue - Math.cos(expected * Math.PI / 180)) < 0.015
      || Math.abs(studentValue - Math.sin(expected * Math.PI / 180)) < 0.015)) {
    diagnostics.push('本题验算目标是角度大小（°），你填写的数值接近该角的三角函数值，请改填角度（如 45° 或 π/4）。')
  } else if (target.kind === 'volume' && Math.abs(expected) > 1e-4
    && Math.abs(studentValue - expected * 3) <= Math.max(1e-2, Math.abs(expected) * 0.02)) {
    diagnostics.push('你的结果恰好是正确体积的 3 倍，检查锥体体积公式是否漏乘了 1/3！')
  } else if (target.kind === 'volume' && Math.abs(expected) > 1e-4
    && Math.abs(studentValue * Math.PI - expected) <= Math.max(1e-2, Math.abs(expected) * 0.02)) {
    diagnostics.push('你的结果似乎漏乘了圆周率 π！')
  } else if (target.kind === 'radius' && Math.abs(expected) > 1e-4
    && Math.abs(studentValue - expected * 2) <= Math.max(1e-2, Math.abs(expected) * 0.02)) {
    diagnostics.push('你的结果恰好是半径的 2 倍，是不是把直径 2R 当成了半径 R？')
  }

  diagnostics.push(`你填写的值约 ${studentValue.toFixed(4)}${target.unit ?? ''}，与正确结果仍有偏差。`)
  return {
    status: 'mismatch',
    studentValue,
    expectedValue: expected,
    diagnostics,
  }
}
