import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { CompileStage } from '../../shared/compileProgress'

interface CompileThinkingRowProps {
  variant: 'polyhedron' | 'surface'
  stage?: CompileStage
  elapsedSec: number
  autoRouted?: boolean
}

function resolvePhrase(variant: 'polyhedron' | 'surface', stage: CompileStage | undefined, elapsedSec: number, autoRouted?: boolean) {
  if (variant === 'surface') {
    if (stage === 'escalating_fallback') return '边界结构较复杂，正在深度复核…'
    if (stage === 'repairing') return '正在校核边界与求积精度…'
    if (stage === 'compiling_primary' || (!stage && elapsedSec >= 3)) return '正在构建三维曲面与积分边界…'
    if (!stage && autoRouted) return '已自动切入曲面引擎，正在解析…'
    return '正在解析曲面方程与积分域…'
  }
  if (stage === 'escalating_fallback') return '构型约束较复杂，正在深度复核…'
  if (stage === 'repairing') return '正在校核空间约束关系…'
  if (stage === 'compiling_primary' || (!stage && elapsedSec >= 3)) return '正在推导三维坐标与拓扑…'
  return '正在理解题干与几何条件…'
}

function resolveSteps(variant: 'polyhedron' | 'surface', stage: CompileStage | undefined) {
  const base = variant === 'surface'
    ? ['解析边界与方程', '构建曲面与求积', '校核边界精度']
    : ['理解题干与条件', '推导三维坐标', '校核几何约束']
  const steps = stage === 'escalating_fallback' ? [...base, '深度复核构型'] : base
  const activeIdx = stage === 'escalating_fallback'
    ? 3
    : stage === 'repairing'
      ? 2
      : stage === 'compiling_primary'
        ? 1
        : 0
  return { steps, activeIdx }
}

/** Minimalist collapsible thinking-status row shown during AI scene compilation. */
export function CompileThinkingRow({ variant, stage, elapsedSec, autoRouted }: CompileThinkingRowProps) {
  const [expanded, setExpanded] = useState(false)
  const phrase = resolvePhrase(variant, stage, elapsedSec, autoRouted)
  const { steps, activeIdx } = resolveSteps(variant, stage)

  return (
    <div className="compile-progress-strip compile-thinking-row" role="status" aria-live="polite">
      <button
        type="button"
        className="compile-thinking-trigger"
        aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}
      >
        <span className="compile-thinking-main">
          <span className="compile-thinking-dot" aria-hidden="true" />
          <span className="compile-thinking-phrase">{phrase}</span>
        </span>
        <span className="compile-thinking-meta">
          <span className="compile-elapsed">{elapsedSec}s</span>
          <ChevronDown size={12} className={`compile-thinking-chevron${expanded ? ' open' : ''}`} />
        </span>
      </button>
      {expanded && (
        <ol className="compile-thinking-timeline">
          {steps.map((label, idx) => {
            const state = idx < activeIdx ? 'done' : idx === activeIdx ? 'active' : 'idle'
            return (
              <li key={label} className={`compile-thinking-step ${state}`}>
                <span className={`compile-thinking-marker ${state}`} aria-hidden="true">
                  {state === 'done' && <Check size={9} strokeWidth={2.5} />}
                </span>
                <span>{label}</span>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
