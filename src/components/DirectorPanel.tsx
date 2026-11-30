import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, BookOpen, ChevronDown, Film, Lightbulb, PanelRightClose, PanelRightOpen, RotateCcw, Scaling, Sparkles, Square } from 'lucide-react'
import type { ClipboardEvent } from 'react'
import { QuickProblemActions } from './QuickProblemActions'
import { clipboardImage } from '../services/quickProblemImport'
import type { QueuedProblemImage } from '../services/quickProblemImport'
import { MathMessage, MathProse } from './MathMessage'
import { ModelingPanel } from './ModelingPanel'
import type { ModelingDraft, ModelingPendingState, ReconstructProblem } from './ModelingPanel'
import { CompileThinkingRow } from './CompileThinkingRow'
import type { CompileStage } from '../../shared/compileProgress'
import { requestGuide, requestHealth } from '../services/guideApi'
import { createSceneFacts, hasStageAction, record, validatePedagogyJson } from '../../shared/socratic'
import type { FallbackReason, GuideReply, GuideRequest, PedagogyJson, PublicHealthReply } from '../../shared/socratic'
import type { GuideLevel, GuideStep, PresetDefinition, PresetSceneModel } from '../data/presets'
import { buildSceneDSL } from '../engine/sceneDsl'
import { stripSubQuestionMarker } from '../engine/pedagogyPlan'
import type { HistoryGuide } from '../services/problemHistory'
import type { StudentAttempt } from '../engine/studentConstruction'
import type { BehaviorEvent } from '../../shared/socratic'
import { describeEngineStatus } from '../../shared/engineStatus'
import type { TeachingMode } from './ControlIslands'
import { DIRECTOR_PANEL_DEFAULT, DIRECTOR_PANEL_MIN, DIRECTOR_PANEL_WIDE, directorWidthForKey } from './directorLayout'
import { AnswerCheckView } from './AnswerCheckView'
import { NormalCheckCard } from './NormalCheckCard'
import { extractPolyhedronTargets } from '../engine/answerCheck'
import { extractCheckablePlanes } from '../engine/normalCheck'
import type { StudentNormalOverlay } from '../engine/normalCheck'

export interface ConstructionNotice { attempt: StudentAttempt; model: PresetSceneModel; axes: boolean; normals: boolean; session: number }

interface DirectorProps {
  model: PresetSceneModel; axes: boolean; normals: boolean; mode: TeachingMode; level: GuideLevel; preset: PresetDefinition; session: number; modeling: boolean
  queuedImport: QueuedProblemImage | null; onConsumeImport: (id: number) => void; focusEditor: boolean
  onQuickImportImage: (file: File) => void; onQuickNewProblem: () => void
  draft: ModelingDraft; editorRevision: number; onDraft: (draft: ModelingDraft) => void
  mobile: boolean; open: boolean; onToggle: () => void; onDemonstrate: (step: GuideStep) => void; onAiDemonstrate: (reply: PedagogyJson, stage?: boolean) => boolean
  width: number; maxWidth: number; preferredWidth: number; onWidth: (width: number) => void; directiveId: number
  onReconstruct: ReconstructProblem; constructionEvent: ConstructionNotice | null
  subQuestionViews?: { activeIndex: number; cache: ReadonlyMap<number, unknown> }
  compilingSubQuestion?: number; subQuestionProgress?: { stage?: CompileStage; elapsedSec: number } | null; subQuestionError?: { index: number; message: string }
  onSelectSubQuestion: (index: number) => void; onRebuildSubQuestion: (index: number) => Promise<boolean>; onCancelSubQuestionRebuild?: () => void
  historyId?: string; savedGuide?: HistoryGuide; onSaveGuide: (id: string, guide: HistoryGuide) => void
  studentNormal: StudentNormalOverlay | null; onStudentNormal: (overlay: StudentNormalOverlay | null) => void
  onEnableAxes: () => void; onHighlightTargetPlane: (planeId: 'plane1' | 'plane2' | 'section') => void
  onSwitchToSurface?: (statement: string, diagramNotes?: string, autoRouteNotice?: string) => void
}
type Message = { id: number; role: 'user'; text: string } | { id: number; role: 'assistant'; text: string; level: GuideLevel; step?: GuideStep; reply?: GuideReply; stale?: boolean; replayValue?: number; isHintStep?: boolean }
const lessonTitles = ['审题识图', '辅助构造', '建系求解']
const stagePrompts = ['高亮目标面', '开坐标系与法向量']
const fallbackDetails: Record<FallbackReason, string> = {
  'missing-key': 'AI 接口未配置', 'invalid-config': 'AI 接口配置无效', 'upstream-unavailable': 'AI 暂时无法连接',
  'upstream-error': 'AI 服务暂时无法完成回复', timeout: 'AI 响应超时', 'invalid-model-response': 'AI 回复未通过校验',
  'backend-unavailable': '后端暂时无法连接', 'scene-changed': '场景已变化',
}
const starterPrompts = {
  section: ['怎样确定截面？', '临界位置怎么找？', '如何验证截面形状？'],
  folding: ['怎样找二面角的角臂？', '翻折后哪些长度不变？', '如何用坐标验算？'],
  sphere: ['球心在哪里？', '怎样构造外接球？', '如何验证球半径？'],
  custom_polyhedron: ['本问从哪里入手？', '怎样作辅助线？', '如何用坐标验算？'],
}
function initialMessages(preset: PresetDefinition, model: PresetSceneModel, savedGuide?: HistoryGuide): Message[] {
  const initial: Message = { id: 0, role: 'assistant', level: 1, step: preset.steps[0], text: `${preset.subtitle} 可以从下方选一个问题，也可以直接告诉我你做到哪一步了。` }
  const dsl = model.sceneDsl
  if (!savedGuide?.turns.length || !dsl) return [initial]
  return [initial, ...savedGuide.turns.map((turn, index): Message => {
    const id = -index - 1
    if (turn.role === 'user') return { ...turn, id }
    const { reply: storedReply, ...message } = turn
    try {
      const stored = record(storedReply)
      if (stored.mode !== 'live' && stored.mode !== 'fallback') return { ...message, id }
      const snapshot = buildSceneDSL(dsl, turn.replayValue)
      const reply = validatePedagogyJson({ ...stored, pedagogyReply: turn.text }, {
        question: '恢复历史导播', history: [], intent: 'question',
        sceneState: createSceneFacts(snapshot, false, turn.level),
      })
      return { ...message, id, reply: {
        ...reply, mode: stored.mode, model: typeof stored.model === 'string' ? stored.model : '',
        requestId: typeof stored.requestId === 'string' ? stored.requestId : '',
        reason: typeof stored.reason === 'string' && Object.hasOwn(fallbackDetails, stored.reason) ? stored.reason as FallbackReason : undefined,
        auditRecorded: stored.auditRecorded === false ? false : undefined,
      } }
    } catch {
      return { ...message, id }
    }
  })]
}

export function DirectorPanel({ model, axes, normals, mode, level, preset, session, modeling, draft, editorRevision, queuedImport, onConsumeImport, focusEditor, onQuickImportImage, onQuickNewProblem, onDraft, mobile, open, onToggle, onDemonstrate, onAiDemonstrate, width, maxWidth, preferredWidth, onWidth, directiveId, onReconstruct, constructionEvent, subQuestionViews, compilingSubQuestion, subQuestionProgress, subQuestionError, onSelectSubQuestion, onRebuildSubQuestion, onCancelSubQuestionRebuild, historyId, savedGuide, onSaveGuide, studentNormal, onStudentNormal, onEnableAxes, onHighlightTargetPlane, onSwitchToSurface }: DirectorProps) {
  const [input, setInput] = useState(''), [scrolled, setScrolled] = useState(false)
  const [stageInput, setStageInput] = useState(''), [stageFeedback, setStageFeedback] = useState('')
  const [messages, setMessages] = useState<Message[]>(() => initialMessages(preset, model, savedGuide))
  const [busy, setBusy] = useState(false), [health, setHealth] = useState<PublicHealthReply | null>(null)
  const [healthChecked, setHealthChecked] = useState(false)
  const [demoId, setDemoId] = useState<number | null>(null), [statementExpanded, setStatementExpanded] = useState(!savedGuide?.turns.length)
  const [displaySession, setDisplaySession] = useState(session), [displayMode, setDisplayMode] = useState(mode)
  const [focus, setFocus] = useState(subQuestionViews?.activeIndex)
  const [activeTab, setActiveTab] = useState<'chat' | 'check'>('chat')
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2 | 3>(0)
  const [verifyStatus, setVerifyStatus] = useState<'idle' | 'match' | 'mismatch' | 'invalid'>('idle')
  const [modelingPending, setModelingPending] = useState<ModelingPendingState | null>(null)
  const handleModelingPending = useCallback((next: ModelingPendingState | null) => {
    setModelingPending(next)
  }, [])
  const sequence = useRef(2), conversation = useRef<HTMLDivElement>(null), problemWrap = useRef<HTMLDivElement>(null)
  const resizeDrag = useRef<{ pointer: number; x: number; width: number } | null>(null)
  const latestRow = useRef<HTMLDivElement>(null)
  const reopenButton = useRef<HTMLButtonElement>(null), collapseButton = useRef<HTMLButtonElement>(null)
  const moveFocus = useRef(false)
  function togglePanel() {
    moveFocus.current = true
    onToggle()
  }
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    const target = open ? collapseButton : reopenButton
    target.current?.focus({ preventScroll: true })
  }, [open])
  const inflight = useRef<AbortController | null>(null), healthFlight = useRef<AbortController | null>(null), serial = useRef(0)
  const latest = useRef({ model, axes, normals, level, mode, session, directiveId, onAiDemonstrate })
  useLayoutEffect(() => { latest.current = { model, axes, normals, level, mode, session, directiveId, onAiDemonstrate } }, [model, axes, normals, level, mode, session, directiveId, onAiDemonstrate])
  const abortGuide = useCallback(() => {
    inflight.current?.abort(); inflight.current = null; serial.current++
  }, [])
  useLayoutEffect(() => abortGuide, [session, mode, abortGuide])
  useLayoutEffect(() => {
    if (open) problemWrap.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [draft.expanded, editorRevision, open, session])
  if (displaySession !== session) {
    setDisplaySession(session); setMessages(initialMessages(preset, model, savedGuide)); setBusy(false); setDemoId(null); setInput(''); setStageInput(''); setStageFeedback(''); setFocus(subQuestionViews?.activeIndex); setStatementExpanded(Boolean(subQuestionViews) || (!savedGuide?.turns.length && (!modeling || !draft.feedback?.ok))); setActiveTab('chat'); setHintLevel(0); setVerifyStatus('idle'); setModelingPending(null)
  }
  if (displayMode !== mode) {
    setDisplayMode(mode); setBusy(false); setStageFeedback(''); setActiveTab('chat')
  }
  useEffect(() => {
    if (!historyId || busy || mode === 'teacher') return
    onSaveGuide(historyId, {
      level,
      turns: messages.slice(1).slice(-24).map(message => {
        const { id: _id, ...turn } = message
        if (turn.role === 'user') return turn
        const { reply, step: _step, replayValue = 0, ...assistant } = turn
        if (!reply) return { ...assistant, replayValue }
        const { pedagogyReply: _text, ...metadata } = reply
        return { ...assistant, replayValue, reply: metadata }
      }),
    })
  }, [busy, historyId, level, messages, mode, onSaveGuide])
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
    return () => { clearTimeout(initial); clearInterval(timer); window.removeEventListener('focus', refreshVisible); document.removeEventListener('visibilitychange', refreshVisible); healthFlight.current?.abort() }
  }, [refreshHealth])
  useEffect(() => {
    const log = conversation.current
    const row = latestRow.current
    if (!log || !row) return
    if (!busy && messages.length === 1) {
      log.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    const inset = parseFloat(getComputedStyle(log).scrollPaddingTop)
    const top = log.scrollTop + row.getBoundingClientRect().top - log.getBoundingClientRect().top - inset
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    log.scrollTo({ top, behavior: reducedMotion ? 'instant' : 'smooth' })
  }, [messages, busy, mode, open])

  function replay(message: Extract<Message, { role: 'assistant' }>) {
    if (busy) return
    if (message.reply && !onAiDemonstrate(message.reply)) return
    else if (message.step) onDemonstrate(message.step)
    setDemoId(message.id)
  }
  async function request(text: string, intent: GuideRequest['intent'] = 'question', observed?: ConstructionNotice, subQuestionIndex = focus) {
    const clean = text.trim(); if (!clean) return
    const stage = intent === 'stage'
    if (observed && observed.session !== latest.current.session) return
    if (inflight.current) {
      if (intent !== 'construction') return
      abortGuide()
      if (mode === 'teacher') setStageFeedback('')
    }
    const controller = new AbortController(); inflight.current = controller
    const token = ++serial.current, snapshot = observed ? { ...latest.current, model: observed.model, axes: observed.axes, normals: observed.normals, session: observed.session } : latest.current
    const behaviorEvent: BehaviorEvent | undefined = observed ? { type: 'aux-line-attempt', from: observed.attempt.from, to: observed.attempt.to, result: observed.attempt.result } : undefined
    const requestData: GuideRequest = {
      question: clean, intent, sceneState: createSceneFacts(snapshot.model, snapshot.axes, snapshot.level, snapshot.normals),
      history: stage ? [] : messages.slice(-12).map(message => ({ role: message.role, content: message.text.slice(0, 4000) })),
      ...(behaviorEvent ? { behaviorEvent } : {}),
      ...(!stage && subQuestionIndex !== undefined ? { subQuestionIndex } : {}),
    }
    if (stage) {
      setStageInput('')
      setStageFeedback('正在准备课堂控图…')
    } else if (!observed) {
      setActiveTab('chat')
      const id = sequence.current++
      setMessages(current => [...current, { id, role: 'user', text: clean }]); setInput('')
      setStatementExpanded(false)
      if (modeling && draft.expanded) onDraft({ ...draft, expanded: false })
    } else {
      setActiveTab('chat')
    }
    setBusy(true)
    try {
      const reply = await requestGuide(requestData, controller.signal)
      if (token !== serial.current || controller.signal.aborted) return
      const current = latest.current
      if (current.session !== snapshot.session || current.model.presetId !== snapshot.model.presetId) return
      const stale = current.model.value !== snapshot.model.value || current.axes !== snapshot.axes || current.normals !== snapshot.normals || current.level !== snapshot.level || current.mode !== snapshot.mode || current.directiveId !== snapshot.directiveId
      if (stage) {
        const applied = !stale && (!hasStageAction(reply.directives) || current.onAiDemonstrate(reply, true))
        setStageFeedback(applied ? `${reply.mode === 'fallback' ? '本地演示 · ' : ''}${reply.pedagogyReply}` : '画面已有变化，请按当前画面重新发送指令。')
      } else {
        const id = sequence.current++
        setMessages(items => [...items, { id, role: 'assistant', level: reply.scaffoldLevel, text: reply.pedagogyReply, reply, stale, replayValue: snapshot.model.value }])
        if (!stale && current.mode === 'student' && current.onAiDemonstrate(reply)) setDemoId(id)
      }
      void refreshHealth()
    } catch {
      if (stage && !controller.signal.aborted) setStageFeedback('这次控图未完成，请重试。')
    }
    finally { if (token === serial.current) { setBusy(false); inflight.current = null } }
  }
  const guideConstruction = useEffectEvent((event: ConstructionNotice) => {
    const a = event.attempt
    void request(`学生尝试连接点 ${a.from} 和点 ${a.to}，引擎判定它们未共同位于同一表面或当前截面内。请针对这次构造启发纠偏。`, 'construction', event)
  })
  useEffect(() => {
    if (!constructionEvent) return
    const timer = window.setTimeout(() => guideConstruction(constructionEvent), 0)
    return () => window.clearTimeout(timer)
  }, [constructionEvent])
  function restart() {
    abortGuide()
    setBusy(false); setMessages(initialMessages(preset, model)); setDemoId(null); setInput(''); setFocus(undefined); setActiveTab('chat'); setHintLevel(0); setVerifyStatus('idle'); onDemonstrate(preset.steps[0])
  }

  function revealNextHint() {
    if (hintLevel >= 3) return
    const next = (hintLevel + 1) as 1 | 2 | 3
    const idx = next - 1
    const titles = ['审题识图', '辅助构造', '思路求解'] as const
    const plan = model.pedagogyPlan
    const step = preset.steps[idx] ?? preset.steps[0]
    const body = plan?.teachingPoints?.[idx] ?? step?.explanation ?? ''
    const extras: string[] = []
    if (next === 3 && plan?.axisStrategy) extras.push(`- **思路策略**：${plan.axisStrategy}`)
    if (next === 3 && plan?.commonPitfalls?.length) extras.push(`- **易错提醒**：${plan.commonPitfalls[0]}`)
    const text = `**第 ${next} 步（共 3 步）· ${titles[idx]}**\n\n${body}${extras.length ? `\n\n${extras.join('\n')}` : ''}`
    const hintId = -next
    setHintLevel(next)
    setMessages(prev => [...prev, { id: hintId, role: 'assistant', text, level: next, step, isHintStep: true }])
    if (step) {
      onDemonstrate(step)
      setDemoId(hintId)
    }
  }
  function teachStep(step: GuideStep) {
    abortGuide(); setBusy(false); setStageFeedback(''); onDemonstrate(step)
  }
  function turnPage(direction: number) {
    const step = preset.steps[level - 1 + direction]
    if (step) teachStep(step)
  }
  const turnPageFromKeyboard = useEffectEvent(turnPage)
  useEffect(() => {
    if (mode !== 'teacher' || !open) return
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="separator"], [role="dialog"]')) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      turnPageFromKeyboard(event.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [mode, open])
  function pasteProblemImage(event: ClipboardEvent<HTMLInputElement>) {
    const image = clipboardImage(event.clipboardData)
    if (!image) return
    event.preventDefault()
    onQuickImportImage(image)
  }
  function ask(text: string) {
    return request(text, /下一步|继续探究/.test(text) ? 'next' : /向量|建系|坐标|法向/.test(text) ? 'vector' : 'question')
  }
  const plan = model.pedagogyPlan
  const subQuestions = plan?.subQuestions ?? []
  const structured = subQuestions.length >= 2 && Boolean(plan?.sharedStem)
  const selectedScope = plan?.subQuestionScopes?.find(scope => scope.index === focus)
  const teacher = mode === 'teacher'
  const title = teacher ? '课堂分步演示' : 'AI 解题辅导'
  const showProblem = statementExpanded || (modeling && draft.expanded)
  const lastReply = messages.findLast(message => message.role === 'assistant' && Boolean(message.reply) && !message.stale)
  const prompts = [...new Set([...(lastReply?.role === 'assistant' ? lastReply.reply?.followUpPrompts ?? [] : []), ...starterPrompts[model.kind]])].slice(0, 3)
  const { connected, label: statusLabel, detail: statusDetail } = describeEngineStatus(health, healthChecked)
  const widthLabel = preferredWidth > DIRECTOR_PANEL_DEFAULT ? '还原宽度' : '加宽'
  const answerTargets = useMemo(() => {
    const activeSubQuestion = focus !== undefined ? model.pedagogyPlan?.subQuestions?.[focus] : undefined
    return extractPolyhedronTargets(model, activeSubQuestion)
  }, [model, focus])
  const isVerifyLocked = Boolean(modelingPending && modelingPending.phase !== 'reading') || compilingSubQuestion !== undefined
  const verifyCompilingLabel = compilingSubQuestion !== undefined
    ? `正在按第(${compilingSubQuestion + 1})问重构 3D 模型…`
    : modelingPending?.phase === 'extracting'
      ? '正在识别新题题干…'
      : '正在为新题建立 3D 模型…'
  const verifyCompilingPreview = compilingSubQuestion !== undefined
    ? subQuestions[compilingSubQuestion]
    : (modelingPending?.statement || draft.text)
  const hasNormalTool = useMemo(() => model.kind === 'custom_polyhedron' && extractCheckablePlanes(model).length > 0, [model])
  const hasVerifyTab = answerTargets.length > 0 || hasNormalTool
  const effectiveTab = activeTab === 'check' && !hasVerifyTab ? 'chat' : activeTab

  function problemStatement() {
    return structured && plan?.sharedStem ? <>
      <p><MathProse text={plan.sharedStem}/></p>
      <ul className="problem-subquestions">{subQuestions.map((question, index) => <li key={index}><MathProse text={question}/></li>)}</ul>
    </> : <p><MathProse text={preset.statement}/></p>
  }

  function breakdown() {
    if (!subQuestions.length && !plan?.givenFacts?.length) return null
    const rebuildIndex = subQuestionViews && selectedScope?.independentGeometry && !subQuestionViews.cache.has(selectedScope.index) ? selectedScope.index : undefined
    return <section className="lesson-breakdown" aria-label="本题拆解">
      <details className="lesson-details" key={session}>
        <summary><BookOpen size={12}/>本题拆解<ChevronDown size={12}/></summary>
        {plan?.givenFacts?.length ? <ul className="given-facts">{plan.givenFacts.map(fact => <li key={fact}><MathProse text={fact}/></li>)}</ul> : null}
      </details>
      <div className="subquestion-list" data-structured={structured || undefined} aria-label="小题目标">
        {subQuestions.map((question, index) => {
          const label = `(${index + 1}) ${stripSubQuestionMarker(question)}`
          const independent = subQuestionViews && plan?.subQuestionScopes?.some(scope => scope.index === index && scope.independentGeometry)
          const active = subQuestionViews?.activeIndex === index
          const cached = subQuestionViews?.cache.has(index)
          if (teacher && !subQuestionViews) return <span className="lesson-question" key={index} title={question}><MathProse text={label}/></span>
          return <button type="button" key={index} disabled={(busy && !subQuestionViews) || compilingSubQuestion !== undefined} aria-pressed={focus === index} title={question} onClick={() => {
            setFocus(index)
            if (subQuestionViews) { abortGuide(); setBusy(false); setStageFeedback('') }
            if (subQuestionViews && cached) {
              onSelectSubQuestion(index)
            } else if (subQuestionViews && independent) {
              void onRebuildSubQuestion(index).then(settled => { if (settled) void refreshHealth() })
            } else if (!teacher) {
              void request(`请讲讲第(${index + 1})问：${question.slice(0, 1900)}`, 'question', undefined, index)
            }
          }}><MathProse text={label}/>{independent && <span className="subquestion-badge" data-active={active}>{active ? '当前构型' : cached ? '已建模' : '独立条件'}</span>}</button>
        })}
      </div>
      {subQuestionViews && (compilingSubQuestion !== undefined || rebuildIndex !== undefined) && <div className="subquestion-rebuild">
        {compilingSubQuestion !== undefined ? (
          <div className="subquestion-rebuild-live">
            <CompileThinkingRow variant="polyhedron" stage={subQuestionProgress?.stage} elapsedSec={subQuestionProgress?.elapsedSec ?? 0} />
            {onCancelSubQuestionRebuild && (
              <button type="button" className="stop-compile-button subquestion-stop-btn" onClick={onCancelSubQuestionRebuild}>
                <Square size={9} fill="currentColor"/><span>停止</span>
              </button>
            )}
          </div>
        ) : rebuildIndex !== undefined ? (
          <>
            <p>当前三维模型按第({subQuestionViews.activeIndex + 1})问条件构建</p>
            <button type="button" onClick={() => {
              void onRebuildSubQuestion(rebuildIndex).then(settled => { if (settled) void refreshHealth() })
            }}>{subQuestionError?.index === rebuildIndex ? `重试第(${rebuildIndex + 1})问重构` : `按第(${rebuildIndex + 1})问条件重构 3D 视图`}</button>
            {subQuestionError && subQuestionError.index === rebuildIndex && <p className="subquestion-rebuild-error" role="status">{subQuestionError.message}</p>}
          </>
        ) : null}
      </div>}
    </section>
  }

  const reopen = !open && <button ref={reopenButton} type="button" className="director-reopen floating-island liquid-glass glass-capsule" data-liquid-glass onClick={togglePanel} aria-label={`展开${title}`} aria-expanded={false} aria-controls={mobile ? 'director-panel' : undefined}>
    {mobile && teacher ? <Film size={17}/> : <Sparkles size={17}/>}
    <span>{mobile ? (teacher ? `展开${title}` : `展开 ${title}`) : title}</span>
    {mobile ? <ChevronDown className="director-reopen-chevron" size={17}/> : <PanelRightOpen size={16}/>}
    <span className={`engine-dot ${connected ? 'connected' : 'offline'}`}/>
  </button>

  if (!mobile && !open) return reopen
  return <>{reopen}<aside id="director-panel" className={`director-panel ${teacher ? 'director-teacher' : 'director-student'} floating-island liquid-glass-heavy`} data-liquid-glass="reading" aria-label={title} inert={!open}>
    <div className="director-resizer" role="separator" tabIndex={0} aria-label="调整面板宽度" aria-orientation="vertical" aria-valuemin={DIRECTOR_PANEL_MIN} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={`${width} 像素`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        resizeDrag.current = { pointer: event.pointerId, x: event.clientX, width: event.currentTarget.parentElement?.getBoundingClientRect().width ?? width }
      }}
      onPointerMove={event => {
        const drag = resizeDrag.current
        if (drag?.pointer === event.pointerId) onWidth(drag.width + drag.x - event.clientX)
      }}
      onPointerUp={event => {
        const drag = resizeDrag.current
        if (drag?.pointer !== event.pointerId) return
        onWidth(drag.width + drag.x - event.clientX)
        resizeDrag.current = null
      }}
      onLostPointerCapture={() => { resizeDrag.current = null }}
      onDragStart={event => event.preventDefault()}
      onDoubleClick={() => onWidth(DIRECTOR_PANEL_DEFAULT)}
      onKeyDown={event => {
        const next = directorWidthForKey(event.key, width, maxWidth)
        if (next === undefined) return
        event.preventDefault()
        event.stopPropagation()
        onWidth(next)
      }}/>
    <header className="director-header" data-tour-target="panel-header">
      <div className="director-heading"><h2>{title}</h2><p className="engine-status" role="status" title={statusDetail}><span className={`engine-dot ${connected ? 'connected' : 'offline'}`}/>{statusLabel}</p></div>
      {!teacher && <button type="button" className="icon-button restart-guide" aria-label="重新开始辅导" title="重新开始辅导" onClick={restart}><RotateCcw size={14}/></button>}
      <button type="button" className="icon-button director-width-button" aria-label={widthLabel} title={widthLabel} disabled={maxWidth <= DIRECTOR_PANEL_DEFAULT} onClick={() => onWidth(preferredWidth > DIRECTOR_PANEL_DEFAULT ? DIRECTOR_PANEL_DEFAULT : DIRECTOR_PANEL_WIDE)}><Scaling size={15}/></button>
      <button ref={collapseButton} type="button" className="icon-button collapse-button" aria-label={`收起${title}`} aria-expanded={open} onClick={togglePanel}>{mobile ? <ChevronDown size={21}/> : <PanelRightClose size={18}/>}</button>
    </header>
    {!teacher && <div className="problem-heading">
      <BookOpen size={13}/>
      <span><MathProse text={modeling ? (draft.feedback?.ok ? '题干已建模' : '当前题干') : preset.title}/></span>
      {modeling && <button type="button" className="statement-toggle" data-tour-target="composer" aria-expanded={draft.expanded} onClick={() => {
        const next = !draft.expanded
        onDraft({ ...draft, expanded: next })
        if (next) setStatementExpanded(true)
      }}>{draft.expanded ? '收起改题' : '新题 / 改题'}</button>}
      <button type="button" className="statement-toggle" aria-expanded={showProblem} aria-controls="director-problem"
        onClick={() => {
          const next = !showProblem
          setStatementExpanded(next)
          if (!next && modeling && draft.expanded) onDraft({ ...draft, expanded: false })
        }}>{showProblem ? '收起' : '展开'}<ChevronDown size={12}/></button>
    </div>}
    <div id="director-problem" ref={problemWrap} className="problem-wrap" hidden={teacher ? !modeling : !showProblem} role="region" aria-label={modeling ? '建模与题目资料' : '题目资料'}>
      {modeling && open && <ModelingPanel key={editorRevision} externalToggle={!teacher} queuedImport={queuedImport} onConsumeImport={onConsumeImport} focusEditor={focusEditor} draft={draft} onDraft={onDraft} onReconstruct={onReconstruct} onSettled={() => { void refreshHealth() }} onPendingChange={handleModelingPending} onSwitchToSurface={onSwitchToSurface}/>}
      {!teacher && <>
        {(!modeling || !draft.expanded || structured) && <section className="problem-card">{problemStatement()}</section>}
        {breakdown()}
      </>}
    </div>
    {teacher ? <>
      <div className="classroom-deck">
        <div className="classroom-steps" aria-label="课堂演示步骤">
          {preset.steps.map((step, index) => <button type="button" key={step.level} className="classroom-card" aria-current={level === step.level ? 'step' : undefined} aria-label={lessonTitles[index]} onClick={() => teachStep(step)}>
            <span className="classroom-number">0{step.level}</span>
            <span className="classroom-card-text"><strong>{lessonTitles[index]}</strong><span><MathProse text={plan?.teachingPoints?.[index] ?? step.explanation}/></span></span>
          </button>)}
        </div>
        <nav className="classroom-pagination" aria-label="课堂步骤翻页">
          <button type="button" disabled={level === 1} onClick={() => turnPage(-1)}><ArrowLeft size={15}/>上一步</button>
          <button type="button" className="classroom-replay" onClick={() => teachStep(preset.steps[level - 1])}><RotateCcw size={13}/>重播本步</button>
          <button type="button" disabled={level === 3} onClick={() => turnPage(1)}>下一步<ArrowRight size={15}/></button>
        </nav>
        <section className="teacher-scaffold" aria-labelledby="teacher-scaffold-title">
          <h3 id="teacher-scaffold-title">教学板书支架</h3>
          <div className="teacher-scaffold-content">
            <h4>推荐建系策略</h4><p><MathProse text={plan?.axisStrategy ?? `以 ${model.originName} 为原点，沿题设垂直方向选取坐标轴，核对目标点或目标面所在的位置。`}/></p>
            <h4>学生高频易错点</h4><ul>{(plan?.commonPitfalls?.length ? plan.commonPitfalls : ['辨清题设给定的点线面与后作的辅助构造，再核对向量方向。']).map(pitfall => <li key={pitfall}><MathProse text={pitfall}/></li>)}</ul>
          </div>
        </section>
        <details className="lesson-details teacher-problem problem-card" key={session} open={structured || undefined}>
          <summary><BookOpen size={12}/>题干<ChevronDown size={12}/></summary>
          {problemStatement()}
        </details>
        {breakdown()}
      </div>
      <div className="director-composer stage-composer" data-tour-target="composer">
        <div className="stage-toolbar">
          <h3>一句话 AI 控图</h3>
          <div className="quick-questions" aria-label="课堂快捷指令">
            {(model.customTargets?.plane1 || model.customTargets?.plane2 ? stagePrompts : ['高亮底面', '打开坐标系']).map(prompt => <button type="button" key={prompt} disabled={busy} onClick={() => void request(prompt, 'stage')}><MathProse text={prompt}/></button>)}
          </div>
        </div>
        <form className="chat-input-wrap" onSubmit={event => { event.preventDefault(); void request(stageInput, 'stage') }}><label htmlFor="stage-input" className="sr-only">课堂控图指令</label><input id="stage-input" value={stageInput} onChange={event => setStageInput(event.target.value)} placeholder="输入课堂控图指令，如：转到俯视角高亮底面…" maxLength={2000} autoComplete="off" readOnly={busy} onPaste={pasteProblemImage}/><QuickProblemActions key={`${session}:${mode}:${modeling}:${open}`} onImportImage={onQuickImportImage} onNewProblem={onQuickNewProblem}/><button type="submit" className="send-button" aria-label="执行控图" disabled={busy || !stageInput.trim()}><ArrowUp size={17}/></button></form>
        <p className="stage-feedback" role="status" title={stageFeedback.replace(/\$/g, '')}><MathProse text={stageFeedback}/></p>
      </div>
    </> : <>
      {hasVerifyTab && (
        <div className="panel-segmented-tabs" role="tablist" aria-label="学生工具视图切换">
          <button type="button" role="tab" aria-selected={effectiveTab === 'chat'} className={`panel-seg-tab${effectiveTab === 'chat' ? ' selected' : ''}`} onClick={() => setActiveTab('chat')}>
            <span>AI 辅导</span>
          </button>
          <button type="button" role="tab" aria-selected={effectiveTab === 'check'} className={`panel-seg-tab${effectiveTab === 'check' ? ' selected' : ''}`} onClick={() => setActiveTab('check')}>
            <span>答案验算</span>
            {!isVerifyLocked && verifyStatus !== 'idle' && <span className={`tab-dot ${verifyStatus}`} aria-hidden="true"/>}
          </button>
        </div>
      )}

      <div className="panel-tab-pane" role="tabpanel" hidden={effectiveTab !== 'chat'}>
        <div ref={conversation} className={`conversation ${scrolled ? 'has-scrolled' : ''}`} role="log" aria-label="解题辅导对话" aria-live="polite" aria-busy={busy} tabIndex={0} onScroll={event => setScrolled(event.currentTarget.scrollTop > 4)}>
          {messages.map((message, index) => message.role === 'user' ? <div key={message.id} className="user-message-row"><div className="user-bubble"><span className="sr-only">学生 </span><MathProse text={message.text}/></div></div> : <div key={message.id} ref={!busy && index === messages.length - 1 ? latestRow : undefined} className="assistant-message-row"><div className={`assistant-bubble${message.id === 0 ? ' welcome-guide-card' : ''}${message.isHintStep ? ' hint-step-bubble' : ''}`}>
            <MathMessage text={message.text}/>
            <div className="message-actions">
              {(message.step || message.reply) && <button type="button" disabled={busy} className={`demonstrate-button ${demoId === message.id ? 'demonstrated' : ''}`} onClick={() => replay(message)}><Film size={15}/><span><MathProse text={message.reply?.actionLabel ?? '在空间中演示'}/></span></button>}
              {message.isHintStep && <span className="reply-provenance">分步提示</span>}
              {message.reply?.mode === 'fallback' && <span className="reply-provenance" title={message.reply.reason ? fallbackDetails[message.reply.reason] : undefined}>本地演示</span>}
              {message.stale && <span className="reply-provenance">基于提问时的画面</span>}
            </div>
          </div></div>)}
          {busy && <div ref={latestRow} className="assistant-message-row" role="status"><div className="assistant-bubble thinking-bubble"><span className="thinking-orbit" aria-hidden="true"><i/><i/><i/></span><span>正在推敲几何关系…</span></div></div>}
        </div>
        <div className="director-composer">
          <div className="quick-questions" aria-label="快捷提问">
            {hintLevel < 3 && (
              <button type="button" className="inline-hint-trigger" disabled={busy} onClick={revealNextHint}>
                <Lightbulb size={12}/><span>看第 {hintLevel + 1}/3 步提示</span>
              </button>
            )}
            {prompts.map(prompt => <button key={prompt} type="button" disabled={busy} title={prompt} onClick={() => void ask(prompt)}><MathProse text={prompt}/></button>)}
          </div>
          <form className="chat-input-wrap" onSubmit={event => { event.preventDefault(); void ask(input) }}><label htmlFor="director-input" className="sr-only">向 AI 辅导老师提问</label><input id="director-input" value={input} onChange={event => setInput(event.target.value)} placeholder="问一道小题，或写下你已经想出的结论…" maxLength={2000} autoComplete="off" readOnly={busy} onPaste={pasteProblemImage}/><QuickProblemActions key={`${session}:${mode}:${modeling}:${open}`} onImportImage={onQuickImportImage} onNewProblem={onQuickNewProblem}/><button type="submit" className="send-button" aria-label="发送问题" disabled={busy || !input.trim()}><ArrowUp size={17}/></button></form>
        </div>
      </div>

      {hasVerifyTab && (
        <div className="panel-tab-pane" role="tabpanel" hidden={effectiveTab !== 'check'}>
          <AnswerCheckView
            key={`answer:${session}:${model.id}:${answerTargets.map(t => t.id).join(',')}`}
            targets={answerTargets}
            busy={busy}
            compiling={isVerifyLocked}
            compilingLabel={verifyCompilingLabel}
            compilingPreview={verifyCompilingPreview}
            axes={axes}
            representativeAssumptions={model.sceneDsl?.geometry.type === 'custom_polyhedron' && model.sceneDsl.geometry.representative ? model.sceneDsl.geometry.assumptions : undefined}
            onStatusChange={setVerifyStatus}
            onAskAiDiagnosis={text => { setActiveTab('chat'); void request(text, 'vector') }}
            optionalNormalSection={hasNormalTool ? (
              <NormalCheckCard
                key={`normal:${session}:${model.id}`}
                compact
                model={model}
                axes={axes}
                busy={busy}
                studentNormal={studentNormal}
                onStudentNormal={onStudentNormal}
                onEnableAxes={onEnableAxes}
                onHighlightPlane={onHighlightTargetPlane}
                onStatusChange={setVerifyStatus}
                onAskAiDiagnosis={text => { setActiveTab('chat'); void request(text, 'vector') }}
              />
            ) : undefined}
          />
        </div>
      )}
    </>}
  </aside></>
}
