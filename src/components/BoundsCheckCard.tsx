import { useRef, useState } from 'react'
import { Check, ChevronDown, Eraser, FlaskConical, Play, Sparkles, X } from 'lucide-react'
import { evaluateStudentBounds } from '../../shared/surfaceBoundsCheck'
import type { BoundsCheckResult } from '../../shared/surfaceBoundsCheck'
import type { IntegralRegionDSL } from '../../shared/surfaceCompiler'

interface BoundsCheckCardProps {
  dsl: IntegralRegionDSL
  busy: boolean
  studentOverlay: IntegralRegionDSL | null
  onStudentOverlay: (overlay: IntegralRegionDSL | null) => void
  onRevealBounds: (reveal: boolean) => void
  onAskAiDiagnosis: (prompt: string) => void
  embedded?: boolean
  onStatusChange?: (status: 'idle' | 'match' | 'mismatch' | 'invalid') => void
}

type CoordKind = 'cartesian' | 'cartesian_y' | 'polar'
type FieldKey = 'outerMin' | 'outerMax' | 'innerMin' | 'innerMax' | 'zLow' | 'zHigh'

const projectionAxes = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] } as const
const keypadTokens = [
  { label: 'π', insert: 'pi' },
  { label: '-π/2', insert: '-pi/2' },
  { label: 'π/2', insert: 'pi/2' },
  { label: '2π', insert: '2pi' },
  { label: '√(', insert: 'sqrt(' },
  { label: 'θ', insert: 'theta' },
  { label: 'r', insert: 'r' },
  { label: '²', insert: '^2' },
  { label: 'cos(', insert: 'cos(' },
  { label: 'sin(', insert: 'sin(' },
] as const

export function BoundsCheckCard({
  dsl, busy, studentOverlay, onStudentOverlay, onRevealBounds, onAskAiDiagnosis, embedded = false, onStatusChange,
}: BoundsCheckCardProps) {
  const axis = dsl.axis ?? 'z'
  const [p1, p2] = projectionAxes[axis]
  const isPlanarDouble = dsl.integralKind === 'double_integral' && dsl.zLowExpr.trim() === '0' && dsl.zHighExpr.trim() === '1'

  const [expanded, setExpanded] = useState(false)
  const [coord, setCoord] = useState<CoordKind>(dsl.domain.coord)
  const [outerMin, setOuterMin] = useState('')
  const [outerMax, setOuterMax] = useState('')
  const [innerMin, setInnerMin] = useState('')
  const [innerMax, setInnerMax] = useState('')
  const [zLow, setZLow] = useState(isPlanarDouble ? '0' : '')
  const [zHigh, setZHigh] = useState(isPlanarDouble ? '1' : '')
  const [activeField, setActiveField] = useState<FieldKey>('outerMin')
  const [result, setResult] = useState<BoundsCheckResult | null>(null)

  const inputRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | null>>>({})
  const values: Record<FieldKey, string> = { outerMin, outerMax, innerMin, innerMax, zLow, zHigh }
  const setters: Record<FieldKey, (v: string) => void> = {
    outerMin: setOuterMin, outerMax: setOuterMax,
    innerMin: setInnerMin, innerMax: setInnerMax,
    zLow: setZLow, zHigh: setZHigh,
  }

  function switchCoord(next: CoordKind) {
    setCoord(next)
    setResult(null)
    onStatusChange?.('idle')
    if (studentOverlay) onStudentOverlay(null)
  }

  function insertToken(token: string) {
    const el = inputRefs.current[activeField]
    const current = values[activeField]
    if (!el) {
      setters[activeField](current + token)
      return
    }
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const next = current.slice(0, start) + token + current.slice(end)
    setters[activeField](next)
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true })
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  function runCheck() {
    const checked = evaluateStudentBounds(dsl, {
      coord,
      outerMin,
      outerMax,
      innerMin,
      innerMax,
      zLow: isPlanarDouble ? '0' : zLow,
      zHigh: isPlanarDouble ? '1' : zHigh,
    })
    setResult(checked)
    onStatusChange?.(checked.status)
    if (checked.status === 'match') {
      onStudentOverlay(null)
      onRevealBounds(true)
    } else if (checked.status === 'mismatch') {
      onStudentOverlay(checked.studentDsl)
    } else {
      onStudentOverlay(null)
    }
  }

  function clearForm() {
    setOuterMin('')
    setOuterMax('')
    setInnerMin('')
    setInnerMax('')
    if (!isPlanarDouble) {
      setZLow('')
      setZHigh('')
    }
    setResult(null)
    onStatusChange?.('idle')
    onStudentOverlay(null)
  }

  const outerLabel = coord === 'polar' ? 'θ' : coord === 'cartesian_y' ? p2 : p1
  const innerLabel = coord === 'polar' ? 'r' : coord === 'cartesian_y' ? p1 : p2
  const outerPlaceholders = ['下限', '上限']
  const innerPlaceholders = coord === 'polar' ? ['r下界(θ)', 'r上界(θ)'] : ['内层下界', '内层上界']

  const body = (
    <div className={embedded ? 'embedded-check-body' : 'bounds-check-body'}>
      <div className="bounds-coord-tabs" role="group" aria-label="选择积分坐标系">
        <button type="button" className={coord === 'polar' ? 'selected' : ''} onClick={() => switchCoord('polar')}>极坐标 (r, θ)</button>
        <button type="button" className={coord === 'cartesian' ? 'selected' : ''} onClick={() => switchCoord('cartesian')}>直角 X-型 ({p1} 外)</button>
        <button type="button" className={coord === 'cartesian_y' ? 'selected' : ''} onClick={() => switchCoord('cartesian_y')}>直角 Y-型 ({p2} 外)</button>
      </div>

      <div className="bounds-grid">
        <label className="bounds-field-label" htmlFor="bounds-outer-min">{outerLabel} 范围</label>
        <input
          id="bounds-outer-min"
          ref={el => { inputRefs.current.outerMin = el }}
          value={outerMin}
          placeholder={outerPlaceholders[0]}
          onFocus={() => setActiveField('outerMin')}
          onChange={e => setOuterMin(e.target.value)}
        />
        <span className="bounds-le">≤ {outerLabel} ≤</span>
        <input
          id="bounds-outer-max"
          aria-label={`${outerLabel} 上限`}
          ref={el => { inputRefs.current.outerMax = el }}
          value={outerMax}
          placeholder={outerPlaceholders[1]}
          onFocus={() => setActiveField('outerMax')}
          onChange={e => setOuterMax(e.target.value)}
        />

        <label className="bounds-field-label" htmlFor="bounds-inner-min">{innerLabel} 范围</label>
        <input
          id="bounds-inner-min"
          ref={el => { inputRefs.current.innerMin = el }}
          value={innerMin}
          placeholder={innerPlaceholders[0]}
          onFocus={() => setActiveField('innerMin')}
          onChange={e => setInnerMin(e.target.value)}
        />
        <span className="bounds-le">≤ {innerLabel} ≤</span>
        <input
          id="bounds-inner-max"
          aria-label={`${innerLabel} 上限`}
          ref={el => { inputRefs.current.innerMax = el }}
          value={innerMax}
          placeholder={innerPlaceholders[1]}
          onFocus={() => setActiveField('innerMax')}
          onChange={e => setInnerMax(e.target.value)}
        />

        {!isPlanarDouble && <>
          <label className="bounds-field-label" htmlFor="bounds-z-low">{axis} 范围</label>
          <input
            id="bounds-z-low"
            ref={el => { inputRefs.current.zLow = el }}
            value={zLow}
            placeholder={`${axis}下界`}
            onFocus={() => setActiveField('zLow')}
            onChange={e => setZLow(e.target.value)}
          />
          <span className="bounds-le">≤ {axis} ≤</span>
          <input
            id="bounds-z-high"
            aria-label={`${axis} 上限`}
            ref={el => { inputRefs.current.zHigh = el }}
            value={zHigh}
            placeholder={`${axis}上界`}
            onFocus={() => setActiveField('zHigh')}
            onChange={e => setZHigh(e.target.value)}
          />
        </>}
      </div>

      <div className="bounds-keypad" aria-label="常用数学符号快捷键">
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
        {studentOverlay && (
          <button type="button" className="bounds-secondary-btn" onClick={() => onStudentOverlay(null)}>
            <Eraser size={12}/><span>清除红区</span>
          </button>
        )}
      </div>

      {result && (
        <div className={`bounds-result ${result.status}`} role="status">
          {result.status === 'invalid' ? (
            <>
              <p className="bounds-result-head">表达式未通过校验：{result.error}</p>
              {result.hint && <p className="bounds-result-note">{result.hint}</p>}
            </>
          ) : result.status === 'match' ? (
            <p className="bounds-result-head">✓ 完全一致！投影与立体边界误差小于 2.5%，已解锁参考定限。</p>
          ) : (
            <>
              <p className="bounds-result-head">图中半透明红色区域为你的定限（体积 {result.studentVolume.toFixed(3)} vs 题设 {result.targetVolume.toFixed(3)}）：</p>
              <ul className="bounds-diag-list">
                {result.diagnostics.map(line => <li key={line}>{line}</li>)}
              </ul>
              <button
                type="button"
                className="bounds-ai-help"
                disabled={busy}
                onClick={() => {
                  const zPart = isPlanarDouble ? '' : `，${axis} ∈ [${zLow}, ${zHigh}]`
                  const coordDesc = coord === 'polar' ? '极坐标' : coord === 'cartesian_y' ? '直角 Y-型' : '直角 X-型'
                  onAskAiDiagnosis(`我在「定限自测」中按${coordDesc}写了 ${outerLabel} ∈ [${outerMin}, ${outerMax}]，${innerLabel} ∈ [${innerMin}, ${innerMax}]${zPart}。系统比对显示：${result.diagnostics.join(' ')} 请结合三维图形点拨我哪条边界设错了？`)
                }}
              >
                <Sparkles size={11}/><span>让 AI 点拨错因</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )

  if (embedded) {
    return (
      <div className="panel-tab-scroll">
        <div className="panel-tab-intro">
          <strong>积分定限三维验算</strong>
          <span>选择坐标系并填写上下限；填错时，引擎会用红色立体叠加对比多算与漏算部分。</span>
        </div>
        {body}
      </div>
    )
  }

  return (
    <section className={`bounds-check-card${expanded ? ' expanded' : ''}`} aria-label="积分定限自测">
      <button
        type="button"
        className="bounds-check-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <span className="bounds-check-title">
          <FlaskConical size={13}/>
          <span>定限自测 · 填入上下限并在 3D 中对比</span>
        </span>
        <span className="bounds-check-status-wrap">
          {result?.status === 'match' && <span className="bounds-pill match"><Check size={11}/>已通过</span>}
          {result?.status === 'mismatch' && <span className="bounds-pill mismatch"><X size={11}/>有偏差</span>}
          {result?.status === 'invalid' && <span className="bounds-pill invalid">表达式有误</span>}
          <ChevronDown size={14} className={expanded ? 'rotated' : ''}/>
        </span>
      </button>

      {expanded && body}
    </section>
  )
}
