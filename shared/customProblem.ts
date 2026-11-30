import { buildSceneDSL, validateSceneDSL } from '../src/engine/sceneDsl.ts'
import type { SceneDSL } from '../src/engine/sceneDsl.ts'
import { cross, distance, dot, lerp, norm, solveCustomPolyhedron, sub, unit, vec } from '../src/engine/geometryEngine.ts'
import type { CustomPolyhedronInput, HighlightTargets, VertexDictionary } from '../src/engine/geometryEngine.ts'
import { questionVerb, readProblemPlan, readSubQuestionConditions, splitNumberedProblem } from '../src/engine/pedagogyPlan.ts'
import { cleanMathForMatching, mathNumberPattern, normalizeProblemText, readMathNumber } from './problemNormalizer.ts'

export const TRAPEZOID_EXAMPLE = '底面为直角梯形的四棱锥P-ABCD，AB∥CD，AD⊥AB，AB=4，CD=2，AD=2，PA⊥平面ABCD，PA=3。求二面角B-PC-D的余弦值。'
export const RHOMBUS_PYRAMID_EXAMPLE = '在四棱锥 P-ABCD 中，底面 ABCD 是边长为 2 的菱形，∠BAD=60°，△PAD 为等边三角形，且 PB=√3。求证 BC⊥PB；设 M 是棱 PD 上的一动点（包含端点），求直线 BM 与平面 PAD 所成角的正弦值的最大值。'
export type CustomLocalResult = { ok: true; sceneDsl: SceneDSL } | { ok: false; message: string }
const POINT = "[A-Z]\\d*'?"
const SEGMENT = '(?:' + POINT + '){2}'
const PLANE = '(?:' + POINT + '){3,8}'
const PLANE_PREFIX = '(?:平面|底面|侧面|面)'
const PERPENDICULAR = '(?:⊥|垂直于?)'
const LINE_PLANE_START = '(?<![A-Z0-9面])'
const SEGMENT_EQUATION_BOUNDARY = "[A-Z0-9./*·×']"
const clean = (s: string) => cleanMathForMatching(s).replaceAll('′', "'")
const pointNames = (s: string): string[] => s.match(new RegExp(POINT, 'g')) ?? []
const pairNames = (s: string) => pointNames(s) as [string, string]
const planeTarget = (s: string) => ({ label: '面' + s, points: pointNames(s) })
const DIHEDRAL = '二面角' + POINT + '-' + SEGMENT + '-' + POINT
const LINE_PLANE_ANGLE_END = '(?:所成[的之]?角|所夹[的之]?角|的?夹角|的?线面角|的?成角)'
const LINE_PLANE_PARALLEL = new RegExp(LINE_PLANE_START + '(?:直线|线段)?(' + SEGMENT + ')(?:∥|平行于?)' + PLANE_PREFIX + '(' + PLANE + ')')
const LINE_PLANE_ANGLE = LINE_PLANE_START + '(?:直线|线段)?(' + SEGMENT + ')(?:与|和)' + PLANE_PREFIX + '(' + PLANE + ')' + LINE_PLANE_ANGLE_END
const LINE_PLANE_PERPENDICULAR = LINE_PLANE_START + '(' + SEGMENT + ')' + PERPENDICULAR + PLANE_PREFIX + '(' + PLANE + ')'
const POINT_PLANE = '(?<![A-Z0-9])点?(' + POINT + ')到' + PLANE_PREFIX + '(' + PLANE + ')'
const SCALED_SEGMENT = '(?:(' + mathNumberPattern + ')[·×]?)?(' + SEGMENT + ')(?:/(' + mathNumberPattern + '))?'
const SEGMENT_RATIO = new RegExp('(?<!' + SEGMENT_EQUATION_BOUNDARY + ')(?<![A-Z0-9\'][:：])' + SCALED_SEGMENT + '=' + SCALED_SEGMENT + '(?!' + SEGMENT_EQUATION_BOUNDARY + '|[:：][A-Z0-9])', 'g')

export function movingPointFromProblem(statement: string): SceneDSL['movingPoint'] {
  const s = clean(statement)
  const match = s.match(new RegExp('(' + POINT + ')(?:为|是|在|沿)(?:线段|棱)?(' + POINT + ')(' + POINT + ')(?:上(?:的?(?:一个?)?动点|运动|移动)|运动|移动)'))
    ?? s.match(new RegExp('动点(' + POINT + ')(?:在|沿)(?:线段|棱)?(' + POINT + ')(' + POINT + ')上'))
  if (!match || new Set(match.slice(1)).size !== 3) return undefined
  return { name: match[1], kind: 'lerp', from: match[2], to: match[3] }
}

// An unsigned number repeated in separate formula layers may have lost a radical bar.
export function pastedFormulaIssue(statement: string): string | undefined {
  if (/([A-Z])\s*([A-Z])\s*[=＝]\s*\n\s*(\d+)\s*\n\s*\1\s*\2\s*[=＝]\s*\n?\s*\3(?=[\s\u200B，。；]|$)/u.test(statement)) {
    return '粘贴的公式出现重复且可能缺少根号。请删掉重复公式，再用一行写清边长（例如 PB=√3）后重试。'
  }
}
function* writtenLengths(s: string): Generator<[string, number]> {
  const regex = new RegExp('(?<!' + SEGMENT_EQUATION_BOUNDARY + ')(?<![A-Z0-9\'][:：])(' + SEGMENT + '(?:=' + SEGMENT + ')*)(?:=|为|等于)(' + mathNumberPattern + ')(?![\\d/*×·√\\\\A-Za-z°=+^-]|\\.\\d|[:：](?:\\d|√|[A-Z]))', 'g')
  for (const [, edges, expression] of s.matchAll(regex)) {
    const result = readMathNumber(expression)
    if (Number.isFinite(result)) for (const edge of edges.split('=')) yield [edge, result]
  }
}
function readTargets(s: string, includeParallel = false): HighlightTargets[] {
  const found: HighlightTargets[] = []
  if (/外接球|均?在球[A-Z]?的?球面上/.test(s)) found.push({ taskType: 'circumsphere' })
  for (const [, a, b, c, d] of s.matchAll(new RegExp('二面角(' + POINT + ')-(' + POINT + ')(' + POINT + ')-(' + POINT + ')', 'g'))) {
    found.push({ taskType: 'dihedral', plane1: planeTarget(a + b + c), plane2: planeTarget(b + c + d), hinge: [b, c], sidePoints: [a, d] })
  }
  for (const [, a, b] of s.matchAll(new RegExp(PLANE_PREFIX + '(' + PLANE + ')(?:与|和)' + PLANE_PREFIX + '(' + PLANE + ')(?:所成[的之]?(?:二面)?角|所夹[的之]?角|的?夹角)', 'g'))) {
    found.push({ taskType: 'dihedral', plane1: planeTarget(a), plane2: planeTarget(b) })
  }
  for (const [, apex, base] of s.matchAll(new RegExp('[三四]棱锥(' + POINT + ')-(' + PLANE + ')的高', 'g'))) {
    found.push({ taskType: 'point_plane_dist', point: apex, plane1: planeTarget(base) })
  }
  for (const [, line, plane] of s.matchAll(new RegExp('(?:直线|线段)(' + SEGMENT + ')到' + PLANE_PREFIX + '(' + PLANE + ')的?距离', 'g'))) {
    found.push({ taskType: 'line_plane_dist', line: pairNames(line), plane1: planeTarget(plane) })
  }
  const distances = new RegExp('点(' + POINT + ')到' + PLANE_PREFIX + '(' + PLANE + ')|' + POINT_PLANE + '的?距离', 'g')
  const distanceTargets = new Set<string>()
  for (const [, explicitPoint, explicitPlane, barePoint, barePlane] of s.matchAll(distances)) {
    const point = explicitPoint ?? barePoint, plane = explicitPlane ?? barePlane, key = point + ':' + plane
    if (distanceTargets.has(key)) continue
    distanceTargets.add(key)
    found.push({ taskType: 'point_plane_dist', point, plane1: planeTarget(plane) })
  }
  for (const [, line, plane] of s.matchAll(new RegExp(LINE_PLANE_ANGLE, 'g'))) found.push({ taskType: 'line_plane_angle', line: pairNames(line), plane1: planeTarget(plane) })
  for (const [, line1, line2] of s.matchAll(new RegExp(LINE_PLANE_START + '(?:直线|线段)?(' + SEGMENT + ')(?:与|和)(?:直线|线段)?(' + SEGMENT + ')' + LINE_PLANE_ANGLE_END, 'g'))) {
    found.push({ taskType: 'line_line_angle', line: pairNames(line1), line2: pairNames(line2) })
  }
  for (const [, apex, base] of s.matchAll(new RegExp('(?:三棱锥|四棱锥|五面体|四面体|直?[三四]棱柱|正?[三四]棱台|多面体|包装盒)(?:(' + POINT + ')-(' + PLANE + '))?的?(?:体积|容积)', 'g'))) {
    found.push({ taskType: 'volume', ...(apex && base ? { volumeVertices: [apex, ...pointNames(base)] } : {}) })
  }
  if (includeParallel) {
    for (const [, line, plane] of s.matchAll(new RegExp(LINE_PLANE_PARALLEL, 'g'))) found.push({ taskType: 'line_plane_angle', line: pairNames(line), plane1: planeTarget(plane) })
  }
  for (const [, a, b] of s.matchAll(new RegExp(PLANE_PREFIX + '(' + PLANE + ')' + PERPENDICULAR + PLANE_PREFIX + '(' + PLANE + ')', 'g'))) found.push({ taskType: 'perpendicular', plane1: planeTarget(a), plane2: planeTarget(b) })
  for (const [, line, plane] of s.matchAll(new RegExp(LINE_PLANE_PERPENDICULAR, 'g'))) found.push({ taskType: 'perpendicular', line: pairNames(line), plane1: planeTarget(plane) })
  for (const [, a, b] of s.matchAll(new RegExp(LINE_PLANE_START + '(' + SEGMENT + ')' + PERPENDICULAR + '(' + SEGMENT + ")(?![A-Z0-9'])", 'g'))) found.push({ taskType: 'perpendicular', line: pairNames(a), line2: pairNames(b) })
  return found
}
function questionTargets(statement: string): { target: HighlightTargets; proof: boolean; index?: number }[] {
  const numbered = splitNumberedProblem(normalizeProblemText(statement).text)
  const blocks = numbered?.subQuestions ?? [statement]
  return blocks.flatMap((block, index) => {
    const s = clean(block)
    const questions = [...s.matchAll(/(求证|证明|求|计算|探究|观察)([\s\S]*?)(?=求证|证明|求|计算|探究|观察|$)/g)]
    const explicit = questions.flatMap(([, verb, clause]) => readTargets(clause, true).map(target => ({ target, proof: /求证|证明/.test(verb) })))
    if (questions.some(([, verb, clause]) => /求证|证明/.test(verb) && LINE_PLANE_PARALLEL.test(clause))) {
      const local = clean(readSubQuestionConditions(block).join('，'))
      for (const target of readTargets(local)) {
        if (target.taskType === 'perpendicular') explicit.push({ target, proof: true })
      }
    }
    if (explicit.length || !questions.length && !numbered) {
      return (explicit.length ? explicit : readTargets(s).filter(target => target.taskType !== 'perpendicular').map(target => ({ target, proof: false })))
        .map(entry => ({ ...entry, index: numbered ? index : undefined }))
    }
    const proof = questions.some(([, verb]) => /求证|证明/.test(verb))
    const local = readTargets(s)
    const targets = local.length ? local : readTargets(clean(numbered?.sharedStem ?? s)).filter(target => ['perpendicular', 'line_plane_angle', 'dihedral', 'point_plane_dist', 'circumsphere'].includes(target.taskType))
    return targets.map(target => ({ target, proof, index: numbered ? index : undefined }))
  })
}
const preferredTarget = (targets: ReturnType<typeof questionTargets>) => targets.find(q => !q.proof && q.target.taskType !== 'perpendicular') ?? targets[0]
export function targetsFromProblem(statement: string): HighlightTargets | null {
  return preferredTarget(questionTargets(statement))?.target ?? null
}

const signature = (t: HighlightTargets) => JSON.stringify({ taskType: t.taskType,
  plane1: t.plane1 && [...t.plane1.points].sort(), plane2: t.plane2 && [...t.plane2.points].sort(), point: t.point,
  line: t.line && [...t.line].sort(), line2: t.line2 && [...t.line2].sort(),
  volumeVertices: t.volumeVertices && [...t.volumeVertices].sort() })

/** Equivalent plane names must describe the same nondegenerate geometric plane. */
function matchesPlane(expected: HighlightTargets['plane1'], actual: HighlightTargets['plane1'], points: VertexDictionary) {
  if (!expected || !actual) return expected === actual
  const groups = [expected, actual].map(plane => plane.points.map(name => points[name]))
  if (groups.some(vertices => vertices.length < 3 || vertices.some(p => !p))) return false
  const size = Math.max(...groups.flatMap(vertices => vertices.map(p => distance(p, vertices[0]))), 1e-6)
  const normals = groups.map(vertices => {
    let normal = vec(), area = 0
    for (let i = 1; i < vertices.length - 1; i++) for (let j = i + 1; j < vertices.length; j++) {
      const candidate = cross(sub(vertices[i], vertices[0]), sub(vertices[j], vertices[0]))
      if (norm(candidate) > area) { normal = candidate; area = norm(candidate) }
    }
    return area > size * size * 1e-10 ? unit(normal) : undefined
  })
  return normals.every((normal, index) => normal && groups.flat().every(p => Math.abs(dot(normal, sub(p, groups[index][0]))) <= size * 5e-4))
}

function matchesTarget(expected: HighlightTargets, actual: HighlightTargets, points?: VertexDictionary) {
  if (expected.taskType === 'volume' && actual.taskType === 'volume') {
    if (!expected.volumeVertices?.length) return true
    if (!actual.volumeVertices?.length) return true
    return [...expected.volumeVertices].sort().join() === [...actual.volumeVertices].sort().join()
  }
  const sides = actual.sidePoints
  const swapped = expected.plane2 ? { ...actual, plane1: actual.plane2, plane2: actual.plane1, sidePoints: sides && [sides[1], sides[0]] as [string, string] }
    : { ...actual, line: actual.line2, line2: actual.line }
  const sameGeometry = (candidate: HighlightTargets) => points
    ? signature({ ...expected, plane1: undefined, plane2: undefined }) === signature({ ...candidate, plane1: undefined, plane2: undefined })
      && matchesPlane(expected.plane1, candidate.plane1, points) && matchesPlane(expected.plane2, candidate.plane2, points)
    : signature(expected) === signature(candidate)
  return [actual, swapped].some(candidate => sameGeometry(candidate)
    && (!expected.hinge || expected.hinge.slice().sort().join() === candidate.hinge?.slice().sort().join())
    && (!expected.sidePoints || expected.sidePoints.join() === candidate.sidePoints?.join()))
}

export function modeledSubQuestionFromProblem(statement: string, target?: HighlightTargets, declaredIndex?: number, points?: VertexDictionary, preferFirst = false) {
  const numbered = splitNumberedProblem(statement)
  if (!numbered) return undefined
  const questions = questionTargets(statement)
  return (target && preferredTarget(questions.filter(q => matchesTarget(q.target, target, points)))?.index)
    ?? declaredIndex ?? (preferFirst ? 0 : preferredTarget(questions)?.index ?? 0)
}

export function modeledProblemText(statement: string, index: number | undefined) {
  const numbered = index === undefined ? undefined : splitNumberedProblem(statement)
  return numbered && index !== undefined && numbered.subQuestions[index] !== undefined
    ? [numbered.sharedStem, numbered.subQuestions[index]].filter(Boolean).join('\n') : statement
}
export function compileLocalCustomProblem(statement: string): CustomLocalResult {
  const pasteIssue = pastedFormulaIssue(statement)
  if (pasteIssue) return { ok: false, message: pasteIssue }
  statement = normalizeProblemText(statement).text
  const target = targetsFromProblem(statement)
  const modeledIndex = modeledSubQuestionFromProblem(statement, target ?? undefined)
  const modeledStatement = modeledProblemText(statement, modeledIndex)
  const s = clean(modeledStatement)
  if (target?.taskType === 'circumsphere') return { ok: false, message: '当前题型的外接球需要在线编译。请明确多面体的尺寸和外接球所经过的顶点。' }
  const moving = movingPointFromProblem(modeledStatement)
  const side = s.match(new RegExp(`边长(?:为|等于|=)(${mathNumberPattern})(?:的菱形|[，,；;])`))
  const angle = s.match(/∠BAD(?:=|为)(\d+(?:\.\d+)?)°/)
  const pb = [...writtenLengths(s)].find(([edge]) => edge === 'PB' || edge === 'BP')?.[1]
  if (/四棱锥P-ABCD/.test(s) && /菱形/.test(s) && /△?PAD(?:为|是)等边三角形/.test(s) && side && angle && pb !== undefined && target?.taskType === 'line_plane_angle' && moving && /^[ABCDP]$/.test(moving.from) && /^[ABCDP]$/.test(moving.to)) {
    const a = readMathNumber(side[1]), radians = Number(angle[1]) * Math.PI / 180
    const bx = a * Math.cos(radians), by = a * Math.sin(radians)
    // PA=PD=AD fixes P on x=a/2. Subtract PB² and PA² to solve its y coordinate.
    const py = (2 * a * a - a * bx - pb * pb) / (2 * by)
    const pzSquared = 3 * a * a / 4 - py * py
    if (!(a > 0 && pb > 0 && radians > 0 && radians < Math.PI && pzSquared > 1e-10)) return { ok: false, message: '给定的菱形边长、∠BAD 和 PB 无法同时构成非退化的四棱锥，请核对这些条件。' }
    return buildLocalPyramid(statement, '菱形四棱锥 · 动点线面角', { A: [0, 0, 0], B: [bx, by, 0], C: [a + bx, by, 0], D: [a, 0, 0], P: [a / 2, py, Math.sqrt(pzSquared)] }, target, [], moving)
  }
  if (!/四棱锥/.test(s) || !/直角梯形/.test(s) || !target) return { ok: false, message: '当前未得到通过校验的构型。请检查题干是否完整，并用一行写清长度、垂直关系和动点路径。' }
  if (moving) return { ok: false, message: '当前未得到通过校验的动点构型。请明确路径端点、所求直线和平面后重试。' }
  if (/AD(?:∥|平行)BC|BC(?:∥|平行)AD/.test(s)) return { ok: false, message: '离线示例按 AB∥CD 建系；当前平行边不同，请连接 AI 后重构。' }
  const lengths = new Map(writtenLengths(s))
  const length = (edge: string) => lengths.get(edge)
  const long = length('AB'), short = length('CD'), leg = length('AD'), altitude = length('PA')
  if ((long !== undefined && short !== undefined && long === short) || [long, short, leg, altitude].some(v => v !== undefined && v <= 0)) return { ok: false, message: '给出的长度不能形成非退化直角梯形四棱锥，请检查两底与高度。' }
  if (/P[BCD](?:⊥|垂直于?)(?:平面|底面)/.test(s)) return { ok: false, message: '顶点投影不在 A，需由 AI 根据完整条件重新建系，当前场景保持不变。' }
  const assumptions: string[] = []
  if ([long, short, leg, altitude].some(v => v === undefined)) assumptions.push('已为未定边长赋代表性数值以便三维探究；这些数值下的度量不代表原题的唯一答案。')
  const perpendicularSpecified = /PA(?:⊥|垂直于?)(?:平面|底面)/.test(s)
  if (!perpendicularSpecified) assumptions.push('题干未确定顶点 P 的投影，代表性构型取 P 在 A 正上方（PA 垂直底面），仅用于空间探究。')
  if (!/AB(?:∥|平行)CD|CD(?:∥|平行)AB/.test(s)) assumptions.push('直角梯形采用 AB∥CD、AD⊥AB 的代表性标号约定。')
  const ab = long ?? (short === undefined ? 4 : short * 2), cd = short ?? ab / 2, ad = leg ?? 2, pa = altitude ?? 2
  return buildLocalPyramid(statement, '梯形四棱锥 · 空间度量', { A: [0, 0, 0], B: [ab, 0, 0], C: [cd, ad, 0], D: [0, ad, 0], P: [0, 0, pa] }, target, assumptions)
}

function buildLocalPyramid(statement: string, title: string, vertices: CustomPolyhedronInput['vertices'], target: HighlightTargets, assumptions: string[], movingPoint?: SceneDSL['movingPoint']): CustomLocalResult {
  const geometry: CustomPolyhedronInput = { type: 'custom_polyhedron', vertices, edges: [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'A'], ['P', 'A'], ['P', 'B'], ['P', 'C'], ['P', 'D']], faces: [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']], originVertex: 'A', highlightTargets: target, representative: assumptions.length > 0, assumptions }
  try {
    const basePlan = readProblemPlan(statement)
    const modeledIndex = modeledSubQuestionFromProblem(statement, target)
    if (basePlan.subQuestionScopes) basePlan.subQuestionScopes = basePlan.subQuestionScopes.map(scope => ({ ...scope, modeled: scope.index === modeledIndex }))
    const pedagogyPlan = movingPoint ? {
      ...basePlan,
      givenFacts: [...(basePlan.givenFacts ?? []), `${movingPoint.name} 在 ${movingPoint.from}${movingPoint.to} 上运动`],
      axisStrategy: '以 A 为原点，AD 沿 x 轴，底面内垂直 AD 的方向沿 y 轴。先用 PA=PD 定位 P，再用 PB 求 P 的坐标。',
      commonPitfalls: ['∠BAD 决定菱形底面的坐标。', '比较区间内临界位置与两个端点，再判断线面角的最值。'],
      teachingPoints: [
        '在菱形底面标出平行的 AD 与 BC，圈出等边三角形 PAD 和动点路径。',
        '作等边三角形 PAD 的高，利用它与 AD 的垂直关系定位 P，再追踪动点与目标直线。',
        '用目标面的法向量表示线面角的正弦，依次核对区间内的临界点与两端点。',
      ],
    } : {
      ...basePlan,
      axisStrategy: `以 A 为原点，AB、AD 沿 x、y 轴，底面法线沿 z 轴。${target.hinge ? `再沿垂直 ${target.hinge.join('')} 的截面辨认两侧方向。` : ''}`,
      commonPitfalls: target.hinge ? ['指定二面角要保留两个半平面的方向，锐角和钝角应分别核对。'] : ['在目标平面上选两条不平行的向量求法向量。'],
      teachingPoints: [
        `根据底面和侧棱的已知关系定位顶点，标出题设目标 ${[target.plane1?.label, target.plane2?.label, target.line?.join(''), target.point].filter(Boolean).join('、')}。`,
        target.hinge ? `在公共棱 ${target.hinge.join('')} 上取同一点，分别在两个半平面内作垂直公共棱的角臂。` : '在目标面内选两条不共线的边向量，标出待比较的线段或点。',
        target.hinge ? '写出两条定向角臂的向量，用点积求二面角余弦。' : '用叉乘列出目标面的法向量，按题意建立点积或投影等式。',
      ],
    }
    const sceneDsl = validateSceneDSL({ version: 1, title, statement, geometry, pedagogyPlan, mode: { kind: 'custom_polyhedron' }, ...(movingPoint ? { movingPoint, parameter: { min: 0, max: 1, initial: .5 } } : {}), exploration: movingPoint ? [
      { title: '审题识图', question: '在菱形中，哪一条边与 BC 平行？等边三角形 PAD 的哪条高能帮助检验 PB 与这条边的关系？', directive: { cameraPreset: 'iso', highlightPoints: ['B', 'C', 'P', 'A', 'D'], drawAuxLines: [{ from: 'P', to: 'B' }, { from: 'B', to: 'C' }], highlightPlanes: [] } },
      { title: '构造垂线', question: '若动点的路径在目标平面内，固定端点到该平面的距离会怎样变化？' },
      { title: '验证最值', question: '用平面法向量表示线面角的正弦。需要比较哪些端点和区间内的临界位置？' },
    ] : [
      { title: '审题识图', question: `先在模型中辨认${[target.plane1?.label, target.plane2?.label, target.line?.join(''), target.point].filter(Boolean).join('、')}，它们与底面 ABCD 有哪些共有点？` },
      { title: '辅助构造', question: target.hinge ? `垂直于 ${target.hinge.join('')} 的截面，怎样辨认 ${target.sidePoints?.join('、')} 所在的两侧？` : `如何从 ${target.plane1?.points.join('、') ?? 'A、B、D'} 选两条向量列式？` },
      { title: '建系验证', question: '以 A 为原点建系，法向量满足哪些点积为零的条件？怎样检验度量结果？' },
    ] })
    const factChecks = validateCustomProblemFacts(sceneDsl.geometry as CustomPolyhedronInput, statement, modeledIndex)
    const midpointChecks = validateCustomMidpoints(sceneDsl, statement, modeledIndex)
    const verifiedFacts = [...new Set([
      ...factChecks,
      ...midpointChecks,
      ...(movingPoint ? [`动点 ${movingPoint.name} ∈ 线段 ${movingPoint.from}${movingPoint.to}`] : []),
    ])].slice(0, 32)
    if (verifiedFacts.length) (sceneDsl.geometry as CustomPolyhedronInput).verifiedFacts = verifiedFacts
    return { ok: true, sceneDsl }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : '请补充完整题干。' } }
}

function givenClauses(statement: string, modeledIndex: number | undefined, names: string[]) {
  const normalized = normalizeProblemText(statement).text
  const numbered = splitNumberedProblem(normalized)
  const stem = clean((numbered?.sharedStem ?? normalized).split(questionVerb, 1)[0])
  const localQuestions = modeledIndex === undefined ? numbered?.subQuestions : numbered?.subQuestions.slice(modeledIndex, modeledIndex + 1)
  const local = clean(localQuestions?.flatMap(readSubQuestionConditions).join('，') ?? '')
  const givens = [stem, local].filter(Boolean).join('。')
  const folding = givens.search(/(?:沿[^，,。；;]*(?:翻折|折叠|对折|折起|折成)|翻折|折叠|对折|折起|折成)/)
  if (folding < 0) return [{ text: givens, check: () => true }]
  const before = givens.slice(0, folding), after = givens.slice(folding)
  const moved = new Set(names.filter(name => name.endsWith("'") && after.includes(name)).map(name => name.slice(0, -1)))
  const renamed = after.match(new RegExp('使(' + POINT + '(?:[、和与]' + POINT + ')*)(?:分别)?(?:移到|移动到|到达|到|变为|成为)'))
  if (renamed) pointNames(renamed[1]).forEach(name => moved.add(name))
  const hinge = pointNames(after.match(new RegExp('沿(?:着)?(?:线段|直线|折痕|对角线)?(' + SEGMENT + ')'))?.[1] ?? '')
  const panel = '(?:△|三角形|四边形|梯形)?(' + PLANE + ')'
  const movingPanel = after.match(new RegExp('(?:将|把)' + panel + '(?:翻折|折叠|对折|折起)'))?.[1]
    ?? before.match(new RegExp('(?:将|把)' + panel + '$'))?.[1]
    ?? after.match(new RegExp('(?:翻折|折叠|对折|折起)(?:△|三角形|四边形|梯形)(' + PLANE + ')'))?.[1]
  if (hinge.length && movingPanel) pointNames(movingPanel).filter(name => !hinge.includes(name)).forEach(name => moved.add(name))
  const preserved = (refs: string[]) => refs.every(name => names.includes(name))
    && (refs.every(name => !moved.has(name)) || refs.every(name => moved.has(name) || hinge.includes(name)))
  return [
    { text: before, check: preserved },
    { text: after, check: () => true },
  ]
}

function formatFactNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString()
}

/** Check common explicit exam conditions independently of the model's own declarations. */
export function validateCustomProblemFacts(g: CustomPolyhedronInput, statement: string, modeledIndex?: number): string[] {
  const verified: string[] = []
  const addFact = (label: string) => {
    const clean = label.trim().slice(0, 80)
    if (clean && !verified.includes(clean)) verified.push(clean)
  }
  const points = Object.fromEntries(Object.entries(g.vertices).map(([n, p]) => [n, vec(...p)]))
  const known = (n: string) => Object.hasOwn(points, n)
  const requirePoints = (names: string[], label: string) => { const missing = names.filter(n => !known(n)); if (missing.length) throw new Error(label + ' 引用了缺失点：' + missing.join(',')) }
  const edge = (name: string) => { const [a, b] = pairNames(name); requirePoints([a, b], '线段 ' + name); return sub(points[b], points[a]) }
  const tolerance = 1e-3
  const measured = (edgeName: string, expected: number) => {
    const actual = norm(edge(edgeName))
    if (Math.abs(actual - expected) > Math.max(Math.abs(expected), 1e-6) * tolerance) throw new Error('边 ' + edgeName + ' 题设应为 ' + expected.toFixed(6) + '，但当前坐标算得 ' + actual.toFixed(6))
  }
  const residualCheck = (label: string, residual: number) => { if (residual > tolerance) throw new Error(label + ' 不满足，归一化残差 ' + residual.toPrecision(8) + '，容差 ' + tolerance) }
  const planeNormal = (name: string) => {
    const names = pointNames(name); requirePoints(names, '平面 ' + name)
    const origin = points[names[0]]
    for (let i = 1; i < names.length - 1; i++) { const n = cross(sub(points[names[i]], origin), sub(points[names[i + 1]], origin)); if (norm(n) > 1e-10) return unit(n) }
    throw new Error('题设平面 ' + name + ' 的点共线，无法验证条件。')
  }
  for (const { text: givens, check } of givenClauses(statement, modeledIndex, Object.keys(points))) {
    const available = (names: string) => check(pointNames(names))
    for (const [edgeName, expected] of writtenLengths(givens)) if (available(edgeName)) {
      measured(edgeName, expected)
      addFact(`${edgeName} = ${formatFactNumber(expected)}`)
    }
    for (const [ratioText, lhsFactor, a, lhsDiv, rhsFactor, b, rhsDiv] of givens.matchAll(SEGMENT_RATIO)) {
      if (!available(a + b)) continue
      const lhsScale = (lhsFactor ? readMathNumber(lhsFactor) : 1) / (lhsDiv ? readMathNumber(lhsDiv) : 1)
      const rhsScale = (rhsFactor ? readMathNumber(rhsFactor) : 1) / (rhsDiv ? readMathNumber(rhsDiv) : 1)
      if (Number.isFinite(lhsScale) && lhsScale > 0 && Number.isFinite(rhsScale) && rhsScale > 0) {
        measured(a, (rhsScale / lhsScale) * norm(edge(b)))
        addFact(`比例 ${ratioText.trim()}`)
      }
    }
    for (const [, a, b, c] of givens.matchAll(new RegExp('(' + SEGMENT + ')[、,，和与](' + SEGMENT + ')[、,，和与](' + SEGMENT + ')两两垂直', 'g'))) {
      if (!available(a + b + c)) continue
      const [u, v, w] = [a, b, c].map(n => unit(edge(n)))
      residualCheck(a + '、' + b + '、' + c + ' 两两垂直', Math.max(...[dot(u, v), dot(u, w), dot(v, w)].map(Math.abs)))
      addFact(`${a}、${b}、${c} 两两垂直`)
    }
    for (const [, a, b, c] of givens.matchAll(new RegExp('△?(' + POINT + ')(' + POINT + ')(' + POINT + ')(?:为|是)等边三角形', 'g'))) {
      if (!available(a + b + c)) continue
      const length = norm(edge(a + b)); measured(b + c, length); measured(c + a, length)
      addFact(`△${a}${b}${c} 等边`)
    }
    const side = givens.match(/边长(?:为|等于|=)(\d+(?:\.\d+)?)(?:的菱形|[，,；;])/)
    if (side && /菱形/.test(givens) && available('ABCD') && ['A', 'B', 'C', 'D'].every(known)) {
      for (const e of ['AB', 'BC', 'CD', 'DA']) measured(e, Number(side[1]))
      residualCheck('底面 ABCD 菱形对边', Math.max(norm(sub(edge('AB'), edge('DC'))), norm(sub(edge('AD'), edge('BC')))) / Number(side[1]))
      addFact(`底面 ABCD 菱形（边长 ${side[1]}）`)
    }
    for (const [label, a, b, c, degrees] of givens.matchAll(new RegExp('∠(' + POINT + ')(' + POINT + ')(' + POINT + ')(?:=|为)(\\d+(?:\\.\\d+)?)°', 'g'))) {
      if (available(a + b + c)) {
        residualCheck(label, Math.abs(dot(unit(edge(b + a)), unit(edge(b + c))) - Math.cos(Number(degrees) * Math.PI / 180)))
        addFact(`∠${a}${b}${c} = ${degrees}°`)
      }
    }
    for (const [, a, relation, b] of givens.matchAll(new RegExp('(?<![A-Z0-9])(' + SEGMENT + ')(∥|平行于?|⊥|垂直于?)(' + SEGMENT + ')(?![A-Z0-9\'])', 'g'))) {
      if (!available(a + b)) continue
      const u = unit(edge(a)), v = unit(edge(b))
      const parallel = /∥|平行/.test(relation)
      residualCheck(a + relation + b, parallel ? norm(cross(u, v)) : Math.abs(dot(u, v)))
      addFact(`${a}${parallel ? '∥' : '⊥'}${b}`)
    }
    for (const [, line, plane] of givens.matchAll(new RegExp(LINE_PLANE_PERPENDICULAR, 'g'))) {
      if (available(line + plane)) {
        residualCheck(line + '⊥平面' + plane, norm(cross(unit(edge(line)), planeNormal(plane))))
        addFact(`${line}⊥平面${plane}`)
      }
    }
    for (const [, a, relation, b] of givens.matchAll(new RegExp(PLANE_PREFIX + '(' + PLANE + ')(∥|平行于?|⊥|垂直于?)' + PLANE_PREFIX + '(' + PLANE + ')', 'g'))) {
      if (!available(a + b)) continue
      const u = planeNormal(a), v = planeNormal(b)
      const parallel = /∥|平行/.test(relation)
      residualCheck('平面' + a + relation + '平面' + b, parallel ? norm(cross(u, v)) : Math.abs(dot(u, v)))
      addFact(`平面${a}${parallel ? '∥' : '⊥'}平面${b}`)
    }
    if (/直角梯形/.test(givens) && available('ABCD') && ['A', 'B', 'C', 'D'].every(known)) {
      const ab = unit(edge('AB')), cd = unit(edge('CD')), ad = unit(edge('AD')), bc = unit(edge('BC'))
      const first = norm(cross(ab, cd)) < tolerance, second = norm(cross(ad, bc)) < tolerance
      if (first === second || !(first ? Math.abs(dot(ab, ad)) < tolerance || Math.abs(dot(ab, bc)) < tolerance : Math.abs(dot(ad, ab)) < tolerance || Math.abs(dot(ad, cd)) < tolerance)) throw new Error('底面 ABCD 不是直角梯形：对边平行残差 ' + norm(cross(ab, cd)).toPrecision(8) + '/' + norm(cross(ad, bc)).toPrecision(8))
      addFact('底面 ABCD 直角梯形')
    }
    const metric = new RegExp('(' + DIHEDRAL + '|' + LINE_PLANE_ANGLE + '|' + POINT_PLANE + ')的?(?<kind>正弦|余弦|距离)(?:值)?(?:=|为|等于)(?<value>' + mathNumberPattern + ')(?![\\d/*×·√A-Za-z°=+^-]|\\.\\d)', 'g')
    for (const match of givens.matchAll(metric)) {
      const [label, source] = match, { kind, value } = match.groups!
      if (!available(source)) continue
      const target = readTargets(kind === '距离' ? source + '的距离' : source)[0]
      requirePoints(pointNames(source), source)
      const result = solveCustomPolyhedron({ vertices: points, edges: g.edges, faces: g.faces }, target)
      const degrees = result.dihedralDegrees ?? result.linePlaneDegrees
      const actual = kind === '距离' ? result.pointPlaneDistance : degrees === undefined ? undefined
        : kind === '正弦' ? Math.sin(degrees * Math.PI / 180) : Math.cos(degrees * Math.PI / 180)
      if (actual === undefined) throw new Error(label + ' 的度量类型与目标不匹配。')
      residualCheck(label, Math.abs(actual - readMathNumber(value)))
      addFact(label.trim())
    }
  }
  const questions = questionTargets(statement).filter(q => modeledIndex === undefined || q.index === modeledIndex)
  const preferred = preferredTarget(questions)
  if (preferred) {
    const multiple = questions.some(q => q.proof) && questions.some(q => !q.proof)
    const linePlaneProof = preferred.proof && preferred.target.taskType === 'line_plane_angle'
    const candidates = multiple || linePlaneProof || questions.some(q => q.index !== undefined) ? questions.map(q => q.target) : [preferred.target]
    const actual = g.highlightTargets
    const onlyProofCandidates = questions.every(q => q.proof || q.target.taskType === 'perpendicular')
    const modeledText = modeledProblemText(statement, modeledIndex)
    const quantitativeModel = !['perpendicular'].includes(actual.taskType)
      && (/(?:求|计算)/.test(modeledText) || (actual.taskType === 'section' && /截面|分成/.test(modeledText)))
    if (!(onlyProofCandidates && quantitativeModel) && !candidates.some(target => matchesTarget(target, actual, points))) {
      throw new Error('目标点/线/面与题干明确提出的目标不一致：当前 ' + signature(actual) + '；题设允许 ' + candidates.map(signature).join(' 或 '))
    }
    addFact('求解目标与题干一致')
  }
  return verified
}

export function validateCustomMidpoints(dsl: SceneDSL, statement: string, modeledIndex?: number): string[] {
  if (dsl.geometry.type !== 'custom_polyhedron') return []
  const midpoints = givenClauses(statement, modeledIndex, Object.keys(dsl.geometry.vertices)).flatMap(({ text, check }) =>
    [...text.matchAll(new RegExp('(' + POINT + ')(?:为|是)(?:线段|棱)?(' + POINT + ')(' + POINT + ')的?中点', 'g'))]
      .filter(([, n, a, b]) => check([n, a, b])))
  if (!midpoints.length) return []
  // All supported point paths are affine, so checking the interval endpoints proves the identity throughout it.
  const values = dsl.movingPoint ? [dsl.parameter.min, dsl.parameter.max] : [0]
  for (const value of values) {
    const { polyhedron: { vertices: points } } = buildSceneDSL(dsl, value)
    for (const [, n, a, b] of midpoints) {
      if (!points[n] || !points[a] || !points[b] || distance(points[n], lerp(points[a], points[b], .5)) > Math.max(1, distance(points[a], points[b])) * 1e-3) throw new Error(`点 ${n} 应为 ${a}${b} 的中点，当前偏离 ${points[n] && points[a] && points[b] ? distance(points[n], lerp(points[a], points[b], .5)).toPrecision(8) : '点缺失'}`)
    }
  }
  const verified: string[] = []
  for (const [, n, a, b] of midpoints) {
    const label = `${n} 为 ${a}${b} 中点`
    if (!verified.includes(label)) verified.push(label)
  }
  return verified
}
