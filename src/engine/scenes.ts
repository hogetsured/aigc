import { add, distance, formatCoordinates, lerp, scale, solveFoldingScene, solvePolyhedronSection, solveSphereScene, vec } from './geometryEngine.ts'
import type { CustomPolyhedronResult, HighlightTargets, Edge, FoldingResult, Polyhedron, SectionResult, SphereResult, Vec3, VertexDictionary } from './geometryEngine.ts'

export type SceneKind = 'section' | 'folding' | 'sphere' | 'custom_polyhedron'
export type CameraPreset = 'reset' | 'front' | 'top' | 'side' | 'iso' | 'demo'
export type CameraView = CameraPreset
export interface AuxiliaryLine { from: string | Vec3; to: string | Vec3; label?: string; color?: string; labelOffset?: Vec3 }
/** Positions/targets are textbook mathematical coordinates, never raw Three.js coordinates.
 * id must change to replay a directive; omitted arrays preserve the current overlays, [] clears them.
 */
export interface DirectorDirective {
  id: number
  cameraPreset?: CameraPreset
  cameraPosition?: Vec3
  cameraTarget?: Vec3
  highlightPoints?: readonly string[]
  drawAuxLines?: readonly AuxiliaryLine[]
  setParamValue?: number
  toggleAxes?: boolean
  toggleNormals?: boolean
  highlightPlanes?: readonly ('plane1' | 'plane2')[]
  highlightFaces?: readonly string[]
  highlightCustomPlanes?: readonly (readonly string[])[]
  clearOverlays?: boolean
  durationMs?: number
  showCompletionBox?: boolean
}
export interface SceneModel {
  id: string
  kind: SceneKind
  value: number
  title: string
  subtitle: string
  parameter: { label: string; symbol: string; min: number; max: number; step: number; unit: string; location: string }
  polyhedron: Polyhedron
  points: VertexDictionary
  movingNames: readonly string[]
  originName: string
  origin: Vec3
  center: Vec3
  section?: SectionResult
  folding?: FoldingResult
  movingDihedral?: { label: string; angle?: Pick<FoldingResult, 'hingeMidpoint' | 'arms' | 'angleArc' | 'dihedralDegrees'> }
  sphere?: SphereResult
  custom?: CustomPolyhedronResult
  customTargets?: HighlightTargets
  sphereOpacity?: number
  featureLines?: readonly { from: string; to: string; color?: string }[]
  status: string
  tags: string[]
  statement: string
  formula: string
  guidance: string
  demo: Omit<DirectorDirective, 'id'>
}
export const CUBE: Polyhedron = {
  vertices: { D: vec(0, 0, 0), A: vec(2, 0, 0), B: vec(2, 2, 0), C: vec(0, 2, 0), D1: vec(0, 0, 2), A1: vec(2, 0, 2), B1: vec(2, 2, 2), C1: vec(0, 2, 2) },
  edges: [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'A'], ['A1', 'B1'], ['B1', 'C1'], ['C1', 'D1'], ['D1', 'A1'], ['A', 'A1'], ['B', 'B1'], ['C', 'C1'], ['D', 'D1']],
  faces: [['A', 'D', 'C', 'B'], ['A1', 'B1', 'C1', 'D1'], ['A', 'B', 'B1', 'A1'], ['B', 'C', 'C1', 'B1'], ['C', 'D', 'D1', 'C1'], ['D', 'A', 'A1', 'D1']],
}
export const SECTION_STOPS = [
  { value: 0, label: '五边形' }, { value: 0.25, label: '正六边形' },
  { value: 0.5, label: '梯形' }, { value: 0.75, label: '矩形' }, { value: 1, label: '三角形' },
] as const
export function solveTestSection(t: number) {
  const { A, B, D, C1, A1 } = CUBE.vertices
  const M = lerp(A, B, 0.5), N = lerp(A, D, 0.5), P = lerp(C1, A1, t)
  return { points: { ...CUBE.vertices, M, N, P }, section: solvePolyhedronSection(CUBE, { kind: 'points', points: [M, N, { kind: 'lerp', u: 'C1', v: 'A1', t }] }) }
}

function completeEdges(names: string[]): Edge[] {
  return names.flatMap((name, i) => names.slice(i + 1).map(other => [name, other] as Edge))
}
export function createSceneModel(tab: number, parameter: number): SceneModel {
  if (tab === 1) {
    const points = { B: vec(0, 2, 0), C: vec(0, 0, 0), A: vec(2, 1, 0), P: vec(2, 1, 0) }
    const folding = solveFoldingScene({ points, movingPoints: ['P'], hinge: [points.B, points.C], fixedReference: points.A, angleDegrees: parameter, movingReference: 'P' })
    return {
      id: 'hinge-triangles', kind: 'folding', value: parameter, title: '平面翻折 · 二面角', subtitle: '绕折痕 BC 翻折，在空间里追踪平面角。',
      parameter: { label: '翻折二面角', symbol: 'θ', min: 0, max: 180, step: 0.5, unit: '°', location: '绕折痕 BC' },
      polyhedron: { vertices: folding.points, edges: [['A', 'B'], ['B', 'C'], ['C', 'A'], ['B', 'P'], ['C', 'P']], faces: [['A', 'B', 'C'], ['P', 'B', 'C']] },
      points: { ...folding.points, H: folding.hingeMidpoint }, movingNames: ['P'], originName: 'O = C', origin: points.C, center: vec(0, 1, 0.8), folding,
      status: `${folding.dihedralDegrees.toFixed(1)}°`, tags: ['Rodrigues 旋转', '半圆弧轨迹'],
      statement: '以 BC 为折痕，将三角形 PBC 从与三角形 ABC 重合的位置翻起。P 到折痕的距离为 2，θ 为两条垂直于 BC 的射线夹角，观察 θ 从 0° 到 180° 的变化。',
      formula: String.raw`\theta=\arccos\frac{\vec{u}\cdot\vec{v}}{|\vec{u}||\vec{v}|}`,
      guidance: '先看折痕中点 H：两条高亮臂都垂直于 BC，因此它们的夹角就是二面角的平面角。半圆轨迹来自绕轴旋转计算。',
      demo: { cameraPreset: 'demo', setParamValue: 90, toggleAxes: true, highlightPoints: ['P', 'B', 'C', 'H'], drawAuxLines: [{ from: 'A', to: 'P', label: '连接 AP' }] },
    }
  }
  if (tab === 2) {
    const vertices = { A: vec(0, 0, 0), B: vec(2, 0, 0), C: vec(0, 2, 0), S: vec(0, 0, 2) }
    const sphere = solveSphereScene({ vertices, baseFace: ['A', 'B', 'C'], completeRightTetrahedron: true })
    const points = { ...vertices, O: sphere.center, O1: sphere.baseCenter }
    return {
      id: 'right-tetrahedron-sphere', kind: 'sphere', value: parameter, title: '外接球 · 补形定位', subtitle: '三条两两垂直的棱，决定一个唯一的外接球。',
      parameter: { label: '球面显示强度', symbol: 's', min: 0, max: 1, step: 0.01, unit: '', location: '球心 O(1,1,1)' },
      polyhedron: { vertices, edges: completeEdges(Object.keys(vertices)), faces: [['A', 'B', 'C'], ['A', 'B', 'S'], ['A', 'C', 'S'], ['B', 'C', 'S']] },
      points, movingNames: [], originName: 'A', origin: vertices.A, center: vec(1, 1, 1), sphere,
      status: `R = ${sphere.radius.toFixed(3)}`, tags: ['三棱锥补成长方体', '球心与底面圆心'],
      statement: '在三棱锥 S-ABC 中，AB、AC、AS 两两垂直且长度均为 2。求外接球球心 O 与半径 R，O₁ 为底面 ABC 的外接圆圆心。将三棱锥补形为棱长 2 的正方体。',
      formula: String.raw`R^2=OO_1^2+O_1A^2=1+2=3`,
      guidance: 'O 位于底面外接圆圆心的法线上。高亮的 OO₁A 在 O₁ 处为直角；虚线长方体的八个顶点由三条正交棱的向量和构造。',
      demo: { cameraPreset: 'demo', highlightPoints: ['O', 'O1', 'A'], drawAuxLines: [{ from: 'O', to: 'O1', label: 'OO₁ = 1', labelOffset: vec(0, 0.4, 0.1) }, { from: 'O1', to: 'A', label: 'O₁A = √2', labelOffset: vec(0.2, 0, -0.2) }, { from: 'O', to: 'A', label: 'R = √3', labelOffset: vec(-0.3, -0.35, 0.15) }], toggleAxes: true, setParamValue: 0.65 },
    }
  }
  const { points, section } = solveTestSection(parameter)
  return {
    id: 'cube-mnp', kind: 'section', value: parameter, title: tab === 3 ? '题干建模 · 标准母题' : '正方体 · 动点截面',
    subtitle: '固定 M、N，沿顶面对角线 C₁A₁ 移动 P，观察真实截面。',
    parameter: { label: '动点参数', symbol: 't', min: 0, max: 1, step: 0.001, unit: '', location: '对角线 C₁A₁' },
    polyhedron: CUBE, points, movingNames: ['P'], originName: 'D', origin: CUBE.vertices.D, center: vec(1, 1, 1), section,
    status: section.shape, tags: ['棱长 2 · 原点 D', `平面 MNP · ${section.shape}`],
    statement: '在棱长为 2 的正方体 ABCD-A₁B₁C₁D₁ 中，M、N 分别为 AB、AD 的中点，P=(1−t)C₁+tA₁，0≤t≤1。求平面 MNP 与正方体的截面。',
    formula: String.raw`x-y+\left(\frac32-2t\right)z=1`,
    guidance: `以 D 为原点，DA、DC、DD₁ 分别为 x、y、z 轴。M(2,1,0)、N(1,0,0)，P(2t,2−2t,2)。当前 ${section.shape} 有 ${section.vertices.length} 个顶点，面积由空间鞋带公式计算。`,
    demo: { cameraPreset: 'demo', cameraPosition: vec(6, -3, 7), cameraTarget: vec(1, 1, 1), setParamValue: 0.25, toggleAxes: true, highlightPoints: ['M', 'N', 'P'], drawAuxLines: [{ from: 'C1', to: 'A1', label: 'P 的运动路径 C₁A₁', color: '#FBBF24' }, { from: 'M', to: 'N', label: '平面与底面的交线 MN' }] },
  }
}

export function coordinateLabel(name: string, point: Vec3, origin: Vec3) {
  const displayName = name.replace(/1/g, '₁')
  return `${displayName}${formatCoordinates(add(point, scale(origin, -1)))}`
}
export function sectionSummary(section: SectionResult) {
  return `${section.shape} · S=${section.area.toFixed(4)} · L=${section.perimeter.toFixed(4)}`
}
export function validateScene(model: SceneModel) {
  return Object.values(model.points).every(point => Number.isFinite(distance(point, model.center)))
}
