import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { PRESETS } from '../src/data/presets.ts'
import { tokenizeMathProse } from '../src/engine/mathNotation.ts'

const compact = latex => latex.replace(/\s+/g, '')
const formulas = text => tokenizeMathProse(text).filter(token => token.kind !== 'text').map(token => token.latex)

test('rhombus lesson prose keeps Chinese and punctuation while typesetting the math', () => {
  const sentence = '∠AOC 是平面角。先观察 θ=60°。令 θ=90°，OA⊥OC，直角三角形 △AOC 的直角边长为 √3，因此 AC=√6。AC=2√3sin(θ/2)。A 的轨迹在 yz 平面，OB、OC 分别沿 x、y 轴。'
  assert.deepEqual(formulas(sentence).map(compact), [
    String.raw`\angle AOC`, String.raw`\theta=60^\circ`, String.raw`\theta=90^\circ`, String.raw`OA\perp OC`, String.raw`\triangle AOC`,
    String.raw`\sqrt{3}`, String.raw`AC=\sqrt{6}`, String.raw`AC=2\sqrt{3}\sin\tfrac{\theta}{2}`, 'A', 'yz', 'OB', 'OC', 'x', 'y',
  ].map(compact))
  assert.deepEqual(tokenizeMathProse('PA⊥平面ABCD'), [
    { kind: 'inline', latex: 'PA \\perp' }, { kind: 'text', text: '平面' }, { kind: 'inline', latex: 'ABCD' },
  ])
  assert.deepEqual(tokenizeMathProse('折痕 BD · ∠AOC'), [
    { kind: 'text', text: '折痕 ' }, { kind: 'inline', latex: 'BD' }, { kind: 'text', text: ' · ' }, { kind: 'inline', latex: '\\angle AOC' },
  ])
})

test('explicit inline and block LaTeX retain their contents and display settings', () => {
  const block = String.raw`\begin{aligned}x&=2\\ y&=3\end{aligned}`
  const source = `AI、3D、PPT、API、XYZ，（2） (1) OpenAI WebGL2。$\\text{AI}$，$$\n${block}\n$$，$\\sqrt{6}$。`
  assert.deepEqual(tokenizeMathProse(source), [
    { kind: 'text', text: 'AI、3D、PPT、API、XYZ，（2） (1) OpenAI WebGL2。' },
    { kind: 'inline', latex: '\\text{AI}' }, { kind: 'text', text: '，' },
    { kind: 'display', latex: `\n${block}\n` }, { kind: 'text', text: '，' },
    { kind: 'inline', latex: '\\sqrt{6}' }, { kind: 'text', text: '。' },
  ])
  assert.deepEqual(tokenizeMathProse('(1)计算 X 不改 axis、speed 和 3D。'), [
    { kind: 'text', text: '(1)计算 ' }, { kind: 'inline', latex: 'X' }, { kind: 'text', text: ' 不改 axis、speed 和 3D。' },
  ])
  const parenAndBracket = String.raw`交换积分次序并计算 \(\int_0^1\left(\int_x^1 e^{y^2}\,\mathrm{d}y\right)\mathrm{d}x\)，其中 \(0\le x\le y\le 1\)，见 \[S = \pi\]。`
  assert.deepEqual(tokenizeMathProse(parenAndBracket), [
    { kind: 'text', text: '交换积分次序并计算 ' },
    { kind: 'inline', latex: String.raw`\int_0^1\left(\int_x^1 e^{y^2}\,\mathrm{d}y\right)\mathrm{d}x` },
    { kind: 'text', text: '，其中 ' },
    { kind: 'inline', latex: String.raw`0\le x\le y\le 1` },
    { kind: 'text', text: '，见 ' },
    { kind: 'display', latex: String.raw`S = \pi` },
    { kind: 'text', text: '。' },
  ])
})

test('relations, compounds, subscripts and coordinates stay in one math token', () => {
  for (const [source, expected] of [
    ['AB//CD', String.raw`AB\parallel CD`], ['AB ∥ CD', String.raw`AB\parallel CD`],
    ['P∈C₁A₁', String.raw`P\in C_{1}A_{1}`], ['t∈[0,1]', String.raw`t\in[0,\,1]`], ['θ∈[15°,180°]', String.raw`\theta\in[15^\circ,\,180^\circ]`], ['h∈[1,3.5]', String.raw`h\in[1,\,3.5]`],
    ['M(2,1,0)', String.raw`M(2,\,1,\,0)`], ['A(θ)=(0,√3cosθ,√3sinθ)', String.raw`A(\theta)=(0,\,\sqrt{3}\cos\theta,\,\sqrt{3}\sin\theta)`],
    ['P=(1−t)C₁+tA₁', String.raw`P=(1-t)C_{1}+tA_{1}`], ['O=(1,1,h/2)', String.raw`O=(1,\,1,\,\tfrac{h}{2})`], ['(−2,2,2)', String.raw`(-2,\,2,\,2)`], ['T(2,2,h)', String.raw`T(2,\,2,\,h)`],
    ['ABCD−A₁B₁C₁D₁', 'ABCD-A_{1}B_{1}C_{1}D_{1}'], ['P−ABCD', 'P-ABCD'], ['P−ABC', 'P-ABC'], ['A−BD−C', 'A-BD-C'], ['B-PC-D', 'B-PC-D'], ['D-xyz', 'D-xyz'], ['P-xyz', 'P-xyz'],
    ['O1A', 'O_{1}A'], ['B₁D₁', 'B_{1}D_{1}'], ['D₁C', 'D_{1}C'], ['CB₁', 'CB_{1}'],
  ]) assert.deepEqual(formulas(source).map(compact), [compact(expected)], source)
})

test('fractions, powers and products preserve their mathematical grouping', () => {
  for (const [source, expected] of [
    ['√17/2', String.raw`\tfrac{\sqrt{17}}{2}`], ['2√2', String.raw`2\sqrt{2}`], ['3√3', String.raw`3\sqrt{3}`],
    ['t=1/4', String.raw`t=\tfrac{1}{4}`], ['−1/2', String.raw`-\tfrac{1}{2}`], ['3/4', String.raw`\tfrac{3}{4}`], ['AH=12/5', String.raw`AH=\tfrac{12}{5}`], ['BH=9/5', String.raw`BH=\tfrac{9}{5}`], ['CH=16/5', String.raw`CH=\tfrac{16}{5}`],
    ['sinα=3/5', String.raw`\sin\alpha=\tfrac{3}{5}`], ['V=288/125', String.raw`V=\tfrac{288}{125}`], ['arcsin(3/10)', String.raw`\arcsin(\tfrac{3}{10})`],
    ['OA²=zO²+2', String.raw`OA^2=z_O^2+2`], ['OP²=(h−zO)²', String.raw`OP^2=(h-z_O)^2`], ['z_O=(h²−2)/(2h)', String.raw`z_O=\tfrac{h^2-2}{2h}`],
    ['R=(h²+2)/(2h)', String.raw`R=\tfrac{h^2+2}{2h}`], ['R²=2+h²/4', String.raw`R^2=2+\tfrac{h^2}{4}`], ['OO₁=|zO|', String.raw`OO_{1}=|z_O|`],
    ['V=|HA·(HB×HC)|/6', String.raw`V=\tfrac{|HA\cdot(HB\times HC)|}{6}`], ['−x+y+z=2', '-x+y+z=2'], ['2×2×h', String.raw`2\times2\times h`],
    ['1/3<t<2/3', String.raw`\tfrac{1}{3}<t<\tfrac{2}{3}`], ['1−t', '1-t'], ['R=(h+2/h)/2', String.raw`R=\tfrac{h+\tfrac{2}{h}}{2}`],
  ]) assert.deepEqual(formulas(source).map(compact), [compact(expected)], source)
})

test('all six preset cards render valid KaTeX and leave no mathematical operators in prose', () => {
  for (const preset of PRESETS) {
    const paragraphs = [preset.title, preset.subtitle, preset.statement, preset.parameter.location,
      ...Object.values(preset.pedagogyPlan).flat(), ...preset.steps.flatMap(step => [step.question, step.explanation]), ...preset.extensions]
    for (const paragraph of paragraphs) {
      for (const token of tokenizeMathProse(paragraph)) {
        if (token.kind === 'text') assert.doesNotMatch(token.text, /[₀-₉αθφ√△∠⊥²×=]|[a-zA-Z]{2,}/, paragraph)
        else assert.doesNotThrow(() => katex.renderToString(token.latex, { throwOnError: true }), `${preset.id}: ${token.latex}`)
      }
    }
  }
})
