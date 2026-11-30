type Variables = Readonly<Record<string, number>>
type UnaryOperator = '+' | '-'
type BinaryOperator = UnaryOperator | '*' | '/' | '^'
type Node = { kind: 'number'; value: number } | { kind: 'variable'; name: string }
  | { kind: 'unary'; operator: UnaryOperator; operand: Node }
  | { kind: 'binary'; operator: BinaryOperator; left: Node; right: Node }
  | { kind: 'call'; name: FunctionName; args: Node[] }

const functions = {
  sqrt: (value: number) => Math.sqrt(value > -1e-11 && value < 0 ? 0 : value),
  abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan, exp: Math.exp,
  // Both spellings denote the natural logarithm.
  ln: Math.log, log: Math.log,
  max: Math.max, min: Math.min, hypot: Math.hypot,
}
type FunctionName = keyof typeof functions
type Token = { kind: 'number'; value: number } | { kind: 'identifier'; name: string }
  | { kind: BinaryOperator | '(' | ')' | ',' | 'end' }
const reservedNames = new Set(['__proto__', 'prototype', 'constructor', 'window', 'globalThis', 'global', 'self', 'document', 'process', 'eval', 'Function'])

function tokenize(source: string): Token[] {
  const normalized = source.replaceAll('θ', 'theta').replaceAll('π', 'pi')
    .replace(/[−–]/g, '-').replace(/[×·]/g, '*').replaceAll('÷', '/')
  const tokens: Token[] = []
  // Discard whitespace between tokens while keeping identifier boundaries, as in r cos(theta).
  for (const match of normalized.matchAll(/\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_][a-zA-Z_0-9]*|./gs)) {
    const value = match[0]
    if (/^\s/.test(value)) continue
    if (/^(?:\d|\.\d)/.test(value)) {
      const number = Number(value)
      if (!Number.isFinite(number)) throw new Error('表达式中的数值必须有限。')
      tokens.push({ kind: 'number', value: number })
    } else if (/^[a-zA-Z_]/.test(value)) {
      tokens.push({ kind: 'identifier', name: value })
    } else if ('+-*/^(),'.includes(value)) {
      tokens.push({ kind: value as BinaryOperator | '(' | ')' | ',' })
    } else throw new Error('表达式含有不允许的字符。')
  }
  return [...tokens, { kind: 'end' }]
}

export interface CompiledSurfaceExpr {
  (variables?: Variables): number
  readonly variables: readonly string[]
}

export function compileSurfaceExpr(raw: string, allowedVars: readonly string[]): CompiledSurfaceExpr {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 160) throw new Error('表达式须包含 1 至 160 个字符。')
  const tokens = tokenize(raw)
  const allowed = new Set(allowedVars)
  const variables = new Set<string>()
  let index = 0, nodes = 0
  const peek = () => tokens[index].kind
  const take = (kind: Token['kind']) => {
    if (peek() !== kind) return false
    index++
    return true
  }
  const expect = (kind: Token['kind']) => {
    if (!take(kind)) throw new Error(kind === ')' ? '表达式缺少右括号。' : '表达式含有多余的符号。')
  }
  const count = (node: Node) => {
    if (++nodes > 120) throw new Error('表达式超过 120 个语法节点。')
    return node
  }

  function primary(): Node {
    if (take('(')) {
      const node = sum()
      expect(')')
      return node
    }
    const token = tokens[index++]
    if (token.kind === 'number') return count(token)
    if (token.kind !== 'identifier') throw new Error('表达式缺少数值、变量或函数。')
    const { name } = token
    if (name === 'pi' || name === 'e') return count({ kind: 'number', value: name === 'pi' ? Math.PI : Math.E })
    if (Object.hasOwn(functions, name)) {
      if (!take('(')) throw new Error(`函数 ${name} 需要括号。`)
      const args = [sum()]
      while (take(',')) args.push(sum())
      expect(')')
      if (args.length > 1 && name !== 'min' && name !== 'max' && name !== 'hypot') throw new Error(`函数 ${name} 只接受一个参数。`)
      return count({ kind: 'call', name: name as FunctionName, args })
    }
    if (reservedNames.has(name) || !allowed.has(name)) throw new Error(`表达式含有不允许的标识符 ${name}。`)
    variables.add(name)
    return count({ kind: 'variable', name })
  }

  function unary(): Node {
    const operator = peek()
    if (operator === '+' || operator === '-') {
      index++
      return count({ kind: 'unary', operator, operand: unary() })
    }
    const left = primary()
    return take('^') ? count({ kind: 'binary', operator: '^', left, right: unary() }) : left
  }

  function product(): Node {
    let left = unary()
    for (;;) {
      const operator = peek()
      if (operator === '*' || operator === '/') {
        index++
        left = count({ kind: 'binary', operator, left, right: unary() })
      } else if (operator === 'identifier' || operator === '(') {
        left = count({ kind: 'binary', operator: '*', left, right: unary() })
      } else return left
    }
  }

  function sum(): Node {
    let left = product()
    for (;;) {
      const operator = peek()
      if (operator !== '+' && operator !== '-') return left
      index++
      left = count({ kind: 'binary', operator, left, right: product() })
    }
  }

  const root = sum()
  expect('end')
  return Object.assign((values: Variables = {}) => evaluate(root, values), { variables: Object.freeze([...variables]) })
}

function evaluate(node: Node, variables: Variables): number {
  switch (node.kind) {
    case 'number': return node.value
    case 'variable': {
      const value = Object.hasOwn(variables, node.name) ? variables[node.name] : NaN
      return Number.isFinite(value) ? value : NaN
    }
    case 'unary': {
      const value = evaluate(node.operand, variables)
      return node.operator === '-' ? -value : value
    }
    case 'call': {
      const args = node.args.map(arg => evaluate(arg, variables))
      if (!args.every(Number.isFinite)) return NaN
      const fn: (...values: number[]) => number = functions[node.name]
      const result = fn(...args)
      return Number.isFinite(result) ? result : NaN
    }
    case 'binary': {
      const left = evaluate(node.left, variables), right = evaluate(node.right, variables)
      if (!Number.isFinite(left) || !Number.isFinite(right)) return NaN
      let result: number
      switch (node.operator) {
        case '+': result = left + right; break
        case '-': result = left - right; break
        case '*': result = left * right; break
        case '/': result = left / right; break
        case '^': result = left ** right; break
      }
      return Number.isFinite(result) ? result : NaN
    }
  }
}

export function validateSurfaceExpr(raw: string, allowedVars: readonly string[]): void {
  compileSurfaceExpr(raw, allowedVars)
}

function legendreRule(order: number): ReadonlyArray<readonly [number, number]> {
  const pairs: Array<readonly [number, number]> = []
  for (let i = 0; i < order / 2; i++) {
    let x = Math.cos(Math.PI * (i + .75) / (order + .5))
    let derivative = 0
    for (let iteration = 0; iteration < 15; iteration++) {
      let previous = 1, value = x
      for (let k = 2; k <= order; k++) {
        const next = ((2 * k - 1) * x * value - (k - 1) * previous) / k
        previous = value
        value = next
      }
      derivative = order * (previous - x * value) / (1 - x * x)
      const correction = value / derivative
      if (Math.abs(correction) < 2e-16) break
      x -= correction
    }
    pairs.push([x, 2 / ((1 - x * x) * derivative ** 2)])
  }
  return pairs
}

const rule16 = legendreRule(16)
const rule24 = legendreRule(24)

export function integrate1D(fn: (t: number) => number, a: number, b: number, n: 16 | 24 = 24): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN
  if (a === b) return 0
  const half = b / 2 - a / 2, midpoint = a / 2 + b / 2
  let sum = 0
  for (const [node, weight] of n === 16 ? rule16 : rule24) {
    const offset = half * node
    sum += weight * (fn(midpoint - offset) + fn(midpoint + offset))
  }
  return half * sum
}

// Split at the midpoint and map each half with a quadratic change of variable.
// This regularizes square-root endpoints and common symmetric interior seams.
function integrateInterval(fn: (t: number) => number, a: number, b: number, order: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN
  if (a === b) return 0
  const half = b / 2 - a / 2
  return integrate1D(t => (fn(a + half * t * t) + fn(b - half * t * t)) * (2 * half * t), 0, 1, order === 16 ? 16 : 24)
}

export function integrate2D(fn: (u: number, v: number) => number, uMin: number, uMax: number,
  vMinFn: (u: number) => number, vMaxFn: (u: number) => number, nu = 24, nv = 24): number {
  return integrateInterval(u => integrateInterval(v => fn(u, v), vMinFn(u), vMaxFn(u), nv), uMin, uMax, nu)
}

export function integrate3D(fn: (u: number, v: number, z: number) => number, uMin: number, uMax: number,
  vMinFn: (u: number) => number, vMaxFn: (u: number) => number,
  zMinFn: (u: number, v: number) => number, zMaxFn: (u: number, v: number) => number, nu = 24, nv = 24, nz = 24): number {
  return integrate2D((u, v) => integrate1D(z => fn(u, v, z), zMinFn(u, v), zMaxFn(u, v), nz === 16 ? 16 : 24),
    uMin, uMax, vMinFn, vMaxFn, nu, nv)
}
