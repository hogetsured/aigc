import { buildPresetScene, getPreset } from '../src/data/presets.ts'
import type { GuideLevel, PresetId, PresetSceneModel } from '../src/data/presets.ts'
import type { DirectorDirective } from '../src/engine/scenes.ts'
import { distance, relativeCoordinates } from '../src/engine/geometryEngine.ts'
import type { CustomPolyhedronResult, HighlightTargets, SurfaceConnectionResult, Vec3 } from '../src/engine/geometryEngine.ts'
import { buildSceneDSL, validateSceneDSL } from '../src/engine/sceneDsl.ts'
import type { PedagogyPlan, SceneDSL } from '../src/engine/sceneDsl.ts'
import { evaluateStudentLine, formatLineLabel, formatPointProse, formatSubscripts, humanizeSyntheticPointIds, parseSyntheticPoint, selectablePoints } from '../src/engine/studentConstruction.ts'
import { refsPlanes } from '../src/engine/customPolyhedron.ts'
import { canonicalFace, normalizePlaneHighlights, planePointNames } from '../src/engine/planeHighlights.ts'
import { stripSubQuestionMarker } from '../src/engine/pedagogyPlan.ts'

export type AiCamera = 'iso' | 'front' | 'top' | 'side'
export interface AiDirectives {
  highlightPlanes?: ('plane1' | 'plane2')[]
  highlightFaces?: string[]
  highlightCustomPlanes?: string[][]
  clearOverlays?: boolean
  toggleNormals?: boolean | null
  cameraPreset: AiCamera | null
  highlightPoints: string[]
  drawAuxLines: [string, string][]
  setParamValue: number | null
  toggleAxes: boolean | null
}
export interface SuggestedAction {
  level: GuideLevel
  actionLabel: string
  directives: AiDirectives
  targetFacts: { parameterValue: number; status: string; points: Record<string, Vec3>; measurements: PresetSceneModel['measurements'] }
}
export interface SceneFacts {
  pedagogyPlan?: PedagogyPlan
  custom?: CustomPolyhedronResult & { targets: HighlightTargets; representative: boolean; assumptions: string[] }
  mathematicalCoordinates: Record<string, Vec3>
  surfaceFaces: string[][]
  sceneDsl?: SceneDSL
  stablePointNames: string[]
  presetId: PresetId
  title: string
  statement: string
  kind: PresetSceneModel['kind']
  parameter: { symbol: string; value: number; min: number; max: number; unit: string }
  points: Record<string, Vec3>
  origin: { name: string; point: Vec3 }
  axesEnabled: boolean
  normalsEnabled: boolean
  currentStep: GuideLevel
  measurements: PresetSceneModel['measurements']
  status: string
  section?: { shape: string; area: number; perimeter: number; vertices: Vec3[]; edgeLengths: number[] }
  folding?: { dihedralDegrees: number; hinge: readonly [Vec3, Vec3]; movingDihedral?: { label: string; degrees: number | null } }
  sphere?: { center: Vec3; radius: number; baseCenter: Vec3; baseRadius: number }
  availableActions: SuggestedAction[]
}
export interface HistoryMessage { role: 'user' | 'assistant'; content: string }
export interface BehaviorEvent { type: 'aux-line-attempt'; from: string; to: string; result: SurfaceConnectionResult }
export interface GuideRequest { question: string; history: HistoryMessage[]; sceneState: SceneFacts; intent: 'question' | 'next' | 'vector' | 'construction' | 'stage'; behaviorEvent?: BehaviorEvent; subQuestionIndex?: number }
export interface PedagogyJson {
  pedagogyReply: string
  scaffoldLevel: GuideLevel
  nextSuggestedStep: GuideLevel
  actionLabel: string
  followUpPrompts?: string[]
  directives: AiDirectives
}
export type FallbackReason = 'missing-key' | 'invalid-config' | 'upstream-unavailable' | 'upstream-error' | 'timeout' | 'invalid-model-response' | 'backend-unavailable' | 'scene-changed'
export interface GuideReply extends PedagogyJson { mode: 'live' | 'fallback'; model: string; requestId: string; reason?: FallbackReason; auditRecorded?: boolean; error?: 'daily-budget-exceeded' }
export interface PublicHealthReply { status: 'ok'; mode: 'live' | 'fallback' | 'unverified'; authRequired?: boolean; authenticated?: boolean }
export interface HealthReply extends PublicHealthReply { model: string; baseUrlHost: string; hasKey: boolean; upstreamAvailable: boolean; lastSuccessAt: string | null; fallbackReason?: FallbackReason }

function aiCamera(camera: string | undefined): AiCamera { return camera === 'front' || camera === 'top' || camera === 'side' ? camera : 'iso' }
export function createSceneFacts(model: PresetSceneModel, axesEnabled: boolean, currentStep: GuideLevel, normalsEnabled = false): SceneFacts {
  const preset = model.customDefinition ?? getPreset(model.presetId)
  const points = selectablePoints(model)
  const facts: SceneFacts = {
    ...(model.pedagogyPlan ? { pedagogyPlan: model.pedagogyPlan } : {}),
    presetId: model.presetId, title: model.title, statement: model.statement, kind: model.kind, normalsEnabled,
    parameter: { symbol: model.parameter.symbol, value: model.value, min: model.parameter.min, max: model.parameter.max, unit: model.parameter.unit },
    points, stablePointNames: Object.keys(model.points), ...(model.sceneDsl ? { sceneDsl: model.sceneDsl } : {}), origin: { name: model.originName, point: model.origin }, axesEnabled, currentStep, measurements: model.measurements, status: model.status,
    mathematicalCoordinates: Object.fromEntries(Object.entries(points).map(([name, point]) => [name, relativeCoordinates(point, model.origin)])),
    surfaceFaces: model.polyhedron.faces.map(face => [...face]),
    ...(model.custom && model.sceneDsl?.geometry.type === 'custom_polyhedron' ? { custom: { ...model.custom, targets: model.customTargets!, representative: model.sceneDsl.geometry.representative, assumptions: model.sceneDsl.geometry.assumptions } } : {}),
    ...(model.section ? { section: { shape: model.section.shape, area: model.section.area, perimeter: model.section.perimeter, vertices: model.section.vertices.map(v => v.point), edgeLengths: model.section.edgeLengths } } : {}),
    ...(model.folding ? { folding: { dihedralDegrees: model.folding.dihedralDegrees, hinge: model.folding.hinge,
      ...(model.movingDihedral ? { movingDihedral: { label: model.movingDihedral.label, degrees: model.movingDihedral.angle?.dihedralDegrees ?? null } } : {}) } } : {}),
    ...(model.sphere ? { sphere: { center: model.sphere.center, radius: model.sphere.radius, baseCenter: model.sphere.baseCenter, baseRadius: model.sphere.baseRadius } } : {}),
    availableActions: preset.steps.map(step => {
      const target = model.sceneDsl ? buildSceneDSL(model.sceneDsl, step.directive.setParamValue ?? model.value) : buildPresetScene(model.presetId, step.directive.setParamValue ?? model.value)
      return {
        level: step.level, actionLabel: `演示${step.title.split(' · ')[0]}`,
        directives: {
          cameraPreset: aiCamera(step.directive.cameraPreset), highlightPoints: [...(step.directive.highlightPoints ?? [])],
          drawAuxLines: (step.directive.drawAuxLines ?? []).filter(line => typeof line.from === 'string' && typeof line.to === 'string').map(line => [line.from as string, line.to as string]),
          setParamValue: step.directive.setParamValue ?? null, toggleAxes: step.directive.toggleAxes ?? null,
          ...(step.directive.highlightPlanes ? { highlightPlanes: [...step.directive.highlightPlanes] } : {}), ...(typeof step.directive.toggleNormals === 'boolean' ? { toggleNormals: step.directive.toggleNormals } : {}),
          ...(step.directive.highlightFaces ? { highlightFaces: [...step.directive.highlightFaces] } : {}),
          ...(step.directive.highlightCustomPlanes ? { highlightCustomPlanes: step.directive.highlightCustomPlanes.map(plane => [...plane]) } : {}),
          ...(step.directive.clearOverlays === true ? { clearOverlays: true } : {}),
        },
        targetFacts: { parameterValue: target.value, status: target.status, points: target.points, measurements: target.measurements },
      }
    }),
  }
  return structuredClone(facts)
}

export const isLevel = (value: unknown): value is GuideLevel => value === 1 || value === 2 || value === 3
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected object')
  return value as Record<string, unknown>
}
function limitedText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid text')
  return value.trim()
}
/** Rebuild the canonical known-preset snapshot server-side; do not trust injected facts/history roles. */
export function normalizeGuideRequest(input: unknown): GuideRequest {
  const body = record(input), state = record(body.sceneState), parameter = record(state.parameter)
  const question = limitedText(body.question, 2000)
  if (!isLevel(state.currentStep) || typeof state.axesEnabled !== 'boolean' || typeof parameter.value !== 'number') throw new Error('Invalid scene state')
  const dsl = state.sceneDsl ? validateSceneDSL(state.sceneDsl) : undefined
  const model = dsl ? buildSceneDSL(dsl, parameter.value) : buildPresetScene(getPreset(state.presetId as PresetId).id, parameter.value)
  const historyInput = body.history ?? []
  if (!Array.isArray(historyInput) || historyInput.length > 20) throw new Error('Invalid history')
  const history = historyInput.map(item => {
    const entry = record(item)
    if (entry.role !== 'user' && entry.role !== 'assistant') throw new Error('Invalid history role')
    return { role: entry.role, content: limitedText(entry.content, 4000) } as HistoryMessage
  }).slice(-12)
  const intent = body.intent ?? 'question'
  if (!['question', 'next', 'vector', 'construction', 'stage'].includes(intent as string)) throw new Error('Invalid intent')
  let behaviorEvent: BehaviorEvent | undefined
  if (body.behaviorEvent !== undefined) {
    if (intent === 'stage') throw new Error('Stage commands cannot include student behavior')
    const event = record(body.behaviorEvent)
    if (event.type !== 'aux-line-attempt' || typeof event.from !== 'string' || typeof event.to !== 'string') throw new Error('Invalid behavior event')
    behaviorEvent = { type: 'aux-line-attempt', from: event.from, to: event.to, result: evaluateStudentLine(model, { from: event.from, to: event.to }) }
  }
  if (intent === 'construction' && !behaviorEvent) throw new Error('Missing behavior event')
  if (state.normalsEnabled !== undefined && typeof state.normalsEnabled !== 'boolean') throw new Error('Invalid normals state')
  const index = body.subQuestionIndex
  if (index !== undefined && (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || !model.pedagogyPlan?.subQuestions?.[index])) throw new Error('Invalid subquestion focus')
  return { question, history: intent === 'stage' ? [] : history, sceneState: createSceneFacts(model, state.axesEnabled, state.currentStep, state.normalsEnabled === true), intent: intent as GuideRequest['intent'], ...(behaviorEvent ? { behaviorEvent } : {}), ...(intent !== 'stage' && typeof index === 'number' ? { subQuestionIndex: index } : {}) }
}
export function targetLevel(request: GuideRequest): GuideLevel {
  return request.intent === 'vector' ? 3 : request.intent === 'next' ? Math.min(3, request.sceneState.currentStep + 1) as GuideLevel : request.sceneState.currentStep
}
function cleanFollowUps(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const prompts = value.flatMap(item => typeof item === 'string' ? [Array.from(item.trim().replace(/\s+/g, ' ')).slice(0, 14).join('')] : [])
  return [...new Set(prompts.filter(Boolean))].slice(0, 3)
}

export function focusedSubQuestion(request: GuideRequest): number | undefined {
  const questions = request.sceneState.pedagogyPlan?.subQuestions
  if (!questions?.length) return undefined
  const explicit = request.question.match(/第\s*[(（]?(\d+)[)）]?\s*(?:小)?问/)
  const index = explicit ? Number(explicit[1]) - 1 : request.subQuestionIndex ?? -1
  const modeled = request.sceneState.pedagogyPlan?.subQuestionScopes?.find(scope => scope.modeled)?.index
  return questions[index] ? index : modeled ?? (targetLevel(request) === 1 ? 0 : Math.min(1, questions.length - 1))
}

export function otherModeledSubQuestion(plan: PedagogyPlan | undefined, focus: number | undefined) {
  const modeled = plan?.subQuestionScopes?.find(scope => scope.modeled)?.index
  return focus === undefined || modeled === focus ? undefined : modeled
}

export function buildFollowUpPrompts(plan: PedagogyPlan | undefined, steps: readonly { question: string }[], level: GuideLevel, focus?: number): string[] {
  const topic = focus === undefined ? '' : stripSubQuestionMarker(plan?.subQuestions?.[focus] ?? '')
  return cleanFollowUps([
    ...(topic && focus !== undefined ? [`第(${focus + 1})问：如何${topic.replace(/[。？?]$/, '')}？`] : []),
    steps[level - 1].question,
    steps[Math.min(level, 2)].question,
    steps[0].question,
  ])
}
export function validatePedagogyJson(input: unknown, request: GuideRequest): PedagogyJson {
  const body = record(input), d = record(body.directives), state = request.sceneState
  if (!isLevel(body.scaffoldLevel) || !isLevel(body.nextSuggestedStep)) throw new Error('Invalid pedagogy level')
  const camera = d.cameraPreset
  if (camera !== null && !['iso', 'front', 'top', 'side'].includes(camera as string)) throw new Error('Invalid camera')
  const validPoint = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(state.points, name)
  if (!Array.isArray(d.highlightPoints) || d.highlightPoints.length > 24 || !d.highlightPoints.every(validPoint)) throw new Error('Unknown highlighted point')
  if (!Array.isArray(d.drawAuxLines) || d.drawAuxLines.length > 16 || !d.drawAuxLines.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(validPoint) && pair[0] !== pair[1])) throw new Error('Invalid auxiliary line')
  if (d.setParamValue !== null && (typeof d.setParamValue !== 'number' || !Number.isFinite(d.setParamValue) || d.setParamValue < state.parameter.min || d.setParamValue > state.parameter.max)) throw new Error('Invalid parameter')
  if (d.toggleAxes !== null && typeof d.toggleAxes !== 'boolean') throw new Error('Invalid axes flag')
  const highlightPlanes = d.highlightPlanes == null ? undefined : refsPlanes(d.highlightPlanes, state.custom?.targets)
  const highlights = normalizePlaneHighlights(d.highlightFaces, d.highlightCustomPlanes, state.surfaceFaces, state.points)
  if (d.clearOverlays != null && typeof d.clearOverlays !== 'boolean') throw new Error('Invalid clearOverlays flag')
  if (d.toggleNormals !== undefined && d.toggleNormals !== null && typeof d.toggleNormals !== 'boolean') throw new Error('Invalid normal toggle')
  if (d.toggleNormals === true && !state.custom?.plane1 && !state.custom?.plane2) throw new Error('No normal vectors in this scene')
  if (!state.parameter.symbol && d.setParamValue !== null) throw new Error('Custom polyhedron is static')
  const referenced = [...d.highlightPoints, ...d.drawAuxLines.flat(), ...(highlights.highlightCustomPlanes?.flat() ?? [])]
  const transientPoints = referenced.filter(n => !state.stablePointNames.includes(n as string))
  if (d.setParamValue !== null && d.setParamValue !== state.parameter.value && transientPoints.length) {
    throw new Error(`Transient intersections (${[...new Set(transientPoints)].join(', ')}) require a fixed parameter; only cite stablePointNames when moving setParamValue`)
  }
  if ((request.intent === 'construction' || request.behaviorEvent) && d.setParamValue !== null && d.setParamValue !== state.parameter.value) throw new Error('Student correction must preserve current parameter')
  const stage = request.intent === 'stage'
  const pointNames = Object.keys(state.points)
  const followUpPrompts = stage ? [] : cleanFollowUps(body.followUpPrompts).map(item => humanizeSyntheticPointIds(item, pointNames, 'plain'))
  const rawReply = limitedText(body.pedagogyReply, stage ? 160 : 6000)
  const pedagogyReply = humanizeSyntheticPointIds(rawReply, pointNames, 'prose')
  const actionLabel = humanizeSyntheticPointIds(limitedText(body.actionLabel, 80), pointNames, 'plain')
  return {
    pedagogyReply: stage ? pedagogyReply.replace(/\s+/g, ' ') : pedagogyReply,
    scaffoldLevel: stage ? state.currentStep : body.scaffoldLevel, nextSuggestedStep: stage ? state.currentStep : body.nextSuggestedStep,
    actionLabel,
    ...(followUpPrompts.length ? { followUpPrompts } : {}),
    directives: {
      cameraPreset: camera as AiCamera | null, highlightPoints: [...d.highlightPoints] as string[], drawAuxLines: d.drawAuxLines as [string, string][],
      setParamValue: d.setParamValue as number | null, toggleAxes: d.toggleAxes as boolean | null,
      ...highlights, ...(highlightPlanes ? { highlightPlanes } : {}), ...(typeof d.toggleNormals === 'boolean' ? { toggleNormals: d.toggleNormals } : {}),
      ...(d.clearOverlays === true ? { clearOverlays: true } : {}),
    },
  }
}

function fallbackStage(request: GuideRequest, model: PresetSceneModel): PedagogyJson | undefined {
  const state = request.sceneState
  const text = request.question.normalize('NFKC')
  const directives: AiDirectives = { cameraPreset: null, highlightPoints: [], drawAuxLines: [], setParamValue: null, toggleAxes: null }
  const changes: string[] = []
  const cameras = [['俯视|顶视', 'top', '俯视'], ['正视|前视', 'front', '正视'], ['侧视', 'side', '侧视'], ['等轴|斜视', 'iso', '等轴']] as const
  const camera = cameras.find(([pattern]) => new RegExp(request.intent === 'stage' ? pattern : `(?:转到|切换到?|改为|用|从)\\s*(?:${pattern})`).test(text))
  if (camera) { directives.cameraPreset = camera[1]; changes.push(camera[2]) }
  for (const [feature, name, field] of [['坐标系|坐标轴|XYZ', '坐标系', 'toggleAxes'], ['法向量', '法向量', 'toggleNormals']] as const) {
    const toggle = text.match(new RegExp(`(打开|开启|开|显示|关闭|关|隐藏)(?:\\s*(?:坐标系|坐标轴|XYZ|法向量)\\s*(?:与|和|及|、))?\\s*(?:${feature})`, 'i'))
    if (!toggle) continue
    if (field === 'toggleNormals' && !/关|隐藏/.test(toggle[1]) && !state.custom?.plane1 && !state.custom?.plane2) {
      changes.push('当前题没有可显示的法向量')
      continue
    }
    directives[field] = !/关|隐藏/.test(toggle[1])
    changes.push(`${directives[field] ? '显示' : '隐藏'}${name}`)
  }
  const clear = /(?:取消|清除|清空|重置|关闭)[^，,。；;]*(?:高亮|辅助线|标[记注])|(?:高亮|辅助线|标[记注])[^，,。；;]*(?:取消|清除|清空)/.test(text)
  if (clear) {
    directives.clearOverlays = true
    directives.highlightFaces = []
    directives.highlightCustomPlanes = []
    if (state.custom) directives.highlightPlanes = []
    changes.push('清除高亮与辅助线')
  } else {
    for (const [, prefix, reference] of text.matchAll(/高亮\s*(底面|顶面|侧面|平面|三角形|四边形|截面|面)?\s*(plane[12]|[A-Z][A-Za-z0-9_']*(?:[\s、,-]+[A-Z][A-Za-z0-9_']*)*)?/g)) {
      if (!reference && prefix !== '底面' && prefix !== '顶面') continue
      try {
        const names = reference && !/^plane[12]$/.test(reference) ? planePointNames(reference, state.points) : []
        if (reference && names.length < 3 && !/^plane[12]$/.test(reference) && !prefix) continue
        const edgeZ = prefix === '顶面' ? Math.max : Math.min
        const extreme = edgeZ(...state.surfaceFaces.flatMap(face => face.map(name => state.points[name].z)))
        const face = reference ? names.length ? canonicalFace(state.surfaceFaces, reference, state.points) : undefined
          : state.surfaceFaces.find(face => face.every(name => Math.abs(state.points[name].z - extreme) < 1e-8))?.join('')
        if (face) directives.highlightFaces = [...new Set([...(directives.highlightFaces ?? []), face])]
        else if (reference) {
          let targets: ('plane1' | 'plane2')[] = []
          if (state.custom) {
            try { targets = refsPlanes([names.length ? names.join('') : reference], state.custom.targets) }
            catch { /* The reference can still name a custom plane. */ }
          }
          if (targets.length) directives.highlightPlanes = [...new Set([...(directives.highlightPlanes ?? []), ...targets])]
          else {
            const highlights = normalizePlaneHighlights(undefined, [...(directives.highlightCustomPlanes ?? []), reference], state.surfaceFaces, state.points)
            directives.highlightCustomPlanes = highlights.highlightCustomPlanes
          }
        } else { changes.push(`未找到水平${prefix}`); continue }
        changes.push(`高亮面 ${formatSubscripts(reference ?? face ?? '')}`)
      } catch { changes.push(`图中没有面 ${formatSubscripts(reference ?? '')}`) }
    }
    if (/高亮\s*目标面/.test(text)) {
      const planes = (['plane1', 'plane2'] as const).filter(key => state.custom?.[key])
      if (planes.length) { directives.highlightPlanes = planes; changes.push('高亮目标面') }
      else changes.push('当前题没有指定目标面')
    }
    if (/补全\s*长方体|(?:画出?|标出|显示)\s*外接球直径/.test(text) && model.sphere?.completionBox && state.points.P && state.points.T) {
      directives.highlightPoints.push('T')
      directives.drawAuxLines.push(['P', 'T'])
      changes.push('补全长方体并画出直径 PT')
    }
    for (const [, found] of text.matchAll(/(?:连接|连线|画出?辅助线|作辅助线)\s*((?:点\s*)?[A-Z][A-Za-z0-9_']*(?:\s*(?:和|与|及|、|到|[-–])\s*(?:点\s*)?[A-Z][A-Za-z0-9_']*)*)/g)) {
      try {
        const groups = found.replace(/点\s*/g, '').split(/和|与|及|、|到|[-–]/).map(part => planePointNames(part, state.points))
        const pairs = groups.every(group => group.length === 1) ? [groups.flat()] : groups
        for (const [from, to] of pairs.filter(pair => pair.length === 2 && pair[0] !== pair[1])) {
          if (directives.drawAuxLines.some(pair => pair.includes(from) && pair.includes(to))) continue
          directives.drawAuxLines.push([from, to])
          changes.push(`连接 ${formatLineLabel(from, to)}`)
        }
      } catch { changes.push('未找到所请求的辅助线端点') }
    }
    for (const [, found] of text.matchAll(/(?:高亮|标出|标记)\s*(?:点\s*)?([A-Z][A-Za-z0-9_']*(?:\s*(?:、|和|及|与)\s*(?:点\s*)?[A-Z][A-Za-z0-9_']*)*)(?![A-Za-z0-9_'])/g)) {
      const names = found.replace(/点\s*/g, '').split(/、|和|及|与/).map(name => name.trim())
      if (names.every(name => Object.hasOwn(state.points, name))) {
        directives.highlightPoints = [...new Set([...directives.highlightPoints, ...names])]
        changes.push(`高亮点 ${names.map(formatSubscripts).join('、')}`)
      }
    }
  }
  const p = state.parameter
  if (p.symbol) {
    const explicit = text.match(/(?:调到|调整到|移到|移动到|设为)\s*(-?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?/)
    const assignment = request.intent === 'stage' ? text.match(/([A-Za-zθ])\s*=\s*(-?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?/) : null
    const numeric = explicit?.slice(1) ?? (assignment?.[1] === p.symbol ? assignment.slice(2) : undefined)
    const stop = /截面.*(?:变成|调到)|调到.*截面/.test(text) ? model.stops.find(item => text.includes(item.label)) : undefined
    const value = numeric ? Number(numeric[0]) / Number(numeric[1] ?? 1) : stop?.value ??
      (p.min === 0 && p.max === 1 && /(?:动点|参数).*?(?:移到|调到|移动到)\s*中点/.test(text) ? .5 : undefined)
    if (value !== undefined) {
      const referenced = [...directives.highlightPoints, ...directives.drawAuxLines.flat(), ...(directives.highlightCustomPlanes?.flat() ?? [])]
      if (value < p.min || value > p.max) changes.push('参数超出当前场景的取值范围')
      else if (value !== p.value && referenced.some(name => !state.stablePointNames.includes(name))) changes.push('保留当前参数以显示所选交点')
      else { directives.setParamValue = value; changes.push(`将 ${p.symbol} 调到 ${value}`) }
    }
  }
  if (!changes.length && request.intent !== 'stage') return undefined
  return {
    pedagogyReply: changes.length ? `${changes.join('，')}。` : '本地控图支持视角、点线面高亮、参数、坐标系和法向量。',
    scaffoldLevel: state.currentStep, nextSuggestedStep: state.currentStep, actionLabel: '课堂控图', directives,
  }
}

function fallbackLevel(request: GuideRequest): GuideLevel {
  const level = targetLevel(request)
  if (request.behaviorEvent || request.intent !== 'question') return level
  if (/建系|坐标|向量|怎么算|求解|证明|第\s*[(（]?2/.test(request.question)) return 3
  if (/辅助|连线|交点/.test(request.question)) return 2
  const lastTurn = request.history.at(-1)
  return lastTurn?.role === 'assistant' && request.history.some(turn => turn.role === 'user')
    ? Math.min(3, level + 1) as GuideLevel : level
}

export function buildFallbackReply(request: GuideRequest, reason: FallbackReason = 'backend-unavailable', model = '', requestId = ''): GuideReply {
  const metadata = { mode: 'fallback' as const, model, requestId, reason }
  const state = request.sceneState, p = state.parameter
  const currentModel = state.sceneDsl ? buildSceneDSL(state.sceneDsl, p.value) : buildPresetScene(state.presetId, p.value)
  if (request.intent === 'stage' || request.intent === 'question' && !request.behaviorEvent) {
    const control = fallbackStage(request, currentModel)
    if (control) return { ...control, ...metadata }
  }
  const preset = currentModel.customDefinition ?? getPreset(state.presetId)
  const level = fallbackLevel(request), step = preset.steps[level - 1]
  const focus = focusedSubQuestion(request)
  const plan = state.pedagogyPlan
  const topic = focus === undefined ? '' : stripSubQuestionMarker(plan?.subQuestions?.[focus] ?? '')
  const focusLabel = focus === undefined ? '' : `第(${focus + 1})问「${topic}」。`
  const otherModel = otherModeledSubQuestion(plan, focus)
  const modelNotice = otherModel === undefined ? '' : `当前三维坐标按第(${otherModel + 1})问的条件构建。`
  if (focus !== undefined && otherModel !== undefined && !request.behaviorEvent) {
    const switchView = plan?.subQuestionScopes?.some(scope => scope.index === focus && scope.independentGeometry)
      ? `请切换到第(${focus + 1})问的 3D 视图再用坐标验算。` : ''
    return { ...metadata, pedagogyReply: `${focusLabel}${modelNotice}${switchView}可以先列出共用条件和本问新增的条件，再用这些条件确定所需的点、线、面。`,
      followUpPrompts: ['本问新增了哪些条件？', '怎样从已知条件入手？'],
      scaffoldLevel: level, nextSuggestedStep: level, actionLabel: '核对本问条件',
      directives: { cameraPreset: null, highlightPoints: [], drawAuxLines: [], setParamValue: null, toggleAxes: null } }
  }
  const followUpPrompts = buildFollowUpPrompts(plan, preset.steps, level, focus)
  const suggestion = state.availableActions[level - 1]
  if (request.behaviorEvent) {
    const event = request.behaviorEvent
    const candidates = [...suggestion.directives.drawAuxLines,
      ...Object.keys(state.points).map(name => [event.from, name] as [string, string])]
    const useful = candidates.find(([from, to]) => from !== to && !(from === event.from && to === event.to || from === event.to && to === event.from)
      && evaluateStudentLine(currentModel, { from, to }).valid)
    const correction = event.result.valid
      ? `${formatPointProse(event.from)} 与 ${formatPointProse(event.to)} 可以在同一有界表面或当前截面内连接。`
      : `${formatPointProse(event.from)} 与 ${formatPointProse(event.to)} 没有共同落在一个有界表面或当前截面中，这段线不能用作本步的表面交线。`
    const direction = useful ? `先作 ${parseSyntheticPoint(useful[0]) || parseSyntheticPoint(useful[1]) ? `${formatPointProse(useful[0])}与${formatPointProse(useful[1])}的连线` : `$${useful.join('').replace(/([A-Z])(\d)/g, '$1_$2')}$`}。它的两个端点有共同的有界表面或截面，可以从这条线开始找相邻交点或角臂。`
      : '先沿一个已知表面找两个已标出的点，确认端点都在面内，再连接。'
    return { ...metadata, pedagogyReply: `${focusLabel}${modelNotice}${correction}${direction}`, followUpPrompts, scaffoldLevel: level, nextSuggestedStep: level, actionLabel: '观察同一表面中的点', directives: { cameraPreset: 'iso', highlightPoints: useful ?? [event.from, event.to].filter(name => Object.hasOwn(state.points, name)), drawAuxLines: useful ? [useful] : [], setParamValue: null, toggleAxes: null } }
  }

  const axesQuestion = /建系|坐标轴|如何.*向量/.test(request.question) || request.intent === 'vector'
  const cube = state.presetId === 'cube-mnp' && !state.sceneDsl
  const edge = state.section?.edgeLengths[0]
  const relationAnswer = cube && state.section?.shape === '正六边形' && edge !== undefined && Math.abs(edge - Math.SQRT2) < 1e-8
    && /根号\s*2|√\s*2|\\sqrt\{?2/.test(request.question)
  const cubeArea = cube && (relationAnswer || /面积|第\s*[(（]?2/.test(request.question))
  const directives = { ...suggestion.directives }
  let explanation = step.explanation
  let formula = step.formula
  if (cubeArea || axesQuestion) {
    directives.setParamValue = null
    directives.toggleAxes = true
    directives.cameraPreset = 'iso'
  }
  if (cubeArea) {
    const mn = distance(state.points.M, state.points.N)
    const parallel = request.question.includes('平行') && request.history.at(-1)?.role === 'assistant'
      && /对边|相对两边/.test(request.history.at(-1)?.content ?? '')
    const start = relationAnswer ? String.raw`$\sqrt{2}$ 的边长答对了。${parallel ? '相对的两边平行也判断正确。' : ''}` : ''
    const side = Math.abs(mn - Math.SQRT2) < 1e-8 ? String.raw`$MN=\sqrt{2}$。` : ''
    explanation = `${start}先用 $M,N,P$ 确定截面，将各条棱的参数方程代入平面方程，按所在表面的邻接顺序连接交点。${side}${state.section?.shape === '正六边形' ? '从正六边形中心连到六个顶点，分出六个全等的等边三角形，再把六个面积相加。' : '从一个截面顶点向不相邻的顶点连对角线，把截面三角剖分后逐块求面积。'}`
    formula = state.section?.shape === '正六边形' ? String.raw`S=6\cdot\frac{\sqrt{3}}4\,MN^2` : ''
  } else if (currentModel.custom?.circumsphere) {
    const [reference, ...vertices] = currentModel.custom.circumsphere.vertices
    explanation = level === 1
      ? `先找到球要经过的顶点。球心到 $${reference}$ 与任意另一个球面顶点距离相等，因此它在哪一个平面里？`
      : `设球心坐标为 $(x,y,z)$。从 $${reference}$ 与 $${vertices.slice(0, 3).join(',')}$ 开始，把等距式两两作差消去平方项。选取四个不共面点得到三个线性方程，再用其余顶点检验球心到各点是否等距。`
    formula = currentModel.formula
  } else if (axesQuestion && plan?.axisStrategy && !/怎么算|算出|求解|计算|求.*(?:角|距离|最值|正弦|余弦)/.test(request.question)) {
    explanation = `${plan.axisStrategy} 写出目标线的方向向量，或取目标面内两条不共线的向量作为计算的起点。`
    formula = ''
  } else if (currentModel.custom && !currentModel.movingDihedral) {
    const targets = currentModel.customTargets
    if (targets?.plane2) {
      const edgeName = currentModel.custom.intersection?.names.join('')
      explanation = `${level === 1 ? `先圈出两个目标面。${edgeName ? `它们沿 $${edgeName}$ 相交，从公共棱上的同一点在两个半平面内各作一条垂线。` : '分别在每个平面内找两条不平行的线。'}` : `${plan?.axisStrategy ?? `以 ${state.origin.name} 为原点，沿题设给出的垂直方向建系。`} ${edgeName ? `在两个半平面内各取一条指向面内且垂直于 $${edgeName}$ 的角臂。` : '在每个目标面内取两条不共线向量，分别叉乘得到法向量。'}`} ${edgeName ? '两条角臂的夹角就是指定的二面角。求余弦时保留点积符号。' : '可用法向量的点积求平面夹角，先核对题目是否指定了半平面。'}`
      formula = edgeName && level > 1 ? String.raw`\cos\theta=\frac{\vec u\cdot\vec v}{\|\vec u\|\,\|\vec v\|}` : ''
      if (formula && /求|算/.test(request.question) && state.custom?.dihedralCosine !== undefined) {
        formula += String.raw`\approx ${state.custom.dihedralCosine.toFixed(6)}`
      }
    } else if (targets?.taskType === 'line_line_angle' && targets.line && targets.line2) {
      explanation = '分别写出两条目标直线的方向向量，利用向量点积绝对值与模长乘积之比计算异面直线夹角的余弦，夹角取值在 0° 到 90° 之间。'
      formula = String.raw`\cos\theta=\frac{|\vec u\cdot\vec v|}{\|\vec u\|\,\|\vec v\|}`
    } else if (targets?.taskType === 'line_plane_dist' && targets.line && targets.plane1) {
      explanation = '先确认目标直线与目标平面平行（方向向量与法向量点积为 0），再任取直线上一点向法向量投影，即可得到线面距离。'
      formula = String.raw`d=\frac{|\overrightarrow{XQ}\cdot\vec n|}{\|\vec n\|}`
    } else if (targets?.taskType === 'volume') {
      explanation = '先确定底面多边形的面积，再通过法向量或点面距公式求出顶点到底面的高，利用体积公式 $V=\frac{1}{3}Sh$（或凸多面体分解求和）计算体积。'
      formula = String.raw`V=\frac{1}{3}Sh`
    } else if (targets?.line && targets.plane1) {
      explanation = '取目标线的两端点相减，得到方向向量。再在目标面内找两条不共线的边向量，叉乘得到法向量。线面角和方向向量与法向量所成的锐角互余，因此用点积比值求正弦。'
      formula = String.raw`\sin\alpha=\frac{|\vec d\cdot\vec n|}{\|\vec d\|\,\|\vec n\|}`
    } else if (targets?.point && targets.plane1) {
      explanation = '在目标面内取两条不共线的向量，叉乘得到法向量。连接平面上一点与目标点，将这条线段向法向量投影，取投影长度就是点到平面的距离。'
      const [base] = targets.plane1.points
      formula = String.raw`d=\frac{|\overrightarrow{${base}${targets.point}}\cdot\vec n|}{\|\vec n\|}`
    }
  }
  const representative = state.custom?.representative ? '当前构型采用代表性取值，数值不能当作原题唯一答案。' : ''
  const parameter = p.symbol ? `当前 $${p.symbol === 'θ' ? '\\theta' : p.symbol}=${p.value.toFixed(4)}$。` : ''
  const moving = directives.setParamValue !== null && directives.setParamValue !== p.value
    ? `演示会移到 $${p.symbol === 'θ' ? '\\theta' : p.symbol}=${Number(directives.setParamValue.toFixed(4))}$。` : ''
  return { ...metadata, pedagogyReply: [`${focusLabel}${representative}${parameter}${moving}`, explanation, formula ? `$$${formula}$$` : ''].filter(Boolean).join('\n\n'),
    followUpPrompts, scaffoldLevel: level, nextSuggestedStep: Math.min(3, level + 1) as GuideLevel, actionLabel: cubeArea ? '建系观察截面' : axesQuestion ? '查看坐标系' : suggestion.actionLabel, directives }
}

export function hasStageAction(d: AiDirectives): boolean {
  return Boolean(d.clearOverlays === true || d.cameraPreset || d.highlightPoints.length || d.drawAuxLines.length || d.highlightPlanes || d.highlightFaces || d.highlightCustomPlanes
    || d.setParamValue !== null || d.toggleAxes !== null || typeof d.toggleNormals === 'boolean')
}

export function toDirectorDirective(reply: PedagogyJson, model: PresetSceneModel, stage = false): Omit<DirectorDirective, 'id'> {
  const d = reply.directives
  const clear = d.clearOverlays === true
  const targetPlanes = clear ? model.customTargets && (d.highlightPlanes ?? []) : d.highlightPlanes
  const usesCompletion = d.highlightPoints.includes('T') || d.drawAuxLines.some(pair => pair.includes('T'))
  return {
    ...(clear ? { clearOverlays: true } : {}),
    ...(d.cameraPreset ? { cameraPreset: d.cameraPreset } : {}),
    ...(clear || !stage || d.highlightPoints.length ? { highlightPoints: d.highlightPoints } : {}),
    ...(clear || !stage || d.drawAuxLines.length ? { drawAuxLines: d.drawAuxLines.map(([from, to]) => ({ from, to, label: formatLineLabel(from, to) })) } : {}),
    ...(d.setParamValue !== null ? { setParamValue: d.setParamValue } : {}), ...(d.toggleAxes !== null ? { toggleAxes: d.toggleAxes } : {}),
    ...(targetPlanes !== undefined ? { highlightPlanes: targetPlanes } : {}),
    ...(typeof d.toggleNormals === 'boolean' ? { toggleNormals: d.toggleNormals } : {}),
    ...(clear || d.highlightFaces !== undefined ? { highlightFaces: d.highlightFaces ?? [] } : {}),
    ...(clear || d.highlightCustomPlanes !== undefined ? { highlightCustomPlanes: d.highlightCustomPlanes ?? [] } : {}),
    ...(clear || !stage || usesCompletion ? { showCompletionBox: !clear && Boolean(model.sphere?.completionBox && usesCompletion) } : {}), durationMs: 1200,
  }
}
