import { validateSurfaceDSL } from '../../shared/surfaceCompiler'
import type { SurfaceDSL } from '../../shared/surfaceCompiler'

export interface SurfacePresetItem {
  id: string
  group: '旋转体' | '重积分'
  shortTitle: string
  dsl: SurfaceDSL
}

const integralParameter = { min: 0, max: 1, initial: .5 }
const disk = (rMaxExpr: string) => ({ coord: 'polar', thetaMin: 0, thetaMax: 2 * Math.PI, rMinExpr: '0', rMaxExpr })

export const SURFACE_PRESETS: SurfacePresetItem[] = [
  {
    id: 'exp-cone-section', group: '旋转体', shortTitle: '圆锥与内切球',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'revolution_solid', shape: 'cone', baseRadius: 3, height: 4,
      showInscribedSphere: true, sectionPlane: { mode: 'axial', zRatio: .5 },
      parameter: { min: 0, max: 1, initial: .72, label: '沿轴剖开' },
      title: '圆锥与内切球',
      statement: '圆锥的底面半径为 $R=3$，高为 $h=4$。求圆锥的体积和内切球半径，并观察截面随切割位置的变化。',
      formula: String.raw`l=\sqrt{R^2+h^2},\quad V=\frac{\pi R^2h}{3},\quad r_{\mathrm{in}}=\frac{Rh}{R+l}`,
      guidance: '切换到轴截面，把内切球看作等腰三角形的内切圆。再移动水平截面，观察截圆半径如何随高度变化。',
      subQuestions: ['求母线长及圆锥体积。', '利用轴截面求内切球半径。', '写出高度 $z$ 处水平截面的面积函数。'],
      teachingSteps: [
        '先展示轴截面，将圆锥与内切球转化成等腰三角形与内切圆的平面几何问题。',
        '切换水平截面并滑动高度参数，结合相似三角形说明截面半径线性缩小；也可切斜截观察圆锥曲线。',
        '打开空间坐标与验算读数，核对母线长 l=5、体积 V=12π 与内切球半径 r=1.5。',
      ],
      axisStrategy: '以底面圆心为原点，旋转轴为 z 轴；求内切球半径优先取过轴平面作对称化简。',
      commonPitfalls: ['误把圆锥轴截面高当作母线长计算侧面积。', '混淆圆锥内切球半径与底面半径之比（应由相似直角三角形推导）。'],
    }),
  },
  {
    id: 'exp-parabola-rev', group: '旋转体', shortTitle: '抛物线旋转体',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'general_revolution', axis: 'x', uMin: 0, uMax: 4,
      outerRadiusExpr: 'sqrt(x)', defaultSectionMode: 'disk',
      profileLabel: String.raw`y=\sqrt{x},\; x\in[0,4]`,
      parameter: { min: 0, max: 1, initial: .5, label: '切片位置 x₀' },
      title: '曲线 y=√x 绕 x 轴旋转体',
      statement: String.raw`求由曲线 $y=\sqrt{x}$、$y=0$ 与 $x=4$ 围成的平面区域绕 $x$ 轴旋转一周所得立体的体积与侧面积。`,
      formula: String.raw`V=\pi\int_0^4 (\sqrt{x})^2\,\mathrm{d}x=8\pi,\quad S_{\text{侧}}=2\pi\int_0^4\sqrt{x}\sqrt{1+\frac{1}{4x}}\,\mathrm{d}x`,
      guidance: '先切换母线轴截面看清平面曲边梯形，再沿 x 轴移动圆盘微元，理解圆盘半径就是曲线高度 y=√x。',
      subQuestions: ['写出 x 处垂直于 x 轴的圆盘截面积 A(x)。', '用圆盘法求旋转体体积 V。', '列出旋转曲面侧面积积分并核对结果。'],
      teachingSteps: [
        '先高亮生成母线曲线 y=√x（x∈[0,4]），观察平面曲边区域如何绕 x 轴扫出旋转抛物面。',
        '在 x 轴方向推进圆盘微元片，读出任意位置 x₀ 的半径 R=√x₀ 与截圆面积 A=πx₀。',
        '展开侧面积微元弧长 ds=√(1+(y′)²)dx，核对高斯求积验算值 V=8π 与侧面积。',
      ],
      axisStrategy: '旋转轴为 x 轴，以 x 为积分变量；圆盘微元截面半径即 y=f(x)，厚度为 dx。',
      commonPitfalls: ['套用盘法体积公式时忘记平方半径或漏乘系数 π。', '计算旋转侧面积时漏掉弧长微元因子 √(1+y′²)。'],
    }),
  },
  {
    id: 'exp-paraboloids', group: '重积分', shortTitle: '双抛物面体积',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'integral_region', integralKind: 'volume', domain: disk('1'),
      zLowExpr: 'r^2', zHighExpr: '2-r^2', defaultDemoMode: 'ray', parameter: integralParameter,
      criticalLevels: [{ value: 1, label: 'z = 1（交线）' }],
      title: '双抛物面围成的体积', statement: '求由 $z=x^2+y^2$ 和 $z=2-x^2-y^2$ 围成的封闭区域体积。',
      domainLabel: String.raw`D_{xy}:\ 0\le r\le 1,\quad 0\le\theta\le 2\pi`,
      zBoundsLabel: String.raw`r^2\le z\le 2-r^2`,
      formula: String.raw`V=\int_0^{2\pi}\!\int_0^1 (2-2r^2)r\,\mathrm{d}r\,\mathrm{d}\theta`,
      guidance: '联立两张曲面求交线。拖动穿线位置，观察上下端点如何随到原点的距离变化。',
      teachingSteps: [
        '高亮两曲面交线并向 xOy 平面投影，确认投影区域 D_xy 是单位圆 x²+y²≤1。',
        '用「先一后二」竖直穿线从下抛物面 z=r² 穿入、上抛物面 z=2-r² 穿出；也可切「先二后一」看圆环水平切片。',
        '切换极坐标并核对雅可比因子 r，验算投影面积 S(D)=π 与区域体积 V=π。',
      ],
      axisStrategy: '在 xOy 平面投影呈圆盘对称，优先采用极坐标（r∈[0,1]，θ∈[0,2π]）先一后二积分。',
      commonPitfalls: ['极坐标变换忘记乘面积微元雅可比 r。', '把 z 的下界与上界弄反，或错用交线半径 1 以外的点。'],
    }),
  },
  {
    id: 'exp-icecream', group: '重积分', shortTitle: '球冠与圆锥',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'integral_region', integralKind: 'volume', domain: disk('sqrt(2)'),
      zLowExpr: 'r', zHighExpr: 'sqrt(4-r^2)', defaultDemoMode: 'slice', parameter: integralParameter,
      criticalLevels: [{ value: Math.SQRT2, label: 'z = √2（交线分段）' }],
      title: '球冠与圆锥之间的体积',
      statement: String.raw`求由上半球面 $z=\sqrt{4-x^2-y^2}$ 与圆锥面 $z=\sqrt{x^2+y^2}$ 围成的体积。`,
      domainLabel: String.raw`D_{xy}:\ 0\le r\le\sqrt{2},\quad 0\le\theta\le 2\pi`,
      zBoundsLabel: String.raw`r\le z\le\sqrt{4-r^2}`,
      formula: String.raw`V=\int_0^2 A(z)\,\mathrm{d}z,\quad A(z)=\pi\min(z^2,4-z^2)`,
      guidance: String.raw`移动水平切片，在 $z=\sqrt{2}$ 附近比较截圆由哪一张曲面限制。`,
      teachingSteps: [
        '联立锥面与球面方程得交线高度 z=√2、交线圆半径 r=√2，投影 D_xy 为 r≤√2。',
        '用「先二后一」平移水平切片，比较 z<√2（受圆锥限制）与 z>√2（受球面限制）时截圆变化。',
        '切换到「先一后二」穿线展示柱面坐标定限，对比两种积分次序下的精确体积。',
      ],
      axisStrategy: '交线高度 z=√2 将水平切片分为两段；若改为「先一后二」，可避开分段直接积分。',
      commonPitfalls: ['水平切片时未按 z=√2 分段，误全程使用球面半径。', '投影圆盘半径误取成球半径 2 而不是交线半径 √2。'],
    }),
  },
  {
    id: 'exp-saddle', group: '重积分', shortTitle: '马鞍面曲顶',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'integral_region', integralKind: 'volume',
      domain: { coord: 'cartesian', xMin: -1.5, xMax: 1.5, yMinExpr: '-1.5', yMaxExpr: '1.5' },
      zLowExpr: '0', zHighExpr: '2+0.5*(x^2-y^2)', defaultDemoMode: 'ray', parameter: integralParameter,
      title: '马鞍面下方的体积',
      statement: String.raw`在正方形 $[-1.5,1.5]^2$ 上，求平面 $z=0$ 与曲面 $z=2+\tfrac12(x^2-y^2)$ 之间的体积。`,
      domainLabel: String.raw`D_{xy}=[-1.5,1.5]^2`,
      zBoundsLabel: String.raw`0\le z\le 2+\tfrac12(x^2-y^2)`,
      formula: String.raw`V=\iint_{D_{xy}}\left(2+\tfrac12(x^2-y^2)\right)\,\mathrm{d}A`,
      guidance: '沿两个坐标轴方向比较曲顶的弯曲。交换 $x$ 与 $y$，观察二次项在正方形投影上的对称性。',
      teachingSteps: [
        '投影区域为对称正方形 [-1.5,1.5]²，下底面落在 z=0。',
        '拖动穿线与水平切片，观察 x 方向上翘、y 方向下凹的鞍形曲顶特征。',
        '利用区域对 x、y 的对称性（x² 与 y² 积分相等），快速心算体积 V=18 并由引擎验算。',
      ],
    }),
  },
  {
    id: 'exp-viviani', group: '重积分', shortTitle: '偏心柱穿球',
    dsl: validateSurfaceDSL({
      version: 1, kind: 'integral_region', integralKind: 'triple_integral', integrandExpr: 'z',
      domain: { ...disk('2*cos(theta)'), thetaMin: -Math.PI / 2, thetaMax: Math.PI / 2 },
      zLowExpr: '0', zHighExpr: 'sqrt(4-r^2)', defaultDemoMode: 'ray', parameter: integralParameter,
      title: '偏心圆柱与上半球',
      statement: String.raw`在 $(x-1)^2+y^2\le 1$ 与 $x^2+y^2+z^2\le 4$、$z\ge 0$ 的公共区域 $\Omega$ 上计算 $\iiint_\Omega z\,\mathrm{d}V$。`,
      domainLabel: String.raw`D_{xy}:\ 0\le r\le 2\cos\theta,\quad -\tfrac\pi2\le\theta\le\tfrac\pi2`,
      zBoundsLabel: String.raw`0\le z\le\sqrt{4-r^2}`,
      formula: String.raw`I=\int_{-\pi/2}^{\pi/2}\!\int_0^{2\cos\theta}\!\int_0^{\sqrt{4-r^2}} zr\,\mathrm{d}z\,\mathrm{d}r\,\mathrm{d}\theta`,
      guidance: '从原点发出的射线在偏心圆的边界处停止。切换到俯视，比较投影圆心与极坐标原点的位置。',
      teachingSteps: [
        '转到俯视并高亮投影 D_xy，说明偏心圆盘 (x-1)²+y²≤1 在极坐标下满足 r≤2cosθ 且 θ∈[-π/2,π/2]。',
        '切到竖直穿线，观察被积函数 f=z 沿穿线累加后的内层积分结果 ½(4-r²)。',
        '对比「体积 V」与「加权三重积分 I」两个高斯求积验算读数。',
      ],
      axisStrategy: '投影为过原点的偏心圆盘，θ 取 [-π/2, π/2]，极径由原点 0 到圆边界 2cosθ。',
      commonPitfalls: ['偏心圆极角范围误写成 [0, 2π] 导致 r=2cosθ 为负。', '球面下界漏看 z≥0 条件而未与上半球区分。'],
    }),
  },
]

export const DEFAULT_AI_SURFACE_PRESET: SurfacePresetItem =
  SURFACE_PRESETS.find(item => item.id === 'exp-saddle') ?? SURFACE_PRESETS[0]
