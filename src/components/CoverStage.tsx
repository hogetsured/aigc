import { ArrowRight, Box, GraduationCap, Presentation } from 'lucide-react'
import type { TeachingMode } from './ControlIslands'
import type { ProblemHistoryEntry } from '../services/problemHistory'

const entrances = [
  { mode: 'student', title: '学生入口', label: 'AI 解题辅导', description: '拍照或输入题干秒建 3D，获取分步讲解与试连辅助线反馈', icon: GraduationCap },
  { mode: 'teacher', title: '教师入口', label: '课堂分步演示', description: 'PPT 式分步控图演示、确定性法向量验算单与教学板书支架', icon: Presentation },
] as const

interface CoverProps {
  active: boolean
  recent?: ProblemHistoryEntry
  onEnter: (mode: TeachingMode) => void
  onLibrary: () => void
  onResume: (entry: ProblemHistoryEntry) => void
  onAbout: () => void
}

export function CoverStage({ active, recent, onEnter, onLibrary, onResume, onAbout }: CoverProps) {
  return <>
    <section className={`cover-stage${active ? ' cover-active' : ''}`} data-glass-layer inert={!active} aria-labelledby="cover-title">
      <div className="cover-brand">
        <div className="cover-wordmark"><Box size={40} strokeWidth={1.25} aria-hidden="true"/><h1 id="cover-title" tabIndex={-1}>立几智境</h1></div>
        <p>高中立体几何三维交互与 AI 教学工作台</p>
      </div>
      <nav className="cover-entrances" aria-label="身份入口">
        {entrances.map(({ mode, title, label, description, icon: Icon }) =>
          <button key={mode} type="button" className="cover-card liquid-glass" data-liquid-glass aria-label={title} onClick={() => onEnter(mode)}>
            <span className="cover-card-icon"><Icon size={23} strokeWidth={1.55} aria-hidden="true"/></span>
            <span className="cover-card-title"><strong>{title}</strong><span>{label}</span></span>
            <span className="cover-card-description">{description}</span>
            <span className="cover-card-arrow"><ArrowRight size={19} strokeWidth={1.6} aria-hidden="true"/></span>
          </button>,
        )}
      </nav>
      <div className="cover-links">
        <button type="button" onClick={onLibrary}>直接浏览经典母题库 <span aria-hidden="true">→</span></button>
        {recent && <button className="cover-resume" type="button" title={recent.title} onClick={() => onResume(recent)}>继续上次：{recent.title}</button>}
      </div>
    </section>
    <footer className={`cover-credit${active ? ' cover-active' : ''}`} inert={!active}>
      <button type="button" title="查看关于作品与团队信息" aria-label="关于立几智境与创作团队" onClick={onAbout}>
        © 2026 立几智境 · Designed &amp; Built by 穗月紅葉
      </button>
    </footer>
  </>
}
