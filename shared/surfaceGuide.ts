import type { FallbackReason } from './socratic.ts'
import { clampIntegralDirectingOptions, solveGeneralRevolution, solveIntegralRegion, solveRevolutionSolid, validateSurfaceDSL } from './surfaceCompiler.ts'
import type { SurfaceDSL } from './surfaceCompiler.ts'

export const surfaceHighlightParts = [
  'none', 'upper', 'lower', 'projection', 'intersection', 'axis_section', 'inscribed_sphere', 'circumscribed_sphere', 'profile',
] as const
export type SurfaceHighlightPart = typeof surfaceHighlightParts[number]

export interface SurfaceGuideDirectives {
  demoMode?: 'ray' | 'slice' | null
  sectionMode?: 'horizontal' | 'tilted' | 'axial' | 'disk' | null
  setParamValue?: number | null
  rayPoint?: [number, number] | null
  sliceZ?: number | null
  tiltDeg?: number | null
  highlightPart?: SurfaceHighlightPart | null
  toggleAxes?: boolean | null
  toggleProjection?: boolean | null
  toggleSpheres?: boolean | null
  cameraPreset?: 'reset' | 'front' | 'top' | 'side' | 'iso' | null
}

export interface SurfaceGuideRequest {
  question: string
  history: { role: 'user' | 'assistant'; content: string }[]
  surfaceDsl: SurfaceDSL
  param: number
  demoMode: 'ray' | 'slice'
  sectionMode: 'horizontal' | 'tilted' | 'axial' | 'disk'
  showProjection: boolean
  showSpheres: boolean
  axes: boolean
  mode: 'student' | 'teacher'
  intent?: 'question' | 'stage'
  rayPoint?: [number, number] | null
  sliceZ?: number | null
  tiltDeg?: number | null
  highlightPart?: SurfaceHighlightPart | null
}

export interface SurfaceGuideJson {
  pedagogyReply: string
  actionLabel: string
  followUpPrompts?: string[]
  directives: SurfaceGuideDirectives
}

export interface SurfaceGuideReply extends SurfaceGuideJson {
  mode: 'live' | 'fallback'
  model: string
  requestId: string
  reason?: FallbackReason
  auditRecorded?: boolean
  error?: 'daily-budget-exceeded'
}

const demoModes = ['ray', 'slice'] as const
const sectionModes = ['horizontal', 'tilted', 'axial', 'disk'] as const
const cameraPresets = ['reset', 'front', 'top', 'side', 'iso'] as const

function object(raw: unknown, label: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(label + '须为对象。')
  return raw as Record<string, unknown>
}

function requiredText(raw: unknown, limit: number, label: string): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || value.length > limit) throw new Error(label + '须为 1 至 ' + limit + ' 字的文字。')
  return value
}

function choice<T extends string>(raw: unknown, choices: readonly T[]): T | undefined {
  return choices.find(value => value === raw)
}

function clampParam(value: number, { min, max }: SurfaceDSL['parameter']): number {
  return Math.min(max, Math.max(min, value))
}

function isFiniteNumber(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw)
}

function readRayPoint(raw: unknown): [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 2 || !isFiniteNumber(raw[0]) || !isFiniteNumber(raw[1])) return undefined
  return [raw[0], raw[1]]
}

function clampTilt(tiltDeg: number) {
  return Math.min(85, Math.max(0, tiltDeg))
}

export function normalizeSurfaceGuideRequest(raw: unknown): SurfaceGuideRequest {
  const body = object(raw, '曲面辅导请求')
  const question = requiredText(body.question, 1200, '提问')
  if (!Array.isArray(body.history)) throw new Error('对话历史须为数组。')
  const history = body.history.map((item): SurfaceGuideRequest['history'][number] => {
    const { role, content } = object(item, '对话记录')
    if (role !== 'user' && role !== 'assistant') throw new Error('对话角色须为 user 或 assistant。')
    if (typeof content !== 'string' || content.length > 4000) throw new Error('对话内容须为不超过 4000 字的文字。')
    return { role, content }
  }).slice(-12)

  const { param, mode, axes, showProjection, showSpheres } = body
  const demoMode = choice(body.demoMode, demoModes)
  const sectionMode = choice(body.sectionMode, sectionModes)
  if (typeof param !== 'number' || !Number.isFinite(param)) throw new Error('当前参数须为有限数值。')
  if (!demoMode) throw new Error('演示模式须为 ray 或 slice。')
  if (!sectionMode) throw new Error('截面模式须为 horizontal、tilted、axial 或 disk。')
  if (mode !== 'student' && mode !== 'teacher') throw new Error('辅导模式须为 student 或 teacher。')
  if (typeof axes !== 'boolean' || typeof showProjection !== 'boolean' || typeof showSpheres !== 'boolean') {
    throw new Error('坐标轴、投影和球体的显示状态均须为布尔值。')
  }

  const intent = body.intent === undefined ? 'question' : choice(body.intent, ['question', 'stage'] as const)
  if (!intent) throw new Error('辅导意图须为 question 或 stage。')
  const rayPoint = readRayPoint(body.rayPoint)
  if (!rayPoint && body.rayPoint != null) throw new Error('穿线投影点须为两个有限坐标。')
  const { sliceZ, tiltDeg } = body
  if (sliceZ != null && !isFiniteNumber(sliceZ)) throw new Error('切片高度须为有限数值。')
  if (tiltDeg != null && !isFiniteNumber(tiltDeg)) throw new Error('截面倾角须为有限数值。')
  const highlightPart = choice(body.highlightPart, surfaceHighlightParts)
  if (!highlightPart && body.highlightPart != null) throw new Error('高亮部位无效。')

  const surfaceDsl = validateSurfaceDSL(body.surfaceDsl)
  return { question, history, surfaceDsl, param: clampParam(param, surfaceDsl.parameter), demoMode, sectionMode,
    showProjection, showSpheres, axes, mode, intent, rayPoint: rayPoint ?? null, sliceZ: sliceZ ?? null,
    tiltDeg: tiltDeg == null ? null : clampTilt(tiltDeg), highlightPart: highlightPart ?? null }
}

export function createSurfaceGuideSnapshot(req: SurfaceGuideRequest) {
  const { surfaceDsl: dsl, param } = req
  const { title, statement, formula, symbolicAssumptions = [], teachingSteps, axisStrategy, commonPitfalls } = dsl
  const common = { title, statement, formula, symbolicAssumptions, teachingSteps, axisStrategy, commonPitfalls, param,
    axis: dsl.axis ?? 'z', intent: req.intent ?? 'question', highlightPart: req.highlightPart ?? 'none',
    tiltDeg: req.tiltDeg ?? null, rayPoint: req.rayPoint ?? null, sliceZ: req.sliceZ ?? null }
  if (dsl.kind === 'integral_region') {
    const solved = solveIntegralRegion(dsl, param, req.demoMode, { rayPoint: req.rayPoint ?? undefined, sliceZ: req.sliceZ ?? undefined })
    const { domainArea, volume, integralValue, planeLabel } = solved
    const axisIndex = { x: 0, y: 1, z: 2 }[solved.axis]
    const regionSummary = { ...common, kind: dsl.kind, integralKind: dsl.integralKind, planeLabel,
      domainLabel: dsl.domainLabel, zBoundsLabel: dsl.zBoundsLabel, domainArea, volume, integralValue,
      heightRange: [solved.bounds.min[axisIndex], solved.bounds.max[axisIndex]] }
    if (solved.mode === 'ray') return { ...regionSummary, mode: solved.mode, liveRay: solved.ray }
    const { z0, area } = solved.slice
    return { ...regionSummary, mode: solved.mode, liveSliceSummary: { z0, area } }
  }
  if (dsl.kind === 'general_revolution') {
    const sectionMode = req.sectionMode === 'disk' || req.sectionMode === 'axial' ? req.sectionMode : undefined
    const { uMin, uMax, volume, lateralArea, innerLateralArea, section } = solveGeneralRevolution(dsl, param, sectionMode)
    const { mode, u0, outerRadius, innerRadius, area } = section
    return { ...common, kind: dsl.kind, profileLabel: dsl.profileLabel, uMin, uMax, volume, lateralArea, innerLateralArea,
      sectionSummary: { mode, u0, outerRadius, innerRadius, area } }
  }

  const { height, slantHeight, lateralArea, totalArea, volume, sectorAngleDeg,
    inscribedSphere, circumscribedSphere, section } = solveRevolutionSolid(dsl, param,
    req.sectionMode === 'disk' ? undefined : req.sectionMode, { tiltDeg: req.tiltDeg ?? undefined })
  const { mode, z0, tiltDeg, shape, radius, area } = section
  return { ...common, kind: dsl.kind, shape: dsl.shape, height, slantHeight, lateralArea, totalArea,
    volume, sectorAngleDeg, inscribedSphere, circumscribedSphere,
    sectionSummary: { mode, z0, tiltDeg, shape, radius, area } }
}

function cleanFollowUps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const prompts = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const plain = item.replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
      .replace(/^\s*(?:[-+*]\s+|\d+[.)]\s+|>\s*)+/, '')
      .replace(/[*_~`#]/g, '').replace(/\s+/g, ' ').trim()
    if (plain) prompts.add(Array.from(plain).slice(0, 18).join(''))
    if (prompts.size === 3) break
  }
  return [...prompts]
}

export function validateSurfaceGuideJson(raw: unknown, req: SurfaceGuideRequest): SurfaceGuideJson {
  const body = object(raw, '曲面辅导回复')
  const pedagogyReply = requiredText(body.pedagogyReply, 2200, '辅导回复正文')
  const prose = pedagogyReply.replace(/(?<!\\)\$[^$\n]+(?<!\\)\$/g, '')
  if (/[*`]|__|~~|!?\[[^\]]+\]\([^)]*\)|^\s*(?:[#>]|[-+]\s|\d+[.)]\s)/m.test(prose)) {
    throw new Error('辅导回复正文须使用纯文本段落和 KaTeX 行内公式。')
  }
  const actionLabel = requiredText(body.actionLabel, 60, '演示标题')
  const followUpPrompts = cleanFollowUps(body.followUpPrompts)
  const fields = object(body.directives, '演示指令')
  const directives: SurfaceGuideDirectives = {}
  const demoMode = fields.demoMode === null ? null : choice(fields.demoMode, demoModes)
  const sectionMode = fields.sectionMode === null ? null : choice(fields.sectionMode, sectionModes)
  const cameraPreset = fields.cameraPreset === null ? null : choice(fields.cameraPreset, cameraPresets)
  if (demoMode !== undefined) directives.demoMode = demoMode
  if (sectionMode !== undefined) directives.sectionMode = sectionMode
  if (cameraPreset !== undefined) directives.cameraPreset = cameraPreset
  const highlightPart = fields.highlightPart === null ? null : choice(fields.highlightPart, surfaceHighlightParts)
  if (highlightPart !== undefined) directives.highlightPart = highlightPart
  if (fields.tiltDeg === null) directives.tiltDeg = null
  else if (isFiniteNumber(fields.tiltDeg)) directives.tiltDeg = clampTilt(fields.tiltDeg)
  if (fields.rayPoint === null) directives.rayPoint = null
  if (fields.sliceZ === null) directives.sliceZ = null
  const rayPoint = readRayPoint(fields.rayPoint)
  const sliceZ = isFiniteNumber(fields.sliceZ) ? fields.sliceZ : undefined
  if (req.surfaceDsl.kind === 'integral_region' && (rayPoint !== undefined || sliceZ !== undefined)) {
    Object.assign(directives, clampIntegralDirectingOptions(req.surfaceDsl, { rayPoint, sliceZ }))
  }
  const value = fields.setParamValue
  if (value === null) directives.setParamValue = null
  if (typeof value === 'number' && Number.isFinite(value)) directives.setParamValue = clampParam(value, req.surfaceDsl.parameter)
  for (const key of ['toggleAxes', 'toggleProjection', 'toggleSpheres'] as const) {
    const toggle = fields[key]
    if (toggle === null || typeof toggle === 'boolean') directives[key] = toggle
  }
  return { pedagogyReply, actionLabel, ...(followUpPrompts.length ? { followUpPrompts } : {}), directives }
}

const revolutionLessons = {
  cone: {
    hint: '过旋转轴作截面会得到等腰三角形。找出底面直径、高和母线，再看高怎样把它分成两个直角三角形。',
    volumeFormula: 'V=\\frac{1}{3}\\pi R^2h',
  },
  cylinder: {
    hint: '过旋转轴作截面会得到矩形。找出与底面直径和圆柱高对应的两条边。',
    volumeFormula: 'V=\\pi R^2h',
  },
  frustum: {
    hint: '过旋转轴作截面会得到等腰梯形。先标出上下底的直径和高，再观察斜边对应的母线。',
    volumeFormula: 'V=\\frac{\\pi h}{3}(R^2+Rr+r^2)',
  },
  sphere: {
    hint: '过球心作轴截面会得到圆。先找球心和半径，再思考其他平行截面远离球心时半径如何变化。',
    volumeFormula: 'V=\\frac{4}{3}\\pi R^3',
  },
}

function displayNumber(value: number): string {
  return Number(value.toPrecision(6)).toString()
}

function stageReply(req: SurfaceGuideRequest): SurfaceGuideJson {
  const question = req.question.normalize('NFKC')
  const { kind } = req.surfaceDsl
  const directives: SurfaceGuideDirectives = {}
  const actions: string[] = []
  const camera = /俯视|顶视/.test(question) ? 'top' : /正视|前视/.test(question) ? 'front'
    : /侧视/.test(question) ? 'side' : /等轴测/.test(question) ? 'iso' : /重置视角|默认视角/.test(question) ? 'reset' : undefined
  if (camera) {
    directives.cameraPreset = camera
    actions.push({ top: '切换到俯视', front: '切换到正视', side: '切换到侧视', iso: '切换到等轴测视角', reset: '恢复默认视角' }[camera])
  }
  const hiding = '(?:关闭|隐藏|取消|不显示)\\s*'
  const shown = (part: string) => !new RegExp(hiding + part).test(question)
  if (/坐标轴|XYZ|建系/i.test(question)) {
    directives.toggleAxes = shown('(?:坐标轴|XYZ|建系)')
    actions.push(directives.toggleAxes ? '显示坐标轴' : '隐藏坐标轴')
  }
  const number = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))'
  if (kind === 'integral_region') {
    if (/切片|水平截面/.test(question)) {
      directives.demoMode = 'slice'
      const height = question.match(new RegExp(`[xyz]\\s*=\\s*${number}|(?:高度|切片到)\\s*${number}`, 'i'))
      if (height) directives.sliceZ = Number(height[1] ?? height[2])
      actions.push('显示切片')
    } else if (/穿线|穿刺|射线|柱高/.test(question)) {
      directives.demoMode = 'ray'
      const point = question.match(new RegExp(`\\(\\s*${number}\\s*[,、]\\s*${number}\\s*\\)`))
      if (point) directives.rayPoint = [Number(point[1]), Number(point[2])]
      actions.push('显示穿线')
    }
    if (/投影|交线/.test(question)) {
      directives.toggleProjection = shown('投影')
      actions.push(directives.toggleProjection ? '显示投影' : '隐藏投影')
    }
    if (/交线/.test(question)) directives.highlightPart = 'intersection'
    else if (/上曲面|上边界|上界/.test(question)) directives.highlightPart = 'upper'
    else if (/下曲面|下边界|下界/.test(question)) directives.highlightPart = 'lower'
    else if (/高亮.*投影/.test(question)) directives.highlightPart = 'projection'
  } else {
    const inscribed = /内切球|内接球/.test(question)
    const circumscribed = /外接球/.test(question)
    if (kind === 'revolution_solid' && (inscribed || circumscribed)) {
      directives.toggleSpheres = shown('(?:内切球|内接球|外接球)')
      if (directives.toggleSpheres) {
        directives.highlightPart = inscribed ? 'inscribed_sphere' : 'circumscribed_sphere'
        directives.sectionMode = 'axial'
        actions.push(inscribed ? '在轴截面中显示内切球' : '在轴截面中显示外接球')
      } else actions.push('隐藏球体')
    } else if (/轴截面|过轴/.test(question)) {
      directives.sectionMode = 'axial'
      directives.highlightPart = 'axis_section'
      actions.push('显示轴截面')
    } else if (kind === 'revolution_solid' && /斜截|倾角|倾斜/.test(question)) {
      directives.sectionMode = 'tilted'
      const tilt = question.match(new RegExp(`(?:倾角|角度)\\s*(?:为|=)?\\s*${number}|${number}\\s*[°度]`))
      if (tilt) directives.tiltDeg = Number(tilt[1] ?? tilt[2])
      actions.push('显示倾斜截面')
    } else if (/水平截面|圆盘|垫片/.test(question)) {
      directives.sectionMode = kind === 'general_revolution' ? 'disk' : 'horizontal'
      actions.push('显示垂直于旋转轴的截面')
    }
    if (kind === 'general_revolution' && /母线|轮廓|剖面曲线/.test(question)) directives.highlightPart = 'profile'
  }
  if (/取消高亮|清除高亮/.test(question)) {
    directives.highlightPart = 'none'
    actions.push('清除高亮')
  } else if (directives.highlightPart) {
    const label = { intersection: '交线', upper: '上曲面', lower: '下曲面', projection: '投影区', profile: '母线', axis_section: '轴截面' } as const
    if (directives.highlightPart in label) actions.push('高亮' + label[directives.highlightPart as keyof typeof label])
  }
  if (!actions.length) return { pedagogyReply: '请指定要调整的视角、坐标轴或当前模型的截面。', actionLabel: '等待控图指令', directives }
  const actionLabel = actions[0]
  return validateSurfaceGuideJson({ pedagogyReply: '已' + actions.join('，并') + '。', actionLabel, directives }, req)
}

export function buildSurfaceFallbackReply(
  req: SurfaceGuideRequest, reason: FallbackReason = 'backend-unavailable', model = '', requestId = '',
): SurfaceGuideReply {
  const metadata = { mode: 'fallback' as const, model, requestId, reason }
  if (req.intent === 'stage') return { ...metadata, ...stageReply(req) }
  const snapshot = createSurfaceGuideSnapshot(req)
  const assumptions = snapshot.symbolicAssumptions.length
    ? '当前读数采用演示值 $' + snapshot.symbolicAssumptions.map(({ symbol, value }) => `${symbol}=${displayNumber(value)}`).join(', ') + '$。'
    : ''
  if (snapshot.kind === 'integral_region') {
    const { axis, planeLabel } = snapshot
    const [p1, p2] = planeLabel
    const plane = `$${p1}O${p2}$`
    const hint = snapshot.mode === 'ray'
      ? `先在 ${plane} 平面的投影内固定一点，沿 $${axis}$ 方向观察射线。试着指出它先遇到的下边界和后遇到的上边界，再用两者之差得到柱高。`
      : `先固定截面高度 $${axis}$。在 ${plane} 平面内，哪些点的下边界不高于这个高度、上边界也不低于它？这些点构成当前截面。`
    const measurement = snapshot.mode === 'ray'
      ? '当前射线的下、上界读数依次约为 ' + displayNumber(snapshot.liveRay.zLow) + '、' + displayNumber(snapshot.liveRay.zHigh) + '。'
      : '当前截面高度约为 ' + displayNumber(snapshot.liveSliceSummary.z0) + '，截面面积约为 ' + displayNumber(snapshot.liveSliceSummary.area) + '。'
    const derivation = `在投影区域 $D_{${planeLabel}}$ 内，沿 $${axis}$ 方向从下界积到上界。` + measurement
      + (snapshot.integralKind === 'volume'
        ? `将柱高在投影区域积分，得到 $V=\\iint_{D_{${planeLabel}}}(${axis}_{\\mathrm{high}}-${axis}_{\\mathrm{low}})\\,\\mathrm{d}A$。引擎算得体积约为 ` + displayNumber(snapshot.volume) + '。'
        : `先沿 $${axis}$ 方向在每个投影点计算一重积分，再在投影上积分。引擎算得积分值约为 `
          + displayNumber(snapshot.integralValue) + '。')
    return { ...metadata, pedagogyReply: assumptions + (req.mode === 'teacher' ? derivation : hint),
      actionLabel: '观察投影与上下边界', followUpPrompts: ['怎样确定投影区域？', '如何选择积分坐标？'],
      directives: { toggleAxes: true, toggleProjection: true } }
  }
  if (snapshot.kind === 'general_revolution') {
    const hint = `沿 $${snapshot.axis}$ 轴固定一个位置，找出母线到旋转轴的外半径与内半径。当前截面是圆盘还是圆环？`
    const derivation = hint + '用外圆面积减去内圆面积，再沿轴积分，得到体积约为 ' + displayNumber(snapshot.volume)
      + '。外侧面积约为 ' + displayNumber(snapshot.lateralArea) + '。'
    return { ...metadata, pedagogyReply: assumptions + (req.mode === 'teacher' ? derivation : hint),
      actionLabel: '观察母线和旋转轴', directives: { sectionMode: 'disk', highlightPart: 'profile', toggleAxes: true } }
  }

  const { hint, volumeFormula } = revolutionLessons[snapshot.shape]
  const derivation = hint + '体积公式为 $' + volumeFormula + '$。当前模型的高为 ' + displayNumber(snapshot.height)
    + '，体积约为 ' + displayNumber(snapshot.volume) + '。'
  return { ...metadata, pedagogyReply: assumptions + (req.mode === 'teacher' ? derivation : hint),
    actionLabel: '观察旋转体轴截面', followUpPrompts: ['轴截面能读出哪些量？', '截面与体积有什么关系？'],
    directives: { toggleAxes: true, sectionMode: 'axial' } }
}
