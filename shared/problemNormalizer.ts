type ProblemFormat = 'markdown' | 'latex' | 'word'

const commands: Record<string, string> = {
  perp: '⊥', bot: '⊥', parallel: '∥', shortparallel: '∥', angle: '∠', measuredangle: '∠',
  triangle: '△', Delta: '△', circ: '°', cdot: '·', times: '·',
  leqslant: '≤', leq: '≤', le: '≤', geqslant: '≥', geq: '≥', ge: '≥', ne: '≠', neq: '≠',
  alpha: 'α', beta: 'β', theta: 'θ', phi: 'φ', pm: '±', left: '', right: '', quad: ' ', qquad: ' ',
}

const decimal = '\\d+(?:\\.\\d+)?'
const radical = `(?:${decimal})?√(?:\\{${decimal}\\}|\\(${decimal}\\)|${decimal})`
const numberAtom = `(?:${radical}|${decimal})`
export const mathNumberPattern = `-?${numberAtom}(?:/${numberAtom})?`

export function readMathNumber(expression: string): number {
  const value = (atom: string) => {
    const [coefficient, radicand] = atom.split('√')
    if (radicand === undefined) return Number(coefficient)
    return Number(coefficient === '-' ? -1 : coefficient || 1) * Math.sqrt(Number(radicand.replace(/[{}()]/g, '')))
  }
  const [numerator, denominator] = expression.split('/')
  return value(numerator) / (denominator ? value(denominator) : 1)
}

function readGroup(source: string, start: number) {
  while (/\s/.test(source[start] ?? '')) start++
  if (source[start] !== '{') return undefined
  let depth = 1
  for (let end = start + 1; end < source.length; end++) {
    if (source[end] === '\\') { end++; continue }
    if (source[end] === '{') depth++
    if (source[end] === '}' && --depth === 0) return { value: source.slice(start + 1, end), end: end + 1 }
  }
}

function groupExpression(expression: string, includeProduct = false): string {
  let depth = 0
  for (const char of expression) {
    if (char === '(' || char === '{' || char === '[') depth++
    if (char === ')' || char === '}' || char === ']') depth--
    if (depth === 0 && /[+\-−±*/·×=<>≤≥≠]/.test(char) && (char !== '·' || includeProduct)) return `(${expression})`
  }
  return expression
}

function translateGroups(source: string, depth = 0): string {
  if (depth >= 32) return source
  const macros = /\\(text|mathrm|mathbf|boldsymbol|overline|overrightarrow|sqrt|[dt]?frac)(?![A-Za-z])/g
  let result = '', copiedTo = 0
  for (const match of source.matchAll(macros)) {
    if (match.index < copiedTo) continue
    const first = readGroup(source, match.index + match[0].length)
    if (!first) continue
    const macro = match[1]
    const fraction = macro.endsWith('frac')
    const second = fraction ? readGroup(source, first.end) : undefined
    if (fraction && !second) continue
    const translate = (value: string) => translateGroups(value, depth + 1).trim()
    const value = translate(first.value)
    result += source.slice(copiedTo, match.index)
    if (second) result += `${groupExpression(value)}/${groupExpression(translate(second.value), true)}`
    else if (macro === 'sqrt') result += `√${groupExpression(value, true)}`
    else result += value
    copiedTo = second?.end ?? first.end
  }
  return result + source.slice(copiedTo)
}

export function normalizeProblemText(raw: string): { text: string; detectedFormats: ProblemFormat[] } {
  const detectedFormats: ProblemFormat[] = []
  let text = raw.replace(/\r\n?/g, '\n')
  const withoutMarkdown = text
    .replace(/^[\t ]*(?:```+|~~~+)[\w.+-]*[\t ]*$/gm, '')
    .replace(/^[\t ]*(?:>[\t ]*)+/gm, '')
    .replace(/^[\t ]*#{1,6}[\t ]+(.+?)(?:[\t ]+#+)?[\t ]*$/gm, '$1')
    .replace(/^[\t ]*[-+*][\t ]+/gm, '')
    .replace(/(?<!!)\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/(`+)([^`\n]+)\1/g, '$2')
    .replace(/(\*{2,3}|_{2,3})(?=\S)([^\n]+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![A-Za-z0-9*])\*(?=\S)([^*\n]*?\S)\*(?![A-Za-z0-9*])/g, '$1')
    .replace(/(?<![A-Za-z0-9_])_(?=[^\s{\d])([^_\n]*?\S)_(?![A-Za-z0-9_])/g, '$1')
  if (withoutMarkdown !== text) detectedFormats.push('markdown')
  text = withoutMarkdown.replace(/^[\t ]*(\d+)[.)、][\t ]+/gm, '($1) ')

  const withoutWord = text.replace(/[\u200B\u2060\uFEFF]/g, '').replaceAll('＝', '=')
    .replace(/[－—−]/g, '-').replaceAll('∘', '°')
    .replace(/[₀-₉]/g, digit => String('₀₁₂₃₄₅₆₇₈₉'.indexOf(digit)))
  const word = withoutWord !== text
  text = withoutWord

  const withoutLatex = translateGroups(text
    .replace(/\$\$([\s\S]*?)\$\$|(?<!\\)\$([^$\n]+)\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)/g,
      (_match, display, inline, bracket, paren) => display ?? inline ?? bracket ?? paren)
    .replace(/\\(?:left|right)\./g, '')
    .replace(/\\sqrt\s*([0-9A-Za-z])(?![A-Za-z0-9])/g, '\\sqrt{$1}')
    .replace(/\\([dt]?frac)\s*([0-9A-Za-z])\s*([0-9A-Za-z])(?![A-Za-z0-9])/g, '\\$1{$2}{$3}')
    .replace(/\^\s*(?:\{\s*\\circ\s*\}|\\circ(?![A-Za-z]))/g, '°')
    .replace(/\\([A-Za-z]+|[,;:! ])/g, (match, name: string) => {
      if (Object.hasOwn(commands, name)) return commands[name]
      return /^(?:[,;:! ])$/.test(name) ? '' : match
    }))
    .replace(/\\([{}])/g, '$1')
    .replace(/([A-Z])_(?:\{\s*(\d+)\s*\}|(\d+))/g, (_match, point, braced, plain) => point + (braced ?? plain))
    .replace(/([A-Z]\d*)\s*\^\s*(?:\{\s*\\prime\s*\}|\\prime(?![A-Za-z]))/g, "$1'")
  if (withoutLatex !== text) detectedFormats.push('latex')
  if (word) detectedFormats.push('word')
  text = withoutLatex.replaceAll('′', "'").replace(/(?<!:)\/{2}(?!\/)/g, '∥').replace(/(\d)\s*·\s*(?=√)/g, '$1')
    .replace(/[\t ]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
  return { text, detectedFormats }
}

export function cleanMathForMatching(raw: string): string {
  return normalizeProblemText(raw).text.replace(/\s/g, '')
}
