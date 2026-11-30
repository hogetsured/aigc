import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, LoaderCircle, Play, Sparkles } from 'lucide-react'
import { evaluateStudentAnswer } from '../engine/answerCheck'
import type { AnswerCheckResult, VerifiableTarget } from '../engine/answerCheck'

interface AnswerCheckViewProps {
  targets: readonly VerifiableTarget[]
  busy: boolean
  compiling?: boolean
  compilingLabel?: string
  compilingPreview?: string
  axes?: boolean
  representativeAssumptions?: readonly string[]
  onStatusChange?: (status: 'idle' | 'match' | 'mismatch' | 'invalid') => void
  onAskAiDiagnosis: (prompt: string) => void
  optionalNormalSection?: ReactNode
}

const defaultKeypadTokens = [
  { label: '-', insert: '-' },
  { label: '/', insert: '/' },
  { label: '√(', insert: 'sqrt(' },
  { label: 'π', insert: 'pi' },
  { label: '²', insert: '^2' },
] as const

const angleKeypadTokens = [
  { label: '°', insert: '°' },
  ...defaultKeypadTokens,
] as const

export function AnswerCheckView({
  targets, busy, compiling = false, compilingLabel, compilingPreview, axes, representativeAssumptions, onStatusChange, onAskAiDiagnosis, optionalNormalSection,
}: AnswerCheckViewProps) {
  const [selectedId, setSelectedId] = useState(targets[0]?.id ?? '')
  const [input, setInput] = useState('')
  const [result, setResult] = useState<AnswerCheckResult | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const activeTarget = targets.find(t => t.id === selectedId) ?? targets[0]

  function switchTarget(id: string) {
    setSelectedId(id)
    setResult(null)
    onStatusChange?.('idle')
  }

  function insertToken(token: string) {
    const el = inputRef.current
    if (!el) {
      setInput(curr => curr + token)
      return
    }
    const start = el.selectionStart ?? input.length
    const end = el.selectionEnd ?? input.length
    const next = input.slice(0, start) + token + input.slice(end)
    setInput(next)
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true })
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  function runCheck() {
    if (!activeTarget) return
    const checked = evaluateStudentAnswer(activeTarget, input)
    setResult(checked)
    onStatusChange?.(checked.status)
  }

  function clearForm() {
    setInput('')
    setResult(null)
    onStatusChange?.('idle')
  }

  if (compiling) {
    const trimmedPreview = compilingPreview?.trim()
    return (
      <div className="panel-tab-scroll">
        <div className="answer-compiling-guard" role="status" aria-live="polite">
          <div className="answer-compiling-head">
            <LoaderCircle size={15} className="compiler-spinner" aria-hidden="true"/>
            <strong>{compilingLabel ?? '正在为新题建立 3D 模型…'}</strong>
          </div>
          {trimmedPreview && <p className="answer-compiling-preview">{trimmedPreview}</p>}
          <p>建模与几何校验完成后，将自动更新本题验算目标并开放提交，避免旧题反馈干扰。</p>
        </div>
      </div>
    )
  }

  const isAngleTarget = activeTarget?.kind === 'angle_deg'
  const keypadTokens = isAngleTarget ? angleKeypadTokens : defaultKeypadTokens

  return (
    <div className="panel-tab-scroll">
      {activeTarget && (
        <>
          <div className="panel-tab-intro">
            <strong>结果验算（几何法 / 坐标法通用）</strong>
            <span>不论用纯几何还是建系求解，都可先在此核对最终结果。</span>
          </div>

          <div className="embedded-check-body">
            {targets.length > 1 && (
              <div className="bounds-coord-tabs answer-target-tabs" role="group" aria-label="选择验算目标">
                {targets.map(t => (
                  <button
                    key={t.id}
                    type="button"
                    className={t.id === activeTarget.id ? 'selected' : ''}
                    onClick={() => switchTarget(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {activeTarget.representativeOnly ? (
              <div className="answer-representative-guard" role="alert">
                <strong>当前为代表性假设构型，已停用单一数值自动判错</strong>
                <p>题干未唯一确定该几何量，当前三维模型按以下示范取值生成，数值不代表原题唯一答案：</p>
                {representativeAssumptions && representativeAssumptions.length > 0 && (
                  <ul>{representativeAssumptions.map(note => <li key={note}>{note}</li>)}</ul>
                )}
                <button
                  type="button"
                  className="bounds-ai-help"
                  disabled={busy}
                  onClick={() => onAskAiDiagnosis(`当前「${activeTarget.label}」属于代表性假设构型，请基于原题符号条件指导我推导出通用表达式或思路。`)}
                >
                  <Sparkles size={11}/><span>请 AI 核对符号/通用推导</span>
                </button>
              </div>
            ) : (
              <>
                {representativeAssumptions && representativeAssumptions.length > 0 && (
                  <p className="answer-scale-note" role="note">当前为代表性尺度构型，该角度在相似缩放下保持不变。</p>
                )}

                <div className="answer-input-group">
                  <label className="normal-target-note" htmlFor="student-answer-input">
                    {targets.length === 1 ? `所求目标：${activeTarget.label}` : `当前核对：${activeTarget.label}`}
                  </label>
                  <div className="answer-input-row">
                    <input
                      id="student-answer-input"
                      ref={inputRef}
                      value={input}
                      placeholder={isAngleTarget ? '支持角度或弧度，如 45°、45、π/4' : '支持分数与根号，如 3√3、-√5/5、12π'}
                      onChange={e => setInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          runCheck()
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="bounds-keypad" aria-label="常用数学符号">
                  {keypadTokens.map(tok => (
                    <button key={tok.label} type="button" onMouseDown={e => e.preventDefault()} onClick={() => insertToken(tok.insert)}>
                      {tok.label}
                    </button>
                  ))}
                </div>

                <div className="bounds-actions">
                  <button type="button" className="bounds-submit-btn" onClick={runCheck}>
                    <Play size={12}/><span>核对结果</span>
                  </button>
                  <button type="button" className="bounds-secondary-btn" onClick={clearForm}>清空</button>
                </div>

                {result && (
                  <div className={`bounds-result ${result.status}`} role="status">
                    {result.status === 'invalid' ? (
                      <p className="bounds-result-head">{result.error}</p>
                    ) : result.status === 'match' ? (
                      <p className="bounds-result-head">✓ {result.diagnostics[0]}</p>
                    ) : (
                      <>
                        <p className="bounds-result-head">结果与确定性计算值不一致：</p>
                        <ul className="bounds-diag-list">
                          {result.diagnostics.map(line => <li key={line}>{line}</li>)}
                        </ul>
                        <button
                          type="button"
                          className="bounds-ai-help"
                          disabled={busy}
                          onClick={() => onAskAiDiagnosis(
                            `我在求解「${activeTarget.label}」时算出了 ${input}（≈ ${result.studentValue.toFixed(4)}），但核对显示：${result.diagnostics.join(' ')} 请结合图形帮我定位可能出错的那一步？`,
                          )}
                        >
                          <Sparkles size={11}/><span>让 AI 帮我排查</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {optionalNormalSection && (
        <details className="optional-normal-drawer" open={axes || undefined}>
          <summary>
            <span>选用建系法？法向量 3D 验垂直</span>
            <span className="optional-normal-tag">{axes ? '已开 XYZ' : '坐标法可选'}</span>
            <ChevronDown size={13} className="optional-normal-chevron"/>
          </summary>
          <div className="optional-normal-inner">{optionalNormalSection}</div>
        </details>
      )}
    </div>
  )
}
