import { useEffect, useId, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Move3d, Sparkles, X } from 'lucide-react'
import type { TeachingMode } from './ControlIslands'

export interface OnboardingTourProps {
  open: boolean
  mobile: boolean
  mode: TeachingMode
  canvasInteracted: boolean
  onClose: () => void
  onComplete: () => void
}

interface TourStep {
  id: 'workspaces' | 'composer' | 'stage' | 'role'
  selector: string
  fallbackSelector?: string
  preferredSide: 'bottom' | 'left' | 'top'
  title: (mode: TeachingMode) => string
  body: (mode: TeachingMode) => string
}

interface RectBox {
  left: number
  top: number
  width: number
  height: number
  radius: number
  panelLeft?: number
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'workspaces',
    selector: '[data-tour-target="workspaces"]',
    preferredSide: 'bottom',
    title: () => '两大 AI 建模引擎 + 经典母题库',
    body: () => '立体几何与空间曲面/重积分各自独立建图；想直接看经典动态演示，可切到右侧「经典母题库」。',
  },
  {
    id: 'composer',
    selector: '[data-tour-target="composer"]',
    fallbackSelector: '[data-tour-target="panel-header"]',
    preferredSide: 'left',
    title: mode => mode === 'teacher' ? '随时拍照或输入新题，一键生成课堂 3D' : '贴文字、贴公式，或 Ctrl+V 直接贴题图',
    body: mode => mode === 'teacher'
      ? '点面板底部「+」可导入题图或输入新题干，支持多面体与空间曲面自动分流建模。'
      : '点「新题 / 改题」即可输入新题；在多面体窗口贴了重积分题，系统会自动帮你切换引擎。',
  },
  {
    id: 'stage',
    selector: '[data-tour-target="stage-tools"]',
    preferredSide: 'top',
    title: () => '拖转 3D 模型，还能亲手试连辅助线',
    body: () => '左键拖拽旋转、滚轮缩放；点「试连辅助线」可在图上亲手连点，AI 会实时判共面并纠偏。',
  },
  {
    id: 'role',
    selector: '[data-tour-target="role-switch"]',
    preferredSide: 'bottom',
    title: mode => mode === 'teacher' ? '双端自由切换，解锁板书与精确验算' : '先启发思考再验算，随时切教师演示',
    body: mode => mode === 'teacher'
      ? '当前教师端提供分步控图脚本、教学板书与精确验算单；点此可随时切回学生辅导视角。'
      : '学生端默认隐藏终值防剧透，做完可在右侧「答案验算 / 定限自测」核对；点此可一键切换教师端。',
  },
]

function measureTarget(selector: string, fallbackSelector?: string): RectBox | null {
  const findVisible = (sel: string) => {
    const el = document.querySelector<HTMLElement>(sel)
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) return null
    return { el, rect }
  }
  const found = findVisible(selector) ?? (fallbackSelector ? findVisible(fallbackSelector) : null)
  if (!found) return null
  const { el, rect } = found
  const panelLeft = el.closest<HTMLElement>('.director-panel, .surface-lab-panel')?.getBoundingClientRect().left
  const pad = 6
  const computedRadius = parseFloat(getComputedStyle(el).borderRadius) || 10
  const radius = computedRadius >= 999 ? 999 : Math.min(28, computedRadius + pad)
  const left = Math.max(4, rect.left - pad)
  const top = Math.max(4, rect.top - pad)
  const right = Math.min(window.innerWidth - 4, rect.right + pad)
  const bottom = Math.min(window.innerHeight - 4, rect.bottom + pad)
  return { left, top, width: Math.max(16, right - left), height: Math.max(16, bottom - top), radius, panelLeft }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function computeCardStyle(target: RectBox | null, preferredSide: TourStep['preferredSide'], mobile: boolean) {
  if (mobile || !target) return undefined
  const vw = window.innerWidth
  const vh = window.innerHeight
  const cardW = Math.min(332, vw - 32)
  const cardH = 220
  let left = clamp(target.left + target.width / 2 - cardW / 2, 16, vw - cardW - 16)
  let top = clamp(target.top + target.height + 14, 72, vh - cardH - 16)
  if (preferredSide === 'left') {
    const anchorLeft = target.panelLeft !== undefined ? Math.min(target.left, target.panelLeft) : target.left
    left = clamp(anchorLeft - cardW - 16, 16, vw - cardW - 16)
    top = clamp(target.top - 8, 72, vh - cardH - 16)
  } else if (preferredSide === 'top') {
    top = clamp(target.top - cardH - 16, 72, vh - cardH - 16)
  }
  return { left, top }
}

/** Lightweight 4-step liquid-glass spotlight onboarding tour. */
export function OnboardingTour({ open, mobile, mode, canvasInteracted, onClose, onComplete }: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [prevOpen, setPrevOpen] = useState(open)
  const [targetRect, setTargetRect] = useState<RectBox | null>(null)
  const maskId = useId()

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) setStepIndex(0)
  }

  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0]

  useEffect(() => {
    if (!open) return
    let raf = 0
    const refresh = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        setTargetRect(measureTarget(step.selector, step.fallbackSelector))
      })
    }
    refresh()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null
    observer?.observe(document.body)
    window.addEventListener('resize', refresh)
    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('resize', refresh)
    }
  }, [open, step.selector, step.fallbackSelector, mode, mobile])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (stepIndex >= TOUR_STEPS.length - 1) onComplete()
        else setStepIndex(i => Math.min(TOUR_STEPS.length - 1, i + 1))
      } else if (event.key === 'ArrowLeft' && stepIndex > 0) {
        event.preventDefault()
        setStepIndex(i => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, stepIndex, onClose, onComplete])

  if (!open) return null

  const cardPos = computeCardStyle(targetRect, step.preferredSide, mobile)
  const isLast = stepIndex === TOUR_STEPS.length - 1

  return (
    <div className="onboarding-layer" aria-live="polite">
      <svg className="onboarding-mask" aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {targetRect && (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx={Math.min(targetRect.radius, targetRect.height / 2)}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(216, 229, 244, 0.44)" mask={`url(#${maskId})`} />
      </svg>

      {targetRect && (
        <div
          className="onboarding-spotlight"
          aria-hidden="true"
          style={{
            left: targetRect.left,
            top: targetRect.top,
            width: targetRect.width,
            height: targetRect.height,
            borderRadius: targetRect.radius >= 999 ? '9999px' : `${targetRect.radius}px`,
          }}
        />
      )}

      <section
        className={`onboarding-card liquid-glass-heavy${mobile ? ' is-mobile' : ''}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-title"
        style={cardPos}
      >
        <header className="onboarding-card-header">
          <span className="onboarding-badge">
            <Sparkles size={12} aria-hidden="true" />
            <span>快速上手 · {stepIndex + 1} / {TOUR_STEPS.length}</span>
          </span>
          <button type="button" className="onboarding-close" aria-label="关闭使用引导" onClick={onClose}>
            <X size={14} />
          </button>
        </header>

        <h3 id="onboarding-title">{step.title(mode)}</h3>
        <p className="onboarding-body">{step.body(mode)}</p>

        {step.id === 'stage' && (
          <div className={`onboarding-action-pill${canvasInteracted ? ' done' : ''}`}>
            {canvasInteracted ? (
              <>
                <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                <span>已体验旋转视角</span>
              </>
            ) : (
              <>
                <Move3d size={12} aria-hidden="true" />
                <span>可直接拖拽中间的 3D 模型试试</span>
              </>
            )}
          </div>
        )}

        <footer className="onboarding-footer">
          <div className="onboarding-dots" aria-hidden="true">
            {TOUR_STEPS.map((item, idx) => (
              <span key={item.id} className={idx === stepIndex ? 'active' : idx < stepIndex ? 'done' : ''} />
            ))}
          </div>
          <div className="onboarding-actions">
            <button type="button" className="onboarding-skip" onClick={onClose}>跳过</button>
            {stepIndex > 0 && (
              <button type="button" className="onboarding-prev" onClick={() => setStepIndex(i => Math.max(0, i - 1))}>
                <ArrowLeft size={12} aria-hidden="true" /><span>上一步</span>
              </button>
            )}
            <button
              type="button"
              className="onboarding-next"
              onClick={() => isLast ? onComplete() : setStepIndex(i => Math.min(TOUR_STEPS.length - 1, i + 1))}
            >
              <span>{isLast ? '开始使用' : '下一步'}</span>
              {!isLast && <ArrowRight size={12} aria-hidden="true" />}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}

/** Ephemeral bottom pill teaching canvas orbit/zoom gestures until first interaction. */
export function CanvasGestureHint({ visible, mobile }: { visible: boolean; mobile: boolean }) {
  if (!visible) return null
  return (
    <div className="canvas-gesture-hint liquid-glass glass-capsule" data-liquid-glass role="status">
      <Move3d size={13} aria-hidden="true" />
      <span>{mobile ? '单指拖拽旋转 · 双指缩放' : '左键拖拽旋转 · 滚轮缩放'}</span>
    </div>
  )
}
