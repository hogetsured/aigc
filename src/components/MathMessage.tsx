import { Fragment, useMemo } from 'react'
import type { ReactNode } from 'react'
import { tokenizeMathProse } from '../engine/mathNotation'
import { MathText } from './MathText'

function renderStyledText(text: string, keyPrefix: string): ReactNode {
  if (!text.includes('**')) return text
  const nodes: ReactNode[] = []
  let cursor = 0
  let index = 0
  while (cursor < text.length) {
    const start = text.indexOf('**', cursor)
    if (start === -1) break
    const end = text.indexOf('**', start + 2)
    if (end === -1) break
    if (start > cursor) nodes.push(text.slice(cursor, start))
    const inner = text.slice(start + 2, end)
    if (inner) nodes.push(<strong key={`${keyPrefix}-b-${index++}`}>{inner}</strong>)
    cursor = end + 2
  }
  if (!nodes.length) return text
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes.map((part, i) => <Fragment key={`${keyPrefix}-${i}`}>{part}</Fragment>)
}

export function MathProse({ text }: { text: string }) {
  const tokens = useMemo(() => tokenizeMathProse(text), [text])
  return <>{tokens.map((token, index) => token.kind === 'text'
    ? <Fragment key={index}>{renderStyledText(token.text, `t-${index}`)}</Fragment>
    : <MathText key={index} display={token.kind === 'display'}>{token.latex}</MathText>)}</>
}

export function MathLabel({ text }: { text: string }) {
  const clean = text.trim()
  if (/[\u4e00-\u9fff]|(?<!\\)(?:\$\$|\$|\\\(|\\\[)/.test(clean)) return <MathProse text={clean}/>
  return <MathText>{clean}</MathText>
}

/** Plain React text plus trusted-disabled KaTeX; model HTML/Markdown is never injected. */
export function MathMessage({ text }: { text: string }) {
  return <div className="math-message"><MathProse text={text}/></div>
}
