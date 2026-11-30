import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Film, Layers, Lock } from 'lucide-react'
import type { GuideStep, PresetDefinition, PresetSceneModel } from '../data/presets'
import { MathProse } from './MathMessage'

export interface TimelineStepEntry {
  explanation: string
  axisStrategy?: string
  pitfalls?: readonly string[]
}

interface StudentScaffoldCardProps {
  preset?: PresetDefinition
  model?: PresetSceneModel
  steps?: readonly TimelineStepEntry[]
  onDemonstrate?: (step: GuideStep) => void
  onDemonstrateIndex?: (index: 0 | 1 | 2) => void
  embedded?: boolean
  onProgressChange?: (unlocked: number) => void
}

const stepTitles = ['审题识图', '辅助构造', '建系求解'] as const

export function StudentScaffoldCard({
  preset, model, steps, onDemonstrate, onDemonstrateIndex, embedded = false, onProgressChange,
}: StudentScaffoldCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [unlocked, setUnlocked] = useState<0 | 1 | 2 | 3>(0)

  const plan = model?.pedagogyPlan
  const entries: readonly TimelineStepEntry[] = steps ?? ([0, 1, 2] as const).map(idx => ({
    explanation: plan?.teachingPoints?.[idx] ?? preset?.steps[idx].explanation ?? '',
    ...(idx === 2 ? { axisStrategy: plan?.axisStrategy, pitfalls: plan?.commonPitfalls } : {}),
  }))

  function demoStep(level: 1 | 2 | 3) {
    if (onDemonstrate && preset) onDemonstrate(preset.steps[level - 1])
    else onDemonstrateIndex?.((level - 1) as 0 | 1 | 2)
  }

  function unlockStep(level: 1 | 2 | 3) {
    const next = (level > unlocked ? level : unlocked) as 0 | 1 | 2 | 3
    setUnlocked(next)
    onProgressChange?.(next)
    demoStep(level)
  }

  function resetProgress() {
    setUnlocked(0)
    onProgressChange?.(0)
    if (!embedded) setExpanded(false)
  }

  const timeline = (
    <div className="timeline-steps" role="list" aria-label="解题时间轴步骤">
      {([1, 2, 3] as const).map((level, idx) => {
        const entry = entries[idx]
        const isOpen = unlocked >= level
        const canUnlock = unlocked === level - 1
        const state = isOpen ? 'done' : canUnlock ? 'next' : 'locked'

        return (
          <div key={level} className="timeline-row" data-state={state} role="listitem">
            <div className="timeline-rail-col" aria-hidden="true">
              <span className={`timeline-node ${state}`}>
                {isOpen ? <Check size={11}/> : canUnlock ? level : <Lock size={10}/>}
              </span>
              {level < 3 && <span className={`timeline-line${unlocked > level ? ' active' : ''}`}/>}
            </div>
            <div className="timeline-content">
              {isOpen ? (
                <div className="timeline-card">
                  <div className="scaffold-step-head">
                    <span className="scaffold-badge">0{level}</span>
                    <strong>{stepTitles[idx]}</strong>
                    <button type="button" className="scaffold-demo-btn" onClick={() => demoStep(level)}>
                      <Film size={11}/><span>3D 演示</span>
                    </button>
                  </div>
                  <p className="scaffold-step-text"><MathProse text={entry.explanation}/></p>
                  {level === 3 && (entry.axisStrategy || entry.pitfalls?.length) && (
                    <div className="scaffold-extra">
                      {entry.axisStrategy && <p className="scaffold-extra-line"><b>建系/策略：</b><MathProse text={entry.axisStrategy}/></p>}
                      {entry.pitfalls?.length ? (
                        <p className="scaffold-extra-line"><b>易错提醒：</b><MathProse text={entry.pitfalls[0]}/></p>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : canUnlock ? (
                <button type="button" className="timeline-unlock-btn" onClick={() => unlockStep(level)}>
                  <span className="scaffold-badge muted">0{level}</span>
                  <span>解锁第 {level} 级：{stepTitles[idx]}</span>
                  <ChevronRight size={14}/>
                </button>
              ) : (
                <div className="timeline-locked-row">
                  <span>0{level} {stepTitles[idx]} · 完成上一步后解锁</span>
                </div>
              )}
            </div>
          </div>
        )
      })}
      {unlocked > 0 && (
        <button type="button" className="scaffold-collapse-btn" onClick={resetProgress}>
          {embedded ? '重置引导进度' : '收起引导卡并重置进度'}
        </button>
      )}
    </div>
  )

  if (embedded) {
    return (
      <div className="panel-tab-scroll">
        <div className="panel-tab-intro">
          <strong>分步引导时间轴</strong>
          <span>按顺序逐级解锁关键思路，每步自动联动三维视图演示。</span>
        </div>
        {timeline}
      </div>
    )
  }

  return (
    <section className={`student-scaffold-card${expanded ? ' expanded' : ''}`} aria-label="分步引导提示卡">
      <button
        type="button"
        className="bounds-check-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <span className="bounds-check-title">
          <Layers size={13}/>
          <span>分步引导卡 · 逐级解锁解题思路</span>
        </span>
        <span className="bounds-check-status-wrap">
          <span className={`bounds-pill ${unlocked > 0 ? 'progress' : 'neutral'}`}>{unlocked}/3 级</span>
          <ChevronDown size={14} className={expanded ? 'rotated' : ''}/>
        </span>
      </button>

      {expanded && <div className="scaffold-card-body">{timeline}</div>}
    </section>
  )
}
