import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, BookOpen, Camera, Check, ChevronDown, FileText, Film, Lightbulb, LoaderCircle, PanelRightClose, PanelRightOpen, RotateCcw, Scaling, Sparkles, Square, X } from 'lucide-react'
import type { PublicHealthReply } from '../../shared/socratic'
import type { IntegralRegionDSL, SurfaceDSL } from '../../shared/surfaceCompiler'
import type { CompileStage } from '../../shared/compileProgress'
import type { SurfaceGuideDirectives, SurfaceGuideReply, SurfaceGuideRequest, SurfaceHighlightPart } from '../../shared/surfaceGuide'
import { describeEngineStatus } from '../../shared/engineStatus'
import type { SurfaceDemoMode, SurfaceSectionMode } from '../engine/surfaceRenderer'
import { requestHealth, requestProblemExtraction, requestSurface, requestSurfaceGuide } from '../services/guideApi'
import { prepareProblemImage } from '../services/imagePrepare'
import type { SurfaceHistoryGuide } from '../services/problemHistory'
import { clipboardImage } from '../services/quickProblemImport'
import type { QueuedProblemImage } from '../services/quickProblemImport'
import { AnswerCheckView } from './AnswerCheckView'
import { BoundsCheckCard } from './BoundsCheckCard'
import { CompileThinkingRow } from './CompileThinkingRow'
import { extractSurfaceTargets } from '../engine/answerCheck'
import type { TeachingMode } from './ControlIslands'
import { DIRECTOR_PANEL_DEFAULT, DIRECTOR_PANEL_MIN, DIRECTOR_PANEL_WIDE, directorWidthForKey } from './directorLayout'
import { MathLabel, MathMessage, MathProse } from './MathMessage'
import { QuickProblemActions } from './QuickProblemActions'

export interface SurfaceDraft {
  text: string
  diagramNotes?: string
  autoRouteNotice?: string
  feedback?: { ok: boolean; text: string; detail?: string }
}

interface SurfaceLabPanelProps {
  mobile: boolean
  open: boolean
  onToggle: () => void
  width: number
  maxWidth: number
  preferredWidth: number
  onWidth: (width: number) => void
  mode: TeachingMode
  teacherStep: 1 | 2 | 3
  onTeacherStep: (step: 1 | 2 | 3) => void
  surfaceId: string
  dsl: SurfaceDSL
  param: number
  demoMode: SurfaceDemoMode
  sectionMode: SurfaceSectionMode
  showProjection: boolean
  showSpheres: boolean
  axes: boolean
  rayPoint: [number, number] | null
  tiltDeg: number | null
  highlightPart: SurfaceHighlightPart
  draft: SurfaceDraft
  composerExpanded: boolean
  onComposerExpanded: (expanded: boolean) => void
  editorRevision: number
  focusEditor: boolean
  queuedImport: QueuedProblemImage | null
  onConsumeImport: (id: number) => void
  queuedCompile?: { id: number; statement: string; diagramNotes?: string; autoRouteNotice?: string } | null
  onConsumeCompile?: (id: number) => void
  onQuickImportImage: (file: File) => void
  onQuickNewProblem: () => void
  onDraft: (draft: SurfaceDraft) => void
  onCompileSuccess: (dsl: SurfaceDSL, statement: string, diagramNotes?: string) => void
  onApplyDirectives: (directives: SurfaceGuideDirectives, actionLabel?: string) => void
  historyId?: string
  savedGuide?: SurfaceHistoryGuide
  onSaveGuide: (id: string, guide: SurfaceHistoryGuide) => void
  revealBounds: boolean
  onRevealBounds: (reveal: boolean) => void
  studentOverlay: IntegralRegionDSL | null
  onStudentOverlay: (overlay: IntegralRegionDSL | null) => void
  libraryMode?: boolean
}

type PendingPhase = 'reading' | 'extracting' | 'compiling'
type ImagePreview = { url: string; message: string; tone: 'pending' | 'normal' | 'warning' | 'failure' }
type ChatMessage =
  | { id: number; role: 'user'; text: string }
  | { id: number; role: 'assistant'; text: string; reply?: SurfaceGuideReply; directives?: SurfaceGuideDirectives; actionLabel?: string; mode?: 'live' | 'fallback'; model?: string; isHintStep?: boolean }

const importTypes = 'image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp,.md,.tex,.txt'
const lessonTitles = ['审题识图', '动态探究', '定限验算'] as const

const starterQuestions = {
  integral_region: ['投影区域怎么找？', '积分上下限怎么定？', '先一后二与先二后一区别？'],
  revolution_solid: ['内切球半径怎么求？', '轴截面有什么用？', '斜截会得到什么曲线？'],
  general_revolution: ['圆盘半径怎么取？', '旋转侧面积公式怎么来？', '母线轴截面怎么看？'],
} as const

const stageQuickPrompts = {
  integral_region: ['高亮交线投影', '切到水平切片', '打开坐标系'],
  revolution_solid: ['切轴截面看内切球', '斜截看椭圆', '打开坐标系'],
  general_revolution: ['高亮生成母线', '切母线轴截面', '打开坐标系'],
} as const

function defaultTeachingSteps(dsl: SurfaceDSL): [string, string, string] {
  if (dsl.teachingSteps) return dsl.teachingSteps
  if (dsl.kind === 'integral_region') {
    return [
      '高亮边界交线与投影平面，辨清区域在坐标面上的投影范围。',
      '对比「先一后二」穿线定限与「先二后一」水平切片截面变化。',
      '开启空间坐标系，核对累次积分公式与高斯求积数值结果。',
    ]
  }
  if (dsl.kind === 'general_revolution') {
    return [
      '高亮平面生成母线与区间端点，认清绕轴旋转出的曲面形状。',
      '沿旋转轴推进圆盘或垫圈微元，观察半径与截面积函数变化。',
      '切至母线轴截面并开启坐标系，核对体积与旋转侧面积积分。',
    ]
  }
  return [
    '切换轴截面，观察旋转体半径、高、母线与内切球半径之间的平面几何关系。',
    '拖动截面高度或切换斜截角度，比较水平圆截面与倾斜圆锥曲线变化。',
    '开启空间坐标系与解析验算单，核对母线长、侧面积、体积与内外接球读数。',
  ]
}

function defaultAxisStrategy(dsl: SurfaceDSL): string {
  if (dsl.axisStrategy) return dsl.axisStrategy
  if (dsl.kind === 'integral_region') {
    const plane = dsl.axis === 'x' ? 'yOz' : dsl.axis === 'y' ? 'xOz' : 'xOy'
    return dsl.domain.coord === 'polar'
      ? `先向 ${plane} 平面投影，识别圆对称边界后采用极坐标定限，沿 ${dsl.axis ?? 'z'} 轴先一后二穿过立体。`
      : `先确定 ${plane} 平面投影区域，按 ${dsl.domain.coord === 'cartesian_y' ? 'Y-型' : 'X-型'}区域写出内层上下界，再沿 ${dsl.axis ?? 'z'} 轴定限。`
  }
  if (dsl.kind === 'general_revolution') {
    return `以旋转轴 ${dsl.axis} 为积分变量，垂直于 ${dsl.axis} 轴作圆盘或垫圈微元切面，厚度为 d${dsl.axis}。`
  }
  return `以旋转体底面中心为原点、对称轴为 ${dsl.axis ?? 'z'} 轴，利用过轴纵截面将三维切点与距离化归为平面几何。`
}

function defaultPitfalls(dsl: SurfaceDSL): string[] {
  if (dsl.commonPitfalls?.length) return dsl.commonPitfalls
  if (dsl.kind === 'integral_region') {
    return [
      '投影域边界误直接当成三维立体最大轮廓，忽略上下曲面的交线约束。',
      '极坐标变换漏乘雅可比 r，或混淆上曲面与下曲面的高低次序。',
    ]
  }
  if (dsl.kind === 'general_revolution') {
    return [
      '计算圆盘体积时忘记把外半径平方再减去内半径平方。',
      '旋转曲面侧面积误用截面周长直接乘区间长度而忽略弧长因子 √(1+R′²)。',
    ]
  }
  return [
    '斜截或偏心位置截面面积误当成圆面积计算。',
    '求内切球与外接球半径时混淆球心落在对称轴上的位置条件。',
  ]
}

function directiveForTeacherStep(dsl: SurfaceDSL, step: 1 | 2 | 3): { directives: SurfaceGuideDirectives; label: string } {
  const { min, max } = dsl.parameter
  const mid = min + (max - min) * 0.52
  if (dsl.kind === 'integral_region') {
    if (step === 1) return { label: '步骤 01 · 高亮交线与投影', directives: { highlightPart: 'intersection', toggleProjection: true, cameraPreset: 'iso', toggleAxes: false } }
    if (step === 2) return { label: '步骤 02 · 穿线定限演示', directives: { highlightPart: 'none', demoMode: 'ray', setParamValue: mid, toggleProjection: true, cameraPreset: 'front' } }
    return { label: '步骤 03 · 坐标系与积分解算', directives: { highlightPart: 'projection', demoMode: 'slice', setParamValue: min + (max - min) * 0.48, toggleAxes: true, toggleProjection: true, cameraPreset: 'iso' } }
  }
  if (dsl.kind === 'general_revolution') {
    if (step === 1) return { label: '步骤 01 · 高亮生成母线', directives: { highlightPart: 'profile', sectionMode: 'axial', toggleAxes: false, cameraPreset: 'front' } }
    if (step === 2) return { label: '步骤 02 · 圆盘微元切片', directives: { highlightPart: 'none', sectionMode: 'disk', setParamValue: mid, cameraPreset: 'iso' } }
    return { label: '步骤 03 · 坐标系与积分验算', directives: { highlightPart: 'profile', sectionMode: 'disk', toggleAxes: true, cameraPreset: 'iso' } }
  }
  if (step === 1) return { label: '步骤 01 · 轴截面剖析几何要素', directives: { highlightPart: 'axis_section', sectionMode: 'axial', toggleSpheres: true, toggleAxes: false, cameraPreset: 'front' } }
  if (step === 2) return { label: '步骤 02 · 截面随位置 / 倾角演化', directives: { highlightPart: 'none', sectionMode: dsl.shape === 'cone' ? 'tilted' : 'horizontal', tiltDeg: dsl.shape === 'cone' ? 35 : null, setParamValue: mid, cameraPreset: 'iso' } }
  return { label: '步骤 03 · 坐标系与解析度量验算', directives: { highlightPart: dsl.showInscribedSphere ? 'inscribed_sphere' : 'none', sectionMode: 'axial', toggleAxes: true, toggleSpheres: true, cameraPreset: 'iso' } }
}

function initialSurfaceMessages(dsl: SurfaceDSL, savedGuide?: SurfaceHistoryGuide): ChatMessage[] {
  const initial: ChatMessage = {
    id: 0,
    role: 'assistant',
    text: `${dsl.guidance} 你可以直接从下方点选问题，或在底部输入框向 AI 提问并联动三维演示。`,
  }
  if (!savedGuide?.turns.length) return [initial]
  return [
    initial,
    ...savedGuide.turns.map((turn, index): ChatMessage => {
      const id = -index - 1
      if (turn.role === 'user') return { id, role: 'user', text: turn.text }
      return {
        id,
        role: 'assistant',
        text: turn.text,
        directives: turn.directives,
        actionLabel: turn.actionLabel,
        mode: turn.mode,
        model: turn.model,
      }
    }),
  ]
}

function hasSurfaceDirectives(d?: SurfaceGuideDirectives) {
  if (!d) return false
  return d.demoMode !== undefined && d.demoMode !== null
    || d.sectionMode !== undefined && d.sectionMode !== null
    || typeof d.setParamValue === 'number'
    || Array.isArray(d.rayPoint)
    || typeof d.sliceZ === 'number'
    || typeof d.tiltDeg === 'number'
    || (d.highlightPart !== undefined && d.highlightPart !== null)
    || typeof d.toggleAxes === 'boolean'
    || typeof d.toggleProjection === 'boolean'
    || typeof d.toggleSpheres === 'boolean'
    || Boolean(d.cameraPreset)
}

function looksLikeNewProblem(text: string) {
  const s = text.trim()
  if (s.length < 18) return false
  const hasMath = /(?:z=|y=|x=|x\^2|y\^2|r\^2|<=|≤|>=|≥|∬|∭|二重积分|三重积分|旋转|绕[xyz]轴|圆锥|圆柱|圆台|半球|抛物面)/.test(s)
  const hasGoal = /(?:求|计算|围成|证明|公共区域|体积|表面积|侧面积)/.test(s)
  return hasMath && hasGoal
}

export function SurfaceLabPanel({
  mobile, open, onToggle, width, maxWidth, preferredWidth, onWidth,
  mode, teacherStep, onTeacherStep, surfaceId, dsl, param, demoMode, sectionMode,
  showProjection, showSpheres, axes, rayPoint, tiltDeg, highlightPart,
  draft, composerExpanded, onComposerExpanded, editorRevision, focusEditor,
  queuedImport, onConsumeImport, queuedCompile, onConsumeCompile, onQuickImportImage, onQuickNewProblem,
  onDraft, onCompileSuccess, onApplyDirectives, historyId, savedGuide, onSaveGuide,
  revealBounds, onRevealBounds, studentOverlay, onStudentOverlay, libraryMode = false,
}: SurfaceLabPanelProps) {
  const [phase, setPhase] = useState<PendingPhase | null>(null)
  const [compileProgress, setCompileProgress] = useState<{ stage?: CompileStage; detail: string; elapsedSec: number } | null>(null)
  const [preview, setPreview] = useState<ImagePreview | null>(null)
  const [dragging, setDragging] = useState(false)
  const [statementExpanded, setStatementExpanded] = useState(!savedGuide?.turns.length)
  const [input, setInput] = useState('')
  const [stageInput, setStageInput] = useState('')
  const [stageFeedback, setStageFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [demoId, setDemoId] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>(() => initialSurfaceMessages(dsl, savedGuide))
  const [displaySurfaceId, setDisplaySurfaceId] = useState(surfaceId)
  const [displayMode, setDisplayMode] = useState(mode)
  const [scrolled, setScrolled] = useState(false)
  const [health, setHealth] = useState<PublicHealthReply | null>(null)
  const [healthChecked, setHealthChecked] = useState(false)
  const [activeTab, setActiveTab] = useState<'chat' | 'check'>('chat')
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2 | 3>(0)
  const [verifyStatus, setVerifyStatus] = useState<'idle' | 'match' | 'mismatch' | 'invalid'>('idle')

  const pending = useRef<AbortController | null>(null)
  const chatFlight = useRef<AbortController | null>(null)
  const healthFlight = useRef<AbortController | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const previewUrl = useRef('')
  const dragDepth = useRef(0)
  const conversation = useRef<HTMLDivElement>(null)
  const latestRow = useRef<HTMLDivElement>(null)
  const resizeDrag = useRef<{ pointer: number; x: number; width: number } | null>(null)
  const seq = useRef(1)
  const chatToken = useRef(0)

  if (displaySurfaceId !== surfaceId) {
    setDisplaySurfaceId(surfaceId)
    setMessages(initialSurfaceMessages(dsl, savedGuide))
    setInput('')
    setStageInput('')
    setStageFeedback('')
    setBusy(false)
    setDemoId(null)
    setStatementExpanded(!savedGuide?.turns.length)
    setActiveTab('chat')
    setHintLevel(0)
    setVerifyStatus('idle')
  }
  if (displayMode !== mode) {
    setDisplayMode(mode)
    setBusy(false)
    setStageFeedback('')
    setActiveTab('chat')
  }

  useLayoutEffect(() => {
    if (focusEditor && composerExpanded && open) editor.current?.focus({ preventScroll: true })
  }, [focusEditor, composerExpanded, open, editorRevision])

  useLayoutEffect(() => {
    chatFlight.current?.abort()
    chatFlight.current = null
    chatToken.current++
  }, [surfaceId, mode])

  useLayoutEffect(() => () => {
    pending.current?.abort()
    chatFlight.current?.abort()
    healthFlight.current?.abort()
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
  }, [])

  useEffect(() => {
    if (!historyId || busy || mode === 'teacher') return
    onSaveGuide(historyId, {
      turns: messages.slice(1).slice(-24).map(m => {
        if (m.role === 'user') return { role: 'user', text: m.text }
        return {
          role: 'assistant',
          text: m.text,
          ...(m.actionLabel ? { actionLabel: m.actionLabel } : {}),
          ...(m.directives ? { directives: m.directives } : {}),
          ...(m.mode ? { mode: m.mode } : {}),
          ...(m.model ? { model: m.model } : {}),
        }
      }),
    })
  }, [busy, historyId, messages, mode, onSaveGuide])

  const refreshHealth = useCallback(async () => {
    healthFlight.current?.abort()
    const controller = new AbortController(); healthFlight.current = controller
    try { const status = await requestHealth(controller.signal); if (!controller.signal.aborted) setHealth(status) }
    catch { if (!controller.signal.aborted) setHealth(null) }
    finally { if (!controller.signal.aborted) setHealthChecked(true) }
  }, [])

  useEffect(() => {
    const refreshVisible = () => { if (!document.hidden) void refreshHealth() }
    const initial = window.setTimeout(refreshVisible, 0)
    const timer = window.setInterval(refreshVisible, 15_000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      clearTimeout(initial)
      clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
      healthFlight.current?.abort()
    }
  }, [refreshHealth])

  useEffect(() => {
    const log = conversation.current
    const row = latestRow.current
    if (!log || !row) return
    if (!busy && messages.length === 1) { log.scrollTo({ top: 0, behavior: 'instant' }); return }
    const top = log.scrollTop + row.getBoundingClientRect().top - log.getBoundingClientRect().top - 10
    log.scrollTo({ top, behavior: 'smooth' })
  }, [messages, busy, mode, open])

  const clearPreview = useCallback(() => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = ''
    setPreview(null)
  }, [])

  const cancelCompile = useCallback(() => {
    pending.current?.abort()
    pending.current = null
    setPhase(null)
    setCompileProgress(null)
  }, [])

  const compileSurface = useCallback(async (statement: string, notes?: string, existingController?: AbortController, bypassCache = false, autoRouteNotice?: string) => {
    const clean = statement.trim()
    if (!clean) return
    let controller = existingController
    if (!controller) {
      pending.current?.abort()
      controller = new AbortController()
      pending.current = controller
    }
    const startedAt = Date.now()
    setPhase('compiling')
    setCompileProgress({
      detail: autoRouteNotice ? '已自动切换至曲面 / 重积分引擎，正在建模…' : '正在编译空间曲面…',
      elapsedSec: 0,
    })
    const tick = window.setInterval(() => {
      if (controller.signal.aborted) return
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000)
      setCompileProgress(curr => curr ? {
        ...curr,
        elapsedSec,
        detail: !curr.stage && elapsedSec >= 3 ? '正在推导边界与求积…' : curr.detail,
      } : null)
    }, 1000)
    const nextDraft: SurfaceDraft = {
      text: clean,
      ...(notes ? { diagramNotes: notes } : {}),
      ...(autoRouteNotice ? { autoRouteNotice } : {}),
    }
    onDraft(nextDraft)
    try {
      const reply = await requestSurface(clean, controller.signal, notes, {
        ...(bypassCache ? { bypassCache: true } : {}),
        onProgress: event => {
          if (controller.signal.aborted) return
          const elapsedSec = Math.max(0, Math.floor((event.elapsedMs || (Date.now() - startedAt)) / 1000))
          setCompileProgress(curr => ({
            stage: event.stage ?? curr?.stage,
            detail: event.detail ?? curr?.detail ?? '正在编译空间曲面与积分边界…',
            elapsedSec,
          }))
        },
      })
      if (controller.signal.aborted) return
      void refreshHealth()
      if (!reply.ok) {
        onDraft({ ...nextDraft, feedback: { ok: false, text: `${reply.message} 当前画布仍保留已有曲面模型。` } })
        return
      }
      onCompileSuccess(reply.surfaceDsl, clean, notes)
      onComposerExpanded(false)
      onDraft({
        ...nextDraft,
        feedback: { ok: true, text: `${reply.mode === 'live' ? (reply.cached ? 'AI 编译（缓存秒开）' : 'AI 编译') : '本地重构'} · 确定性求积校验通过`, detail: reply.surfaceDsl.title },
      })
    } catch {
      if (!controller.signal.aborted) onDraft({ ...nextDraft, feedback: { ok: false, text: '曲面建模未完成，请补充边界方程或尺寸后重试。当前画布仍保留已有曲面模型。' } })
    } finally {
      window.clearInterval(tick)
      setCompileProgress(null)
      if (pending.current === controller) { pending.current = null; setPhase(null) }
    }
  }, [onCompileSuccess, onComposerExpanded, onDraft, refreshHealth])

  const importFile = useCallback(async (file: File) => {
    clearPreview()
    const isImage = /^image\/(?:png|jpeg|webp)$/.test(file.type) || /\.(?:png|jpe?g|webp)$/i.test(file.name)
    const isText = /\.(?:md|tex|txt)$/i.test(file.name)
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    onComposerExpanded(true)
    setPhase(isImage ? 'extracting' : 'reading')
    try {
      if (isImage) {
        const url = URL.createObjectURL(file)
        previewUrl.current = url
        setPreview({ url, tone: 'pending', message: '正在识别曲面 / 积分题图…' })
        const imageDataUrl = await prepareProblemImage(file, controller.signal)
        controller.signal.throwIfAborted()
        const extracted = await requestProblemExtraction({ imageDataUrl, domain: 'surface' }, controller.signal)
        controller.signal.throwIfAborted()
        void refreshHealth()
        if (!extracted.supported) {
          setPreview({ url, tone: 'failure', message: extracted.message })
          onDraft({ ...draft, feedback: { ok: false, text: extracted.message } })
          return
        }
        const warning = extracted.warnings.join('；')
        setPreview({ url, tone: warning ? 'warning' : 'normal', message: warning || '已识别题干' })
        await compileSurface(extracted.statement, extracted.diagramNotes || undefined, controller)
      } else if (isText) {
        const value = file.size <= 16_003 ? (await file.text()).trim() : ''
        controller.signal.throwIfAborted()
        if (value && value.length <= 4000) onDraft({ text: value })
        else onDraft({ ...draft, feedback: { ok: false, text: '请导入不超过 4000 字的有效题干。' } })
      } else {
        onDraft({ ...draft, feedback: { ok: false, text: '请导入 PNG、JPEG、WebP 图片或 MD、TEX、TXT 文本。' } })
      }
    } catch (error) {
      if (controller.signal.aborted) return
      const msg = error instanceof Error ? error.message : '图片识别暂时不可用，请重试或粘贴题干。'
      if (isImage) setPreview({ url: previewUrl.current, tone: 'failure', message: msg })
      onDraft({ ...draft, feedback: { ok: false, text: msg } })
    } finally {
      if (pending.current === controller) { pending.current = null; setPhase(null) }
    }
  }, [clearPreview, compileSurface, draft, onComposerExpanded, onDraft, refreshHealth])

  const consumeQueuedImport = useEffectEvent((queued: QueuedProblemImage) => {
    void importFile(queued.file)
    onConsumeImport(queued.id)
  })
  useEffect(() => {
    if (!queuedImport) return
    const timer = window.setTimeout(() => consumeQueuedImport(queuedImport), 0)
    return () => window.clearTimeout(timer)
  }, [queuedImport])

  const consumeQueuedCompile = useEffectEvent((queued: { id: number; statement: string; diagramNotes?: string; autoRouteNotice?: string }) => {
    onComposerExpanded(true)
    onDraft({
      text: queued.statement,
      ...(queued.diagramNotes ? { diagramNotes: queued.diagramNotes } : {}),
      ...(queued.autoRouteNotice ? { autoRouteNotice: queued.autoRouteNotice } : {}),
    })
    void compileSurface(queued.statement, queued.diagramNotes, undefined, false, queued.autoRouteNotice)
    onConsumeCompile?.(queued.id)
  })
  useEffect(() => {
    if (!queuedCompile) return
    const timer = window.setTimeout(() => consumeQueuedCompile(queuedCompile), 0)
    return () => window.clearTimeout(timer)
  }, [queuedCompile])

  function handlePaste(event: ClipboardEvent<HTMLElement>) {
    const file = clipboardImage(event.clipboardData)
    if (!file) return
    event.preventDefault()
    void importFile(file)
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    const file = event.dataTransfer.files[0]
    dragDepth.current = 0
    setDragging(false)
    if (!file) return
    event.preventDefault()
    void importFile(file)
  }

  async function requestGuideTurn(questionText: string, intent: 'question' | 'stage' = 'question') {
    const clean = questionText.trim()
    if (!clean || busy) return
    chatFlight.current?.abort()
    const controller = new AbortController()
    chatFlight.current = controller
    const token = ++chatToken.current
    const isStage = intent === 'stage'
    if (isStage) {
      setStageInput('')
      setStageFeedback('正在准备三维控图…')
    } else {
      setActiveTab('chat')
      const userMsg: ChatMessage = { id: ++seq.current, role: 'user', text: clean }
      setMessages(curr => [...curr, userMsg])
      setInput('')
      setStatementExpanded(false)
      onComposerExpanded(false)
    }
    setBusy(true)
    const history = isStage ? [] : messages.slice(-10).map(m => ({ role: m.role, content: m.text.slice(0, 4000) }))
    const req: SurfaceGuideRequest = {
      question: clean, history, surfaceDsl: dsl, param, demoMode, sectionMode, showProjection, showSpheres, axes, mode,
      intent, rayPoint, tiltDeg, highlightPart,
    }
    try {
      const reply = await requestSurfaceGuide(req, controller.signal)
      if (token !== chatToken.current || controller.signal.aborted) return
      if (isStage) {
        if (hasSurfaceDirectives(reply.directives)) onApplyDirectives(reply.directives, reply.actionLabel)
        setStageFeedback(`${reply.mode === 'fallback' ? '本地演示 · ' : ''}${reply.pedagogyReply}`)
      } else {
        const msgId = ++seq.current
        const assistantMsg: ChatMessage = {
          id: msgId, role: 'assistant', text: reply.pedagogyReply, reply, directives: reply.directives,
          actionLabel: reply.actionLabel, mode: reply.mode, model: reply.model,
        }
        setMessages(curr => [...curr, assistantMsg])
        if (hasSurfaceDirectives(reply.directives)) {
          onApplyDirectives(reply.directives, reply.actionLabel)
          setDemoId(msgId)
        }
      }
      void refreshHealth()
    } catch {
      if (isStage && !controller.signal.aborted) setStageFeedback('这次控图未完成，请重试。')
    } finally {
      if (token === chatToken.current) { setBusy(false); chatFlight.current = null }
    }
  }

  function applyTeacherStep(step: 1 | 2 | 3) {
    onTeacherStep(step)
    const { directives, label } = directiveForTeacherStep(dsl, step)
    onApplyDirectives(directives, label)
    setStageFeedback(label)
  }

  function stepPage(dir: number) {
    const next = teacherStep + dir
    if (next === 1 || next === 2 || next === 3) applyTeacherStep(next)
  }

  const turnPage = useEffectEvent(stepPage)

  useEffect(() => {
    if (mode !== 'teacher' || !open) return
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="separator"], [role="dialog"]')) return
      if (event.key === 'ArrowLeft') { event.preventDefault(); turnPage(-1) }
      else if (event.key === 'ArrowRight') { event.preventDefault(); turnPage(1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, open])

  function resetChat() {
    chatFlight.current?.abort()
    chatToken.current++
    setBusy(false)
    setDemoId(null)
    setInput('')
    setActiveTab('chat')
    setHintLevel(0)
    setVerifyStatus('idle')
    setMessages(initialSurfaceMessages(dsl))
  }

  function revealNextHint() {
    if (hintLevel >= 3) return
    const next = (hintLevel + 1) as 1 | 2 | 3
    const titles = dsl.kind === 'integral_region'
      ? ['审题识图', '投影动态', '定限策略'] as const
      : ['审题识图', '截面探究', '思路求解'] as const
    const body = teachingSteps[next - 1] ?? ''
    const strategy = next === 3 ? defaultAxisStrategy(dsl) : ''
    const extras: string[] = []
    if (strategy) extras.push(`- **思路策略**：${strategy}`)
    if (next === 3 && pitfalls.length) extras.push(`- **易错提醒**：${pitfalls[0]}`)
    const text = `**第 ${next} 步（共 3 步）· ${titles[next - 1]}**\n\n${body}${extras.length ? `\n\n${extras.join('\n')}` : ''}`
    const { directives, label } = directiveForTeacherStep(dsl, next)
    const hintId = -next
    setHintLevel(next)
    setMessages(prev => [...prev, { id: hintId, role: 'assistant', text, directives, actionLabel: label, isHintStep: true }])
    onApplyDirectives(directives, label)
    setDemoId(hintId)
  }

  const teacher = mode === 'teacher'
  const lastAssistant = messages.findLast(m => m.role === 'assistant' && Boolean(m.reply))
  const prompts = [...new Set([
    ...(lastAssistant?.role === 'assistant' ? lastAssistant.reply?.followUpPrompts ?? [] : []),
    ...starterQuestions[dsl.kind],
  ])].slice(0, 3)

  const { connected, label: statusLabel, detail: statusDetail } = describeEngineStatus(health, healthChecked)
  const widthLabel = preferredWidth > DIRECTOR_PANEL_DEFAULT ? '还原宽度' : '加宽'
  const showTopArea = (!libraryMode && (composerExpanded || Boolean(draft.autoRouteNotice) || Boolean(draft.feedback))) || (!teacher && statementExpanded)
  const teachingSteps = defaultTeachingSteps(dsl)
  const pitfalls = defaultPitfalls(dsl)
  const isIntegral = dsl.kind === 'integral_region'
  const answerTargets = useMemo(() => extractSurfaceTargets(dsl), [dsl])
  const hasVerifyTab = isIntegral || answerTargets.length > 0
  const effectiveTab = activeTab === 'check' && !hasVerifyTab ? 'chat' : activeTab
  const isVerifyLocked = phase === 'compiling' || phase === 'extracting'
  const isFileDrag = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes('Files')

  function renderStatementCard() {
    return <section className="problem-card surface-statement-compact" aria-label={libraryMode ? '当前母题题干' : '当前曲面题干'}>
      <p><MathProse text={dsl.statement}/></p>
      {dsl.kind === 'integral_region' ? (
        teacher || revealBounds ? (
          <div className="surface-meta-line">
            <MathLabel text={dsl.domainLabel}/><span> · </span><MathLabel text={dsl.zBoundsLabel}/>
          </div>
        ) : (
          <p className="surface-spoiler-hint">参考定限已隐藏（防剧透）· 拖动左下角扫掠或在下方「定限自测」验算</p>
        )
      ) : (
        <div className="surface-meta-line">
          {dsl.kind === 'general_revolution'
            ? <MathLabel text={dsl.profileLabel}/>
            : <MathProse text={`R = ${dsl.baseRadius}，h = ${dsl.shape === 'sphere' ? 2 * dsl.baseRadius : dsl.height}${dsl.shape === 'frustum' ? `，r = ${dsl.topRadius}` : ''}`}/>}
        </div>
      )}
      {dsl.subQuestions?.length ? <div className="subquestion-list" aria-label="小题目标">
        {dsl.subQuestions.map((q, i) => (
          <button key={i} type="button" disabled={busy} title={q} onClick={() => {
            if (teacher) void requestGuideTurn(`演示第(${i + 1})问关键几何关系：${q}`, 'stage')
            else void requestGuideTurn(`请讲解第(${i + 1})问：${q}`)
          }}>
            <MathProse text={`(${i + 1}) ${q}`}/>
          </button>
        ))}
      </div> : null}
    </section>
  }

  if (!open) {
    return <button type="button" className="director-reopen floating-island liquid-glass glass-capsule" data-liquid-glass aria-label="打开曲面辅导面板" onClick={onToggle}>
      <PanelRightOpen size={16}/><span>{teacher ? '展开课堂演示' : 'AI 曲面辅导'}</span>
      <span className={`engine-dot ${connected ? 'connected' : 'offline'}`}/>
    </button>
  }

  return <aside className={`director-panel ${teacher ? 'director-teacher' : 'director-student'} surface-lab-panel floating-island liquid-glass-heavy`} data-liquid-glass="reading" aria-label="AI 曲面与重积分辅导">
    {!mobile && <div className="director-resizer" role="separator" aria-orientation="vertical" aria-label="调整面板宽度" aria-valuemin={DIRECTOR_PANEL_MIN} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0}
      onDoubleClick={() => onWidth(DIRECTOR_PANEL_DEFAULT)}
      onPointerDown={event => {
        resizeDrag.current = { pointer: event.pointerId, x: event.clientX, width }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const drag = resizeDrag.current
        if (!drag || drag.pointer !== event.pointerId) return
        onWidth(drag.width + drag.x - event.clientX)
      }}
      onPointerUp={event => {
        if (resizeDrag.current?.pointer === event.pointerId) resizeDrag.current = null
      }}
      onKeyDown={event => {
        const next = directorWidthForKey(event.key, width, maxWidth)
        if (next === undefined) return
        event.preventDefault(); onWidth(next)
      }}/>}

    <div className="director-header" data-tour-target="panel-header">
      <div className="director-heading">
        <h2>{teacher ? '课堂分步演示' : 'AI 曲面辅导'}</h2>
        <div className="engine-status" title={statusDetail}><i className={`engine-dot ${connected ? 'connected' : ''}`}/><span>{statusLabel}</span></div>
      </div>
      {!teacher && <button type="button" className="icon-button restart-guide" aria-label="重置对话" title="重置对话" onClick={resetChat}><RotateCcw size={14}/></button>}
      {!mobile && <button type="button" className="icon-button director-width-button" aria-label={widthLabel} title={widthLabel} onClick={() => onWidth(preferredWidth > DIRECTOR_PANEL_DEFAULT ? DIRECTOR_PANEL_DEFAULT : DIRECTOR_PANEL_WIDE)}><Scaling size={15}/></button>}
      <button type="button" className="icon-button collapse-button" aria-label="收起曲面辅导面板" title="收起" onClick={onToggle}><PanelRightClose size={16}/></button>
    </div>

    <div className="problem-heading surface-subbar">
      <BookOpen size={13}/><span>{libraryMode ? '当前母题' : draft.feedback?.ok ? '题干已建模' : '当前题干'}</span>
      {!libraryMode && <button type="button" className="statement-toggle" data-tour-target="composer" aria-expanded={composerExpanded} onClick={() => onComposerExpanded(!composerExpanded)}>
        {composerExpanded ? '收起建图' : '新题 / 改题'}<ChevronDown size={13}/>
      </button>}
      {!teacher && <button type="button" className="statement-toggle" aria-expanded={statementExpanded} onClick={() => setStatementExpanded(v => !v)}>
        {statementExpanded ? '收起题干' : '展开题干'}<ChevronDown size={13}/>
      </button>}
    </div>

    {showTopArea && <div className="problem-wrap surface-top-wrap">
      {!libraryMode && draft.autoRouteNotice && (
        <div className="auto-route-banner" role="status">
          <Sparkles size={13}/>
          <span>{draft.autoRouteNotice}</span>
          <button type="button" aria-label="关闭切换提示" onClick={() => onDraft({ ...draft, autoRouteNotice: undefined })}>
            <X size={12}/>
          </button>
        </div>
      )}
      {!libraryMode && composerExpanded && <section
        className={`modeling-panel modeling-expanded surface-composer${dragging ? ' modeling-dragging' : ''}`}
        aria-label="曲面与重积分 AI 建模"
        onDragEnter={e => { if (isFileDrag(e)) { e.preventDefault(); dragDepth.current++; setDragging(true) } }}
        onDragOver={e => { if (isFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
        onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) }}
        onDrop={handleDrop}>
        <div className="modeling-title">
          <span className="surface-composer-title"><FileText size={14}/><span>从题干建立曲面 / 积分</span></span>
          <div className="modeling-title-actions">
            <button type="button" className="clear-problem-button" onClick={() => { cancelCompile(); clearPreview(); onDraft({ text: '' }) }}>清空</button>
            <button type="button" className="import-problem-button" disabled={Boolean(phase)} onClick={() => fileInput.current?.click()}><Camera size={13}/>识图/导入</button>
            {phase === 'compiling' ? (
              <button type="button" className="reconstruct-button stop-compile-button" onClick={cancelCompile}>
                <Square size={10} fill="currentColor"/><span>停止</span>
              </button>
            ) : (
              <button type="button" className="reconstruct-button" disabled={Boolean(phase) || !draft.text.trim()} onClick={() => void compileSurface(draft.text, draft.diagramNotes)}>
                {phase ? <><LoaderCircle size={13} className="compiler-spinner"/><span>识图中…</span></>
                  : <><span>建立 3D 曲面</span><ArrowRight size={13}/></>}
              </button>
            )}
          </div>
          <input ref={fileInput} type="file" accept={importTypes} hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }}/>
        </div>

        {preview && <div className={`problem-image-preview ${preview.tone}`}>
          {preview.url && <img src={preview.url} alt=""/>}
          <span role="status" title={preview.message}>{preview.message}</span>
          <button type="button" aria-label="清除图片" onClick={() => { cancelCompile(); clearPreview(); onDraft({ ...draft, diagramNotes: undefined }) }}><X size={13}/></button>
        </div>}

        <div className="modeling-editor">
          <textarea
            ref={editor}
            placeholder="输入高中圆锥/圆柱/圆台题，或高数重积分/曲线绕轴旋转题…支持拖拽文件或 Ctrl+V 粘贴截图"
            value={draft.text}
            onChange={e => onDraft({ text: e.target.value, diagramNotes: draft.diagramNotes })}
            onPaste={handlePaste}
            maxLength={4000}
          />
        </div>

        {phase === 'compiling' && compileProgress && (
          <CompileThinkingRow
            variant="surface"
            stage={compileProgress.stage}
            elapsedSec={compileProgress.elapsedSec}
            autoRouted={Boolean(draft.autoRouteNotice)}
          />
        )}

      </section>}

      {!libraryMode && draft.feedback && <div className={`modeling-feedback ${draft.feedback.ok ? 'success' : 'failure'}`} role="status">
        {draft.feedback.ok ? <Check size={12}/> : <X size={12}/>}
        <span>{draft.feedback.text}{draft.feedback.detail ? ` · ${draft.feedback.detail}` : ''}</span>
        {draft.feedback.ok && !phase && draft.text.trim() && (
          <button type="button" className="regenerate-button" onClick={() => void compileSurface(draft.text, draft.diagramNotes, undefined, true)}>重新生成</button>
        )}
      </div>}

      {!teacher && statementExpanded && renderStatementCard()}
    </div>}

    {teacher ? <>
      <div className="classroom-deck">
        <div className="classroom-steps" aria-label="课堂演示步骤">
          {([1, 2, 3] as const).map((step, index) => (
            <button type="button" key={step} className="classroom-card" aria-current={teacherStep === step ? 'step' : undefined} aria-label={lessonTitles[index]} onClick={() => applyTeacherStep(step)}>
              <span className="classroom-number">0{step}</span>
              <span className="classroom-card-text">
                <strong>{lessonTitles[index]}</strong>
                <span><MathProse text={teachingSteps[index]}/></span>
              </span>
            </button>
          ))}
        </div>
        <nav className="classroom-pagination" aria-label="课堂步骤翻页">
          <button type="button" disabled={teacherStep === 1} onClick={() => stepPage(-1)}><ArrowLeft size={15}/>上一步</button>
          <button type="button" className="classroom-replay" onClick={() => applyTeacherStep(teacherStep)}><RotateCcw size={13}/>重播本步</button>
          <button type="button" disabled={teacherStep === 3} onClick={() => stepPage(1)}>下一步<ArrowRight size={15}/></button>
        </nav>
        <section className="teacher-scaffold" aria-labelledby="surface-scaffold-title">
          <h3 id="surface-scaffold-title">教学板书支架</h3>
          <div className="teacher-scaffold-content">
            <h4>推荐建系与定限策略</h4>
            <p><MathProse text={defaultAxisStrategy(dsl)}/></p>
            <h4>学生高频易错点</h4>
            <ul>{pitfalls.map(item => <li key={item}><MathProse text={item}/></li>)}</ul>
          </div>
        </section>
        <details className="lesson-details teacher-problem problem-card" key={surfaceId}>
          <summary><BookOpen size={12}/>题干与小题拆解<ChevronDown size={12}/></summary>
          {renderStatementCard()}
        </details>
      </div>
      <div className="director-composer stage-composer">
        <div className="stage-toolbar">
          <h3>一句话 AI 控图</h3>
          <div className="quick-questions" aria-label="课堂快捷指令">
            {stageQuickPrompts[dsl.kind].map(prompt => (
              <button key={prompt} type="button" disabled={busy} onClick={() => void requestGuideTurn(prompt, 'stage')}><MathProse text={prompt}/></button>
            ))}
          </div>
        </div>
        <form className="chat-input-wrap" onSubmit={e => { e.preventDefault(); void requestGuideTurn(stageInput, 'stage') }}>
          <label htmlFor="surface-stage-input" className="sr-only">课堂控图指令</label>
          <input id="surface-stage-input" value={stageInput} onChange={e => setStageInput(e.target.value)} placeholder="输入控图指令，如：高亮交线投影并转到俯视角…" maxLength={1200} autoComplete="off" readOnly={busy} onPaste={handlePaste}/>
          <QuickProblemActions key={`${surfaceId}:${mode}:${open}`} onImportImage={onQuickImportImage} onNewProblem={onQuickNewProblem}/>
          <button type="submit" className="send-button" aria-label="执行控图" disabled={busy || !stageInput.trim()}><ArrowUp size={17}/></button>
        </form>
        <p className="stage-feedback" role="status" title={stageFeedback}><MathProse text={stageFeedback}/></p>
      </div>
    </> : <>
      {hasVerifyTab && (
        <div className="panel-segmented-tabs" role="tablist" aria-label="曲面辅导视图切换">
          <button type="button" role="tab" aria-selected={effectiveTab === 'chat'} className={`panel-seg-tab${effectiveTab === 'chat' ? ' selected' : ''}`} onClick={() => setActiveTab('chat')}>
            <span>AI 辅导</span>
          </button>
          <button type="button" role="tab" aria-selected={effectiveTab === 'check'} className={`panel-seg-tab${effectiveTab === 'check' ? ' selected' : ''}`} onClick={() => setActiveTab('check')}>
            <span>{isIntegral ? '定限自测' : '答案验算'}</span>
            {!isVerifyLocked && verifyStatus !== 'idle' && <span className={`tab-dot ${verifyStatus}`} aria-hidden="true"/>}
          </button>
        </div>
      )}

      <div className="panel-tab-pane" role="tabpanel" hidden={effectiveTab !== 'chat'}>
        <div ref={conversation} className={`conversation${scrolled ? ' has-scrolled' : ''}`} tabIndex={0} aria-label="空间曲面与重积分 AI 对话记录" onScroll={e => setScrolled(e.currentTarget.scrollTop > 4)}>
          {messages.map((message, index) => (
            <div key={message.id} ref={index === messages.length - 1 ? latestRow : undefined} className={message.role === 'user' ? 'user-message-row' : 'assistant-message-row'}>
              {message.role === 'user'
                ? <div className="user-bubble"><MathProse text={message.text}/></div>
                : <div className={`assistant-bubble${message.id === 0 ? ' welcome-guide-card' : ''}${message.isHintStep ? ' hint-step-bubble' : ''}`}>
                    <MathMessage text={message.text}/>
                    {(message.directives || message.mode || message.isHintStep) && <div className="message-actions">
                      {hasSurfaceDirectives(message.directives) && (
                        <button type="button" className={`demonstrate-button ${demoId === message.id ? 'demonstrated' : ''}`} onClick={() => {
                          onApplyDirectives(message.directives!, message.actionLabel)
                          setDemoId(message.id)
                        }}>
                          <Film size={13}/><span><MathProse text={message.actionLabel || '在空间中演示'}/></span>
                        </button>
                      )}
                      {message.isHintStep && <span className="reply-provenance">分步提示</span>}
                      {message.mode === 'fallback' && <span className="reply-provenance">本地推导</span>}
                    </div>}
                  </div>}
            </div>
          ))}
          {busy && <div className="assistant-message-row" ref={latestRow}>
            <div className="thinking-bubble"><span className="thinking-orbit"><i/><i/><i/></span><span>正在推导边界与准备空间演示…</span></div>
          </div>}
        </div>

        <form className="director-composer" onSubmit={e => { e.preventDefault(); void requestGuideTurn(input, 'question') }}>
          {!libraryMode && looksLikeNewProblem(input) && !composerExpanded && <div className="surface-detect-banner" role="status">
            <span>识别到新题干，直接编译成 3D 曲面？</span>
            <button type="button" onClick={() => {
              const stmt = input.trim()
              setInput('')
              onComposerExpanded(true)
              void compileSurface(stmt)
            }}>转为 3D 建模 <ArrowRight size={11}/></button>
          </div>}
          <div className="quick-questions" aria-label="快捷提问">
            {hintLevel < 3 && (
              <button type="button" className="inline-hint-trigger" disabled={busy} onClick={revealNextHint}>
                <Lightbulb size={12}/><span>看第 {hintLevel + 1}/3 步提示</span>
              </button>
            )}
            {prompts.map(q => <button key={q} type="button" disabled={busy} onClick={() => void requestGuideTurn(q, 'question')}><MathProse text={q}/></button>)}
          </div>
          <div className="chat-input-wrap">
            <input
              type="text"
              aria-label="向 AI 提问当前曲面或重积分"
              placeholder="输入问题（或点 + 上传题目 / 粘贴截图）…"
              value={input}
              onChange={e => setInput(e.target.value)}
              onPaste={handlePaste}
              readOnly={busy}
            />
            <QuickProblemActions key={`${surfaceId}:${mode}:${open}`} onImportImage={onQuickImportImage} onNewProblem={onQuickNewProblem}/>
            <button type="submit" className="send-button" disabled={busy || !input.trim()} aria-label="发送提问"><ArrowUp size={15}/></button>
          </div>
        </form>
      </div>

      {hasVerifyTab && (
        <div className="panel-tab-pane" role="tabpanel" hidden={effectiveTab !== 'check'}>
          {isIntegral ? (
            isVerifyLocked ? (
              <div className="panel-tab-scroll">
                <div className="answer-compiling-guard" role="status" aria-live="polite">
                  <div className="answer-compiling-head">
                    <LoaderCircle size={15} className="compiler-spinner" aria-hidden="true"/>
                    <strong>{phase === 'extracting' ? '正在识别新题题干…' : '正在为新题建立曲面 / 积分模型…'}</strong>
                  </div>
                  {draft.text.trim() && <p className="answer-compiling-preview">{draft.text.trim()}</p>}
                  <p>建模与边界校验完成后，将自动更新定限自测并开放提交，避免旧题反馈干扰。</p>
                </div>
              </div>
            ) : (
              <BoundsCheckCard
                key={surfaceId}
                embedded
                dsl={dsl}
                busy={busy}
                studentOverlay={studentOverlay}
                onStudentOverlay={onStudentOverlay}
                onRevealBounds={onRevealBounds}
                onStatusChange={setVerifyStatus}
                onAskAiDiagnosis={prompt => { setActiveTab('chat'); void requestGuideTurn(prompt, 'question') }}
              />
            )
          ) : (
            <AnswerCheckView
              key={`surf-ans:${surfaceId}`}
              targets={answerTargets}
              busy={busy}
              compiling={isVerifyLocked}
              compilingLabel={phase === 'extracting' ? '正在识别新题题干…' : '正在为新题建立曲面 / 积分模型…'}
              compilingPreview={draft.text}
              representativeAssumptions={dsl.symbolicAssumptions?.length ? dsl.symbolicAssumptions.map(a => `${a.symbol}=${a.value}${a.note ? `（${a.note}）` : ''}`) : undefined}
              onStatusChange={setVerifyStatus}
              onAskAiDiagnosis={prompt => { setActiveTab('chat'); void requestGuideTurn(prompt, 'question') }}
            />
          )}
        </div>
      )}
    </>}
  </aside>
}
