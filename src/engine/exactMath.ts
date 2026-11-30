import type { Vec3 } from './geometryEngine.ts'

const EPS = 1e-9
const RADICANDS = [2, 3, 5, 6, 7, 10, 11, 13, 14, 15, 17, 19, 21, 22, 26, 29, 30].map(d => ({ d, root: Math.sqrt(d) }))
const RADICAL_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16]
const FRACTION_DENOMINATORS = [2, 3, 4, 5, 6]
const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉'

interface RecognitionOptions { unit?: string; allowFractions?: boolean }
interface NumberOptions extends RecognitionOptions { digits?: number; inline?: boolean }
type ExactValue = { exact: true; latex: string; unicode: string } | { exact: false }
const unrecognized = { exact: false } as const

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b]
  return a
}

function matchNumerator(value: number, q: number, root: number, max: number) {
  const p = Math.round(value * q / root)
  return p >= 1 && p <= max && gcd(p, q) === 1 && Math.abs(value - p / q * root) < EPS ? p : 0
}

function ratio(sign: string, numerator: string, unicode: string, denominator: number): ExactValue {
  return {
    exact: true,
    latex: sign + (denominator === 1 ? numerator : `\\tfrac{${numerator}}{${denominator}}`),
    unicode: sign + (denominator === 1 ? unicode : `${unicode}/${denominator}`),
  }
}

export function recognizeExactValue(value: number, { unit, allowFractions = true }: RecognitionOptions = {}): ExactValue {
  if (!Number.isFinite(value)) return unrecognized
  const integer = Math.round(value)
  if (unit === '°') {
    const halfSteps = Math.round(value * 2)
    const integerMatch = Math.abs(value - integer) < EPS
    if (!integerMatch && !(Math.abs(value * 2 - halfSteps) < EPS)) return unrecognized
    const angle = integerMatch ? integer : halfSteps / 2
    return { exact: true, latex: `${angle}^\\circ`, unicode: `${angle}°` }
  }
  if (Math.abs(value - integer) < EPS) return { exact: true, latex: String(integer), unicode: String(integer) }

  const magnitude = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  for (const q of RADICAL_DENOMINATORS) {
    for (const { d, root } of RADICANDS) {
      const p = matchNumerator(magnitude, q, root, 24)
      if (p) {
        const coefficient = p === 1 ? '' : String(p)
        return ratio(sign, `${coefficient}\\sqrt{${d}}`, `${coefficient}√${d}`, q)
      }
    }
  }
  if (allowFractions) {
    for (const q of FRACTION_DENOMINATORS) {
      const p = matchNumerator(magnitude, q, 1, 25)
      if (p) return ratio(sign, String(p), String(p), q)
    }
  }
  return unrecognized
}

function unitLatex(unit?: string) {
  if (unit === '°') return '^\\circ'
  if (!unit) return ''
  return `\\,\\text{${unit.replace(/[\\{}%$#&_~^]/g, char => `\\${char}`)}}`
}

export function formatExactNumberLatex(value: number, { unit, digits = 4, inline = true, allowFractions }: NumberOptions = {}) {
  const reading = recognizeExactValue(value, { unit, allowFractions })
  const decimal = value.toFixed(12) + (unit ?? '')
  if (!reading.exact) return { exact: false, latex: `\\approx ${value.toFixed(digits)}${unitLatex(unit)}`, tooltip: decimal }
  const latex = inline ? reading.latex : reading.latex.replace('\\tfrac', '\\frac')
  return {
    exact: true,
    latex: `=${latex}${unit === '°' ? '' : unitLatex(unit)}`,
    tooltip: `精确值 ${reading.unicode}${unit === '°' ? '' : unit ?? ''} ≈ ${decimal}`,
  }
}

export function formatPointNameLatex(name: string) {
  if (name === 'O_sphere') return String.raw`O'`
  return name.replaceAll('′', "'").replace(/[₀-₉]/g, char => String(SUBSCRIPTS.indexOf(char))).replace(/([A-Za-z])_?(\d+)/g, '$1_{$2}')
}

function coordinateParts(point: Vec3, digits: number, notation: 'latex' | 'unicode') {
  return [point.x, point.y, point.z].map(value => {
    const reading = recognizeExactValue(value)
    return reading.exact ? reading[notation] : String(Number(value.toFixed(digits)))
  })
}

export function formatExactCoordinateLatex(name: string, point: Vec3, digits = 4) {
  const parts = coordinateParts(point, digits, 'latex')
  const label = formatPointNameLatex(name)
  const body = parts.join(',\\,')
  return parts.some(part => part.includes('\\tfrac'))
    ? `${label}${label ? '\\!' : ''}\\left(${body}\\right)`
    : `${label}(${body})`
}

export function formatExactCoordinateUnicode(point: Vec3, digits = 3) {
  return `(${coordinateParts(point, digits, 'unicode').join(', ')})`
}
