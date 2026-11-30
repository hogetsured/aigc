import { useEffect, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { ProblemHistoryEntry } from '../services/problemHistory'

const relativeTime = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })
function age(savedAt: number) {
  const minutes = Math.floor(Math.max(0, Date.now() - savedAt) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return relativeTime.format(-minutes, 'minute')
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), 'hour')
  return relativeTime.format(-Math.floor(minutes / 1440), 'day')
}

interface HistoryProps {
  entries: readonly ProblemHistoryEntry[]
  onClose: (restoreFocus?: boolean) => void
  onRestore: (entry: ProblemHistoryEntry) => void
  onDelete: (id: string) => void
  onClear: () => void
  onAbout: () => void
}

export function HistoryDrawer({ entries, onClose, onRestore, onDelete, onClear, onAbout }: HistoryProps) {
  const drawer = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  useEffect(() => { drawer.current?.focus() }, [])
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Element && !drawer.current?.contains(event.target) && !event.target.closest('#history-toggle')) onClose(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [onClose])

  return <aside ref={drawer} id="problem-history" className="history-drawer floating-island liquid-glass" data-liquid-glass aria-labelledby="history-heading" tabIndex={-1}>
    <div className="history-heading">
      <h2 id="history-heading">历史题目</h2>
      {entries.length > 0 && <button type="button" className="history-clear" onClick={() => setConfirmClear(true)}>清空全部</button>}
      <button ref={close} type="button" className="icon-button" aria-label="收起历史题目" onClick={() => onClose()}><X size={16}/></button>
    </div>
    {confirmClear && entries.length > 0 && <div className="history-confirm">
      <p>清空本机的全部历史题目？</p>
      <div><button type="button" onClick={() => setConfirmClear(false)}>取消</button><button type="button" onClick={() => { onClear(); setConfirmClear(false); close.current?.focus() }}>确认清空</button></div>
    </div>}
    {entries.length === 0 ? <p className="history-empty">成功建模的题目会保存在这里。</p> : <ul className="history-list">
      {entries.map(entry => <li className="history-entry" key={entry.id}>
        <button className="history-restore" type="button" onClick={() => onRestore(entry)}>
          <span className="history-title-row">
            <strong>{entry.title}</strong>
            {entry.kind === 'surface' && <span className="history-kind-badge">曲面实验</span>}
          </span>
          <span className="history-summary">{entry.statement}</span>
          <time dateTime={new Date(entry.savedAt).toISOString()}>{age(entry.savedAt)}</time>
        </button>
        <button type="button" className="history-delete icon-button" aria-label={`删除历史题目 ${entry.title}`} onClick={event => {
          const row = event.currentTarget.closest('li')
          const next = row?.nextElementSibling ?? row?.previousElementSibling
          const focusTarget = next?.querySelector<HTMLButtonElement>('.history-restore') ?? close.current
          focusTarget?.focus()
          onDelete(entry.id)
        }}><Trash2 size={14}/></button>
      </li>)}
    </ul>}
    <footer className="history-footer">
      <button type="button" onClick={() => { onClose(false); onAbout() }}>© 2026 立几智境 · 穗月紅葉 · 关于作品</button>
    </footer>
  </aside>
}
