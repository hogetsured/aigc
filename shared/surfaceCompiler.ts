import { normalizeProblemText, readMathNumber, mathNumberPattern } from './problemNormalizer.ts'
import { compileSurfaceExpr, integrate1D, integrate2D, integrate3D } from './surfaceMath.ts'

type SectionMode = 'horizontal' | 'tilted' | 'axial'
type ProfileSectionMode = 'disk' | 'axial'
type DemoMode = 'ray' | 'slice'
type Point2 = [number, number]
type Point3 = [number, number, number]
type Segment3 = [Point3, Point3]
type Bounds3 = { min: Point3; max: Point3; center: Point3 }
type Axis = 'x' | 'y' | 'z'
type Parameter = { min: number; max: number; initial: number; label?: string }
type SymbolicAssumption = { symbol: string; value: number; note?: string }
type SurfaceText = {
  title: string
  statement: string
  formula: string
  guidance: string
  subQuestions?: string[]
  symbolicAssumptions?: SymbolicAssumption[]
  teachingSteps?: [string, string, string]
  axisStrategy?: string
  commonPitfalls?: string[]
}

export type RevolutionSolidDSL = SurfaceText & {
  version: 1
  kind: 'revolution_solid'
  axis?: Axis
  baseRadius: number
  showInscribedSphere?: boolean
  showCircumscribedSphere?: boolean
  sectionPlane?: { mode: SectionMode; zRatio?: number; tiltDeg?: number }
  parameter: Parameter
} & ({ shape: 'cone' | 'cylinder'; height: number; topRadius?: number }
  | { shape: 'frustum'; height: number; topRadius: number }
  | { shape: 'sphere'; height?: number })

type IntegralDomain = { coord: 'cartesian'; xMin: number; xMax: number; yMinExpr: string; yMaxExpr: string }
  | { coord: 'cartesian_y'; yMin: number; yMax: number; xMinExpr: string; xMaxExpr: string }
  | { coord: 'polar'; thetaMin: number; thetaMax: number; rMinExpr: string; rMaxExpr: string }

export type CriticalLevel = { value: number; label: string }

export type IntegralRegionDSL = SurfaceText & {
  version: 1
  kind: 'integral_region'
  axis?: Axis
  domain: IntegralDomain
  zLowExpr: string
  zHighExpr: string
  integrandExpr?: string
  integralKind: 'volume' | 'double_integral' | 'triple_integral'
  defaultDemoMode: DemoMode
  domainLabel: string
  zBoundsLabel: string
  criticalLevels?: CriticalLevel[]
  parameter: Parameter
}

export type GeneralRevolutionDSL = SurfaceText & {
  version: 1
  kind: 'general_revolution'
  axis: Axis
  uMin: number
  uMax: number
  outerRadiusExpr: string
  innerRadiusExpr?: string
  defaultSectionMode?: ProfileSectionMode
  profileLabel: string
  parameter: Parameter
}

export type SurfaceDSL = RevolutionSolidDSL | IntegralRegionDSL | GeneralRevolutionDSL
type ReplyMetadata = { mode?: 'live' | 'fallback'; model?: string; requestId?: string; auditRecorded?: boolean; cached?: boolean }
export type ParseSurfaceReply = ReplyMetadata & ({ ok: true; surfaceDsl: SurfaceDSL } | { ok: false; message: string; error?: string; httpStatus?: number })

const boundTolerance = 1e-6
const minimumMeasure = 1e-5
const tau = 2 * Math.PI
const meshSteps = 36
const sectionModes = ['horizontal', 'tilted', 'axial'] as const
const profileSectionModes = ['disk', 'axial'] as const
const axes = ['x', 'y', 'z'] as const
const projectionPlanes = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] } as const
const planeLabels = { x: 'yz', y: 'xz', z: 'xy' } as const
const demoModes = ['ray', 'slice'] as const
const unsupportedMessage = '当前支持圆锥、圆柱、圆台、球和具有明确投影及上下边界的积分区域。请补充题设尺寸或积分边界。'
export const surfaceCompileTimeoutMessage = 'AI 曲面建模超时，请重试，或单独输入所求区域的投影和上下边界。'

function object(raw: unknown, label: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${label}须为对象。`)
  return raw as Record<string, unknown>
}

function finite(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(`${label}须为有限数值。`)
  return raw
}

function positive(raw: unknown, label: string): number {
  const value = finite(raw, label)
  if (value <= 0) throw new Error(`${label}须大于 0。`)
  return value
}

function choice<const T extends string>(raw: unknown, choices: readonly T[], label: string): T {
  for (const value of choices) if (value === raw) return value
  throw new Error(`${label}须为 ${choices.join('、')} 之一。`)
}

function text(raw: unknown, label: string, limit = 4000): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > limit) throw new Error(`${label}须为 1 至 ${limit} 字的文字。`)
  return raw.trim()
}

function optionalBoolean(raw: unknown, label: string): boolean | undefined {
  if (raw !== undefined && typeof raw !== 'boolean') throw new Error(`${label}须为布尔值。`)
  return raw
}

function ordered(min: number, max: number, label: string) {
  if (max <= min || !Number.isFinite(max - min)) throw new Error(`${label}的上界须大于下界且区间长度须有限。`)
}

function readParameter(raw: unknown): Parameter {
  const p = object(raw, '参数')
  const min = finite(p.min, '参数下限'), max = finite(p.max, '参数上限'), initial = finite(p.initial, '参数初值')
  ordered(min, max, '参数')
  if (initial < min || initial > max) throw new Error('参数初值须在定义域内。')
  return { min, max, initial, ...(p.label === undefined ? {} : { label: text(p.label, '参数标签', 100) }) }
}

function readSurfaceText(raw: Record<string, unknown>): SurfaceText {
  let subQuestions: string[] | undefined
  if (raw.subQuestions !== undefined) {
    if (!Array.isArray(raw.subQuestions) || raw.subQuestions.length > 20) throw new Error('小问须为最多 20 项的文字数组。')
    subQuestions = Array.from(raw.subQuestions, entry => text(entry, '小问', 1000))
  }
  const result: SurfaceText = { title: text(raw.title, '标题', 160), statement: text(raw.statement, '题干'),
    formula: text(raw.formula, '公式'), guidance: text(raw.guidance, '引导'), ...(subQuestions ? { subQuestions } : {}) }
  if (raw.symbolicAssumptions !== undefined) {
    if (!Array.isArray(raw.symbolicAssumptions) || raw.symbolicAssumptions.length > 6) throw new Error('符号假设最多 6 项。')
    result.symbolicAssumptions = Array.from(raw.symbolicAssumptions, entry => {
      const { symbol, value, note } = object(entry, '符号假设')
      const number = finite(value, '符号演示值')
      if (number === 0) throw new Error('符号演示值须非零。')
      return { symbol: text(symbol, '符号', 20), value: number,
        ...(note === undefined ? {} : { note: boundedText(note, '符号备注', 80) }) }
    })
  }
  if (raw.teachingSteps !== undefined) {
    if (!Array.isArray(raw.teachingSteps) || raw.teachingSteps.length !== 3) throw new Error('教学步骤须恰好有 3 项。')
    const [first, second, third] = raw.teachingSteps
    result.teachingSteps = [text(first, '教学步骤', 300), text(second, '教学步骤', 300), text(third, '教学步骤', 300)]
  }
  if (raw.axisStrategy !== undefined) result.axisStrategy = boundedText(raw.axisStrategy, '选轴策略', 500)
  if (raw.commonPitfalls !== undefined) {
    if (!Array.isArray(raw.commonPitfalls) || raw.commonPitfalls.length < 1 || raw.commonPitfalls.length > 5) {
      throw new Error('常见易错点须有 1 至 5 项。')
    }
    result.commonPitfalls = Array.from(raw.commonPitfalls, entry => boundedText(entry, '常见易错点', 300))
  }
  return result
}

function boundedText(raw: unknown, label: string, limit: number): string {
  if (typeof raw !== 'string' || raw.length > limit) throw new Error(`${label}须为不超过 ${limit} 字的文字。`)
  return raw.trim()
}

function expression(raw: unknown, label: string): string {
  return text(raw, label, 160)
}

function compileBound(raw: string, vars: readonly string[], label: string) {
  try { return compileSurfaceExpr(raw, vars) }
  catch (error) { throw new Error(`${label}无效。${error instanceof Error ? error.message : ''}`) }
}

function readSection(raw: unknown): RevolutionSolidDSL['sectionPlane'] {
  if (raw === undefined) return undefined
  const p = object(raw, '截面平面')
  const mode = choice(p.mode, sectionModes, '截面模式')
  const zRatio = p.zRatio === undefined ? undefined : finite(p.zRatio, '截面高度比例')
  const tiltDeg = p.tiltDeg === undefined ? undefined : finite(p.tiltDeg, '截面倾角')
  if (zRatio !== undefined && (zRatio < 0 || zRatio > 1)) throw new Error('截面高度比例须在 [0, 1] 内。')
  if (tiltDeg !== undefined && (tiltDeg < 0 || tiltDeg > 90)) throw new Error('截面倾角须在 [0°, 90°] 内。')
  return { mode, ...(zRatio === undefined ? {} : { zRatio }), ...(tiltDeg === undefined ? {} : { tiltDeg }) }
}

function readDomain(raw: unknown): IntegralDomain {
  const d = object(raw, '投影区域')
  const coord = choice(d.coord, ['cartesian', 'cartesian_y', 'polar'], '投影坐标类型')
  if (coord === 'cartesian') {
    const xMin = finite(d.xMin, 'x 下界'), xMax = finite(d.xMax, 'x 上界')
    ordered(xMin, xMax, 'x')
    return { coord, xMin, xMax, yMinExpr: expression(d.yMinExpr, 'y 下界表达式'), yMaxExpr: expression(d.yMaxExpr, 'y 上界表达式') }
  }
  if (coord === 'cartesian_y') {
    const yMin = finite(d.yMin, 'y 下界'), yMax = finite(d.yMax, 'y 上界')
    ordered(yMin, yMax, 'y')
    return { coord, yMin, yMax, xMinExpr: expression(d.xMinExpr, 'x 下界表达式'), xMaxExpr: expression(d.xMaxExpr, 'x 上界表达式') }
  }
  const thetaMin = finite(d.thetaMin, 'theta 下界'), thetaMax = finite(d.thetaMax, 'theta 上界')
  ordered(thetaMin, thetaMax, 'theta')
  if (thetaMax - thetaMin > tau + 1e-12) throw new Error('极角区间不得超过 2π，以免重复覆盖投影。')
  return { coord, thetaMin, thetaMax, rMinExpr: expression(d.rMinExpr, 'r 下界表达式'), rMaxExpr: expression(d.rMaxExpr, 'r 上界表达式') }
}

export function validateSurfaceDSL(raw: unknown): SurfaceDSL {
  const candidate = object(raw, '曲面模型')
  if (candidate.version !== 1) throw new Error('曲面模型版本须为 1。')
  const kind = choice(candidate.kind, ['revolution_solid', 'integral_region', 'general_revolution'], '曲面模型类型')
  const axis = candidate.axis === undefined ? undefined : choice(candidate.axis, axes, '坐标轴')
  const common = { version: 1 as const, ...readSurfaceText(candidate), parameter: readParameter(candidate.parameter),
    ...(axis === undefined ? {} : { axis }) }
  if (kind === 'general_revolution') {
    const uMin = finite(candidate.uMin, '轴向下界'), uMax = finite(candidate.uMax, '轴向上界')
    ordered(uMin, uMax, '轴向区间')
    const dsl: GeneralRevolutionDSL = { ...common, kind, axis: axis ?? 'z', uMin, uMax,
      outerRadiusExpr: expression(candidate.outerRadiusExpr, '外半径表达式'),
      ...(candidate.innerRadiusExpr === undefined ? {} : { innerRadiusExpr: expression(candidate.innerRadiusExpr, '内半径表达式') }),
      ...(candidate.defaultSectionMode === undefined ? {} : { defaultSectionMode: choice(candidate.defaultSectionMode, profileSectionModes, '截面模式') }),
      profileLabel: text(candidate.profileLabel, '母线标签') }
    const profile = revolutionProfile(dsl)
    for (let i = 0; i <= 2 * meshSteps; i++) profile.sample(profile.at(i / (2 * meshSteps)))
    profileVolume(dsl, profile.sample)
    return dsl
  }
  if (kind === 'revolution_solid') {
    const shape = choice(candidate.shape, ['cone', 'cylinder', 'frustum', 'sphere'], '旋转体形状')
    const baseRadius = positive(candidate.baseRadius, '底面半径或球半径')
    const height = shape === 'sphere' && candidate.height === undefined ? 2 * baseRadius : positive(candidate.height, '高度')
    if (shape === 'sphere' && Math.abs(height / baseRadius - 2) > 1e-12) throw new Error('球的高度须为直径。')
    const showInscribedSphere = optionalBoolean(candidate.showInscribedSphere, '内切球开关')
    const showCircumscribedSphere = optionalBoolean(candidate.showCircumscribedSphere, '外接球开关')
    const sectionPlane = readSection(candidate.sectionPlane)
    const fields = { ...common, kind, baseRadius, height: shape === 'sphere' ? 2 * baseRadius : height,
      ...(sectionPlane ? { sectionPlane } : {}),
      ...(showInscribedSphere === undefined ? {} : { showInscribedSphere }),
      ...(showCircumscribedSphere === undefined ? {} : { showCircumscribedSphere }) }
    const dsl: RevolutionSolidDSL = shape === 'frustum'
      ? { ...fields, shape, topRadius: positive(candidate.topRadius, '圆台顶面半径') }
      : { ...fields, shape }
    if (dsl.shape === 'frustum' && dsl.topRadius === baseRadius) throw new Error('圆台的两个底面半径须不同。')
    const measures = revolutionMeasures(dsl)
    if (![measures.height, measures.totalArea, measures.volume, measures.circumscribedSphere.radius,
      measures.inscribedSphere.radius].every(value => Number.isFinite(value) && value > 0)) throw new Error('旋转体尺寸超出可计算范围。')
    return dsl
  }
  const integralKind = choice(candidate.integralKind, ['volume', 'double_integral', 'triple_integral'], '积分类型')
  let criticalLevels: CriticalLevel[] | undefined
  if (candidate.criticalLevels !== undefined) {
    if (!Array.isArray(candidate.criticalLevels) || candidate.criticalLevels.length < 1 || candidate.criticalLevels.length > 4) {
      throw new Error('临界高度须有 1 至 4 项。')
    }
    criticalLevels = candidate.criticalLevels.map(entry => {
      const obj = object(entry, '临界高度')
      return { value: finite(obj.value, '临界高度数值'), label: text(obj.label, '临界高度标签', 60) }
    })
  }
  const dsl: IntegralRegionDSL = { ...common, kind, integralKind, domain: readDomain(candidate.domain),
    zLowExpr: expression(candidate.zLowExpr, 'z 下界表达式'), zHighExpr: expression(candidate.zHighExpr, 'z 上界表达式'),
    ...(candidate.integrandExpr === undefined ? {} : { integrandExpr: expression(candidate.integrandExpr, '被积函数') }),
    defaultDemoMode: choice(candidate.defaultDemoMode, demoModes, '演示模式'),
    domainLabel: text(candidate.domainLabel, '投影区域标签'), zBoundsLabel: text(candidate.zBoundsLabel, '高度边界标签'),
    ...(criticalLevels ? { criticalLevels } : {}) }
  const region = integralRegion(dsl)
  const steps = 20
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    const column = region.sample((i + .5) / steps, (j + .5) / steps)
    if (column.thickness > 0) {
      for (const fraction of [.1, .5, .9]) {
        if (!Number.isFinite(region.evaluateIntegrand(column, column.zLow + fraction * column.thickness))) throw new Error('被积函数在积分区域内部须为有限数值。')
      }
    }
  }
  // Mesh vertices lie on the boundary and must also have finite bounds.
  for (let i = 0; i <= meshSteps; i++) {
    const t = i / meshSteps
    for (let j = 0; j <= meshSteps; j++) region.sample(t, j / meshSteps)
  }
  if (criticalLevels) {
    const { heightBounds: [hMin, hMax] } = regionMesh(region)
    for (const level of criticalLevels) {
      if (level.value < hMin - boundTolerance || level.value > hMax + boundTolerance) {
        throw new Error(`临界高度 ${level.value} 超出立体高度范围。`)
      }
    }
  }
  integralMeasures(dsl, region)
  return dsl
}

export function validateCompiledSurface(raw: unknown, originalStatement: string): ParseSurfaceReply {
  const reply = object(raw, '曲面编译结果')
  if (reply.supported === false) return { ok: false, message: text(reply.message, '不支持原因', 1000) }
  const candidate = object(reply.supported === true ? reply.surfaceDsl : reply, '曲面模型')
  if (reply.supported !== true && !Object.hasOwn(candidate, 'kind')) throw new Error('需返回 supported 和 surfaceDsl，或独立的曲面模型。')
  if (candidate.statement !== undefined && typeof candidate.statement !== 'string') throw new Error('题干须为文字。')
  const rawCandidate = ((candidate.statement as string | undefined) ?? '').trim()
  const normalizedCandidate = normalizeProblemText(rawCandidate).text
  const preserved = !normalizedCandidate || normalizedCandidate === '见输入题干'
    ? originalStatement.trim()
    : rawCandidate
  const surfaceDsl = validateSurfaceDSL({ ...candidate, statement: preserved })
  // Only clear unmistakable numeric radius/height declarations. Keep unknown symbols,
  // absent dimensions, and every actual algebraic occurrence in the original problem.
  const statement = normalizeProblemText(originalStatement).text.replace(/\s+/g, '')
  const numericEnd = '(?=$|[，,。；;、！？!?）)]|厘米|毫米|米|的|且|并|求)'
  const assigned = new RegExp('(?<![A-Za-z0-9_])[Rrh](?:=|为|等于)(' + mathNumberPattern + ')' + numericEnd, 'g')
  const unassigned = statement.replace(assigned, '$1')
  const numericRadius = new RegExp('半径(?:为|是|等于|=)?' + mathNumberPattern + numericEnd).test(unassigned)
  const numericHeight = new RegExp('(?:高度|高)(?:为|是|等于|=)?' + mathNumberPattern + numericEnd).test(unassigned)
  if (surfaceDsl.symbolicAssumptions) {
    const assumptions = surfaceDsl.symbolicAssumptions.filter(({ symbol }) => {
      if (!/^[Rrh]$/.test(symbol)) return true
      if (new RegExp('(?<![A-Za-z0-9_])' + symbol + '(?![A-Za-z0-9_])').test(unassigned)) return true
      // A frustum has two radii: a single numeric radius does not resolve both.
      if (surfaceDsl.kind === 'revolution_solid' && surfaceDsl.shape === 'frustum' && symbol !== 'h') return true
      return !(symbol === 'h' ? numericHeight : numericRadius)
    })
    if (assumptions.length) surfaceDsl.symbolicAssumptions = assumptions
    else delete surfaceDsl.symbolicAssumptions
  }
  return { ok: true, surfaceDsl }
}

function parameterFraction(parameter: Parameter, value: number) {
  const t = Number.isFinite(value) ? value : parameter.initial
  return Math.max(0, Math.min(1, (t - parameter.min) / (parameter.max - parameter.min)))
}

// The projection coordinates follow the visible axis order: xy, yz, or xz.
function toWorld([u, v, w]: Point3, axis: Axis): Point3 {
  if (axis === 'x') return [w, u, v]
  if (axis === 'y') return [u, w, v]
  return [u, v, w]
}

function axisBounds(min: Point3, max: Point3, axis: Axis): Bounds3 {
  return boundingBox(toWorld(min, axis), toWorld(max, axis))
}

function boundingBox(min: Point3, max: Point3): Bounds3 {
  return { min, max, center: [min[0] / 2 + max[0] / 2, min[1] / 2 + max[1] / 2, min[2] / 2 + max[2] / 2] }
}

type SphereMeasure = { centerZ: number; radius: number; tangentToAll: boolean }
type SectionShape = '圆' | '椭圆' | '抛物线' | '双曲线' | '等腰三角形' | '矩形' | '等腰梯形'
type SolidSection = { mode: SectionMode; z0: number; tiltDeg: number; shape: SectionShape; radius: number | null; area: number; contour: Point3[] }

function revolutionMeasures(dsl: RevolutionSolidDSL) {
  const { shape, baseRadius: base } = dsl
  const height = shape === 'sphere' ? 2 * base : dsl.height
  const top = shape === 'cylinder' ? base : shape === 'frustum' ? dsl.topRadius : 0
  const boxRadius = Math.max(base, top)
  const bounds = boundingBox([-boxRadius, -boxRadius, 0], [boxRadius, boxRadius, height])
  if (shape === 'sphere') {
    const area = 4 * Math.PI * base ** 2
    const sphere: SphereMeasure = { centerZ: base, radius: base, tangentToAll: true }
    return { height, top, bounds, slantHeight: null, lateralArea: area, totalArea: area, volume: area * base / 3,
      sectorAngleRad: null, sectorAngleDeg: null, inscribedSphere: sphere, circumscribedSphere: sphere }
  }
  const slantHeight = Math.hypot(height, base - top)
  const lateralArea = Math.PI * (base + top) * slantHeight
  const totalArea = lateralArea + Math.PI * (base ** 2 + top ** 2)
  const volume = Math.PI * height * (base ** 2 + base * top + top ** 2) / 3
  const sectorAngleRad = shape === 'cone' ? tau * (base / slantHeight) : null
  const sectorAngleDeg = shape === 'cone' ? 360 * (base / slantHeight) : null
  // The largest contained sphere touches every bounding surface only for the tangent proportions.
  const tangentRadius = boxRadius * (height / (slantHeight + Math.abs(base - top)))
  const radius = Math.min(height / 2, tangentRadius)
  const centerZ = shape === 'cylinder' ? height / 2 : base >= top ? radius : height - radius
  const tangentToAll = shape === 'cone' || Math.abs(tangentRadius - height / 2) <= 1e-12 * (height / 2)
  const circCenter = height / 2 + ((top - base) / height) * ((top + base) / 2)
  return { height, top, bounds, slantHeight, lateralArea, totalArea, volume, sectorAngleRad, sectorAngleDeg,
    inscribedSphere: { centerZ, radius, tangentToAll },
    circumscribedSphere: { centerZ: circCenter, radius: Math.hypot(base, circCenter), tangentToAll: true } }
}

function circleContour(center: Point3, radius: number, cosine: number, sine: number): Point3[] {
  if (radius === 0) return [center]
  return Array.from({ length: 96 }, (_, i) => {
    const angle = tau * i / 96, u = radius * Math.cos(angle)
    return [center[0] + u * cosine, center[1] + radius * Math.sin(angle), center[2] + u * sine]
  })
}

function solidSection(dsl: RevolutionSolidDSL, top: number, height: number, value: number, override?: SectionMode, runtimeTilt?: number): SolidSection {
  const mode = override ?? dsl.sectionPlane?.mode ?? 'horizontal'
  const offset = dsl.sectionPlane?.zRatio === undefined ? 0 : dsl.sectionPlane.zRatio - parameterFraction(dsl.parameter, dsl.parameter.initial)
  const ratio = Math.max(0, Math.min(1, parameterFraction(dsl.parameter, value) + offset))
  const z0 = height * ratio
  const tiltDeg = mode === 'axial' ? 90 : mode === 'horizontal' ? 0 : runtimeTilt ?? dsl.sectionPlane?.tiltDeg ?? 30
  const angle = tiltDeg * Math.PI / 180
  const cosine = tiltDeg === 90 ? 0 : Math.cos(angle), sine = Math.sin(angle)
  const common = { mode, z0, tiltDeg }
  const base = dsl.baseRadius
  if (dsl.shape === 'sphere') {
    const distance = (base - z0) * cosine
    const radius = Math.sqrt(Math.max(0, (base - distance) * (base + distance)))
    const center: Point3 = [distance * sine, 0, base - distance * cosine]
    return { ...common, shape: '圆', radius, area: Math.PI * radius ** 2, contour: circleContour(center, radius, cosine, sine) }
  }
  if (tiltDeg === 0) {
    const radius = base * (1 - ratio) + top * ratio
    return { ...common, shape: '圆', radius, area: Math.PI * radius ** 2, contour: circleContour([0, 0, z0], radius, 1, 0) }
  }
  if (tiltDeg === 90) {
    const shape = dsl.shape === 'cone' ? '等腰三角形' : dsl.shape === 'cylinder' ? '矩形' : '等腰梯形'
    const contour: Point3[] = [[0, -base, 0], [0, base, 0], [0, top, height]]
    if (top > 0) contour.push([0, -top, height])
    return { ...common, shape, radius: null, area: (base + top) * height, contour }
  }

  // In plane coordinates s, y, the section satisfies |s cos(tilt)| <= R(z0 + s sin(tilt)).
  const atAxis = base * (1 - ratio) + top * ratio
  const radialSlope = (top - base) / height * sine
  let lo = -z0 / sine, hi = (height - z0) / sine
  for (const coefficient of [cosine - radialSlope, -cosine - radialSlope]) {
    if (coefficient > 0) hi = Math.min(hi, atAxis / coefficient)
    if (coefficient < 0) lo = Math.max(lo, atAxis / coefficient)
  }
  const shape: SectionShape = dsl.shape === 'cylinder' ? '椭圆'
    : Math.abs(Math.abs(radialSlope) - cosine) < 1e-12 ? '抛物线' : Math.abs(radialSlope) < cosine ? '椭圆' : '双曲线'
  if (hi <= lo) return { ...common, shape, radius: null, area: 0, contour: [[0, 0, z0]] }
  const half = (hi - lo) / 2, middle = lo + half
  const halfWidth = (s: number) => {
    const radial = Math.max(0, atAxis + radialSlope * s), x = Math.abs(s * cosine)
    return Math.sqrt(Math.max(0, radial - x)) * Math.sqrt(radial + x)
  }
  const area = integrate1D(t => 2 * halfWidth(middle + half * Math.sin(t)) * half * Math.cos(t), -Math.PI / 2, Math.PI / 2)
  const upper = Array.from({ length: 65 }, (_, i): Point3 => {
    const s = lo + (hi - lo) * i / 64
    return [s * cosine, halfWidth(s), Math.max(0, Math.min(height, z0 + s * sine))]
  })
  const lower = upper.toReversed().filter((point, i) => (i !== 0 && i !== 64) || point[1] > 0)
    .map(([x, y, z]): Point3 => [x, -y, z])
  return { ...common, shape, radius: null, area, contour: [...upper, ...lower] }
}

export type InscribedTangency = {
  center: Point3
  baseFoot: Point3
  slantFoot: Point3
  baseEdge: Point3
  apexOrTop: Point3
}

export function solveRevolutionSolid(dsl: RevolutionSolidDSL, paramValue: number, sectionModeOverride?: SectionMode, options?: { tiltDeg?: number }) {
  const axis = dsl.axis ?? 'z'
  const { top, ...measures } = revolutionMeasures(dsl)
  const tilt = options?.tiltDeg
  const runtimeTilt = tilt !== undefined && Number.isFinite(tilt) ? clamp(tilt, 0, 89) : undefined
  const section = solidSection(dsl, top, measures.height, paramValue, sectionModeOverride, runtimeTilt)
  const axial = section.mode === 'axial' ? section : solidSection(dsl, top, measures.height, paramValue, 'axial')
  const sphereInWorld = (sphere: SphereMeasure) => ({ ...sphere, center: toWorld([0, 0, sphere.centerZ], axis) })
  let inscribedTangency: InscribedTangency | null = null
  if (dsl.shape !== 'sphere') {
    const h = measures.height
    const cZ = measures.inscribedSphere.centerZ
    const p0: Point3 = [0, dsl.baseRadius, 0]
    const p1: Point3 = [0, top, h]
    const dy = p1[1] - p0[1], dz = p1[2] - p0[2]
    const lenSq = dy * dy + dz * dz
    const s = lenSq > 0 ? clamp(((0 - p0[1]) * dy + (cZ - p0[2]) * dz) / lenSq, 0, 1) : 0
    const slantFoot: Point3 = [0, p0[1] + s * dy, p0[2] + s * dz]
    const baseZ = dsl.shape === 'frustum' && dsl.baseRadius < top ? h : 0
    inscribedTangency = {
      center: toWorld([0, 0, cZ], axis),
      baseFoot: toWorld([0, 0, baseZ], axis),
      slantFoot: toWorld(slantFoot, axis),
      baseEdge: toWorld(p0, axis),
      apexOrTop: toWorld(p1, axis),
    }
  }
  return { ...measures, axis, bounds: axisBounds(measures.bounds.min, measures.bounds.max, axis),
    inscribedSphere: sphereInWorld(measures.inscribedSphere), circumscribedSphere: sphereInWorld(measures.circumscribedSphere),
    inscribedTangency,
    section: { ...section, contour: section.contour.map(point => toWorld(point, axis)) },
    axialOutline: axial.contour.map(point => toWorld(point, axis)) }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function revolutionProfile(dsl: GeneralRevolutionDSL) {
  const axis = dsl.axis ?? 'z'
  const outer = compileBound(dsl.outerRadiusExpr, ['u', axis], '外半径')
  const inner = compileBound(dsl.innerRadiusExpr ?? '0', ['u', axis], '内半径')
  function sample(u: number): Point2 {
    const vars = { u, [axis]: u }
    const outerRadius = outer(vars), innerRadius = inner(vars)
    if (!Number.isFinite(outerRadius) || !Number.isFinite(innerRadius) || outerRadius < 0
      || innerRadius < 0 || innerRadius > outerRadius + boundTolerance) {
      throw new Error('半径须为有限数值且满足 0 ≤ 内半径 ≤ 外半径。')
    }
    return [outerRadius, Math.min(innerRadius, outerRadius)]
  }
  const at = (fraction: number) => dsl.uMin * (1 - fraction) + dsl.uMax * fraction
  return { at, sample }
}

function profileVolume(dsl: GeneralRevolutionDSL, sample: (u: number) => Point2) {
  const volume = Math.PI * integrate1D(u => {
    const [outer, inner] = sample(u)
    return (outer - inner) * (outer + inner)
  }, dsl.uMin, dsl.uMax)
  if (!Number.isFinite(volume) || volume <= minimumMeasure) throw new Error('旋转体的体积须有限且大于 10⁻⁵。')
  return volume
}

export function solveGeneralRevolution(dsl: GeneralRevolutionDSL, paramValue: number, modeOverride?: ProfileSectionMode) {
  const { uMin, uMax } = dsl
  const axis = dsl.axis ?? 'z'
  const { at, sample } = revolutionProfile(dsl)
  const volume = profileVolume(dsl, sample)
  function lateral(radiusIndex: 0 | 1) {
    const area = 2 * Math.PI * integrate1D(u => {
      const radius = sample(u)[radiusIndex]
      if (radius === 0) return 0
      const step = Math.min((uMax - uMin) * 1e-6, (u - uMin) / 2, (uMax - u) / 2)
      const lo = u - step, hi = u + step
      const slope = hi === lo ? 0 : (sample(hi)[radiusIndex] - sample(lo)[radiusIndex]) / (hi - lo)
      return radius * Math.hypot(1, slope)
    }, uMin, uMax)
    if (!Number.isFinite(area)) throw new Error('旋转体的侧面积须为有限数值。')
    return area
  }
  const lateralArea = lateral(0)
  const innerLateralArea = dsl.innerRadiusExpr === undefined ? 0 : lateral(1)
  const uSteps = meshSteps, vSteps = 64
  const outerPts: Point3[] = [], innerPts: Point3[] = [], indices: number[] = []
  const outerFnPts: Point3[] = [], innerFnPts: Point3[] = []
  let maxRadius = 0
  let hasHole = false
  for (let i = 0; i <= uSteps; i++) {
    const u = at(i / uSteps), [outer, inner] = sample(u)
    maxRadius = Math.max(maxRadius, outer)
    hasHole ||= inner > 0
    outerFnPts.push(toWorld([outer, 0, u], axis))
    innerFnPts.push(toWorld([inner, 0, u], axis))
    for (let j = 0; j <= vSteps; j++) {
      const theta = tau * (j % vSteps) / vSteps, cosine = Math.cos(theta), sine = Math.sin(theta)
      outerPts.push(toWorld([outer * cosine, outer * sine, u], axis))
      innerPts.push(toWorld([inner * cosine, inner * sine, u], axis))
      if (i < uSteps && j < vSteps) {
        const a = i * (vSteps + 1) + j, b = a + vSteps + 1, c = b + 1, d = a + 1
        indices.push(...(axis === 'y' ? [a, b, c, a, c, d] : [a, d, c, a, c, b]))
      }
    }
  }
  const bounds = axisBounds([-maxRadius, -maxRadius, uMin], [maxRadius, maxRadius, uMax], axis)
  const mode = modeOverride ?? dsl.defaultSectionMode ?? 'disk'
  const u0 = at(parameterFraction(dsl.parameter, paramValue))
  const [outerRadius, innerRadius] = sample(u0)
  const contour = (radius: number) => circleContour([0, 0, u0], radius, 1, 0).map(point => toWorld(point, axis))
  const reflect = (points: Point3[]) => points.map(([x, y, z]): Point3 => axis === 'x' ? [x, -y, z] : [-x, y, z])
  const axialPolygon = [...outerFnPts, ...(hasHole ? innerFnPts : reflect(outerFnPts)).toReversed()]
  // A washer may cut into two separate pieces in an axial plane.
  const axialPolygons = hasHole ? [axialPolygon, reflect(axialPolygon).reverse()] : [axialPolygon]
  const area = mode === 'disk' ? Math.PI * (outerRadius - innerRadius) * (outerRadius + innerRadius)
    : 2 * integrate1D(u => { const [outer, inner] = sample(u); return outer - inner }, uMin, uMax)
  return { axis, uMin, uMax, volume, lateralArea, innerLateralArea, bounds,
    mesh: { uSteps, vSteps, outerPts, innerPts, indices, outerFnPts, innerFnPts },
    section: { mode, u0, outerRadius, innerRadius, area, outerContour: contour(outerRadius),
      innerContour: innerRadius > 0 ? contour(innerRadius) : [], axialPolygon, axialPolygons, profileCurve: outerFnPts } }
}

type ProjectionPoint = { x: number; y: number; r: number; theta: number }
type Column = ProjectionPoint & { zLow: number; zHigh: number; thickness: number }

function integralRegion(dsl: IntegralRegionDSL) {
  const d = dsl.domain
  const axis = dsl.axis ?? 'z'
  const [p1, p2] = projectionPlanes[axis]
  const polar = d.coord === 'polar'
  const reversed = d.coord === 'cartesian_y'
  const [uMin, uMax, lowExpr, highExpr] = polar ? [d.thetaMin, d.thetaMax, d.rMinExpr, d.rMaxExpr]
    : reversed ? [d.yMin, d.yMax, d.xMinExpr, d.xMaxExpr] : [d.xMin, d.xMax, d.yMinExpr, d.yMaxExpr]
  const outerVar = polar ? 'theta' : reversed ? p2 : p1
  const innerVar = polar ? 'r' : reversed ? p1 : p2
  const lowV = compileBound(lowExpr, [outerVar], `${innerVar} 下界`)
  const highV = compileBound(highExpr, [outerVar], `${innerVar} 上界`)
  const heightVars = polar ? ['r', 'theta', p1, p2] : [p1, p2]
  const lowZ = compileBound(dsl.zLowExpr, heightVars, `${axis} 下界`)
  const highZ = compileBound(dsl.zHighExpr, heightVars, `${axis} 上界`)
  const integrand = compileBound(dsl.integrandExpr ?? '1', ['x', 'y', 'z', 'r', 'theta'], '被积函数')
  const outer = (t: number) => t === 1 ? uMax : uMin + (uMax - uMin) * t
  function projectionBounds(u: number): [number, number] {
    const vars = { [outerVar]: u }
    let low = lowV(vars), high = highV(vars)
    if (!Number.isFinite(high - low)) throw new Error('投影上下界及其差值须为有限数值。')
    if (high < low - 1e-11) throw new Error('投影上下界颠倒，须保证上界不低于下界。')
    if (polar && Math.min(low, high) < -1e-11) throw new Error('极坐标半径须非负。')
    if (polar) low = Math.max(0, low)
    high = Math.max(low, high)
    return [low, high]
  }
  function project(u: number, v: number): ProjectionPoint {
    if (polar) return { x: v * Math.cos(u), y: v * Math.sin(u), r: v, theta: u }
    const [x, y] = reversed ? [v, u] : [u, v]
    return { x, y, r: Math.hypot(x, y), theta: Math.atan2(y, x) }
  }
  // Column x/y and zLow/zHigh retain their historical keys for projection p1/p2 and axis height.
  function evaluateIntegrand({ x, y, r, theta }: ProjectionPoint, w: number) {
    return integrand({ [p1]: x, [p2]: y, [axis]: w, r, theta })
  }
  function column(u: number, v: number): Column {
    const point = project(u, v)
    const vars = { [p1]: point.x, [p2]: point.y, r: point.r, theta: point.theta }
    const zLow = lowZ(vars), high = highZ(vars)
    if (!Number.isFinite(high - zLow)) throw new Error(`${axis} 上下界及其差值须为有限数值。`)
    if (high < zLow - boundTolerance) throw new Error(`${axis} 上下界颠倒，须保证 ${axis} 上界不低于 ${axis} 下界。`)
    const zHigh = Math.max(zLow, high)
    return { ...point, zLow, zHigh, thickness: zHigh - zLow }
  }
  function location(t: number, f: number): [number, number] {
    const u = outer(t), [low, high] = projectionBounds(u)
    return [u, low + f * (high - low)]
  }
  return { axis, polar, reversed, uMin, uMax, outer, projectionBounds, project, column, location, evaluateIntegrand,
    hasHeightVariable: integrand.variables.includes(axis),
    sample: (t: number, f: number) => column(...location(t, f)), jacobian: (_u: number, v: number) => polar ? v : 1 }
}

type Region = ReturnType<typeof integralRegion>

function evalIntegral(dsl: IntegralRegionDSL, region: Region, low: (u: number) => number, high: (u: number) => number, order: 16 | 24) {
  const { uMin, uMax, column, jacobian, evaluateIntegrand } = region
  if (region.hasHeightVariable || dsl.integralKind === 'triple_integral') {
    return integrate3D((u, v, w) => evaluateIntegrand(region.project(u, v), w) * jacobian(u, v), uMin, uMax, low, high,
      (u, v) => column(u, v).zLow, (u, v) => column(u, v).zHigh, order, order, order)
  }
  return integrate2D((u, v) => {
    const point = column(u, v)
    return point.thickness === 0 ? 0 : evaluateIntegrand(point, point.zLow) * point.thickness * jacobian(u, v)
  }, uMin, uMax, low, high, order, order)
}

function hasBoundarySingularity(region: Region) {
  for (const t of [0, 0.5, 1]) {
    for (const f of [0, 1]) {
      const point = region.sample(t, f)
      for (const wf of [0, 0.5, 1]) {
        if (!Number.isFinite(region.evaluateIntegrand(point, point.zLow + wf * point.thickness))) return true
      }
    }
  }
  return false
}

function integralMeasures(dsl: IntegralRegionDSL, region: Region) {
  const { uMin, uMax, projectionBounds, column, jacobian } = region
  let interiorU = uMin, widest = 0
  const low = (u: number) => {
    const [min, max] = projectionBounds(u)
    if (max - min > widest) { widest = max - min; interiorU = u }
    return min
  }
  const high = (u: number) => projectionBounds(u)[1]
  const domainArea = integrate2D(jacobian, uMin, uMax, low, high)
  if (!Number.isFinite(domainArea) || domainArea <= minimumMeasure) throw new Error('投影区域的面积须有限且大于 10⁻⁵。')
  const volume = integrate2D((u, v) => column(u, v).thickness * jacobian(u, v), uMin, uMax, low, high)
  if (!Number.isFinite(volume) || volume <= minimumMeasure) throw new Error('积分区域的体积须有限且大于 10⁻⁵。')
  let integralValue = volume
  if (region.hasHeightVariable || dsl.integralKind === 'triple_integral' || dsl.integrandExpr !== undefined) {
    integralValue = evalIntegral(dsl, region, low, high, 24)
    if (Number.isFinite(integralValue) && hasBoundarySingularity(region)) {
      const lowOrder = evalIntegral(dsl, region, low, high, 16)
      if (!Number.isFinite(lowOrder) || Math.abs(integralValue - lowOrder) > 0.05 * Math.max(1e-6, Math.abs(integralValue))) {
        throw new Error('该反常积分发散或奇点不可积，无法求得有限积分值。')
      }
    }
  }
  if (!Number.isFinite(integralValue)) throw new Error('被积函数的数值积分须为有限数值。')
  return { domainArea, volume, integralValue, interiorU }
}

function regionMesh(region: Region) {
  const min: Point3 = [Infinity, Infinity, Infinity], max: Point3 = [-Infinity, -Infinity, -Infinity]
  const lower: Point3[] = [], upper: Point3[] = [], indices: number[] = []
  function extend({ x, y, zLow, zHigh }: Column) {
    min[0] = Math.min(min[0], x); max[0] = Math.max(max[0], x)
    min[1] = Math.min(min[1], y); max[1] = Math.max(max[1], y)
    min[2] = Math.min(min[2], zLow); max[2] = Math.max(max[2], zHigh)
  }
  for (let i = 0; i <= meshSteps; i++) for (let j = 0; j <= meshSteps; j++) {
    const point = region.sample(i / meshSteps, j / meshSteps)
    lower.push(toWorld([point.x, point.y, point.zLow], region.axis))
    upper.push(toWorld([point.x, point.y, point.zHigh], region.axis))
    extend(point)
    if (i < meshSteps && j < meshSteps) {
      const a = i * (meshSteps + 1) + j, b = a + meshSteps + 1, c = b + 1, d = a + 1
      if ((region.polar || region.reversed) !== (region.axis === 'y')) indices.push(a, d, c, a, c, b)
      else indices.push(a, b, c, a, c, d)
    }
  }
  if (region.polar) {
    const start = ((region.uMin % tau) + tau) % tau
    for (let i = 0; i < 5; i++) {
      const offset = Math.ceil(start / (Math.PI / 2)) * Math.PI / 2 - start + i * Math.PI / 2
      if (offset > region.uMax - region.uMin) break
      for (let j = 0; j <= meshSteps; j++) extend(region.sample(offset / (region.uMax - region.uMin), j / meshSteps))
    }
  }
  return { bounds: axisBounds(min, max, region.axis), heightBounds: [min[2], max[2]] as const,
    projectionBounds: [min[0], max[0], min[1], max[1]] as const,
    mesh: { uSteps: meshSteps, vSteps: meshSteps, lower, upper, indices } }
}

function interiorRay(region: Region, t: number, interiorU: number): Column {
  const u = .5 + .34 * Math.cos(tau * t), v = .5 + .34 * Math.sin(tau * t)
  const [low, high] = region.projectionBounds(region.outer(u))
  if (high > low) return region.sample(u, v)
  // A pinched strip can vanish; positive quadrature area guarantees a sampled interior strip.
  const [min, max] = region.projectionBounds(interiorU)
  return region.column(interiorU, min + v * (max - min))
}

function clampInside(value: number, min: number, max: number) {
  const margin = Math.min(1e-6, (max - min) / 4)
  return clamp(value, min + margin, max - margin)
}

function directedRay(region: Region, [p1, p2]: Point2, findInteriorU: () => number): Column {
  const { uMin, uMax, polar, reversed, projectionBounds } = region
  let outerTarget = reversed ? p2 : p1
  if (polar) {
    const angle = Math.atan2(p2, p1)
    const middle = uMin + (uMax - uMin) / 2
    outerTarget = angle >= uMin && angle <= uMax ? angle : angle + tau * Math.round((middle - angle) / tau)
  }
  const innerTarget = polar ? Math.hypot(p1, p2) : reversed ? p1 : p2
  let u = polar ? clamp(outerTarget, uMin, uMax) : clampInside(outerTarget, uMin, uMax)
  const [initialLow, initialHigh] = projectionBounds(u)
  if (initialLow === initialHigh) {
    // Look at both sides of a pinched strip before falling back to the widest sampled strip.
    const target = u
    let nearest = findInteriorU(), distance = Math.abs(nearest - target)
    for (let i = 0; i <= meshSteps; i++) {
      const candidate = clampInside(region.outer(i / meshSteps), uMin, uMax)
      const [a, b] = projectionBounds(candidate)
      if (b > a && Math.abs(candidate - target) < distance) {
        nearest = candidate
        distance = Math.abs(candidate - target)
      }
    }
    let pinched = target
    for (let i = 0; i < 24; i++) {
      const middle = pinched + (nearest - pinched) / 2
      const [a, b] = projectionBounds(middle)
      if (b > a) nearest = middle
      else pinched = middle
    }
    u = nearest
  }
  const [low, high] = projectionBounds(u)
  return region.column(u, clampInside(innerTarget, low, high))
}

type IntegralDirectingOptions = { rayPoint?: Point2; sliceZ?: number; swapCartesianOrder?: boolean }

export type IntegralSweepStrip = {
  kind: 'polar' | 'cartesian_x' | 'cartesian_y'
  varSymbol: string
  innerSymbol: string
  uMin: number
  uMax: number
  uValue: number
  vLow: number
  vHigh: number
  stripLength: number
  curtainArea: number
  sweptFrac: number
  projOrigin: Point3
  projStart: Point3
  projEnd: Point3
  curtainLower: Point3[]
  curtainUpper: Point3[]
  midColumn: {
    zLow: number
    zHigh: number
    thickness: number
    rayStart: Point3
    rayEnd: Point3
  }
}

export type SwappedSweepInterval = {
  uStart: number
  uEnd: number
  projStart: Point3
  projEnd: Point3
  curtainLower: Point3[]
  curtainUpper: Point3[]
}

export type SwappedSweepStrip = {
  varSymbol: string
  innerSymbol: string
  wMin: number
  wMax: number
  wValue: number
  intervals: SwappedSweepInterval[]
}

export function clampIntegralDirectingOptions(dsl: IntegralRegionDSL, { rayPoint, sliceZ }: IntegralDirectingOptions) {
  const region = integralRegion(dsl)
  const options: IntegralDirectingOptions = {}
  if (rayPoint !== undefined) {
    const { x, y } = directedRay(region, rayPoint, () => integralMeasures(dsl, region).interiorU)
    options.rayPoint = [x, y]
  }
  if (sliceZ !== undefined) {
    const { heightBounds: [min, max] } = regionMesh(region)
    options.sliceZ = clamp(sliceZ, min, max)
  }
  return options
}

function periodicProjection(region: Region) {
  return region.polar && Math.abs(region.uMax - region.uMin - tau) < 1e-12
}

function regionRim(region: Region) {
  const edge = (sample: (t: number) => Column) => Array.from({ length: meshSteps + 1 }, (_, i) => sample(i / meshSteps))
  const edges = [edge(t => region.sample(t, 1)), edge(t => region.sample(1 - t, 0))]
  if (!periodicProjection(region)) {
    edges.splice(1, 0, edge(t => region.sample(1, 1 - t)))
    edges.push(edge(t => region.sample(0, t)))
  }
  const seams: Segment3[] = [], lower: Segment3[] = [], upper: Segment3[] = []
  for (const points of edges) for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    if (Math.hypot(a.x - b.x, a.y - b.y) <= 1e-12) continue
    const top: Segment3 = [toWorld([a.x, a.y, a.zHigh], region.axis), toWorld([b.x, b.y, b.zHigh], region.axis)]
    if (a.thickness <= boundTolerance && b.thickness <= boundTolerance) seams.push(top)
    upper.push(top)
    lower.push([toWorld([a.x, a.y, a.zLow], region.axis), toWorld([b.x, b.y, b.zLow], region.axis)])
  }
  const dropRim = seams.length ? seams : upper
  const lengths = dropRim.map(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const dropPoints3D: Point3[] = []
  let index = 0, covered = 0
  for (let i = 0; i < 6 && total > 0; i++) {
    const target = total * ((i + .5) / 6)
    while (index < lengths.length - 1 && covered + lengths[index] < target) covered += lengths[index++]
    const [a, b] = dropRim[index], t = (target - covered) / lengths[index]
    dropPoints3D.push([a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t])
  }
  return { intersectionSegments3D: seams.length ? seams : [...upper, ...lower], dropPoints3D }
}

type SliceVertex = { u: number; v: number; lower: number; upper: number }
type Boundary = 'lower' | 'upper'
type Segment2 = [Point2, Point2]

function crossing(a: SliceVertex, b: SliceVertex, boundary: Boundary): SliceVertex {
  const t = a[boundary] / (a[boundary] - b[boundary])
  const lerp = (start: number, end: number) => start * (1 - t) + end * t
  return { u: lerp(a.u, b.u), v: lerp(a.v, b.v), lower: lerp(a.lower, b.lower), upper: lerp(a.upper, b.upper), [boundary]: 0 }
}

function clipPolygon(points: SliceVertex[], boundary: Boundary): SliceVertex[] {
  const result: SliceVertex[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    if (a[boundary] >= 0) result.push(a)
    if ((a[boundary] >= 0) !== (b[boundary] >= 0)) result.push(crossing(a, b, boundary))
  }
  return result
}

function clipSegment(a: SliceVertex, b: SliceVertex, boundary: Boundary): [SliceVertex, SliceVertex] | undefined {
  const insideA = a[boundary] >= 0, insideB = b[boundary] >= 0
  if (!insideA && !insideB) return undefined
  if (insideA && insideB) return [a, b]
  const cut = crossing(a, b, boundary)
  return insideA ? [a, cut] : [cut, b]
}

function regionSlice(region: Region, z0: number) {
  const steps = 96
  function sample(u: number, v: number): SliceVertex {
    const point = region.sample(u, v)
    return { u, v, lower: z0 - point.zLow, upper: point.zHigh - z0 }
  }
  const grid = Array.from({ length: steps + 1 }, (_, i) => Array.from({ length: steps + 1 }, (_, j) => sample(i / steps, j / steps)))
  function xy(point: SliceVertex): Point2 {
    const p = region.project(...region.location(point.u, point.v))
    return [p.x, p.y]
  }
  const contours: Segment2[] = []
  function addSegment(segment: [SliceVertex, SliceVertex] | undefined) {
    if (!segment) return
    const a = xy(segment[0]), b = xy(segment[1])
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-12) contours.push([a, b])
  }
  function projectionEdge(a: SliceVertex, b: SliceVertex) {
    const clipped = clipSegment(a, b, 'lower')
    if (clipped) addSegment(clipSegment(...clipped, 'upper'))
  }
  function march(corners: SliceVertex[], center: SliceVertex, boundary: Boundary) {
    const intersections: SliceVertex[] = []
    for (let k = 0; k < 4; k++) {
      const a = corners[k], b = corners[(k + 1) % 4]
      if ((a[boundary] >= 0) !== (b[boundary] >= 0)) intersections.push(crossing(a, b, boundary))
    }
    const other = boundary === 'lower' ? 'upper' : 'lower'
    if (intersections.length === 2) addSegment(clipSegment(intersections[0], intersections[1], other))
    if (intersections.length === 4) {
      const sameSign = (center[boundary] >= 0) === (corners[0][boundary] >= 0)
      const start = sameSign ? 0 : 1
      for (let k = start; k < start + 4; k += 2) addSegment(clipSegment(intersections[k], intersections[(k + 1) % 4], other))
    }
  }
  let area = 0
  const periodic = periodicProjection(region)
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1]
    const corners = [a, b, c, d]
    const center = sample((i + .5) / steps, (j + .5) / steps)
    for (let k = 0; k < 4; k++) {
      const triangle = [corners[k], corners[(k + 1) % 4], center]
      const polygon = clipPolygon(clipPolygon(triangle, 'lower'), 'upper').map(xy)
      if (polygon.length < 3) continue
      const [x0, y0] = polygon[0]
      let twiceArea = 0
      for (let m = 1; m < polygon.length - 1; m++) {
        const [x1, y1] = polygon[m], [x2, y2] = polygon[m + 1]
        twiceArea += (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
      }
      area += Math.abs(twiceArea) / 2
    }
    march(corners, center, 'lower')
    march(corners, center, 'upper')
    if (j === 0) projectionEdge(a, b)
    if (j === steps - 1) projectionEdge(d, c)
    if (!periodic && i === 0) projectionEdge(a, d)
    if (!periodic && i === steps - 1) projectionEdge(b, c)
  }
  return { z0, area, contours }
}

function buildNativeSweep(region: Region, axis: Axis, t: number): IntegralSweepStrip {
  const [p1, p2] = projectionPlanes[axis]
  const uValue = region.outer(t)
  const [vLow, vHigh] = region.projectionBounds(uValue)
  const stripSteps = 24
  const curtainLower: Point3[] = []
  const curtainUpper: Point3[] = []
  for (let k = 0; k <= stripSteps; k++) {
    const v = vLow + (k / stripSteps) * (vHigh - vLow)
    const col = region.column(uValue, v)
    curtainLower.push(toWorld([col.x, col.y, col.zLow], axis))
    curtainUpper.push(toWorld([col.x, col.y, col.zHigh], axis))
  }
  const midCol = region.column(uValue, (vLow + vHigh) / 2)
  const curtainArea = vHigh > vLow ? integrate1D(v => region.column(uValue, v).thickness, vLow, vHigh, 16) : 0
  const pStart2 = region.project(uValue, vLow)
  const pEnd2 = region.project(uValue, vHigh)
  return {
    kind: region.polar ? 'polar' : region.reversed ? 'cartesian_y' : 'cartesian_x',
    varSymbol: region.polar ? 'θ' : region.reversed ? p2 : p1,
    innerSymbol: region.polar ? 'r' : region.reversed ? p1 : p2,
    uMin: region.uMin,
    uMax: region.uMax,
    uValue,
    vLow,
    vHigh,
    stripLength: vHigh - vLow,
    curtainArea,
    sweptFrac: t,
    projOrigin: toWorld([0, 0, 0], axis),
    projStart: toWorld([pStart2.x, pStart2.y, 0], axis),
    projEnd: toWorld([pEnd2.x, pEnd2.y, 0], axis),
    curtainLower,
    curtainUpper,
    midColumn: {
      zLow: midCol.zLow,
      zHigh: midCol.zHigh,
      thickness: midCol.thickness,
      rayStart: toWorld([midCol.x, midCol.y, midCol.zLow], axis),
      rayEnd: toWorld([midCol.x, midCol.y, midCol.zHigh], axis),
    },
  }
}

function buildSwappedSweep(
  region: Region,
  axis: Axis,
  t: number,
  [p1Min, p1Max, p2Min, p2Max]: readonly [number, number, number, number],
): SwappedSweepStrip {
  const [p1, p2] = projectionPlanes[axis]
  const wMin = region.reversed ? p1Min : p2Min
  const wMax = region.reversed ? p1Max : p2Max
  const wValue = wMin + (wMax - wMin) * t
  const scanSteps = 160
  const uList: number[] = []
  const marginList: number[] = []
  for (let i = 0; i <= scanSteps; i++) {
    const u = region.outer(i / scanSteps)
    const [lo, hi] = region.projectionBounds(u)
    uList.push(u)
    marginList.push(Math.min(wValue - lo, hi - wValue))
  }
  const rawIntervals: Array<[number, number]> = []
  let activeStart: number | null = null
  const eps = 1e-9
  for (let i = 0; i <= scanSteps; i++) {
    const inside = marginList[i] >= -eps
    if (inside && activeStart === null) {
      if (i > 0 && marginList[i - 1] < -eps) {
        const denom = marginList[i] - marginList[i - 1]
        const frac = Math.abs(denom) > 1e-12 ? clamp(-marginList[i - 1] / denom, 0, 1) : 1
        activeStart = uList[i - 1] + (uList[i] - uList[i - 1]) * frac
      } else {
        activeStart = uList[i]
      }
    } else if (!inside && activeStart !== null) {
      const denom = marginList[i - 1] - marginList[i]
      const frac = Math.abs(denom) > 1e-12 ? clamp(marginList[i - 1] / denom, 0, 1) : 0
      const endU = uList[i - 1] + (uList[i] - uList[i - 1]) * frac
      rawIntervals.push([activeStart, endU])
      activeStart = null
    }
  }
  if (activeStart !== null) rawIntervals.push([activeStart, uList[scanSteps]])

  const minWidth = 1e-5 * Math.max(1e-6, region.uMax - region.uMin)
  const intervals: SwappedSweepInterval[] = []
  const segSteps = 20
  for (const [uStart, uEnd] of rawIntervals) {
    if (uEnd - uStart <= minWidth) continue
    const curtainLower: Point3[] = []
    const curtainUpper: Point3[] = []
    for (let k = 0; k <= segSteps; k++) {
      const u = uStart + (k / segSteps) * (uEnd - uStart)
      const [lo, hi] = region.projectionBounds(u)
      const col = region.column(u, clamp(wValue, lo, hi))
      curtainLower.push(toWorld([col.x, col.y, col.zLow], axis))
      curtainUpper.push(toWorld([col.x, col.y, col.zHigh], axis))
    }
    const [loS, hiS] = region.projectionBounds(uStart)
    const [loE, hiE] = region.projectionBounds(uEnd)
    const pS = region.project(uStart, clamp(wValue, loS, hiS))
    const pE = region.project(uEnd, clamp(wValue, loE, hiE))
    intervals.push({
      uStart,
      uEnd,
      projStart: toWorld([pS.x, pS.y, 0], axis),
      projEnd: toWorld([pE.x, pE.y, 0], axis),
      curtainLower,
      curtainUpper,
    })
  }
  return {
    varSymbol: region.reversed ? p1 : p2,
    innerSymbol: region.reversed ? p2 : p1,
    wMin,
    wMax,
    wValue,
    intervals,
  }
}

export function solveIntegralRegion(dsl: IntegralRegionDSL, paramValue: number, demoModeOverride?: DemoMode,
  options?: IntegralDirectingOptions) {
  const region = integralRegion(dsl)
  const { axis } = region
  const t = parameterFraction(dsl.parameter, paramValue)
  const mode = demoModeOverride ?? dsl.defaultDemoMode
  const { interiorU, ...measures } = integralMeasures(dsl, region)
  const { bounds, mesh, heightBounds: [wMin, wMax], projectionBounds } = regionMesh(region)
  const [uMin, uMax, vMin, vMax] = projectionBounds
  const rim = regionRim(region)
  const planeLabel = planeLabels[axis]
  const common = { ...measures, bounds, mesh, axis, planeLabel, heightBounds: [wMin, wMax] as const, ...rim }
  if (mode === 'ray') {
    const target = options?.rayPoint
    const column = target?.every(Number.isFinite) ? directedRay(region, target, () => interiorU) : interiorRay(region, t, interiorU)
    const { x, y, zLow, zHigh } = column
    const sweep = buildNativeSweep(region, axis, t)
    const swappedSweep = !region.polar && options?.swapCartesianOrder
      ? buildSwappedSweep(region, axis, t, projectionBounds)
      : undefined
    return { ...common, mode, sweep, ...(swappedSweep ? { swappedSweep } : {}),
      ray: { ...column, axis, planeLabel, rayStart: toWorld([x, y, zLow], axis),
        rayEnd: toWorld([x, y, zHigh], axis), projPoint: toWorld([x, y, 0], axis) } }
  }
  const height = options?.sliceZ
  const w0 = height !== undefined && Number.isFinite(height) ? clamp(height, wMin, wMax) : wMin * (1 - t) + wMax * t
  const slice = regionSlice(region, w0)
  const onSlice = ([u, v]: Point2) => toWorld([u, v, w0], axis)
  const contourSegments3D = slice.contours.map(([a, b]): Segment3 => [onSlice(a), onSlice(b)])
  const quad3D: [Point3, Point3, Point3, Point3] = [
    onSlice([uMin, vMin]), onSlice([uMax, vMin]), onSlice([uMax, vMax]), onSlice([uMin, vMax]),
  ]
  return { ...common, mode, slice: { ...slice, w0, contourSegments3D, quad3D, ...rim } }
}

function localSolid(s: string, statement: string): SurfaceDSL | undefined {
  if (/棱[锥柱台]|多面体|四面体|正方体|长方体|球缺|球冠|球壳|椭球|半球/.test(s)) return undefined
  const shape = /圆台/.test(s) ? 'frustum' : /圆柱/.test(s) ? 'cylinder' : /圆锥/.test(s) ? 'cone'
    : /球(?:面|体|心|的|半径|直径|[A-Z])|的球(?![员场])/.test(s) ? 'sphere' : undefined
  if (!shape) return undefined
  const endOfNumber = '(?![0-9./√^*+−π-]|[a-zA-Z](?!m\\b|cm\\b|mm\\b))'
  const dimension = (names: string) => {
    const match = s.match(new RegExp(`(?:${names})(?:=|为|等于|是|长(?:为)?)?(${mathNumberPattern})${endOfNumber}`))
    return match ? readMathNumber(match[1]) : undefined
  }
  const pairedRadiusHeight = s.match(new RegExp(`(?:底面)?半径(?:与|和|、)高(?:度)?分别(?:为|是|等于)(${mathNumberPattern})(?:和|、|与|,|，)(${mathNumberPattern})${endOfNumber}`))
  const base = dimension(shape === 'frustum' ? '下底(?:面)?(?:圆的)?半径|大底(?:面)?半径|(?<![a-zA-Z])R=' : '底面(?:圆的)?半径|底圆半径|半径|(?<![a-zA-Z])[Rr]=')
    ?? (pairedRadiusHeight ? readMathNumber(pairedRadiusHeight[1]) : undefined)
  const diameter = dimension(shape === 'frustum' ? '下底(?:面)?直径|大底(?:面)?直径' : '直径')
  const givenTop = shape === 'frustum' ? dimension('上底(?:面)?(?:圆的)?半径|小底(?:面)?半径|(?<![a-zA-Z])r=') : undefined
  const topDiameter = shape === 'frustum' ? dimension('上底(?:面)?直径|小底(?:面)?直径') : undefined
  const topRadius = givenTop ?? (topDiameter === undefined ? undefined : topDiameter / 2)
  const slant = dimension('母线(?:长(?:度)?)?|斜高|(?<![a-zA-Z])l=')
  const givenHeight = dimension('(?<!斜)高(?:度)?|(?<![a-zA-Z])[hH]=') ?? (pairedRadiusHeight ? readMathNumber(pairedRadiusHeight[2]) : undefined)
  const lateralMatch = s.match(new RegExp(`侧面积(?:=|为|等于|是)(${mathNumberPattern})?[·×*]?(?:π|pi)`))
  const lateralOverPi = lateralMatch ? (lateralMatch[1] ? readMathNumber(lateralMatch[1]) : 1) : undefined
  if ([base, diameter, givenTop, topDiameter, slant, givenHeight, lateralOverPi].some(value => value !== undefined && (!Number.isFinite(value) || value <= 0))) return undefined
  const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(a, b)
  if ((base !== undefined && diameter !== undefined && !same(base, diameter / 2))
    || (givenTop !== undefined && topDiameter !== undefined && !same(givenTop, topDiameter / 2))) return undefined
  let baseRadius = base ?? (diameter === undefined ? undefined : diameter / 2)
  let height = givenHeight
  if (shape === 'cone' && baseRadius === undefined && slant !== undefined && height !== undefined && slant > height) {
    baseRadius = Math.sqrt(slant - height) * Math.sqrt(slant + height)
  }
  if (shape === 'cone' && baseRadius === undefined && slant !== undefined && lateralOverPi !== undefined) baseRadius = lateralOverPi / slant
  if (shape === 'sphere' && baseRadius === undefined && height !== undefined) baseRadius = height / 2
  if (baseRadius === undefined || (shape === 'frustum' && topRadius === undefined)) return undefined
  const slopeWidth = shape === 'cone' ? baseRadius : shape === 'frustum' ? Math.abs(baseRadius - topRadius!) : 0
  const radiiSum = baseRadius + (shape === 'cylinder' ? baseRadius : topRadius ?? 0)
  const knownSlant = slant ?? (lateralOverPi === undefined ? undefined : lateralOverPi / radiiSum)
  if (height === undefined && knownSlant !== undefined && knownSlant > slopeWidth) height = Math.sqrt(knownSlant - slopeWidth) * Math.sqrt(knownSlant + slopeWidth)
  if (shape !== 'sphere' && (height === undefined || (knownSlant !== undefined && !same(knownSlant, Math.hypot(height, slopeWidth)))
    || (lateralOverPi !== undefined && !same(lateralOverPi, radiiSum * Math.hypot(height, slopeWidth))))) return undefined
  const title = { cone: '圆锥', cylinder: '圆柱', frustum: '圆台', sphere: '球' }[shape]
  const formula = shape === 'sphere' ? 'V=\\frac{4}{3}\\pi R^3,\\quad S=4\\pi R^2'
    : shape === 'cylinder' ? 'V=\\pi R^2h,\\quad S_{侧}=2\\pi Rh'
      : shape === 'cone' ? 'V=\\frac{1}{3}\\pi R^2h,\\quad S_{侧}=\\pi Rl'
        : 'V=\\frac{\\pi h}{3}(R^2+Rr+r^2),\\quad S_{侧}=\\pi(R+r)l'
  const axial = /轴截面|过轴/.test(s)
  return validateSurfaceDSL({ version: 1, kind: 'revolution_solid', shape, baseRadius, topRadius, height,
    showInscribedSphere: /内切球|内接球/.test(s), showCircumscribedSphere: /外接球/.test(s),
    sectionPlane: { mode: axial ? 'axial' : 'horizontal' }, parameter: { min: 0, max: 1, initial: .5, label: '截面高度' },
    title, statement, formula, guidance: '先观察轴截面，确认半径、高和母线的关系，再用截面解释面积或体积公式。' })
}

function localIntegral(s: string, statement: string): SurfaceDSL | undefined {
  const matchText = s.replace(/\^\{2\}|²/g, '^2').replaceAll('√(', 'sqrt(')
  const demo = (name: string) => [name, `${name}示例`, `${name}演示`, `演示${name}`].includes(s.replace(/[。！？]$/, ''))
  const disk = (radius: string, thetaMin = 0, thetaMax = tau): IntegralDomain => ({ coord: 'polar', thetaMin, thetaMax, rMinExpr: '0', rMaxExpr: radius })
  let domain: IntegralDomain, zLowExpr: string, zHighExpr: string, title: string, domainLabel: string
  if (demo('双抛物面') || (/z=x\^2\+y\^2(?![+*/^\d-])/.test(matchText) && /z=2-x\^2-y\^2(?![+*/^\d-])/.test(matchText))) {
    if (/x[≤≥<>]|y[≤≥<>]|(?:[0-9]|π)[≤≥<>][xyr]|r[≤≥<>]/.test(matchText)) return undefined
    title = '双抛物面围成的区域'; domain = disk('1'); zLowExpr = 'r^2'; zHighExpr = '2-r^2'; domainLabel = 'x^2+y^2\\le 1'
  } else if (/z=sqrt\(x\^2\+y\^2\)/.test(matchText) && /z=sqrt\(4-x\^2-y\^2\)|x\^2\+y\^2\+z\^2=4(?![0-9.])|半径(?:为|等于|=)2的球/.test(matchText)) {
    title = '圆锥面与球面围成的区域'; domain = disk('sqrt(2)'); zLowExpr = 'r'; zHighExpr = 'sqrt(4-r^2)'; domainLabel = 'r\\le\\sqrt{2}'
  } else if (demo('马鞍面') || (/z=2\+(?:0\.5|1\/2)[·×*]?\(x\^2-y\^2\)/.test(matchText)
    && (/\[-1\.5[,，]1\.5\]\^2/.test(matchText) || (/-1\.5[≤<]x[≤<]1\.5/.test(matchText) && /-1\.5[≤<]y[≤<]1\.5/.test(matchText))))) {
    if (/z下界|z=-|z=[1-9](?![\d.]|\+(?:0\.5|1\/2))/.test(matchText)) return undefined
    title = '马鞍面下方的区域'; domain = { coord: 'cartesian', xMin: -1.5, xMax: 1.5, yMinExpr: '-1.5', yMaxExpr: '1.5' }
    zLowExpr = '0'; zHighExpr = '2+0.5*(x^2-y^2)'; domainLabel = '[-1.5,1.5]^2'
  } else if (demo('偏心柱面') || (/r[≤<]2[·×*]?cos\((?:theta|θ)\)|x\^2\+y\^2[≤=]2x|\(x-1\)\^2\+y\^2[≤=]1(?![0-9.])/.test(matchText)
    && /z[=≤]sqrt\(4-(?:r\^2|x\^2-y\^2)\)|x\^2\+y\^2\+z\^2=4(?![0-9.])/.test(matchText))) {
    title = '偏心柱面与球面围成的区域'; domain = disk('2*cos(theta)', -Math.PI / 2, Math.PI / 2)
    const upperOnly = /上半球|z[≥>]0|0[≤<]z|z=0|xy平面/.test(matchText)
    zLowExpr = upperOnly ? '0' : '-sqrt(4-r^2)'; zHighExpr = 'sqrt(4-r^2)'; domainLabel = '(x-1)^2+y^2\\le 1'
  } else return undefined
  const weightedZ = /(?:三重积分|∭)z(?:dV|dxdydz|dzdydx)|被积函数(?:为|是|=)z(?![a-zA-Z^+*/-])/.test(matchText)
  if (!weightedZ && /被积函数|∭|∬|(?:三重|二重)积分/.test(matchText) && !/体积/.test(matchText)) return undefined
  return validateSurfaceDSL({ version: 1, kind: 'integral_region', domain, zLowExpr, zHighExpr,
    integralKind: weightedZ ? 'triple_integral' : 'volume', ...(weightedZ ? { integrandExpr: 'z' } : {}),
    defaultDemoMode: 'ray', domainLabel, zBoundsLabel: `${zLowExpr} \\le z \\le ${zHighExpr}`,
    parameter: { min: 0, max: 1, initial: .5, label: '演示进度' }, title, statement,
    formula: weightedZ ? '\\iiint_{\\Omega}z\\,\\mathrm{d}V' : 'V=\\iint_{D_{xy}}(z_{\\mathrm{high}}-z_{\\mathrm{low}})\\,\\mathrm{d}A',
    guidance: '先找两边界的交线或题设给出的投影，再把每条竖直线段的高度在投影区域上积分。' })
}

export function compileLocalSurfaceProblem(statement: string): ParseSurfaceReply {
  statement = normalizeProblemText(statement).text
  const s = statement.replace(/\s/g, '')
  try {
    const integral = localIntegral(s, statement)
    if (integral) return { ok: true, surfaceDsl: integral }
    if (!/z[=≤≥]|二重积分|三重积分|抛物面|马鞍面|偏心柱面|圆锥面|圆柱面/.test(s)) {
      const solid = localSolid(s, statement)
      if (solid) return { ok: true, surfaceDsl: solid }
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : unsupportedMessage }
  }
  return { ok: false, message: unsupportedMessage }
}
