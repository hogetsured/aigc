import { CUBE } from '../engine/scenes.ts'
import type { DirectorDirective, SceneModel } from '../engine/scenes.ts'
import { add, cross, distance, dot, lerp, norm, solveFoldingScene, solvePolyhedronSection, solveSphereScene, sub, vec } from '../engine/geometryEngine.ts'
import type { Polyhedron, Vec3, VertexDictionary } from '../engine/geometryEngine.ts'
import type { PedagogyPlan, SceneDSL } from '../engine/sceneDsl.ts'

export type PresetId = 'cube-mnp' | 'cube-normal' | 'rhombus-fold' | 'altitude-fold' | 'pyramid-sphere' | 'corner-sphere'
export type GuideLevel = 1 | 2 | 3
export interface GuideStep {
  level: GuideLevel
  title: string
  question: string
  explanation: string
  formula: string
  directive: Omit<DirectorDirective, 'id'>
}
export interface ParameterStop { value: number; label: string; display?: string }
export interface Measurement { label: string; value: number; unit?: string; digits?: number }
export interface PresetDefinition {
  id: PresetId
  number: number
  tab: 0 | 1 | 2
  title: string
  shortTitle: string
  subtitle: string
  statement: string
  pedagogyPlan?: PedagogyPlan
  parameter: SceneModel['parameter'] & { default: number }
  stops: readonly ParameterStop[]
  steps: readonly [GuideStep, GuideStep, GuideStep]
  extensions: readonly [string, string]
}
export interface PresetSceneModel extends SceneModel {
  pedagogyPlan?: PedagogyPlan
  sceneDsl?: SceneDSL
  customDefinition?: PresetDefinition
  presetId: PresetId
  measurements: Measurement[]
  coordinateNames: string[]
  stops: readonly ParameterStop[]
}

const phase = (level: GuideLevel, title: string, question: string, explanation: string, formula: string, directive: Omit<DirectorDirective, 'id'>): GuideStep => ({ level, title, question, explanation, formula, directive: { durationMs: 1200, showCompletionBox: false, ...directive } })
const sectionCamera = { cameraPosition: vec(6, -3, 7), cameraTarget: vec(1, 1, 1) }

export const PRESETS: readonly PresetDefinition[] = [
  {
    id: 'cube-mnp', number: 1, tab: 0, title: '正方体动点截面全形态演变', shortTitle: '全形态演变',
    subtitle: '固定底面两点，沿 C₁A₁ 寻找截面的五个关键时刻。',
    statement: '棱长为 2 的正方体 ABCD−A₁B₁C₁D₁ 中，以 D 为原点，M(2,1,0)、N(1,0,0) 为 AB、AD 中点。P=(1−t)C₁+tA₁，t∈[0,1]，求平面 MNP 的截面与面积。',
    pedagogyPlan: {
      subQuestions: ['(1) 判定平面 MNP 的截面形状', '(2) 求截面面积'],
      givenFacts: ['正方体棱长为 2', 'M、N 分别是 AB、AD 的中点', 'P 沿 C₁A₁ 运动，t∈[0,1]'],
      axisStrategy: '以 D 为原点，DA、DC、DD₁ 分别沿 x、y、z 轴。M、N 固定在 z=0 上，先写底面交线 MN，再用 P 确定平面。',
      commonPitfalls: ['六个交点只能说明截面有六条边，判定正六边形还需核对边和角。', '按所处表面连接相邻交点，参数临界处的重复交点应合并。'],
    },
    parameter: { label: '动点参数', symbol: 't', min: 0, max: 1, step: 0.001, default: 0.25, unit: '', location: 'P ∈ C₁A₁' },
    stops: [{ value: 0, label: '五边形' }, { value: 0.25, label: '正六边形' }, { value: 0.5, label: '等腰梯形' }, { value: 0.75, label: '矩形' }, { value: 1, label: '三角形' }],
    steps: [
      phase(1, '审题识图', 'M、N 固定后，第三点如何确定截面？', '先辨认底面交线 MN，再沿顶面对角线 C₁A₁ 观察 P。将 t 移到 0，此时 P=C₁；逐棱求交得到五边形，而不是凭视觉猜形状。', String.raw`M(2,1,0),\ N(1,0,0),\ P(2t,2-2t,2)`, { cameraPreset: 'reset', setParamValue: 0, toggleAxes: false, highlightPoints: ['M', 'N', 'P'], drawAuxLines: [{ from: 'M', to: 'N', label: '底面交线 MN' }, { from: 'C1', to: 'A1', label: '动点路径' }] }),
      phase(2, '辅助构造 · 临界探索', '什么时候六条边恰好相等？', '令 t=1/4。平面法向量的三个分量绝对值相同，且经过正方体中心。引擎同时检验六边等长、六个内角相等，得到正六边形；继续拖到 1/2、3/4，会分别得到等腰梯形、矩形。', String.raw`t=\frac14:\quad S=3\sqrt3,\quad L=6\sqrt2`, { ...sectionCamera, setParamValue: 0.25, toggleAxes: false, highlightPoints: ['M', 'N', 'P'], drawAuxLines: [{ from: 'C1', to: 'A1', label: '动点路径' }, { from: 'M', to: 'N', label: '截面边 MN' }] }),
      phase(3, '论证求解 · 向量验证', '怎样用一个方程解释所有形态？', '以 D 为原点，DA、DC、DD₁ 分别为 x、y、z 轴。将 M、N、P 代入平面方程即可验证。取 t=3/4，z 的系数消失，截面成为竖直矩形，其面积为 2√2。', String.raw`x-y+\left(\frac32-2t\right)z=1`, { cameraPreset: 'iso', setParamValue: 0.75, toggleAxes: true, highlightPoints: ['D', 'M', 'N', 'P'], drawAuxLines: [{ from: 'D', to: 'A', label: 'x 轴方向' }, { from: 'D', to: 'C', label: 'y 轴方向' }, { from: 'D', to: 'D1', label: 'z 轴方向' }, { from: 'M', to: 'N', label: 'MN' }] }),
    ],
    extensions: ['比较 t=1/2 与 t=3/4：两条底边的长度何时相等？可以用两条腰相等验证“等腰梯形”。', '尝试 t=1：上底收缩为 A₁，截面为三角形，面积为 3/2。注意端点处的交点合并。'],
  },
  {
    id: 'cube-normal', number: 2, tab: 0, title: '垂直于体对角线 AC₁ 的动态截面', shortTitle: '垂直体对角线',
    subtitle: '用同一个法向量，串起正三角形与正六边形。',
    statement: '棱长为 2 的正方体中，P=(1−t)A+tC₁，t∈[0.1,0.9]。过 P 作垂直于 AC₁ 的平面。重点观察 t=1/3、1/2、2/3 的截面。',
    pedagogyPlan: {
      subQuestions: ['(1) 确定过 P 且垂直 AC₁ 的平面', '(2) 比较三个关键位置的截面'],
      givenFacts: ['正方体棱长为 2', 'P 在体对角线 AC₁ 上', '截面垂直 AC₁，观察 t=1/3、1/2、2/3'],
      axisStrategy: '以 D 为原点，沿 DA、DC、DD₁ 建系，用 AC₁ 的方向写出法向量。移动 P 时只改平面方程的常数项。',
      commonPitfalls: ['AC₁ 是截面法线方向，不能把 AC₁ 当作截面内的线。', '侧边的两处截面可用中心对称比较，只有中心六边形满足正六边形条件。'],
    },
    parameter: { label: '对角线参数', symbol: 't', min: 0.1, max: 0.9, step: 0.001, default: 0.5, unit: '', location: 'P ∈ AC₁' },
    stops: [{ value: 1 / 3, display: '1/3', label: '正三角形' }, { value: 0.5, label: '正六边形' }, { value: 2 / 3, display: '2/3', label: '正三角形' }],
    steps: [
      phase(1, '审题识图', '垂直于 AC₁，意味着什么？', 'AC₁ 的方向向量为 (−2,2,2)，因此所有截面平行且法向量固定。令 t=1/3，平面恰过 B、D、A₁；三条边都是面的对角线，故为正三角形。', String.raw`\vec n=(-1,1,1),\quad -x+y+z=-2+6t`, { ...sectionCamera, setParamValue: 1 / 3, toggleAxes: false, highlightPoints: ['B', 'D', 'A1', 'P'], drawAuxLines: [{ from: 'A', to: 'C1', label: 'AC₁：截面法线' }, { from: 'B', to: 'D', label: 'BD = 2√2' }] }),
      phase(2, '辅助构造 · 中心截面', '为什么正方体中心处出现正六边形？', 't=1/2 时 P 是体对角线中点。平面与六条棱相交于其中点，六条截面边均为 √2；中心对称与等角性共同确定正六边形。', String.raw`t=\frac12:\quad -x+y+z=1,\quad S=3\sqrt3`, { ...sectionCamera, setParamValue: 0.5, toggleAxes: false, highlightPoints: ['P'], drawAuxLines: [{ from: 'A', to: 'C1', label: '截面动点 P' }] }),
      phase(3, '论证求解 · 平行平面', '另一侧的正三角形如何用坐标验证？', '开启 D-xyz，将 t=2/3 代入，平面为 −x+y+z=2。B₁、D₁、C 均满足方程，边长同为 2√2，面积为 2√3；与 t=1/3 的截面关于中心对称。', String.raw`t=\frac23:\quad -x+y+z=2,\quad S=2\sqrt3`, { cameraPreset: 'iso', setParamValue: 2 / 3, toggleAxes: true, highlightPoints: ['B1', 'D1', 'C', 'P'], drawAuxLines: [{ from: 'B1', to: 'D1', label: 'B₁D₁' }, { from: 'D1', to: 'C', label: 'D₁C' }, { from: 'C', to: 'B1', label: 'CB₁' }] }),
    ],
    extensions: ['在 1/3<t<2/3 内有六个交点，但只有 t=1/2 是正六边形；“六边形”不等于“正六边形”。', '利用 t 与 1−t 的中心对称关系，验证两处截面的面积、周长相等。'],
  },
  {
    id: 'rhombus-fold', number: 3, tab: 1, title: '菱形沿对角线翻折与二面角追踪', shortTitle: '菱形二面角',
    subtitle: '沿 BD 翻起顶点 A，用 ∠AOC 追踪真正的二面角。',
    statement: '边长为 2、∠BAD=60° 的菱形沿 BD 翻折。取 BD 中点 O 为原点，B(1,0,0)、D(−1,0,0)、C(0,√3,0)，A(θ)=(0,√3cosθ,√3sinθ)，θ∈[15°,180°]；θ=180° 时完全展平。',
    pedagogyPlan: {
      subQuestions: ['(1) 确定 A−BD−C 的平面角', '(2) 探究 AC 随翻折角的变化'],
      givenFacts: ['菱形边长为 2，∠BAD=60°', 'BD 是折痕，O 是 BD 中点', 'C 保持固定，A 绕 BD 旋转'],
      axisStrategy: '以 O 为原点，OB、OC 分别沿 x、y 轴。A 的轨迹落在 yz 平面，可直接在 △AOC 中考察夹角和边长。',
      commonPitfalls: ['∠BAD 是原菱形的内角，二面角应在垂直 BD 的截面中辨认。', '完全展平时 OA 与 OC 反向，对应 θ=180°。'],
    },
    parameter: { label: '二面角', symbol: 'θ', min: 15, max: 180, step: 0.5, default: 90, unit: '°', location: '折痕 BD · ∠AOC' },
    stops: [{ value: 60, label: '锐二面角' }, { value: 90, label: '直二面角' }, { value: 180, label: '完全展平' }],
    steps: [
      phase(1, '审题识图', '从哪个点看二面角最清楚？', '取折痕 BD 的中点 O。由菱形对角线互相垂直，OA 与 OC 都垂直于 BD，∠AOC 就是二面角的平面角。先观察 θ=60°，不要把 ∠BAD 当成二面角。', String.raw`OA=OC=\sqrt3,\quad OA\perp BD,\ OC\perp BD`, { cameraPreset: 'reset', setParamValue: 60, toggleAxes: false, highlightPoints: ['A', 'O', 'C'], drawAuxLines: [{ from: 'O', to: 'A', label: 'OA ⟂ BD' }, { from: 'O', to: 'C', label: 'OC ⟂ BD' }] }),
      phase(2, '辅助构造 · 直二面角', '翻到 90° 时，AC 有多长？', '令 θ=90°，OA⊥OC。直角三角形 AOC 的两条直角边均为 √3，因此 AC=√6。轨迹是以 O 为圆心、√3 为半径的半圆。', String.raw`AC^2=OA^2+OC^2=6`, { cameraPreset: 'demo', setParamValue: 90, toggleAxes: false, highlightPoints: ['A', 'O', 'C'], drawAuxLines: [{ from: 'O', to: 'A', label: 'OA = √3' }, { from: 'O', to: 'C', label: 'OC = √3' }, { from: 'A', to: 'C', label: '对边 AC' }] }),
      phase(3, '论证求解 · 空间向量', '怎样得到任意角度下的 AC？', '以 O 为原点，BD 方向为 x 轴，OC 为 y 轴。利用 A 的旋转坐标或余弦定理可得 AC=2√3sin(θ/2)。演示 θ=120°，应有 AC=3，可用实时读数核验。', String.raw`AC=\sqrt{6-6\cos\theta}=2\sqrt3\sin\frac\theta2`, { cameraPreset: 'iso', setParamValue: 120, toggleAxes: true, highlightPoints: ['A', 'C', 'O'], drawAuxLines: [{ from: 'O', to: 'A', label: 'A 的位置向量' }, { from: 'A', to: 'C', label: '对边 AC' }] }),
    ],
    extensions: ['把 θ 从 90° 拖到 180°，AC 单调增大到 2√3，而 AB、AD 始终等于 2。', 'θ=180° 才是原菱形展平的位置；θ 接近 0° 表示两半图形趋于重合。'],
  },
  {
    id: 'altitude-fold', number: 4, tab: 1, title: '直角三角形沿斜边高翻折模型', shortTitle: '直角三角形',
    subtitle: '3–4–5 三角形，区分二面角、线面角与体积。',
    statement: '原直角三角形 ABC 中 AB=3、AC=4、BC=5，AH 为斜边高。取 H(0,0,0)、A(0,12/5,0)、C(16/5,0,0)，B(θ)=(9cosθ/5,0,9sinθ/5)。沿 AH 翻折，θ∈[15°,180°]，θ=180° 对应原图展开。',
    pedagogyPlan: {
      subQuestions: ['(1) 确定沿 AH 翻折时的二面角', '(2) 研究 AB 与面 AHC 的夹角及四面体体积'],
      givenFacts: ['原三角形 AB=3、AC=4、BC=5', 'AH 是斜边高与折痕', '沿 AH 转动 B，θ=180° 时恢复原图'],
      axisStrategy: '取 H 为原点，以 HC、HA 沿 x、y 轴。B 的 z 坐标给出到固定面 AHC 的距离，可同时用于线面角和体积。',
      commonPitfalls: ['翻折后二面角的角臂是 HB、HC，AB 与面 AHC 的夹角需用正射影。', 'BC=5 只在原展开位置成立，翻折中 AB、BH 保持不变。'],
    },
    parameter: { label: '二面角', symbol: 'θ', min: 15, max: 180, step: 0.5, default: 90, unit: '°', location: '折痕 AH' },
    stops: [{ value: 30, label: '浅折' }, { value: 90, label: '最大体积' }, { value: 180, label: '原直角三角形' }],
    steps: [
      phase(1, '审题识图', '折痕 AH 两侧，哪些长度始终不变？', '由直角三角形射影定理，AH=12/5、BH=9/5、CH=16/5。翻折只旋转 B，AB=3 与 BH=9/5 始终不变；θ=180° 时 B、H、C 共线，恢复原三角形。', String.raw`AH=\frac{12}5,\quad BH=\frac95,\quad CH=\frac{16}5`, { cameraPreset: 'reset', setParamValue: 180, toggleAxes: false, highlightPoints: ['A', 'B', 'H', 'C'], drawAuxLines: [{ from: 'A', to: 'H', label: '折痕 AH' }, { from: 'B', to: 'C', label: '原斜边端点 B、C' }] }),
      phase(2, '辅助构造 · 角与体积', '二面角 90°，是否线面角也为 90°？', '不是。取 θ=90°，沿折痕中点 K 作的两条垂直臂夹角为 90°，但 AB 与固定平面 AHC 的夹角 α 满足 sinα=3/5。四面体 ABCH 的体积此时最大，V=288/125。', String.raw`\sin\alpha=\frac35\sin\theta,\quad V=\frac{288}{125}\sin\theta`, { cameraPreset: 'demo', setParamValue: 90, toggleAxes: false, highlightPoints: ['K', 'B', 'A', 'H'], drawAuxLines: [{ from: 'A', to: 'B', label: '斜线 AB' }, { from: 'B', to: 'H', label: '折起的棱 BH' }, { from: 'A', to: 'H', label: '固定平面内的 AH' }] }),
      phase(3, '论证求解 · 混合积', '怎样用坐标检验体积与线面角？', '以 H 为原点，HC 为 x 轴、HA 为 y 轴，z 向上。用混合积计算 V=|HA·(HB×HC)|/6。演示 θ=30°，体积为 144/125，线面角为 arcsin(3/10)。', String.raw`V=\frac16\left|\vec{HA}\cdot(\vec{HB}\times\vec{HC})\right|`, { cameraPreset: 'iso', setParamValue: 30, toggleAxes: true, highlightPoints: ['H', 'A', 'B', 'C'], drawAuxLines: [{ from: 'H', to: 'A', label: 'HA' }, { from: 'H', to: 'B', label: 'HB' }, { from: 'H', to: 'C', label: 'HC' }] }),
    ],
    extensions: ['比较 θ=30° 与 θ=150°：sinθ 相等，所以体积与线面角相同，但 B 的 x 坐标符号相反。', '折痕垂线构成的是二面角的平面角；线面角要看斜线在固定平面上的正射影。'],
  },
  {
    id: 'pyramid-sphere', number: 5, tab: 2, title: '正四棱锥外接球心“跑出底面”临界探究', shortTitle: '正四棱锥',
    subtitle: '降低棱锥高，看球心穿过底面中心的临界瞬间。',
    statement: '正四棱锥 P−ABCD 的底面为边长 2 的正方形，O₁(0,0,0)，A(1,1,0)、B(−1,1,0)、C(−1,−1,0)、D(1,−1,0)，P(0,0,h)，h∈[0.8,3.5]。探究球心 O 的位置与外接球半径。',
    pedagogyPlan: {
      subQuestions: ['(1) 确定球心 O 的轨迹与穿越底面的条件', '(2) 求半径 R 与高度 h 的关系'],
      givenFacts: ['底面 ABCD 是边长为 2 的正方形', 'O₁ 是底面中心，P 在 O₁ 正上方', '棱锥高 h∈[0.8,3.5]'],
      axisStrategy: '取底面中心 O₁ 为原点，x、y 平行底面邻边，O₁P 沿 z 轴。由底面顶点等距将球心化成一个未知坐标。',
      commonPitfalls: ['z_O 是带符号的坐标，OO₁ 是非负长度。', '球心可以在底面下方，半径需同时满足 OA=OP。'],
    },
    parameter: { label: '棱锥高', symbol: 'h', min: 0.8, max: 3.5, step: 0.01, default: 2, unit: '', location: 'P(0,0,h)' },
    stops: [{ value: 0.8, label: '球心在下方' }, { value: Math.SQRT2, display: '√2', label: 'O = O₁' }, { value: 2, label: '球心在内部' }, { value: 3.5, label: '高棱锥' }],
    steps: [
      phase(1, '审题识图', '由对称性，球心应在哪条直线上？', '球心到四个底面顶点等距，因此位于过 O₁ 且垂直底面的轴线上。h=2 时，球心在底面上方。先连接 PO₁ 和 OO₁，辨清棱锥高与球心高度。', String.raw`O=(0,0,z_O),\qquad O_1A=\sqrt2`, { cameraPreset: 'reset', setParamValue: 2, toggleAxes: false, highlightPoints: ['P', 'O', 'O1'], drawAuxLines: [{ from: 'P', to: 'O1', label: '棱锥高 h' }, { from: 'O', to: 'O1', label: '球心高度' }] }),
      phase(2, '辅助构造 · 临界穿越', '球心什么时候恰好落在底面？', '令 h=√2，球心 O 与 O₁ 重合，半径为 √2。再向下拖动 h，z_O 变为负数，球心落到底面下方。此刻 OO₁A 退化，不能把长度 0 的边仍画成非退化直角三角形。', String.raw`z_O=0\iff h=\sqrt2,\qquad R=\sqrt2`, { cameraPreset: 'front', setParamValue: Math.SQRT2, toggleAxes: false, highlightPoints: ['O', 'O1', 'A', 'P'], drawAuxLines: [{ from: 'O1', to: 'A', label: '临界半径 √2' }, { from: 'P', to: 'O1', label: '棱锥高 h' }] }),
      phase(3, '论证求解 · 等距方程', '为什么 h 小时，球心会出现在下方？', '以 O₁ 为原点。由 OA²=z_O²+2 与 OP²=(h−z_O)² 相等，解得 z_O=(h²−2)/(2h)、R=(h²+2)/(2h)。演示 h=1，球心高度为 −1/2，半径为 3/2。', String.raw`z_O=\frac{h^2-2}{2h},\qquad R=\frac{h^2+2}{2h}`, { cameraPreset: 'iso', setParamValue: 1, toggleAxes: true, highlightPoints: ['O', 'O1', 'A', 'P'], drawAuxLines: [{ from: 'O', to: 'O1', label: '球心高度' }, { from: 'O1', to: 'A', label: 'O₁A = √2', labelOffset: vec(0.2, 0.1, 0.1) }, { from: 'O', to: 'A', label: 'OA = R' }] }),
    ],
    extensions: ['注意 z_O 是有符号坐标，OO₁=|z_O| 是非负距离。不要用球心高度的负号表示负的边长。', 'R=(h+2/h)/2 在 h=√2 处取得最小值 √2，球心穿越底面与半径最小同时发生。'],
  },
  {
    id: 'corner-sphere', number: 6, tab: 2, title: '“墙角型”三棱锥补形长方体求外接球', shortTitle: '墙角补形',
    subtitle: '三条正交棱补成长方体，体对角线就是外接球直径。',
    statement: '三棱锥 P−ABC 中 PA、PB、PC 两两垂直，P(0,0,0)、A(2,0,0)、B(0,2,0)、C(0,0,h)，h∈[1,3.5]。将其补为 2×2×h 的长方体，求外接球球心和半径。',
    pedagogyPlan: {
      subQuestions: ['(1) 补全长方体并确定球心 O', '(2) 求外接球半径 R'],
      givenFacts: ['PA、PB、PC 两两垂直', 'PA=PB=2，PC=h', 'h∈[1,3.5]'],
      axisStrategy: '以 P 为原点，PA、PB、PC 分别沿 x、y、z 轴。把三个棱向量相加找到长方体对角顶点 T。',
      commonPitfalls: ['应取长方体的体对角线作为球直径。', '球心可在原三棱锥外，可用 OP、OA、OB、OC 四段等距检验。'],
    },
    parameter: { label: '竖直侧棱', symbol: 'h', min: 1, max: 3.5, step: 0.01, default: 2, unit: '', location: 'PC = h' },
    stops: [{ value: 1, label: '低长方体' }, { value: 2, label: '补为正方体' }, { value: 3.5, label: '高长方体' }],
    steps: [
      phase(1, '审题识图', '三条两两垂直的棱，有什么特别之处？', '以 P 为原点，PA、PB、PC 可直接作为三个坐标轴方向。先辨认这三条棱，暂不显示补形框架；注意 PA=PB=2，只有 PC=h 变化。', String.raw`A(2,0,0),\quad B(0,2,0),\quad C(0,0,h)`, { cameraPreset: 'reset', setParamValue: 1.5, toggleAxes: false, showCompletionBox: false, highlightPoints: ['P', 'A', 'B', 'C'], drawAuxLines: [{ from: 'P', to: 'A', label: 'PA = 2' }, { from: 'P', to: 'B', label: 'PB = 2' }, { from: 'P', to: 'C', label: 'PC = h' }] }),
      phase(2, '辅助构造 · 补成长方体', '补形以后，哪条线段能直接给出直径？', '把三个正交棱向量相加，得到对角顶点 T(2,2,h)。虚线补全长方体，PT 经过球心且两个端点都在球面上，因此 PT=2R。演示 h=2，球半径为 √3。', String.raw`PT=\sqrt{2^2+2^2+h^2}=2R`, { cameraPreset: 'demo', setParamValue: 2, toggleAxes: false, showCompletionBox: true, highlightPoints: ['P', 'O', 'T'], drawAuxLines: [{ from: 'P', to: 'T', label: '体对角线 PT = 2R', color: '#FBBF24' }] }),
      phase(3, '论证求解 · 中点与等距', '怎样检验 O 到四个顶点真的等距？', '开启 P-xyz。体对角线中点 O=(1,1,h/2)，代入到 P、A、B、C 的距离，都得到 R²=2+h²/4。演示 h=3，R=√17/2。', String.raw`O\left(1,1,\frac h2\right),\qquad R=\frac{\sqrt{8+h^2}}2`, { cameraPreset: 'iso', setParamValue: 3, toggleAxes: true, showCompletionBox: true, highlightPoints: ['O', 'P', 'T', 'C'], drawAuxLines: [{ from: 'P', to: 'T', label: '体对角线 PT', color: '#FBBF24' }, { from: 'O', to: 'A', label: 'OA = R' }, { from: 'O', to: 'C', label: 'OC = R' }] }),
    ],
    extensions: ['补形只补辅助长方体，不改变原三棱锥。球心虽然不必在原三棱锥内部，仍到 P、A、B、C 等距。', '保持 PA、PB 不变增大 PC，R 单调增大；直径来自体对角线，不是任意一条面对角线。'],
  },
]

export function getPreset(id: PresetId): PresetDefinition {
  const preset = PRESETS.find(item => item.id === id)
  if (!preset) throw new Error(`未知母题：${id}`)
  return preset
}
export const presetsForTab = (tab: number) => PRESETS.filter(preset => preset.tab === tab)

export function buildPresetScene(id: PresetId, value: number): PresetSceneModel {
  const preset = getPreset(id)
  if (!Number.isFinite(value) || value < preset.parameter.min - 1e-12 || value > preset.parameter.max + 1e-12) throw new Error('母题参数超出定义域')
  value = Math.min(preset.parameter.max, Math.max(preset.parameter.min, value))
  const base = {
    id, presetId: id, value, title: preset.title, subtitle: preset.subtitle, statement: preset.statement, pedagogyPlan: preset.pedagogyPlan, parameter: preset.parameter,
    stops: preset.stops, formula: preset.steps[2].formula, guidance: preset.steps[0].explanation, demo: preset.steps[1].directive,
  }
  if (id === 'cube-mnp' || id === 'cube-normal') {
    const { A, B, D, A1, C1 } = CUBE.vertices
    const P = id === 'cube-mnp' ? lerp(C1, A1, value) : lerp(A, C1, value)
    const points: VertexDictionary = id === 'cube-mnp' ? { ...CUBE.vertices, M: lerp(A, B, 0.5), N: lerp(A, D, 0.5), P } : { ...CUBE.vertices, P }
    const section = solvePolyhedronSection(CUBE, id === 'cube-mnp' ? { kind: 'points', points: [points.M!, points.N!, P] } : { kind: 'normal', normal: sub(C1, A), point: P })
    return { ...base, kind: 'section', polyhedron: CUBE, points, movingNames: ['P'], origin: D, originName: 'D', center: vec(1, 1, 1), section, status: section.shape, tags: ['棱长 2 · 原点 D', section.shape], measurements: [{ label: '面积 S', value: section.area }, { label: '周长 L', value: section.perimeter }], coordinateNames: id === 'cube-mnp' ? ['M', 'N', 'P'] : ['P'] }
  }
  if (id === 'rhombus-fold' || id === 'altitude-fold') {
    const rhombus = id === 'rhombus-fold'
    const source: VertexDictionary = rhombus ? { A: vec(0, Math.sqrt(3), 0), B: vec(1, 0, 0), C: vec(0, Math.sqrt(3), 0), D: vec(-1, 0, 0) } : { A: vec(0, 12 / 5, 0), B: vec(9 / 5, 0, 0), C: vec(16 / 5, 0, 0), H: vec() }
    const hinge: [Vec3, Vec3] = rhombus ? [source.D!, source.B] : [source.A, source.H!]
    const folding = solveFoldingScene({ points: source, movingPoints: [rhombus ? 'A' : 'B'], hinge, angleDegrees: value, fixedReference: source.C, movingReference: rhombus ? 'A' : 'B', armLength: 0.65 })
    const points: VertexDictionary = rhombus ? { ...folding.points, O: vec() } : { ...folding.points, K: folding.hingeMidpoint }
    const polyhedron: Polyhedron = rhombus ? { vertices: folding.points, edges: [['A', 'B'], ['A', 'D'], ['B', 'C'], ['C', 'D'], ['B', 'D']], faces: [['A', 'B', 'D'], ['C', 'B', 'D']] } : { vertices: folding.points, edges: [['A', 'B'], ['B', 'H'], ['H', 'A'], ['A', 'C'], ['C', 'H']], faces: [['A', 'B', 'H'], ['A', 'C', 'H']] }
    const volume = Math.abs(dot(sub(points.A, points.H ?? vec()), cross(sub(points.B, points.H ?? vec()), sub(points.C, points.H ?? vec())))) / 6
    const lineAngle = Math.asin(Math.min(1, Math.abs(points.B.z - points.A.z) / distance(points.A, points.B))) * 180 / Math.PI
    return { ...base, kind: 'folding', polyhedron, points, movingNames: [rhombus ? 'A' : 'B'], origin: vec(), originName: rhombus ? 'O' : 'H', center: rhombus ? vec(0, 0, 0.5) : vec(0.3, 1, 0.5), folding, featureLines: rhombus ? [{ from: 'A', to: 'C', color: '#FBBF24' }] : [], status: `${folding.dihedralDegrees.toFixed(1)}°`, tags: [rhombus ? '边长 2 · ∠BAD = 60°' : 'AB = 3 · AC = 4 · BC = 5', `折痕 ${rhombus ? 'BD' : 'AH'}`], measurements: rhombus ? [{ label: '二面角', value: folding.dihedralDegrees, unit: '°', digits: 1 }, { label: 'AC', value: distance(points.A, points.C) }] : [{ label: '线面角 α', value: lineAngle, unit: '°', digits: 2 }, { label: '体积 V', value: volume }], coordinateNames: [rhombus ? 'A' : 'B'] }
  }
  const pyramid = id === 'pyramid-sphere'
  const vertices: VertexDictionary = pyramid ? { A: vec(1, 1, 0), B: vec(-1, 1, 0), C: vec(-1, -1, 0), D: vec(1, -1, 0), P: vec(0, 0, value) } : { P: vec(), A: vec(2, 0, 0), B: vec(0, 2, 0), C: vec(0, 0, value) }
  const polyhedron: Polyhedron = pyramid ? { vertices, edges: [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'A'], ['P', 'A'], ['P', 'B'], ['P', 'C'], ['P', 'D']], faces: [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']] } : { vertices, edges: [['P', 'A'], ['P', 'B'], ['P', 'C'], ['A', 'B'], ['B', 'C'], ['C', 'A']], faces: [['A', 'B', 'C'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'A']] }
  const sphere = solveSphereScene({ vertices, baseFace: pyramid ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C'], completeRightTetrahedron: !pyramid })
  const points: VertexDictionary = { ...vertices, O: sphere.center, O1: sphere.baseCenter, ...(!pyramid ? { T: add(add(vertices.A, vertices.B), vertices.C) } : {}) }
  return { ...base, kind: 'sphere', polyhedron, points, movingNames: [pyramid ? 'P' : 'C'], origin: vec(), originName: pyramid ? 'O₁' : 'P', center: sphere.center, sphere, sphereOpacity: 0.055, status: pyramid ? Math.abs(sphere.center.z) < 1e-8 ? 'O 与 O₁ 重合' : sphere.center.z > 0 ? '球心在底面上方' : '球心在底面下方' : `R ≈ ${sphere.radius.toFixed(4)}`, tags: [pyramid ? '底面边长 2' : 'PA = PB = 2 · PC = h', pyramid ? '临界高 √2' : '2 × 2 × h 补形'], measurements: pyramid ? [{ label: '球心 z_O', value: sphere.center.z }, { label: '半径 R', value: sphere.radius }] : [{ label: '半径 R', value: sphere.radius }, { label: '直径 PT', value: norm(points.T!) }], coordinateNames: pyramid ? ['O', 'P'] : ['O', 'C'] }
}
