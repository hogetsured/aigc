import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { ArrowRight, Camera, Check, ChevronDown, FileText, LoaderCircle, Square, X } from 'lucide-react'
import { requestProblem, requestProblemExtraction } from '../services/guideApi'
import type { CompileStage } from '../../shared/compileProgress'
import { prepareProblemImage } from '../services/imagePrepare'
import { clipboardImage } from '../services/quickProblemImport'
import type { QueuedProblemImage } from '../services/quickProblemImport'
import { describeAutoRouteNotice, detectDefiniteSurfaceOrIntegral, shouldAutoRouteAfterPolyhedronRefusal } from '../../shared/surfaceRouting'
import type { SceneDSL } from '../engine/sceneDsl'
import { CompileThinkingRow } from './CompileThinkingRow'

export type ReconstructProblem = (dsl: SceneDSL, statement: string, diagramNotes?: string) => void
export type PendingPhase = 'reading' | 'extracting' | 'compiling'
export interface ModelingPendingState { phase: PendingPhase; statement: string }

export interface ModelingDraft {
  text: string
  expanded: boolean
  diagramNotes?: string
  feedback?: { ok: boolean; text: string; detail?: string }
}

interface ModelingProps {
  queuedImport: QueuedProblemImage | null
  onConsumeImport: (id: number) => void
  focusEditor: boolean
  draft: ModelingDraft
  onDraft: (draft: ModelingDraft) => void
  onReconstruct: ReconstructProblem
  onSettled: () => void
  onPendingChange?: (pending: ModelingPendingState | null) => void
  onSwitchToSurface?: (statement: string, diagramNotes?: string, autoRouteNotice?: string) => void
  externalToggle?: boolean
}

type CompileProgressState = { stage?: CompileStage; detail: string; elapsedSec: number }
type ImagePreview = { url: string; message: string; tone: 'pending' | 'normal' | 'warning' | 'failure' }
const importTypes = 'image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp,.md,.tex,.txt'

export function ModelingPanel({ draft, onDraft, onReconstruct, onSettled, onPendingChange, queuedImport, onConsumeImport, focusEditor, onSwitchToSurface, externalToggle }: ModelingProps) {
  const { text, expanded, feedback, diagramNotes } = draft
  const [phase, setPhase] = useState<PendingPhase | null>(null)
  const [compileProgress, setCompileProgress] = useState<CompileProgressState | null>(null)
  const [preview, setPreview] = useState<ImagePreview | null>(null)
  const [dragging, setDragging] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const onPendingChangeRef = useRef(onPendingChange)
  useLayoutEffect(() => { onPendingChangeRef.current = onPendingChange }, [onPendingChange])
  useEffect(() => () => { onPendingChangeRef.current?.(null) }, [])
  useLayoutEffect(() => {
    if (focusEditor) editor.current?.focus({ preventScroll: true })
  }, [focusEditor])
  const consumeQueuedImport = useEffectEvent((request: QueuedProblemImage) => {
    void importFile(request.file)
    onConsumeImport(request.id)
  })
  useEffect(() => {
    if (!queuedImport) return
    // Defer until after StrictMode's setup/cleanup replay. A cancelled mount must not consume the file.
    const timer = window.setTimeout(() => consumeQueuedImport(queuedImport), 0)
    return () => window.clearTimeout(timer)
  }, [queuedImport])
  const previewUrl = useRef(''), fileInput = useRef<HTMLInputElement>(null), dragDepth = useRef(0)
  useLayoutEffect(() => () => {
    pending.current?.abort()
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
  }, [])

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setPhase(null)
    setCompileProgress(null)
    onPendingChangeRef.current?.(null)
  }
  function clearPreview() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = ''
    setPreview(null)
  }
  function edit(value: string, replace = false) {
    cancel()
    const keepImage = Boolean(value.trim()) && !replace && phase !== 'extracting' && preview?.tone !== 'failure'
    if (!keepImage) clearPreview()
    onDraft({ text: value, expanded: true, ...(keepImage ? { diagramNotes } : {}) })
  }
  function removeImage() {
    cancel()
    clearPreview()
    onDraft({ ...draft, diagramNotes: undefined })
  }
  function begin(nextPhase: PendingPhase, statement = '') {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setPhase(nextPhase)
    onPendingChangeRef.current?.(nextPhase === 'reading' ? null : { phase: nextPhase, statement })
    return controller
  }
  function finish(controller: AbortController) {
    if (pending.current !== controller) return
    pending.current = null
    setPhase(null)
    onPendingChangeRef.current?.(null)
  }
  async function reconstruct(statement: string, notes: string | undefined, controller: AbortController, bypassCache = false) {
    const definiteKind = detectDefiniteSurfaceOrIntegral(statement)
    if (definiteKind && onSwitchToSurface) {
      finish(controller)
      setCompileProgress(null)
      onSwitchToSurface(statement, notes, describeAutoRouteNotice(definiteKind))
      return
    }
    const current = { text: statement, diagramNotes: notes, expanded: true }
    const startedAt = Date.now()
    setPhase('compiling')
    onPendingChangeRef.current?.({ phase: 'compiling', statement })
    setCompileProgress({ detail: '正在校验与准备建模…', elapsedSec: 0 })
    const tick = window.setInterval(() => {
      if (controller.signal.aborted) return
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000)
      setCompileProgress(curr => curr ? {
        ...curr,
        elapsedSec,
        detail: !curr.stage && elapsedSec >= 3 ? '正在推导三维坐标与校验拓扑…' : curr.detail,
      } : null)
    }, 1000)
    onDraft(current)
    try {
      const result = await requestProblem(statement, controller.signal, notes, {
        ...(bypassCache ? { bypassCache: true } : {}),
        onProgress: event => {
          if (controller.signal.aborted) return
          const elapsedSec = Math.max(0, Math.floor((event.elapsedMs || (Date.now() - startedAt)) / 1000))
          setCompileProgress(curr => ({
            stage: event.stage ?? curr?.stage,
            detail: event.detail ?? curr?.detail ?? '正在推导三维坐标与校验拓扑…',
            elapsedSec,
          }))
        },
      })
      if (controller.signal.aborted) return
      onSettled()
      if (!result.ok) {
        if (onSwitchToSurface && shouldAutoRouteAfterPolyhedronRefusal(statement, result.message)) {
          onSwitchToSurface(statement, notes, describeAutoRouteNotice('refusal'))
          return
        }
        onDraft({ ...current, feedback: { ok: false, text: `${result.message} 下方导播仍对应当前沙盒。` } })
        return
      }
      // requestProblem already validates; the controller validates again before atomically replacing the sandbox.
      onReconstruct(result.sceneDsl, statement, notes)
      const provenance = result.mode === 'live' ? (result.cached ? 'AI 编译（缓存秒开）' : 'AI 编译') : '本地重构'
      onDraft({ ...current, expanded: false, feedback: {
        ok: true,
        text: `${provenance} · 几何校验通过${result.auditRecorded === false && result.mode === 'live' ? ' · 留痕写入失败' : ''}`,
        detail: result.sceneDsl.title,
      } })
    } catch {
      if (!controller.signal.aborted) onDraft({ ...current, feedback: { ok: false, text: '这组构造暂时无法建立，请补充尺寸或调整动点路径。下方导播仍对应当前沙盒。' } })
    }
    finally {
      window.clearInterval(tick)
      setCompileProgress(null)
      finish(controller)
    }
  }
  async function importFile(file: File) {
    clearPreview()
    const isImage = /^image\/(?:png|jpeg|webp)$/.test(file.type) || /\.(?:png|jpe?g|webp)$/i.test(file.name)
    const isText = /\.(?:md|tex|txt)$/i.test(file.name)
    const controller = begin(isImage ? 'extracting' : 'reading')
    onDraft({ text, expanded: true })
    try {
      if (isImage) {
        const url = URL.createObjectURL(file)
        previewUrl.current = url
        setPreview({ url, tone: 'pending', message: '正在识别图片题干…' })
        const imageDataUrl = await prepareProblemImage(file, controller.signal)
        controller.signal.throwIfAborted()
        const result = await requestProblemExtraction({ imageDataUrl }, controller.signal)
        controller.signal.throwIfAborted()
        onSettled()
        if (!result.supported) { setPreview({ url, tone: 'failure', message: result.message }); return }
        const warning = result.warnings.join('；')
        setPreview({ url, tone: warning ? 'warning' : 'normal', message: warning || '已识别题干' })
        await reconstruct(result.statement, result.diagramNotes || undefined, controller)
      } else if (isText) {
        // A UTF-8 text file with at most 4000 characters fits comfortably within this read limit.
        const value = file.size <= 16_003 ? (await file.text()).trim() : ''
        controller.signal.throwIfAborted()
        if (value && value.length <= 4000) onDraft({ text: value, expanded: true })
        else onDraft({ text, expanded: true, feedback: { ok: false, text: '请导入不超过 4000 字的有效题干。' } })
      } else {
        onDraft({ text, expanded: true, feedback: { ok: false, text: '请导入 PNG、JPEG、WebP 图片或 MD、TEX、TXT 文本。' } })
      }
    } catch {
      if (controller.signal.aborted) return
      if (isImage) setPreview({ url: previewUrl.current, tone: 'failure', message: '无法读取这张图片，请换一张图片或粘贴题干。' })
      else onDraft({ text, expanded: true, feedback: { ok: false, text: '无法读取文本，请尝试直接粘贴题干。' } })
    } finally { finish(controller) }
  }
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const data = event.clipboardData
    const image = clipboardImage(data)
    if (image) { event.preventDefault(); void importFile(image); return }
    const { selectionStart, selectionEnd } = event.currentTarget
    const pastedText = data.getData('text/plain')
    if ((preview || diagramNotes) && pastedText && selectionStart === 0 && selectionEnd === text.length) {
      event.preventDefault()
      edit(pastedText.slice(0, 4000), true)
    }
  }
  function drop(event: DragEvent<HTMLElement>) {
    const file = event.dataTransfer.files[0]
    dragDepth.current = 0
    setDragging(false)
    if (!file) return
    event.preventDefault()
    void importFile(file)
  }
  const isFileDrag = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes('Files')
  const filePicker = <input ref={fileInput} type="file" accept={importTypes} hidden onChange={event => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) void importFile(file)
  }}/>
  if (externalToggle && !expanded && !feedback && !preview) {
    return filePicker
  }
  return <section className={`modeling-panel${expanded ? ' modeling-expanded' : ''}${dragging ? ' modeling-dragging' : ''}`} aria-label="自然语言题干建模"
    onDragEnter={event => { if (isFileDrag(event)) { event.preventDefault(); dragDepth.current++; setDragging(true) } }}
    onDragOver={event => { if (isFileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
    onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) }}
    onDrop={drop}>
    {(!externalToggle || expanded) && <div className="modeling-title">
      {externalToggle
        ? <span className="surface-composer-title"><FileText size={14}/><span>从题干建立场景</span></span>
        : <button className="modeling-disclosure" type="button" aria-expanded={expanded} aria-controls="modeling-editor" onClick={() => onDraft({ ...draft, expanded: !expanded })} disabled={Boolean(phase)}>
            {feedback?.ok && !expanded ? <Check size={15}/> : <FileText size={15}/>}
            {expanded ? '从题干建立场景' : feedback?.ok ? '题干已建模 · 调整/输入新题' : '调整/输入新题'}
            <ChevronDown size={12}/>
          </button>}
      {expanded && <div className="modeling-title-actions">
        <button type="button" className="clear-problem-button" onClick={() => edit('', true)} disabled={!text && !phase && !preview && !feedback}>清空</button>
        <button type="button" className="import-problem-button" onClick={() => fileInput.current?.click()}><Camera size={13}/>识图/导入</button>
        {phase === 'compiling' ? (
          <button type="button" className="reconstruct-button stop-compile-button" onClick={cancel}><Square size={10} fill="currentColor"/><span>停止</span></button>
        ) : (
          <button type="button" className="reconstruct-button" onClick={() => void reconstruct(text, diagramNotes, begin('compiling'))} disabled={!text.trim() || Boolean(phase)}>{phase === 'reading' ? '正在导入…' : '建立 3D 场景'} {phase === 'reading' ? <LoaderCircle size={14} className="compiler-spinner"/> : <ArrowRight size={14}/>}</button>
        )}
      </div>}
    </div>}
    {filePicker}
    {preview && <div className={`problem-image-preview ${preview.tone}`}>
      {preview.url && <img src={preview.url} alt=""/>}
      <span role="status" title={preview.message}>{preview.message}</span>
      <button type="button" aria-label="清除图片" onClick={removeImage}><X size={13}/></button>
    </div>}
    <div id="modeling-editor" className="modeling-editor" hidden={!expanded}>
      <label htmlFor="modeling-input" className="sr-only">建模题干</label>
      <textarea ref={editor} id="modeling-input" rows={5} value={text} onChange={event => edit(event.target.value)} onPaste={paste} maxLength={4000} placeholder="粘贴题目文字、Markdown / LaTeX，或直接 Ctrl+V 粘贴题图…"/>
    </div>
    {phase === 'compiling' && compileProgress && (
      <CompileThinkingRow variant="polyhedron" stage={compileProgress.stage} elapsedSec={compileProgress.elapsedSec} />
    )}
    {feedback && <p className={`modeling-feedback ${feedback.ok ? 'success' : 'failure'}`} role="status" title={feedback.detail}>
      <span>{feedback.text}</span>
      {feedback.ok && !phase && text.trim() && (
        <button type="button" className="regenerate-button" onClick={() => void reconstruct(text, diagramNotes, begin('compiling'), true)}>重新生成</button>
      )}
      {!feedback.ok && !phase && text.trim() && onSwitchToSurface && shouldAutoRouteAfterPolyhedronRefusal(text, feedback.text) && (
        <button type="button" className="switch-surface-button" onClick={() => onSwitchToSurface(text, diagramNotes)}>
          <span>改用曲面 / 重积分引擎建模</span><ArrowRight size={12}/>
        </button>
      )}
    </p>}
  </section>
}
