import { checkSurfaceConnection, distance, lerp } from './geometryEngine.ts'
import type { SurfaceConnectionResult, VertexDictionary } from './geometryEngine.ts'
import type { SceneModel } from './scenes.ts'
import { formatPointNameLatex } from './exactMath.ts'

export interface StudentLine { id: number; from: string; to: string }
export interface StudentAttempt extends StudentLine { result: SurfaceConnectionResult; sceneId: string; parameterValue: number }
const SYNTHETIC_POINT = /^([IK])((?:[A-Z]\d*'?){2})$/
const SUBSCRIPT_MAP = '₀₁₂₃₄₅₆₇₈₉'
const DIGIT_FROM_SUBSCRIPT: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' }
export const formatSubscripts = (text: string) => text === 'O_sphere' ? 'O′' : text
  .replace(/([A-Za-z])(\d+)/g, (_, letter: string, digits: string) => letter + digits.replace(/\d/g, digit => SUBSCRIPT_MAP[Number(digit)]))
  .replace(/(?<=[A-Z\d₀-₉])'/g, '′')
const normalizeSyntheticCandidate = (raw: string) => raw.replaceAll('′', "'").replace(/[{} _]/g, '').replace(/[₀-₉]/g, ch => DIGIT_FROM_SUBSCRIPT[ch] ?? ch)
const latexSubscripts = (text: string) => formatPointNameLatex(text).replace(/_\{(\d)\}(?!')/g, '_$1')

export function parseSyntheticPoint(name: string): { kind: 'intersection' | 'midpoint'; edge: string } | null {
  const match = normalizeSyntheticCandidate(name).match(SYNTHETIC_POINT)
  if (!match) return null
  return { kind: match[1] === 'I' ? 'intersection' : 'midpoint', edge: match[2] }
}
export function formatPointDisplay(name: string): string {
  const synthetic = parseSyntheticPoint(name)
  if (!synthetic) return formatSubscripts(name)
  return `${formatSubscripts(synthetic.edge)} ${synthetic.kind === 'intersection' ? '交点' : '中点'}`
}
export function formatPointProse(name: string): string {
  const synthetic = parseSyntheticPoint(name)
  if (!synthetic) return `$${latexSubscripts(name)}$`
  return `棱 $${latexSubscripts(synthetic.edge)}$ ${synthetic.kind === 'intersection' ? '交点' : '中点'}`
}
export function formatLineLabel(from: string, to: string): string {
  const a = parseSyntheticPoint(from), b = parseSyntheticPoint(to)
  if (!a && !b) return `${formatSubscripts(from)}${formatSubscripts(to)}`
  if (a?.kind === 'intersection' && b?.kind === 'intersection') return `${formatSubscripts(a.edge)}–${formatSubscripts(b.edge)} 截面线`
  return `${formatPointDisplay(from)}—${formatPointDisplay(to)}`
}
export function humanizeSyntheticPointIds(text: string, knownPointNames: readonly string[], mode: 'prose' | 'plain' = 'prose'): string {
  const known = new Set(knownPointNames.filter(name => parseSyntheticPoint(name) !== null).map(normalizeSyntheticCandidate))
  if (!known.size) return text
  const format = mode === 'plain' ? formatPointDisplay : formatPointProse
  const token = String.raw`([IK]_?\{?(?:[A-Z](?:_?\{?[0-9₀-₉]+\}?)?['′]?){2}\}?)`
  const wrapped = new RegExp(`\\$${token}\\$`, 'g')
  const bare = new RegExp(`(?<![A-Za-z0-9_])${token}(?![A-Za-z0-9_'′])`, 'g')
  const replace = (full: string, candidate: string) => {
    const normalized = normalizeSyntheticCandidate(candidate)
    return known.has(normalized) ? format(normalized) : full
  }
  return text.replace(wrapped, replace).replace(bare, replace)
}
export function formatCanvasLabel(text: string): string {
  const replaced = text.replace(/(?<![A-Za-z0-9_])([IK](?:[A-Z][0-9₀-₉]*['′]?){2})(?![A-Za-z0-9_'′])/g, (_, token: string) => formatPointDisplay(token))
  return formatSubscripts(replaced)
}
/** Stable edge-based identifiers survive parameter changes; vanished intersections disappear safely. */
export function selectablePoints(model: SceneModel): VertexDictionary {
  const points = { ...model.points }
  const add = (name: string, point: VertexDictionary[string]) => { if (!Object.values(points).some(p => distance(p, point) < 1e-8)) points[name] = point }
  for (const [a, b] of model.polyhedron.edges) add(`K${[a, b].sort().join('')}`, lerp(model.points[a], model.points[b], .5))
  for (const vertex of model.section?.vertices ?? []) add(`I${[...vertex.sourceEdges[0]].sort().join('')}`, vertex.point)
  return points
}
export function evaluateStudentLine(model: SceneModel, line: Pick<StudentLine, 'from' | 'to'>): SurfaceConnectionResult {
  const points = selectablePoints(model)
  if (!Object.hasOwn(points, line.from) || !Object.hasOwn(points, line.to)) throw new Error('所选交点已改变，请重新选点。')
  return checkSurfaceConnection(model.polyhedron, points[line.from], points[line.to], model.section)
}
