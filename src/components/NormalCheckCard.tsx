import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Compass, Eraser, Play, Sparkles, X } from 'lucide-react'
import type { PresetSceneModel } from '../data/presets'
import { evaluateStudentNormal, extractCheckablePlanes } from '../engine/normalCheck'
import type { NormalCheckResult, StudentNormalOverlay } from '../engine/normalCheck'
import { formatSubscripts } from '../engine/studentConstruction'

interface NormalCheckCardProps {
  model: PresetSceneModel
  axes: boolean
  busy: boolean
  studentNormal: StudentNormalOverlay | null
  onStudentNormal: (overlay: StudentNormalOverlay | null) => void
  onEnableAxes: () => void
  onHighlightPlane: (planeId: 'plane1' | 'plane2' | 'section') => void
  onAskAiDiagnosis: (prompt: string) => void
  embedded?: boolean
  compact?: boolean
  onStatusChange?: (status: 'idle' | 'match' | 'mismatch' | 'invalid') => void
}

const keypadTokens = [
  { label: '-', insert: '-' },
  { label: '/', insert: '/' },
  { label: '√(', insert: 'sqrt(' },
  { label: '²', insert: '^2' },
] as const

export function NormalCheckCard({
  model, axes, busy, studentNormal, onStudentNormal, onEnableAxes, onHighlightPlane, onAskAiDiagnosis, embedded = false, compact = false, onStatusChange,
}: NormalCheckCardProps) {
  const planes = useMemo(() => extractCheckablePlanes(model), [model])
  const [expanded, setExpanded] = useState(false)
  const [selectedId, setSelectedId] = useState<'plane1' | 'plane2' | 'section'>(planes[0]?.id ?? 'plane1')
  const [compA, setCompA] = useState('')
  const [compB, setCompB] = useState('')
  const [compC, setCompC] = useState('')
  const [activeIdx, setActiveIdx] = useState<0 | 1 | 2>(0)
  const [result, setResult] = useState<NormalCheckResult | null>(null)

  const inputRefs = useRef<[HTMLInputElement | null, HTMLInputElement | null, HTMLInputElement | null]>([null, null, null])

  if (planes.length === 0) return null

  const activePlane = planes.find(p => p.id === selectedId) ?? planes[0]
  const values: [string, string, string] = [compA, compB, compC]
  const setters = [setCompA, setCompB, setCompC] as const

  function switchPlane(id: 'plane1' | 'plane2' | 'section') {
    setSelectedId(id)
    setResult(null)
    onStatusChange?.('idle')
    if (studentNormal) onStudentNormal(null)
    onHighlightPlane(id)
  }

  function insertToken(token: string) {
    const el = inputRefs.current[activeIdx]
    const current = values[activeIdx]
    if (!el) {
      setters[activeIdx](current + token)
      return
    }
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const next = current.slice(0, start) + token + current.slice(end)
    setters[activeIdx](next)
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true })
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  function runCheck() {
    const checked = evaluateStudentNormal(activePlane, values)
    setResult(checked)
    onStatusChange?.(checked.status)
    if (checked.status === 'invalid') {
      onStudentNormal(null)
    } else {
      onStudentNormal(checked.overlay)
      onHighlightPlane(activePlane.id)
    }
  }

  function clearForm() {
    setCompA('')
    setCompB('')
    setCompC('')
    setResult(null)
    onStatusChange?.('idle')
    onStudentNormal(null)
  }

  const body = (
    <div className={embedded ? 'embedded-check-body' : 'bounds-check-body'}>
      <div className="normal-origin-row">
        <span>当前坐标系原点：{formatSubscripts(model.originName)}</span>
        {!axes && (
          <button type="button" className="normal-axes-btn" onClick={onEnableAxes}>
            开启 XYZ 坐标系
          </button>
        )}
      </div>

      {planes.length > 1 && (
        <div className="bounds-coord-tabs normal-plane-tabs" role="group" aria-label="选择目标平面">
          {planes.map(p => (
            <button
              key={p.id}
              type="button"
              className={p.id === activePlane.id ? 'selected' : ''}
              onClick={() => switchPlane(p.id)}
            >
              {formatSubscripts(p.label)}
            </button>
          ))}
        </div>
      )}

      {planes.length === 1 && (
        <div className="normal-target-note">目标平面：{formatSubscripts(activePlane.label)}</div>
      )}

      <div className="normal-vec-row" role="group" aria-label="输入法向量三分量">
        <span className="normal-vec-prefix">n = (</span>
        {(['x分量', 'y分量', 'z分量'] as const).map((placeholder, idx) => (
          <input
            key={placeholder}
            aria-label={placeholder}
            ref={el => { inputRefs.current[idx] = el }}
            value={values[idx]}
            placeholder={placeholder}
            onFocus={() => setActiveIdx(idx as 0 | 1 | 2)}
            onChange={e => setters[idx](e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault()
                runCheck()
              }
            }}
          />
        ))}
        <span className="normal-vec-suffix">)</span>
      </div>

      <div className="bounds-keypad normal-keypad" aria-label="快捷数学符号">
        {keypadTokens.map(tok => (
          <button key={tok.label} type="button" onMouseDown={e => e.preventDefault()} onClick={() => insertToken(tok.insert)}>
            {tok.label}
          </button>
        ))}
      </div>

      <div className="bounds-actions">
        <button type="button" className="bounds-submit-btn" onClick={runCheck}>
          <Play size={12}/><span>画出来检验</span>
        </button>
        <button type="button" className="bounds-secondary-btn" onClick={clearForm}>清空</button>
        {studentNormal && (
          <button type="button" className="bounds-secondary-btn" onClick={() => onStudentNormal(null)}>
            <Eraser size={12}/><span>清除箭头</span>
          </button>
        )}
      </div>

      {result && (
        <div className={`bounds-result ${result.status}`} role="status">
          {result.status === 'invalid' ? (
            <p className="bounds-result-head">{result.error}</p>
          ) : result.status === 'match' ? (
            <p className="bounds-result-head">✓ 垂直校验通过！({compA}, {compB}, {compC}) 与 {formatSubscripts(activePlane.label)} 垂直。</p>
          ) : (
            <>
              <p className="bounds-result-head">未垂直于 {formatSubscripts(activePlane.label)}（图中已画出红色箭头）：</p>
              <ul className="bounds-diag-list">
                {result.diagnostics.map(line => <li key={line}>{line}</li>)}
              </ul>
              <button
                type="button"
                className="bounds-ai-help"
                disabled={busy}
                onClick={() => onAskAiDiagnosis(
                  `我在检验${formatSubscripts(activePlane.label)}的法向量时算出了 (${compA}, ${compB}, ${compC})，系统检验显示：${result.diagnostics.join(' ')} 请帮我排查是哪一条棱的方程或分量符号出了问题？`,
                )}
              >
                <Sparkles size={11}/><span>让 AI 点拨错因</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )

  if (compact) return body

  if (embedded) {
    return (
      <div className="panel-tab-scroll">
        <div className="panel-tab-intro">
          <strong>法向量垂直验算</strong>
          <span>填写坐标算出的法向量 (a, b, c)，引擎会在 3D 目标面上直观检验是否垂直。</span>
        </div>
        {body}
      </div>
    )
  }

  return (
    <section className={`normal-check-card${expanded ? ' expanded' : ''}`} aria-label="法向量自测">
      <button
        type="button"
        className="bounds-check-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <span className="bounds-check-title">
          <Compass size={13}/>
          <span>法向量自测 · 输入 (a, b, c) 在 3D 验垂直</span>
        </span>
        <span className="bounds-check-status-wrap">
          {result?.status === 'match' && <span className="bounds-pill match"><Check size={11}/>已通过</span>}
          {result?.status === 'mismatch' && <span className="bounds-pill mismatch"><X size={11}/>不垂直</span>}
          {result?.status === 'invalid' && <span className="bounds-pill invalid">格式有误</span>}
          <ChevronDown size={14} className={expanded ? 'rotated' : ''}/>
        </span>
      </button>
      {expanded && body}
    </section>
  )
}
