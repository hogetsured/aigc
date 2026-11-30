import { useMemo } from 'react'
import katex from 'katex'

export function MathText({ children, display = false }: { children: string; display?: boolean }) {
  const html = useMemo(() => katex.renderToString(children, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    output: 'htmlAndMathml',
  }), [children, display])

  return <span className={display ? 'math-display' : 'math-inline'} dangerouslySetInnerHTML={{ __html: html }} />
}
