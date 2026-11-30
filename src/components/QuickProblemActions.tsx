import { useEffect, useRef, useState } from 'react'
import { Camera, PencilLine, Plus, X } from 'lucide-react'

interface QuickProblemActionsProps {
  onImportImage: (file: File) => void
  onNewProblem: () => void
}

export function QuickProblemActions({ onImportImage, onNewProblem }: QuickProblemActionsProps) {
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstAction = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  function close() {
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!expanded) return
    firstAction.current?.focus({ preventScroll: true })
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setExpanded(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setExpanded(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', escape, true)
    }
  }, [expanded])

  return <span ref={root} className="quick-problem-actions">
    <button ref={trigger} type="button" className="quick-problem-toggle" aria-label="导入或新建题目" aria-expanded={expanded} aria-controls={expanded ? 'quick-problem-dialog' : undefined} aria-haspopup="dialog" title="识图导入 / 发起新题" onClick={() => setExpanded(current => !current)}><Plus size={19} aria-hidden="true"/></button>
    <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp" hidden onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (!file) return
      close()
      onImportImage(file)
    }}/>
    {expanded && <span id="quick-problem-dialog" className="quick-problem-dialog liquid-glass" role="dialog" aria-labelledby="quick-problem-title">
      <span className="quick-problem-header">
        <strong id="quick-problem-title">导入或新建题目</strong>
        <button type="button" className="icon-button" aria-label="关闭导入或新建题目" onClick={close}><X size={14} aria-hidden="true"/></button>
      </span>
      <span className="quick-problem-grid">
        <button ref={firstAction} type="button" className="quick-problem-card" onClick={() => fileInput.current?.click()}>
          <Camera size={20} strokeWidth={1.6} aria-hidden="true"/><strong>识图导入</strong><small>选图 / 拍照自动建模</small>
        </button>
        <button type="button" className="quick-problem-card" onClick={() => { setExpanded(false); onNewProblem() }}>
          <PencilLine size={20} strokeWidth={1.6} aria-hidden="true"/><strong>发起新题</strong><small>粘贴文字或 LaTeX</small>
        </button>
      </span>
    </span>}
  </span>
}
