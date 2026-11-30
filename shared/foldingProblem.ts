import type { DslFixedPoint, DslFoldingMode, SceneDSL } from '../src/engine/sceneDsl.ts'
import { cleanMathForMatching, mathNumberPattern, readMathNumber } from './problemNormalizer.ts'

const num = `(${mathNumberPattern})`
const scalar = (s: string, label: string) => {
  const match = s.match(new RegExp('(?<![A-Z])' + label + '(?:=|为|等于)' + num + '(?![0-9.A-Z√*/])'))
  const value = match ? readMathNumber(match[1]) : NaN
  return Number.isFinite(value) ? value : undefined
}

/** Keep relation detection independent of a particular problem or its numeric answers. */
export function foldingFacts(statement: string) {
  const s = cleanMathForMatching(statement).replace(/[·×]/g, '*')
  const foldedVertex = s.match(/(?:至|到|成)(?:△|三角形)?([A-Z]\d*'?)(?:BD|DB)(?:的位置|的位置上|中|，|。)/)?.[1]
  const folded = foldedVertex ?? 'A'
  const length = scalar(s, '(?:' + folded + 'C|C' + folded + ')')
  const foldDistance = length === undefined ? undefined : { to: 'C' as const, length }

  const fixedPoints: DslFixedPoint[] = []
  for (const [, n, a, b] of s.matchAll(/点([A-Z]\d*'?)在(?:边|棱|线段)([A-Z]\d*'?)([A-Z]\d*'?)上/g)) {
    const ab = '(?:' + a + b + '|' + b + a + ')'
    const ratio = (endpoint: string) => {
      const sub = '(?:' + endpoint + n + '|' + n + endpoint + ')'
      const reciprocal = s.match(new RegExp(ab + '=' + num + '\\*?' + sub))
      if (reciprocal) return 1 / readMathNumber(reciprocal[1])
      const direct = s.match(new RegExp(sub + '=' + num + '\\*?' + ab))
      if (direct) return readMathNumber(direct[1])
      const divided = s.match(new RegExp(sub + '=' + ab + '/' + num))
      return divided ? 1 / readMathNumber(divided[1]) : undefined
    }
    const from = ratio(a), to = ratio(b)
    if (from !== undefined || to !== undefined) fixedPoints.push({ name: n, kind: 'lerp', from: a, to: b, t: from ?? 1 - to! })
  }
  const motion = s.match(/(?:在线段|在棱|在边)([A-Z]\d*'?)([A-Z]\d*'?)上(?:是否)?(?:存在|有)点([A-Z]\d*'?)/)
  const directMotion = s.match(/(?:动点|点)([A-Z]\d*'?)(?:在|沿)(?:线段|棱|边)([A-Z]\d*'?)([A-Z]\d*'?)(?:上)?(?:运动|移动)/)
  const movingPoint: SceneDSL['movingPoint'] = motion ? { name: motion[3], kind: 'lerp', from: motion[1], to: motion[2] } :
    directMotion ? { name: directMotion[1], kind: 'lerp', from: directMotion[2], to: directMotion[3] } : undefined
  const angle = s.match(/二面角([A-Z]\d*'?)-(?:BD|DB)-C(?:(?:的大小)?为|是|=)(\d+(?:\.\d+)?)°?/)
  const angleTarget = angle ? { point: angle[1], degrees: Number(angle[2]) } : undefined
  const proof = s.match(/(?:求证|证明)[：:]?([A-Z]\d*'?)([A-Z]\d*'?)⊥([A-Z]\d*'?)([A-Z]\d*'?)/)
  const perpendicular: DslFoldingMode['perpendicular'] = proof ? [[proof[1], proof[2]], [proof[3], proof[4]]] : undefined
  return { width: scalar(s, '(?:AB|BA|CD|DC)'), depth: scalar(s, '(?:AD|DA|BC|CB)'), foldedVertex, foldDistance, fixedPoints, movingPoint, angleTarget, perpendicular }
}

export function validateFoldingProblem(dsl: SceneDSL, statement: string) {
  const facts = foldingFacts(statement)
  if (dsl.mode.kind !== 'folding') throw new Error('题干要求保留沿 BD 翻折的构造。')
  const { mode } = dsl
  const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(b))
  if (dsl.geometry.type === 'rectangle' && ((facts.width !== undefined && !near(dsl.geometry.width, facts.width)) ||
    (facts.depth !== undefined && !near(dsl.geometry.depth, facts.depth)))) throw new Error('矩形边长与题设不一致。')
  if (facts.foldedVertex && mode.foldedVertex !== facts.foldedVertex) throw new Error('翻折后顶点名称与题设不一致。')
  if (facts.foldDistance && !near(mode.foldDistance?.length, facts.foldDistance.length)) throw new Error('未保留确定折叠姿态的已知距离。')
  if (facts.movingPoint) {
    const { name, from, to } = facts.movingPoint
    if (dsl.movingPoint?.name !== name || dsl.movingPoint.from !== from || dsl.movingPoint.to !== to) throw new Error('动点名称、端点或参数方向与题设不一致。')
    if (dsl.parameter.min !== 0 || dsl.parameter.max !== 1) throw new Error('动点须遍历题设线段的全部位置。')
  }
  if (facts.angleTarget && (mode.angleTarget?.point !== facts.angleTarget.point || !near(mode.angleTarget.degrees, facts.angleTarget.degrees))) throw new Error('未保留所求的二面角。')
  for (const fixed of facts.fixedPoints) {
    const actual = dsl.fixedPoints.find(p => p.name === fixed.name)
    const same = actual?.from === fixed.from && actual.to === fixed.to && near(actual.t, fixed.t)
    const reverse = actual?.from === fixed.to && actual.to === fixed.from && near(actual.t, 1 - fixed.t)
    if (!same && !reverse) throw new Error('题设比例点 ' + fixed.name + ' 的边或分点比例有误。')
  }
  const sortedLines = (lines: NonNullable<DslFoldingMode['perpendicular']>) => lines.map(pair => [...pair].sort().join()).sort().join('|')
  if (facts.perpendicular && (!mode.perpendicular || sortedLines(mode.perpendicular) !== sortedLines(facts.perpendicular))) throw new Error('未保留题设要求检验垂直的直线。')
}
