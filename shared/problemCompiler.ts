import { vec } from '../src/engine/geometryEngine.ts'
import { DSL_EXPLORATION, validateSceneDSL } from '../src/engine/sceneDsl.ts'
import type { SceneDSL } from '../src/engine/sceneDsl.ts'
import { readProblemPlan } from '../src/engine/pedagogyPlan.ts'
import { foldingFacts, validateFoldingProblem } from './foldingProblem.ts'
import { compileLocalCustomProblem, modeledProblemText, modeledSubQuestionFromProblem, movingPointFromProblem, pastedFormulaIssue, RHOMBUS_PYRAMID_EXAMPLE, targetsFromProblem, TRAPEZOID_EXAMPLE, validateCustomMidpoints, validateCustomProblemFacts } from './customProblem.ts'
import { cleanMathForMatching, mathNumberPattern, normalizeProblemText, readMathNumber } from './problemNormalizer.ts'

export interface ParseProblemRequest { statement: string; diagramNotes?: string; bypassCache?: boolean }
export type ParseProblemReply = { ok: true; sceneDsl: SceneDSL; mode: 'live' | 'fallback'; model: string; requestId: string; auditRecorded?: boolean; cached?: boolean }
  | { ok: false; message: string; mode: 'live' | 'fallback'; model: string; requestId: string; auditRecorded?: boolean; cached?: boolean; error?: string; httpStatus?: number }
export const RECONSTRUCTION_EXAMPLES = [
  { label: '长方体截面', text: '长方体ABCD-A1B1C1D1，长3、宽2、高2。M、N分别为AB、AD中点，P在C1A1上运动，t=0.25。探究过M、N、P的截面形状与面积。' },
  { label: '对角线翻折', text: '矩形ABCD长为3、宽为2，沿对角线BD翻折，顶点A运动，二面角θ=90°。观察二面角平面角与AC长度的变化。' },
  { label: '墙角外接球', text: '墙角型三棱锥P-ABC，PA、PB、PC两两垂直，PA=2，PB=3，PC=h，h=2。补成长方体，探究外接球半径。' },
  { label: '梯形四棱锥二面角', text: TRAPEZOID_EXAMPLE },
  { label: '菱形四棱锥动点最值', text: RHOMBUS_PYRAMID_EXAMPLE },
  { label: '四棱锥点面距', text: '四棱锥P-ABCD的底面是直角梯形，AB∥CD，AD⊥AB，AB=4，CD=2，AD=2，PA⊥平面ABCD，PA=3。求点A到平面PCD的距离。' },
] as const
export const ONLINE_EXAM_EXAMPLE = {
  label: '2022 新高考Ⅰ卷 · 直三棱柱',
  text: '直三棱柱ABC-A1B1C1的体积为4，三角形A1BC的面积为2√2。(1) 求点A到平面A1BC的距离。(2) D为A1C的中点，AA1=AB，平面A1BC⊥平面ABB1A1，求二面角A-BD-C的正弦值。',
  source: 'https://paper.jyb.cn/zgjyb/images/2022-10/28/10/ZGJYB2022102810.pdf',
} as const
export const supportedFamiliesMessage = '支持截面、翻折，以及凸棱柱、棱锥、四面体、棱台的二面角、线面角、异面直线角、点面距、线面距、体积、垂直检验和外接球。请明确题设和目标；当前场景保持不变。'
export const problemCompileTimeoutMessage = 'AI 深度推导超时，请点击「建立 3D 场景」重试；若题干包含多问且条件互异，也可先保留其中一个小问尝试。'
export function normalizeProblemRequest(input: unknown): ParseProblemRequest {
  if (!input || typeof input !== 'object' || !('statement' in input) || typeof input.statement !== 'string' || !input.statement.trim() || input.statement.length > 4000) throw new Error('请输入不超过 4000 字的有效题干。')
  const diagramNotes = 'diagramNotes' in input ? input.diagramNotes : undefined
  if (diagramNotes !== undefined && (typeof diagramNotes !== 'string' || diagramNotes.length > 1000)) throw new Error('配图备注须为不超过 1000 字的文字。')
  const bypassCache = 'bypassCache' in input ? input.bypassCache : undefined
  if (bypassCache !== undefined && typeof bypassCache !== 'boolean') throw new Error('bypassCache 须为布尔值。')
  return { statement: input.statement.trim(), ...(diagramNotes?.trim() ? { diagramNotes: diagramNotes.trim() } : {}), ...(bypassCache ? { bypassCache: true } : {}) }
}
export function isUnsupportedFamily(statement: string) { return /圆锥|圆柱|圆台|球缺|十二面体|非欧|曲面|椭球|正八面体|正二十面体/.test(statement) }
export type LocalCompilation = { ok: true; sceneDsl: SceneDSL } | { ok: false; message: string }

function supportsDedicatedFolding(statement: string): boolean {
  const target = targetsFromProblem(statement)
  return !target
    || (target.taskType === 'perpendicular' && Boolean(target.line && target.line2))
    || (target.taskType === 'dihedral' && target.hinge?.toSorted().join(',') === 'B,D')
}

export function restoreParentProblem(parent: SceneDSL, focused: SceneDSL, index: number): SceneDSL {
  const plan = parent.pedagogyPlan
  return { ...focused, statement: parent.statement, pedagogyPlan: {
    ...focused.pedagogyPlan,
    sharedStem: plan?.sharedStem,
    subQuestions: plan?.subQuestions,
    givenFacts: plan?.givenFacts,
    subQuestionScopes: plan?.subQuestionScopes?.map(scope => ({ ...scope, modeled: scope.index === index })),
  } }
}

/** Conservative offline compilation: never invent missing dimensions or silently change a path. */
export function compileLocalProblem(statement: string): LocalCompilation {
  const pasteIssue = pastedFormulaIssue(statement)
  if (pasteIssue) return { ok: false, message: pasteIssue }
  statement = normalizeProblemText(statement).text
  if (!statement) return { ok: false, message: '请输入有效题干。' }
  const plan = readProblemPlan(statement)
  const hasIndependentScope = Boolean(plan.subQuestionScopes?.some(scope => scope.independentGeometry))
  const modeledIndex = plan.subQuestionScopes ? modeledSubQuestionFromProblem(statement, undefined, undefined, undefined, hasIndependentScope) : undefined
  const modeledStatement = hasIndependentScope ? modeledProblemText(statement, modeledIndex) : statement
  const s = cleanMathForMatching(modeledStatement).replaceAll('θ', 'theta')
  if (isUnsupportedFamily(s)) return { ok: false, message: supportedFamiliesMessage }
  const n = `(${mathNumberPattern})(?![\\d/*×·√a-z=+^-]|\\.\\d)`
  const find = (pattern: string) => {
    const match = s.match(new RegExp(pattern))
    const value = match ? readMathNumber(match[1]) : NaN
    return Number.isFinite(value) ? value : undefined
  }
  const length = (label: string) => find(`${label}(?:为|是|等于|=)?${n}`)
  const initialT = find(`(?:^|[^A-Za-z])t(?:=|为)${n}`)
  const height = find(`(?:h=|高(?:度)?(?:为|是|=)?|PC=)${n}`)
  const angle = find(`(?:theta|二面角)(?:=|为)?${n}`)
  let config: Omit<SceneDSL, 'version' | 'title' | 'statement' | 'exploration'>, title: string
  if (/长方体|正方体/.test(s) && /截面/.test(s)) {
    const side = find(`(?:棱长|边长)(?:为|是|等于|=)?${n}`)
    const width = /正方体/.test(s) ? side : length('长') ?? length('AD')
    const depth = /正方体/.test(s) ? side : length('宽') ?? length('AB')
    const z = /正方体/.test(s) ? side : length('高') ?? length('AA1')
    if (width === undefined || depth === undefined || z === undefined) return { ok: false, message: '请明确长、宽、高（正方体请写棱长），例如“长3、宽2、高2”。' }
    if (/C1A1/.test(s) && /中点/.test(s) && /M[、,，]?N.*AB[、,，]?AD|M.*AB.*N.*AD/.test(s)) config = { geometry: { type: 'box', width, depth, height: z }, parameter: { min: 0, max: 1, initial: initialT ?? .25 }, fixedPoints: [{ name: 'M', kind: 'lerp', from: 'A', to: 'B', t: .5 }, { name: 'N', kind: 'lerp', from: 'A', to: 'D', t: .5 }], movingPoint: { name: 'P', kind: 'lerp', from: 'C1', to: 'A1' }, mode: { kind: 'section', plane: { kind: 'points', points: ['M', 'N', 'P'] } } }
    else if (/AC1/.test(s) && /垂直|法向/.test(s)) config = { geometry: { type: 'box', width, depth, height: z }, parameter: { min: .1, max: .9, initial: initialT ?? .5 }, fixedPoints: [], movingPoint: { name: 'P', kind: 'lerp', from: 'A', to: 'C1' }, mode: { kind: 'section', plane: { kind: 'normal', normal: { x: -width, y: depth, z }, point: 'P' } } }
    else return { ok: false, message: '离线时支持 M、N 为 AB、AD 中点且 P 沿 C1A1 的截面，或过 AC1 上动点且垂直 AC1 的截面。其他路径请连接 AI 后尝试，并明确三个截面点。' }
    title = '长方体动点截面 · 题干重构'
  } else if (/菱形|矩形/.test(s) && /翻折|折叠/.test(s) && /沿(?:对角线)?(?:BD|DB)(?![A-Z0-9])/.test(s) && !/棱锥|棱柱/.test(s) && supportsDedicatedFolding(modeledStatement)) {
    const facts = foldingFacts(modeledStatement)
    let geometry: SceneDSL['geometry']
    if (/菱形/.test(s)) {
      const side = find(`边长(?:为|是|=)?${n}`), bad = find(`BAD(?:=|为)${n}`)
      if (side === undefined || bad === undefined) return { ok: false, message: '请补充菱形边长及 ∠BAD，例如“边长2、∠BAD=60°”。' }
      geometry = { type: 'rhombus', side, angleDegrees: bad }
    } else {
      const width = facts.width ?? length('长'), depth = facts.depth ?? length('宽')
      if (width === undefined || depth === undefined) return { ok: false, message: '请补充矩形 AB、BC 的长度。' }
      geometry = { type: 'rectangle', width, depth }
    }
    if (facts.movingPoint && !facts.foldDistance) return { ok: false, message: '请给出折后顶点到 C 的距离，以确定动点所在的翻折姿态。' }
    config = {
      geometry, fixedPoints: facts.fixedPoints, ...(facts.movingPoint ? { movingPoint: facts.movingPoint } : {}),
      parameter: facts.movingPoint ? { min: 0, max: 1, initial: .25 } : facts.foldDistance ? { min: 0, max: 0, initial: 0 } : { min: 15, max: 180, initial: angle ?? 90 },
      mode: { kind: 'folding', hinge: ['B', 'D'], movingPoints: ['A'], ...(facts.foldedVertex ? { foldedVertex: facts.foldedVertex } : {}),
        ...(facts.foldDistance ? { foldDistance: facts.foldDistance } : {}), ...(facts.angleTarget ? { angleTarget: facts.angleTarget } : {}), ...(facts.perpendicular ? { perpendicular: facts.perpendicular } : {}) },
    }
    title = facts.movingPoint ? '矩形翻折 · 动点二面角' : '沿对角线翻折 · 题干重构'
  } else if (/外接球/.test(s) && /三棱锥|墙角/.test(s) && /两两垂直|墙角型/.test(s)) {
    const a = length('PA'), b = length('PB')
    if (a === undefined || b === undefined) return { ok: false, message: '请给出 PA、PB 的长度，并以 PC=h 表示可变竖直棱。' }
    config = { geometry: { type: 'rightTetrahedron', a, b }, parameter: { min: .5, max: Math.max(3.5, height ?? 2), initial: height ?? 2 }, fixedPoints: [], mode: { kind: 'sphere' } }; title = '墙角三棱锥外接球 · 题干重构'
  } else if (/正四棱锥/.test(s) && /外接球/.test(s)) {
    const side = find(`边长(?:为|是|=)?${n}`)
    if (side === undefined) return { ok: false, message: '请明确底面正方形边长及棱锥高度。' }
    config = { geometry: { type: 'squarePyramid', side }, parameter: { min: .5, max: Math.max(3.5, height ?? 2), initial: height ?? 2 }, fixedPoints: [], mode: { kind: 'sphere' } }; title = '正四棱锥外接球 · 题干重构'
  } else return compileLocalCustomProblem(statement)
  const exploration = structuredClone(DSL_EXPLORATION)
  if (config.mode.kind === 'folding') {
    exploration[0].question = config.mode.perpendicular ? '把两条直线投影到折痕方向，怎样检验它们是否垂直？' : '折痕 BD 在哪里，A 翻折后对应哪个点？'
    exploration[1].question = config.movingPoint ? '把动点投影到垂直于 BD 的平面内。它的投影走过哪一条线段？' : '从折痕上作向两侧的垂线，哪一个角才是二面角的平面角？'
    if (config.mode.angleTarget) exploration[2].question = '在垂直于 BD 的截面内，目标角对应哪条射线？它与动点的投影轨迹在哪里相交？'
  }
  if (config.mode.kind === 'sphere') { exploration[0].question = '球心到哪些顶点应当等距？'; exploration[1].question = '利用对称性或补形，怎样定位球心与直径？' }
  if (plan.subQuestionScopes) plan.subQuestionScopes = plan.subQuestionScopes.map(scope => ({ ...scope, modeled: scope.index === modeledIndex }))
  try { return { ok: true, sceneDsl: validateSceneDSL({ version: 1, title, statement, ...config, exploration, pedagogyPlan: plan }) } }
  catch (error) { return { ok: false, message: error instanceof Error ? error.message : supportedFamiliesMessage } }
}
export interface CompileValidationOptions {
  originalStatement?: string
  subQuestions?: string[]
}
export function validateCompiledProblem(raw: unknown, statement: string, options?: CompileValidationOptions): LocalCompilation {
  if (!isRecord(raw)) throw new Error('编译响应必须是 JSON 对象。')
  statement = normalizeProblemText(statement).text
  const originalStatement = options?.originalStatement ? normalizeProblemText(options.originalStatement).text : statement
  const data = raw
  if (data.supported === false) return { ok: false, message: typeof data.message === 'string' ? data.message.slice(0, 400) : supportedFamiliesMessage }
  const payload = Object.hasOwn(data, 'sceneDsl') ? data.sceneDsl : data.version === 1 && Object.hasOwn(data, 'geometry') ? data : undefined
  if (!isRecord(payload)) throw new Error('sceneDsl 必须是 JSON 对象。')
  const candidate = validateSceneDSL({ ...normalizeModelScene(payload), statement: originalStatement })
  const inferred = readProblemPlan(statement), supplied = candidate.pedagogyPlan
  const subQuestions = options?.subQuestions?.length ? options.subQuestions
    : inferred.subQuestionScopes ? inferred.subQuestions
      : supplied?.subQuestions?.length ? supplied.subQuestions : inferred.subQuestions
  const target = candidate.geometry.type === 'custom_polyhedron' ? candidate.geometry.highlightTargets : undefined
  const targetPoints = candidate.geometry.type === 'custom_polyhedron'
    ? Object.fromEntries(Object.entries(candidate.geometry.vertices).map(([n, p]) => [n, vec(...p)]))
    : undefined
  const scopes = inferred.subQuestionScopes?.map(scope => {
    const given = supplied?.subQuestionScopes?.find(item => item.index === scope.index)
    return { ...scope, ...given, ...(scope.localConditions?.length ? { localConditions: scope.localConditions } : {}),
      ...(scope.independentGeometry ? { independentGeometry: true } : {}) }
  }) ?? supplied?.subQuestionScopes
  const hasIndependentGeometry = Boolean(scopes?.some(scope => scope.independentGeometry))
  const declared = supplied?.subQuestionScopes?.find(scope => scope.modeled)?.index
  const declaredIndex = declared !== undefined && subQuestions?.[declared] ? declared : undefined
  const modeledIndex = hasIndependentGeometry ? declaredIndex ?? modeledSubQuestionFromProblem(statement, target, undefined, targetPoints, !target)
    : modeledSubQuestionFromProblem(statement, target, declaredIndex, targetPoints) ?? declaredIndex
  const validationScope = hasIndependentGeometry ? modeledIndex : undefined
  candidate.pedagogyPlan = { ...supplied, subQuestions,
    ...(inferred.sharedStem !== undefined ? { sharedStem: inferred.sharedStem } : {}),
    ...(scopes ? { subQuestionScopes: scopes.map(scope => ({ ...scope, modeled: scope.index === modeledIndex })) } : {}),
    givenFacts: inferred.subQuestionScopes ? inferred.givenFacts : supplied?.givenFacts?.length ? supplied.givenFacts : inferred.givenFacts }
  const modeledStatement = target || hasIndependentGeometry ? modeledProblemText(statement, modeledIndex) : statement
  if (candidate.mode.kind === 'folding' && !supportsDedicatedFolding(modeledStatement)) throw new Error('该翻折目标需要使用通用多面体场景。')
  const known = compileLocalProblem(modeledStatement)
  if (candidate.geometry.type === 'custom_polyhedron') {
    if (known.ok && known.sceneDsl.geometry.type !== 'custom_polyhedron'
      && !(known.sceneDsl.mode.kind === 'sphere' && candidate.geometry.highlightTargets.taskType === 'circumsphere')) throw new Error('该题已有匹配的专用场景，不能偷换几何家族。')
    delete candidate.geometry.verifiedFacts
    const factChecks = validateCustomProblemFacts(candidate.geometry, statement, validationScope)
    const midpointChecks = validateCustomMidpoints(candidate, statement, validationScope)
    const motion = movingPointFromProblem(modeledStatement)
    if (motion) {
      const actual = candidate.movingPoint
      const path = [motion.from, motion.to].sort().join()
      if (!actual || actual.name !== motion.name || [actual.from, actual.to].sort().join() !== path) throw new Error('模型未保留题设动点的线段路径。')
      if (/包含端点|含端点/.test(modeledStatement) && (candidate.parameter.min !== 0 || candidate.parameter.max !== 1)) throw new Error('题设动点区间包含两个端点。')
    }
    const verifiedFacts = [...new Set([
      ...factChecks,
      ...midpointChecks,
      ...(motion ? [`动点 ${motion.name} ∈ 线段 ${motion.from}${motion.to}`] : []),
    ])].slice(0, 32)
    if (verifiedFacts.length) candidate.geometry.verifiedFacts = verifiedFacts
    const normalized = cleanMathForMatching(modeledStatement)
    if (!/(?:(?:[A-Z]\d*'?){2}(?:=|为|等于)|(?:边长|高度|棱长|高)(?:=|为|等于)?)(?:\d|√)/.test(normalized) || /(?<![A-Za-z0-9_/])(?:(?:[A-Z]\d*'?){2}|边长|高)=[a-z]\b/.test(normalized)) {
      candidate.geometry.representative = true
      if (!candidate.geometry.assumptions.length) candidate.geometry.assumptions.push('已为未定边长赋代表性数值以便三维探究；当前模型的度量不代表原题唯一答案。')
    }
    return { ok: true, sceneDsl: candidate }
  }
  if (known.ok) {
    if (known.sceneDsl.geometry.type === 'custom_polyhedron') throw new Error('题设需要通用多面体，不能替换为固定家族。')
    const expected = known.sceneDsl.geometry as unknown as Record<string, unknown>, actual = candidate.geometry as unknown as Record<string, unknown>
    if (Object.entries(expected).some(([key, value]) => typeof value === 'number' ? typeof actual[key] !== 'number' || Math.abs((actual[key] as number) - value) > 1e-8 : actual[key] !== value)) throw new Error('Dimensions disagree with statement')
    if (known.sceneDsl.mode.kind === 'folding' && candidate.mode.kind === 'folding') {
      validateFoldingProblem(candidate, modeledStatement)
      if (known.sceneDsl.mode.foldDistance) return { ok: true, sceneDsl: candidate }
    }
    if (JSON.stringify(candidate.mode) !== JSON.stringify(known.sceneDsl.mode) || JSON.stringify(candidate.fixedPoints) !== JSON.stringify(known.sceneDsl.fixedPoints) || JSON.stringify(candidate.movingPoint) !== JSON.stringify(known.sceneDsl.movingPoint)) throw new Error('Construction disagrees with statement')
    if (Math.abs(candidate.parameter.initial - known.sceneDsl.parameter.initial) > 1e-8) throw new Error('Initial parameter disagrees with statement')
  }
  return { ok: true, sceneDsl: candidate }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/** Map structured measurements returned under mode to the canonical polyhedron schema.
 * All coordinates, references, topology and task facts still go through the same validators. */
function normalizeModelScene(scene: Record<string, unknown>): Record<string, unknown> {
  const { geometry, mode } = scene
  if (!isRecord(geometry) || geometry.type !== 'custom_polyhedron' || !isRecord(mode)) return scene
  const { kind } = mode
  const existing = geometry.highlightTargets
  if (kind === 'custom_polyhedron') {
    if (!isRecord(existing)) return scene
  } else if (typeof kind !== 'string' || !['line_plane_angle', 'line_line_angle', 'dihedral', 'point_plane_dist', 'line_plane_dist', 'volume', 'perpendicular', 'circumsphere', 'section'].includes(kind) || (isRecord(existing) && existing.taskType !== kind)) return scene
  const targets: Record<string, unknown> = isRecord(existing) ? { ...existing } : { ...mode, taskType: kind }
  const sidePoints = targets.sidePoints
  if (isRecord(sidePoints)) {
    targets.sidePoints = ['plane1', 'plane2'].map(key => {
      const point = sidePoints[key]
      return Array.isArray(point) && point.length === 1 ? point[0] : point
    })
  }
  for (const field of ['plane1', 'plane2'] as const) {
    const plane = targets[field]
    if (isRecord(plane) && plane.label == null && Array.isArray(plane.points) && plane.points.every(n => typeof n === 'string')) {
      targets[field] = { ...plane, label: '面 ' + plane.points.join('') }
    }
  }
  return { ...scene, geometry: { ...geometry, highlightTargets: targets }, mode: { kind: 'custom_polyhedron' } }
}
