import { formatPointNameLatex } from './exactMath.ts'

export type MathProseToken = { kind: 'text'; text: string } | { kind: 'inline' | 'display'; latex: string }

const Greek: Record<string, string> = { α: '\\alpha', β: '\\beta', γ: '\\gamma', θ: '\\theta', φ: '\\varphi', ϕ: '\\phi', π: '\\pi' }
const functions = /^(?:arc(?:sin|cos|tan)|sin|cos|tan)$/
const variables = /^(?:[dthxyzuvsk]|xy|yz|xz|xyz|n_?[0-9₀-₉]+|z_?O)$/
const pointSequence = /^(?:[A-Z](?:_?[0-9₀-₉]+)?['′]?){1,8}$/
const productTerms = /^(?:AI|API|PPT|XYZ|HTML|CSS|DOM|SVG|UI|GPU|CPU|PDF|JSON|URL|HTTP|HTTPS|LLM|WebGL[0-9]*|[23]D|OK|I)$/
const lexemes = /[23]D(?![A-Za-z0-9_])|(?:[A-Z](?:_?[0-9₀-₉]+)?['′]?)+(?![A-Za-z0-9_₀-₉])|[A-Za-z][A-Za-z0-9_₀-₉]*|\d+(?:\.\d+)?|[αβγθφϕπ]|\/\/|[=＝≈≠<>≤≥⊥⟂∥∈∉+−\-·×*/√°²³^∠△()[\],|]/g
const explicitMath = /(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$|(?<!\\)\\\[[\s\S]+?(?<!\\)\\\]|(?<!\\)\$(?:\\[^\r\n]|[^\\$\r\n])+?\$|(?<!\\)\\\((?:(?!\\\))[^\r\n])+?\\\)/g
const relation: Record<string, string> = {
  '=': '=', '＝': '=', '≈': '\\approx', '≠': '\\ne', '<': '<', '>': '>', '≤': '\\le', '≥': '\\ge',
  '⊥': '\\perp', '⟂': '\\perp', '∥': '\\parallel', '//': '\\parallel', '∈': '\\in', '∉': '\\notin',
}
const binary: Record<string, string> = { '+': '+', '-': '-', '−': '-', '·': '\\cdot', '×': '\\times', '*': '\\cdot' }

interface Lexeme { text: string; start: number; end: number }
interface Expression { latex: string; math: boolean; body?: string; fraction?: boolean }

function nameLatex(word: string): string | undefined {
  if (Object.hasOwn(Greek, word)) return Greek[word]
  if (productTerms.test(word)) return undefined
  if (word === 'zO' || word === 'z_O') return 'z_O'
  if (pointSequence.test(word) || variables.test(word)) return formatPointNameLatex(word)
}

class ProseExpression {
  cursor: number
  private depth = 0
  private readonly tokens: Lexeme[]

  constructor(tokens: Lexeme[], start: number) {
    this.tokens = tokens
    this.cursor = start
  }

  private peek() {
    return this.tokens[this.cursor]?.text ?? ''
  }

  expression(): Expression | undefined {
    const left = this.sum()
    if (!left) return
    let result = left
    while (Object.hasOwn(relation, this.peek())) {
      const op = this.tokens[this.cursor++].text
      const right = this.sum()
      if (!right) {
        const next = this.tokens[this.cursor]
        // A vertical/parallel relation can end immediately before a Chinese plane label.
        if (['⊥', '⟂', '∥', '//'].includes(op) && !next) return { latex: `${result.latex} ${relation[op]}`, math: true }
        this.cursor--
        break
      }
      result = { latex: `${result.latex} ${relation[op]} ${right.latex}`, math: true }
    }
    return result
  }

  private sum() {
    return this.chain(() => this.product(), ['+', '-', '−'])
  }

  private product() {
    return this.chain(() => this.quotient(), ['·', '×', '*'])
  }

  private chain(read: () => Expression | undefined, operators: string[]): Expression | undefined {
    let left = read()
    if (!left) return
    while (operators.includes(this.peek())) {
      if (this.peek() === '·' && (this.peekGap() || this.tokens[this.cursor].end !== this.tokens[this.cursor + 1]?.start)) break
      const op = this.tokens[this.cursor++].text
      const right = read()
      if (!right) { this.cursor--; break }
      left = { latex: `${left.latex} ${binary[op]} ${right.latex}`, math: true }
    }
    return left
  }

  private quotient(): Expression | undefined {
    const start = this.cursor
    const sign = ['+', '-', '−'].includes(this.tokens[start]?.text) ? binary[this.tokens[this.cursor++].text] : ''
    let left = this.factors()
    if (!left) { this.cursor = start; return }
    while (this.peek() === '/') {
      this.cursor++
      const right = this.factors()
      if (!right) { this.cursor--; break }
      left = { latex: `\\tfrac{${left.body ?? left.latex}}{${right.body ?? right.latex}}`, math: true, fraction: true }
    }
    return sign ? { latex: sign + left.latex, math: left.math } : left
  }

  private factors(): Expression | undefined {
    let left = this.atom()
    if (!left) return
    while (!this.peekGap() && !['|', '∠', '△', ',', '['].includes(this.peek())) {
      if (left.body && !left.math) break
      const right = this.atom()
      if (!right) break
      left = { latex: `${left.latex} ${right.latex}`, math: left.math || right.math }
    }
    return left
  }

  private peekGap() {
    return this.tokens[this.cursor]?.start !== this.tokens[this.cursor - 1]?.end
  }

  private atom(): Expression | undefined {
    const start = this.cursor
    const word = this.tokens[this.cursor++]?.text ?? ''
    const name = nameLatex(word)
    let result: Expression | undefined
    if (name) result = { latex: name, math: true }
    else if (/^\d/.test(word) && !productTerms.test(word)) result = { latex: word, math: false }
    else if (word === '(' || word === '[' || word === '|') result = this.group(word)
    else if (word === '√' || functions.test(word)) {
      const argument = this.nested(() => this.atom())
      if (argument) result = {
        latex: word === '√' ? `\\sqrt{${argument.body ?? argument.latex}}` : `\\${word} ${!word.startsWith('arc') && argument.fraction ? argument.body ?? argument.latex : argument.latex}`,
        math: true,
      }
    } else if (word === '∠' || word === '△') {
      const points = this.tokens[this.cursor]?.text ?? ''
      if (pointSequence.test(points) && !productTerms.test(points)) {
        this.cursor++
        result = { latex: `\\${word === '∠' ? 'angle' : 'triangle'} ${formatPointNameLatex(points)}`, math: true }
      }
    }
    if (!result) { this.cursor = start; return }
    const suffix = this.peek()
    if (suffix === '°' || suffix === '²' || suffix === '³') {
      this.cursor++
      return { latex: `${result.latex}^${{ '°': '\\circ', '²': '2', '³': '3' }[suffix]}`, math: true }
    }
    if (suffix === '^') {
      this.cursor++
      const exponent = this.nested(() => this.atom())
      if (exponent) return { latex: `${result.latex}^{${exponent.body ?? exponent.latex}}`, math: true }
      this.cursor--
    }
    return result
  }

  private nested(read: () => Expression | undefined) {
    if (this.depth >= 24) return
    this.depth++
    const result = read()
    this.depth--
    return result
  }

  private group(open: string): Expression | undefined {
    const first = this.nested(() => this.expression())
    if (!first) return
    const items = [first.latex]
    while (open !== '|' && this.peek() === ',') {
      this.cursor++
      const next = this.nested(() => this.expression())
      if (!next) return
      items.push(next.latex)
    }
    const close = open === '(' ? ')' : open === '[' ? ']' : '|'
    if (this.peek() !== close) return
    this.cursor++
    const body = items.join(',\\,')
    return { latex: `${open}${body}${close}`, math: first.math || items.length > 1 || open === '|', body: open === '(' ? body : undefined, fraction: items.length === 1 && first.fraction }
  }
}

function parseProse(text: string, output: MathProseToken[]) {
  const islands: Lexeme[][] = []
  let island: Lexeme[] = []
  let end = 0
  for (const match of text.matchAll(lexemes)) {
    const word = match[0]
    const name = nameLatex(word)
    const scalarPoint = !name && variables.test(word[0]) && pointSequence.test(word.slice(1)) && !productTerms.test(word.slice(1))
    // Only spaces can bridge math lexemes. Unknown Latin words and prose punctuation break an island.
    const opaque = /^[A-Za-z]|^[23]D$/.test(word) && !scalarPoint && !name && !functions.test(word)
    if ((opaque || /[^ \t]/.test(text.slice(end, match.index))) && island.length) {
      islands.push(island)
      island = []
    }
    end = match.index + word.length
    if (scalarPoint) {
      island.push({ text: word[0], start: match.index, end: match.index + 1 }, { text: word.slice(1), start: match.index + 1, end })
    } else if (!opaque) island.push({ text: word, start: match.index, end })
  }
  if (island.length) islands.push(island)

  let written = 0
  for (const tokens of islands) {
    for (let i = 0; i < tokens.length;) {
      const parser = new ProseExpression(tokens, i)
      const result = parser.expression()
      if (result?.math) {
        const start = tokens[i].start
        if (start > written) output.push({ kind: 'text', text: text.slice(written, start) })
        output.push({ kind: 'inline', latex: result.latex })
        written = tokens[parser.cursor - 1].end
      }
      i = Math.max(i + 1, parser.cursor)
    }
  }
  if (written < text.length) output.push({ kind: 'text', text: text.slice(written) })
}

export function tokenizeMathProse(text: string): MathProseToken[] {
  const output: MathProseToken[] = []
  let start = 0
  for (const match of text.matchAll(explicitMath)) {
    parseProse(text.slice(start, match.index), output)
    const display = match[0].startsWith('$$') || match[0].startsWith('\\[')
    const width = display || match[0].startsWith('\\(') ? 2 : 1
    output.push({ kind: display ? 'display' : 'inline', latex: match[0].slice(width, -width) })
    start = match.index + match[0].length
  }
  parseProse(text.slice(start), output)
  return output
}
