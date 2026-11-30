import { useEffect, useRef } from 'react'
import { Box, X } from 'lucide-react'

interface AboutModalProps {
  onClose: () => void
}

const credits = [
  { label: '创作团队', value: '穗月紅葉（张宇、殷俊杰）' },
  { label: '所属单位', value: '华中师范大学数学与统计学学院' },
  { label: '参赛项目', value: '华中师范大学首届（2026 年）大学生 AIGC 教学应用竞赛 · 应用赛道' },
  { label: '技术架构', value: 'IEEE-754 双精度确定性几何引擎 × Three.js WebGL2 空间渲染 × 多模型协同题图编译与教学导播' },
] as const

export function AboutModal({ onClose }: AboutModalProps) {
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus({ preventScroll: true })
    function handleKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', handleKey, true)
    return () => {
      window.removeEventListener('keydown', handleKey, true)
      previous?.focus({ preventScroll: true })
    }
  }, [onClose])

  return <div className="about-backdrop" role="presentation" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="about-dialog liquid-glass-heavy" role="dialog" aria-modal="true" aria-labelledby="about-title">
      <header className="about-header">
        <div className="about-brand">
          <span className="about-mark" aria-hidden="true"><Box size={22} strokeWidth={1.45}/></span>
          <div>
            <h2 id="about-title">立几智境</h2>
            <p>高中立体几何三维交互与 AI 教学工作台</p>
          </div>
        </div>
        <button ref={closeButton} type="button" className="icon-button" aria-label="关闭关于作品" onClick={onClose}><X size={17}/></button>
      </header>
      <dl className="about-meta">
        {credits.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="about-privacy" aria-label="隐私与数据说明">
        <h3>隐私与数据说明</h3>
        <ul>
          <li>拍照或粘贴的题目图片仅用于实时识图转录，服务端不落盘保存原始图片。</li>
          <li>题干历史与导播记录仅保存在当前浏览器本地存储，可在“历史”抽屉随时一键清空。</li>
          <li>服务端仅记录接口状态与结构化统计元数据，不采集师生姓名、学号或原始对话；请在题图与输入中勿附带个人身份信息。</li>
        </ul>
      </section>
      <p className="about-ack">核心几何求解、教学交互与界面设计均为团队原创；致谢 React、Three.js、KaTeX、Lucide、HarmonyOS Sans、Noto Serif SC 与 Tinos 等开源项目。</p>
      <footer className="about-footer">
        <span>© 2026 立几智境 · Designed &amp; Built by 穗月紅葉</span>
        <button type="button" className="about-close-button" onClick={onClose}>关闭</button>
      </footer>
    </section>
  </div>
}
