import { useEffect, useRef, useState } from 'react'
import { KeyRound, X } from 'lucide-react'
import { submitAccessCode } from '../services/guideApi'

interface AccessCodeModalProps {
  onSuccess: () => void
  onClose: () => void
}

export function AccessCodeModal({ onSuccess, onClose }: AccessCodeModalProps) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const clean = code.trim()
    if (!clean || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await submitAccessCode(clean)
      if (!result.ok) {
        setError(result.message ?? '访问口令不正确，请重试。')
        return
      }
      onSuccess()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="about-backdrop" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <section className="about-dialog access-code-dialog liquid-glass-heavy" role="dialog" aria-modal="true" aria-labelledby="access-code-title">
        <header className="about-header">
          <div className="about-brand">
            <span className="about-mark" aria-hidden="true"><KeyRound size={20} strokeWidth={1.6}/></span>
            <div>
              <h2 id="access-code-title">输入访问口令</h2>
              <p>当前站点已启用课堂 / 体验口令保护</p>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="关闭口令框" onClick={onClose}><X size={17}/></button>
        </header>
        <form className="access-code-form" onSubmit={e => void handleSubmit(e)}>
          <label htmlFor="access-code-input" className="sr-only">访问口令</label>
          <input
            ref={inputRef}
            id="access-code-input"
            type="password"
            value={code}
            onChange={e => setCode(e.target.value)}
            placeholder="请输入教师或管理员提供的访问口令…"
            autoComplete="current-password"
            disabled={busy}
          />
          {error && <p className="access-code-error" role="alert">{error}</p>}
          <div className="access-code-actions">
            <button type="button" className="about-close-button" onClick={onClose}>先用离线母题</button>
            <button type="submit" className="bounds-submit-btn" disabled={busy || !code.trim()}>
              {busy ? '验证中…' : '验证并解锁 AI'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
