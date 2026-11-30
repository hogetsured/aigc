import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSceneDSL, validateSceneDSL, DSL_EXPLORATION } from '../src/engine/sceneDsl.ts'
import { checkSurfaceConnection, cross, distance, dot, sub, vec } from '../src/engine/geometryEngine.ts'
import { CUBE } from '../src/engine/scenes.ts'
import { PRESETS, buildPresetScene } from '../src/data/presets.ts'
import { evaluateStudentLine, selectablePoints } from '../src/engine/studentConstruction.ts'
import { validateDirective } from '../src/engine/validateDirective.ts'
import { compileLocalProblem, RECONSTRUCTION_EXAMPLES, validateCompiledProblem } from '../shared/problemCompiler.ts'
import { compileLocalCustomProblem, targetsFromProblem, TRAPEZOID_EXAMPLE } from '../shared/customProblem.ts'
import { buildFallbackReply, createSceneFacts, normalizeGuideRequest, validatePedagogyJson, toDirectorDirective } from '../shared/socratic.ts'
import { validateCustomGeometry } from '../src/engine/customPolyhedron.ts'
import { cleanMathForMatching, normalizeProblemText } from '../shared/problemNormalizer.ts'
import { readProblemPlan, validatePedagogyPlan } from '../src/engine/pedagogyPlan.ts'
const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`)
function box() { const result = compileLocalProblem(RECONSTRUCTION_EXAMPLES[0].text); assert.equal(result.ok, true); return result.sceneDsl }

test('normalizes mixed Markdown, Word and nested LaTeX while keeping the questions readable', () => {
  const input = [
    '# **立体几何**',
    '```tex',
    String.raw`> - 在__四棱锥__ $P－ABCD$ 中，$PA \perp$ 平面 $ABCD$，$AB\parallel CD$。`,
    String.raw`1. $\overrightarrow{A_{1}B_1}$ 与 $\mathbf{C}_{12}D₁$，` + '`写出向量`' + '。',
    String.raw`+ （2）$PA＝2\cdot\sqrt{3}$，$$PB=\frac{\sqrt{6}}{2}$$。` + '\u200B\u2060\uFEFF',
    '```',
    '*核对* [题源](https://example.test/question(2))',
  ].join('\r\n')
  const result = normalizeProblemText(input)
  assert.deepEqual(result.detectedFormats, ['markdown', 'latex', 'word'])
  assert.equal(result.text.replaceAll('\n\n', '\n'), [
    '立体几何', '在四棱锥 P-ABCD 中，PA ⊥ 平面 ABCD，AB∥ CD。',
    '(1) A1B1 与 C12D1，写出向量。', '（2）PA=2√3，PB=√6/2。', '核对 题源',
  ].join('\n'))
  assert.equal(normalizeProblemText(result.text).text, result.text)
  assert.equal(cleanMathForMatching(String.raw`\[\left(\sqrt{a+b}\right)\quad \frac{2\sqrt{3}}{3} \qquad\frac{1}{2}\]`), '(√(a+b))2√3/31/2')
  assert.equal(cleanMathForMatching(String.raw`\(\text{PA}\bot\mathrm{AB}\,,\overline{CD}\shortparallel EF\;，AB//GH\!，\boldsymbol{\measuredangle ABC}=60^{\circ}\:\Delta ABC\triangle ABD\angle BAD\circ\)`), 'PA⊥AB,CD∥EF，AB∥GH，∠ABC=60°△ABC△ABD∠BAD°')
  assert.equal(cleanMathForMatching(String.raw`$2\times3\leqslant6\le7\ne8\neq9\geqslant2\ge1$`), '2·3≤6≤7≠8≠9≥2≥1')
})

test('offline section compilation reads subscript point names and fractions from LaTeX', () => {
  const result = compileLocalProblem(String.raw`**长方体** $ABCD-A_{1}B_1C₁D_{1}$，长 $3$、宽 $2$、高 $\frac{\sqrt{6}}{2}$。$M$、$N$ 分别为 $AB$、$AD$ 中点，$P$ 在 $C_1 A_1$ 上运动，$t=\frac{1}{4}$。探究过 $M$、$N$、$P$ 的截面。`)
  assert.equal(result.ok, true, result.message)
  near(result.sceneDsl.geometry.height, Math.sqrt(6) / 2)
  near(result.sceneDsl.parameter.initial, .25)
  assert.deepEqual(result.sceneDsl.movingPoint, { name: 'P', kind: 'lerp', from: 'C1', to: 'A1' })
})

test('ordered exam questions survive normalization and folded vertices use ASCII primes', () => {
  const input = String.raw`在折叠图中，$A^\prime$ 与 $D^{\prime}$ 对应 $A,D$。
1. 当 A′E⊥PB 时，求证两面平行。
2. 当 D′E⊥DC 时，求棱长。`
  assert.equal(normalizeProblemText(input).text, "在折叠图中，A' 与 D' 对应 A,D。\n(1) 当 A'E⊥PB 时，求证两面平行。\n(2) 当 D'E⊥DC 时，求棱长。")
  assert.equal(normalizeProblemText('- 共用题干\n  1、 当 AD⊥PB 时，求证。\n\t2) 当 AD⊥DC 时，求解。').text,
    '共用题干\n(1) 当 AD⊥PB 时，求证。\n(2) 当 AD⊥DC 时，求解。')
})

test('all exam numbering styles preserve the common stem and each full question', () => {
  const stem = '四棱锥 P-ABCD 中，PA=2，AB=√ (3)，CD=1。'
  const first = '当 AD⊥PB 时，证明 AB∥CD。'
  const second = '当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。'
  for (const [one, two] of [['(1)', '(2)'], ['（1）', '（2）'], ['(Ⅰ)', '(Ⅱ)'], ['（Ⅰ）', '（Ⅱ）'],
    ['①', '②'], ['\n1.', '\n2.'], ['\n1、', '\n2、'], ['\n1)', '\n2)']]) {
    const plan = readProblemPlan(`${stem}${one} ${first}${two} ${second}`)
    assert.equal(plan.sharedStem, stem)
    assert.deepEqual(plan.subQuestions, [`${one.trim()} ${first}`, `${two.trim()} ${second}`])
    assert.deepEqual(plan.subQuestionScopes, [
      { index: 0, localConditions: ['当 AD⊥PB 时'], independentGeometry: true },
      { index: 1, localConditions: ['当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时'], independentGeometry: true },
    ])
  }
  const conditional = readProblemPlan('共用题干。①若 AD⊥PB，则证明 AB∥CD。②求证：在 AD⊥DC 的条件下，AD=√3。')
  assert.deepEqual(conditional.subQuestionScopes.map(scope => scope.localConditions), [['若 AD⊥PB'], ['在 AD⊥DC 的条件下']])
  assert.equal(readProblemPlan('共用题干。(1) 若 AD⊥PB，求面积。(2) 若 AD⊥PB，求长度。').subQuestionScopes[0].independentGeometry, undefined)
})

test('optional subquestion metadata is bounded and ambiguous modeled flags are discarded', () => {
  const plan = validatePedagogyPlan({
    sharedStem: '题'.repeat(2100), subQuestions: ['第一问', '第二问'],
    subQuestionScopes: [{ index: 1, modeled: true, localConditions: ['条件'.repeat(300), false] },
      { index: 0, modeled: true, independentGeometry: 'invalid' }, { index: 1, localConditions: ['重复'] },
      { index: -1, modeled: true }, { index: 2 }, { index: 0.5 }, null],
  })
  assert.equal(plan.sharedStem.length, 2000)
  assert.deepEqual(plan.subQuestionScopes, [{ index: 0, modeled: false }, { index: 1, modeled: false, localConditions: ['条件'.repeat(250)] }])
})

test('all six built-in models supply complete teaching plans to canonical guide facts', () => {
  assert.equal(PRESETS.length, 6)
  for (const preset of PRESETS) {
    const model = buildPresetScene(preset.id, preset.parameter.default)
    const facts = createSceneFacts(model, false, 1)
    for (const key of ['subQuestions', 'givenFacts', 'axisStrategy', 'commonPitfalls']) assert.ok(facts.pedagogyPlan[key].length > 0, `${preset.id} ${key}`)
    facts.pedagogyPlan = { subQuestions: ['篡改的小问'] }
    const canonical = normalizeGuideRequest({ question: '请引导第(2)问', sceneState: facts, subQuestionIndex: 1 })
    assert.equal(canonical.subQuestionIndex, 1)
    assert.deepEqual(canonical.sceneState.pedagogyPlan, preset.pedagogyPlan)
    assert.throws(() => normalizeGuideRequest({ question: '引导', sceneState: facts, subQuestionIndex: 2 }), /subquestion/)
  }
})

test('dihedral sidePoints objects normalize in canonical and task-shaped model output', () => {
  const { text } = RECONSTRUCTION_EXAMPLES[3]
  const scene = compileLocalProblem(text).sceneDsl
  for (const sidePoints of [{ plane1: ['B'], plane2: ['D'] }, { plane1: 'B', plane2: ['D'] }]) {
    const targets = { ...scene.geometry.highlightTargets, sidePoints }
    const { taskType, ...measurement } = targets
    for (const source of [
      { ...scene, geometry: { ...scene.geometry, highlightTargets: targets } },
      { ...scene, mode: { ...measurement, kind: taskType }, geometry: { ...scene.geometry, highlightTargets: undefined } },
    ]) {
      const result = validateCompiledProblem({ supported: true, sceneDsl: source }, text)
      assert.deepEqual(result.sceneDsl.geometry.highlightTargets.sidePoints, ['B','D'])
      assert.equal(result.sceneDsl.mode.kind, 'custom_polyhedron')
    }
  }
  const invalid = { ...scene.geometry, highlightTargets: { ...scene.geometry.highlightTargets, sidePoints: { plane1: ['B', 'C'], plane2: 'D' } } }
  assert.throws(() => validateCompiledProblem({ ...scene, geometry: invalid }, text), /sidePoints 须为两个/)
  assert.throws(() => validateCustomGeometry(invalid), /sidePoints 须为两个/)
})

test('optional pedagogy plans are bounded, sanitized and carried through each scene family and canonical facts', () => {
  for (const index of [0, 1, 2, 3]) {
    const source = compileLocalProblem(RECONSTRUCTION_EXAMPLES[index].text).sceneDsl
    source.pedagogyPlan = {
      subQuestions: [' (1) 证明垂直 ', '(2) 求本题的空间度量', 42, ''],
      givenFacts: Array.from({length: 9}, (_, i) => '已知条件' + i),
      axisStrategy: '以题设原点建系，坐标轴沿三条适当方向。',
      commonPitfalls: ['混淆已知与待证', '丢失半平面的方向', '把样例当作一般证明', '多余条目'],
      teachingPoints: ['标出题设的已知关系', '作出辅助线', '列向量与点积等式'],
      arbitraryField: { code: 'ignored' },
    }
    const valid = validateSceneDSL(source), model = buildSceneDSL(valid, valid.parameter.initial)
    assert.deepEqual(valid.pedagogyPlan.subQuestions, ['(1) 证明垂直', '(2) 求本题的空间度量'])
    assert.equal(valid.pedagogyPlan.givenFacts.length, 6)
    assert.equal(valid.pedagogyPlan.commonPitfalls.length, 3)
    assert.deepEqual(valid.pedagogyPlan.teachingPoints, source.pedagogyPlan.teachingPoints)
    assert.equal('arbitraryField' in valid.pedagogyPlan, false)
    assert.deepEqual(model.pedagogyPlan, valid.pedagogyPlan)
    const facts = createSceneFacts(model, false, 1)
    assert.deepEqual(facts.pedagogyPlan, valid.pedagogyPlan)
    facts.pedagogyPlan = { axisStrategy: 'injected' }
    const canonical = normalizeGuideRequest({ question: '本题怎样建系？', history: [], intent: 'question', sceneState: facts })
    assert.deepEqual(canonical.sceneState.pedagogyPlan, valid.pedagogyPlan)
    source.pedagogyPlan = { subQuestions: 'invalid', givenFacts: [null], axisStrategy: 123, commonPitfalls: null, teachingPoints: ['有效要点', false, '第三步'] }
    const cleaned = validateSceneDSL(source)
    assert.deepEqual(cleaned.pedagogyPlan, {givenFacts: []})
    source.pedagogyPlan = { axisStrategy: '长'.repeat(800), commonPitfalls: ['误'.repeat(500)] }
    const bounded = validateSceneDSL(source).pedagogyPlan
    assert.equal(bounded.axisStrategy.length, 500)
    assert.equal(bounded.commonPitfalls[0].length, 240)
    source.pedagogyPlan = null
    assert.equal(validateSceneDSL(source).pedagogyPlan, undefined)
  }
})

test('a fixed non-BD fold can compile as a custom polyhedron without interception by the rectangle family', () => {
  const statement = '矩形ABCD沿AE翻折至固定姿态，平面PAE⊥平面AECD。求直线PC与平面AECD所成角。'
  const local = compileLocalProblem(statement)
  assert.equal(local.ok, false)
  assert.equal(local.message.includes('沿对角线 BD'), false)
  const source = {
    version: 1, title: '沿AE翻折后的构型', geometry: {
      type: 'custom_polyhedron', originVertex: 'A', representative: true,
      assumptions: ['未给长度，取满足面面垂直的代表性折后构型。'],
      vertices: { A: [0,0,0], E: [2,0,0], C: [2,2,0], D: [0,2,0], P: [0,0,2] },
      faces: [['A','E','C','D'], ['P','A','E'], ['P','E','C'], ['P','C','D'], ['P','D','A']],
      highlightTargets: {taskType:'line_plane_angle',line:['P','C'],plane1:{label:'底面',points:['A','E','C','D']}},
    }, mode:{kind:'custom_polyhedron'}, exploration: DSL_EXPLORATION,
  }
  assert.equal(validateCompiledProblem({supported:true,sceneDsl:source},statement).ok,true)
  const wrong = structuredClone(source)
  wrong.geometry.vertices.P = [1,1,2]
  assert.throws(()=>validateCompiledProblem(wrong,statement), /平面PAE⊥平面AECD.*残差/)
})

test('all reconstruction examples compile into native scene models without replacing their dimensions', () => {
  assert.equal(RECONSTRUCTION_EXAMPLES.length, 6)
  for (const example of RECONSTRUCTION_EXAMPLES) {
    const result = compileLocalProblem(example.text); assert.equal(result.ok, true, result.message)
    const dsl = validateSceneDSL(result.sceneDsl)
    for (let i = 0; i <= 20; i++) {
      const { min, max, initial } = dsl.parameter
      const value = dsl.geometry.type === 'custom_polyhedron' && !dsl.movingPoint ? initial : min + (max - min) * i / 20
      const model = buildSceneDSL(dsl, value)
      assert.ok(model.measurements.every(x => Number.isFinite(x.value)))
      for (const step of model.customDefinition.steps) assert.doesNotThrow(() => validateDirective({ id: 1, ...step.directive }, model))
      if (model.sphere) for (const point of Object.values(model.polyhedron.vertices)) near(distance(point, model.sphere.center), model.sphere.radius)
    }
  }
  const m = buildSceneDSL(box(), .25); near(m.points.A.x, 3); near(m.points.M.y, 1); near(m.points.N.x, 1.5)
  assert.notEqual(m.section.shape, '正六边形')
})
test('the opening problem deterministically supplies the two target planes and a lesson', () => {
  const result = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  assert.equal(result.ok, true, result.message)
  const { sceneDsl } = result
  assert.equal(sceneDsl.geometry.type, 'custom_polyhedron')
  assert.equal(sceneDsl.geometry.representative, false)
  const model = buildSceneDSL(sceneDsl, sceneDsl.parameter.initial)
  assert.ok(model.custom.plane1 && model.custom.plane2)
  assert.deepEqual(model.customTargets.hinge, ['P', 'C'])
  assert.deepEqual(model.customTargets.sidePoints, ['B', 'D'])
  assert.ok(model.pedagogyPlan.subQuestions.length)
  assert.equal(model.customDefinition.steps.length, 3)
})
test('rectangular and rhombus folding preserve both side lengths and reconstruct unfolded quadrilaterals', () => {
  for (const geometry of [{ type: 'rectangle', width: 3, depth: 2 }, { type: 'rhombus', side: 3, angleDegrees: 80 }]) {
    const dsl = validateSceneDSL({ version: 1, title: '翻折', statement: '沿BD翻折', geometry, parameter: { min: 15, max: 180, initial: 90 }, fixedPoints: [], mode: { kind: 'folding', hinge: ['B', 'D'], movingPoints: ['A'] }, exploration: DSL_EXPLORATION })
    for (const angle of [15, 45, 90, 135, 180]) {
      const model = buildSceneDSL(dsl, angle), { A, B, C, D } = model.points
      near(distance(A, B), geometry.width ?? geometry.side); near(distance(A, D), geometry.depth ?? geometry.side)
      near(distance(C, D), geometry.width ?? geometry.side); near(distance(B, C), geometry.depth ?? geometry.side)
      near(model.folding.dihedralDegrees, angle)
      if (geometry.type === 'rectangle') {
        near(dot(sub(model.points.E, model.points.O), sub(B, D)), 0); near(dot(sub(model.points.F, model.points.O), sub(B, D)), 0)
        assert.equal(evaluateStudentLine(model, { from: 'O', to: 'E' }).valid, true)
        assert.equal(evaluateStudentLine(model, { from: 'O', to: 'F' }).valid, true)
      }
      if (angle === 180) near(dot(sub(B, A), sub(D, A)) / (distance(A, B) * distance(A, D)), geometry.type === 'rectangle' ? 0 : Math.cos(80 * Math.PI / 180))
    }
  }
})
const constrainedFold = String.raw`在矩形 $ABCD$ 中，$AB = 2$，$BC = 2\sqrt{3}$。将 $\triangle ABD$ 沿对角线 $BD$ 翻折至 $\triangle PBD$ 的位置，使得 $PC = \sqrt{7}$。若点 $F$ 在边 $BC$ 上，且 $BC = 3BF$，求证 $BD \perp PF$。在线段 $PC$ 上是否存在点 $M$，使得二面角 $M-BD-C$ 的大小为 $30^\circ$？求 $\frac{PM}{PC}$。`
test('BD folding releases unsupported measurements to the custom convex model', () => {
  const root5 = Math.sqrt(5), root3 = Math.sqrt(3)
  const rectangle = '矩形 ABCD 中，AB=1、BC=2。沿对角线 BD 将三角形 ABD 翻折到三角形 PBD 的位置，二面角为90°（两侧取 P、C）。'
  const rhombus = '菱形 ABCD 边长为 4，∠BAD=60°。E 为 BC 中点，DE 与 AC 交于 F。沿 BD 翻折三角形 ABD，使 A 到 P。'
  const faces = [['B', 'C', 'D'], ['B', 'C', 'P'], ['C', 'D', 'P'], ['D', 'B', 'P']]
  for (const [statement, vertices, sine] of [
    [rectangle + '求 DP 与平面 BCD 所成角的正弦。',
      { A: [1 / root5, -2 / root5, 0], B: [0, 0, 0], C: [4 / root5, 2 / root5, 0], D: [root5, 0, 0], P: [1 / root5, 0, 2 / root5] }, 1 / root5],
    [rhombus + '若二面角 P-BD-C 为 120°，求二面角 P-DE-C 的正弦。',
      { A: [0, 0, 0], B: [2, 2 * root3, 0], C: [6, 2 * root3, 0], D: [4, 0, 0], E: [4, 2 * root3, 0], F: [4, 4 * root3 / 3, 0], P: [1.5, root3 / 2, 3] }, 6 / Math.sqrt(61)],
  ]) {
    const local = compileLocalProblem(statement)
    if (local.ok) assert.equal(local.sceneDsl.geometry.type, 'custom_polyhedron')
    const highlightTargets = targetsFromProblem(statement)
    const source = {
      version: 1, title: '翻折后的凸实体', statement, exploration: DSL_EXPLORATION,
      mode: { kind: 'custom_polyhedron' },
      geometry: { type: 'custom_polyhedron', originVertex: 'B', faces, vertices, highlightTargets },
    }
    const result = validateCompiledProblem({ supported: true, sceneDsl: source }, statement)
    assert.equal(result.ok, true)
    const { custom } = buildSceneDSL(result.sceneDsl, 0)
    near(custom.linePlaneSine ?? Math.sin(custom.dihedralDegrees * Math.PI / 180), sine)
  }
  for (const goal of ['求 P 到底面 BCD 的距离。', '求四面体 PBCD 的外接球半径。', '证明 PD⊥底面 BCD。']) {
    const local = compileLocalProblem(rectangle + goal)
    if (local.ok) assert.equal(local.sceneDsl.geometry.type, 'custom_polyhedron')
    const dedicated = compileLocalProblem(rectangle).sceneDsl
    assert.throws(() => validateCompiledProblem(dedicated, rectangle + goal), /翻折目标需要使用通用多面体/)
  }
})

test('dedicated folding retains generic exploration, BD dihedrals and line-line proofs', () => {
  const configurations = [
    ['菱形ABCD的边长为2，∠BAD=60°，沿BD翻折。', 'rhombus'],
    ['矩形ABCD长3、宽2，沿BD翻折，求二面角A-DB-C。', 'rectangle'],
    [constrainedFold.replace('30^', '60^'), 'rectangle'],
    [constrainedFold.split('。在线段')[0] + '。', 'rectangle'],
  ]
  for (const [statement, family] of configurations) {
    const result = compileLocalProblem(statement)
    assert.equal(result.ok, true, result.message)
    assert.equal(result.sceneDsl.geometry.type, family)
    assert.equal(result.sceneDsl.mode.kind, 'folding')
    assert.equal(validateCompiledProblem(result.sceneDsl, statement).ok, true)
  }
  assert.equal(compileLocalProblem(configurations[2][0]).sceneDsl.mode.angleTarget.degrees, 60)
  assert.deepEqual(compileLocalProblem(configurations[3][0]).sceneDsl.mode.perpendicular, [['B', 'D'], ['P', 'F']])
})

test('the specialized BD folding compiler retains a primed vertex in its distance, proof and moving path', () => {
  const statement = constrainedFold.replace(/P(?=[BCFM])/g, 'P′')
  const result = compileLocalProblem(statement)
  assert.equal(result.ok, true, result.message)
  const { sceneDsl } = result
  assert.equal(sceneDsl.mode.foldedVertex, "P'")
  assert.equal(sceneDsl.movingPoint.from, "P'")
  assert.deepEqual(sceneDsl.mode.perpendicular, [['B', 'D'], ["P'", 'F']])
  const model = buildSceneDSL(sceneDsl, .5)
  near(distance(model.points["P'"], model.points.C), Math.sqrt(7))
})

test('a distance-constrained fold keeps F on BC and P fixed while solving the moving dihedral', () => {
  const result = compileLocalProblem(constrainedFold)
  assert.equal(result.ok, true, result.message)
  const dsl = validateSceneDSL(result.sceneDsl)
  const first = buildSceneDSL(dsl, 0), last = buildSceneDSL(dsl, 1)
  assert.equal(first.parameter.symbol, 't')
  assert.equal(first.points.A, undefined)
  near(distance(first.points.P, first.points.C), Math.sqrt(7))
  near(first.folding.dihedralDegrees, 60)
  near(distance(first.points.B, first.points.F), distance(first.points.B, first.points.C) / 3)
  near(distance(first.points.B, first.points.F) + distance(first.points.F, first.points.C), distance(first.points.B, first.points.C))
  near(dot(sub(first.points.D, first.points.B), sub(first.points.F, first.points.P)), 0)
  assert.deepEqual(last.points.P, first.points.P)
  assert.deepEqual(last.points.F, first.points.F)
  assert.deepEqual(first.points.M, first.points.P)
  assert.deepEqual(last.points.M, last.points.C)
  const stop = first.stops.find(x => x.label === '达到 30°')
  near(stop.value, .5)
  const model = buildSceneDSL(dsl, stop.value)
  near(model.measurements.find(x => x.label === '二面角 M-BD-C').value, 30)
  near(distance(model.points.P, model.points.M) / distance(model.points.P, model.points.C), .5)
  for (const step of model.customDefinition.steps) validateDirective({ id: 1, ...step.directive }, model)
})

test('folding validation rejects geometrically possible substitutions and marks unreachable targets', () => {
  const result = compileLocalProblem(constrainedFold)
  assert.equal(result.ok, true, result.message)
  for (const mutate of [
    d => { d.fixedPoints[0].from = 'D' },
    d => { d.mode.foldDistance.length = 3 },
    d => { d.mode.angleTarget.degrees = 40 },
  ]) {
    const candidate = structuredClone(result.sceneDsl)
    mutate(candidate)
    assert.throws(() => validateCompiledProblem(candidate, constrainedFold))
  }
  const impossible = compileLocalProblem(constrainedFold.replace('30^', '80^'))
  assert.equal(impossible.ok, true, impossible.message)
  const model = buildSceneDSL(impossible.sceneDsl, .25)
  assert.ok(model.tags.includes('线段上无法达到 80°'))
  assert.equal(model.stops.some(x => x.label === '达到 80°'), false)
})
test('invalid schema, topology injection, oversized geometry and hidden collinearity are rejected', () => {
  for (const mutate of [d => d.geometry.width = -1, d => d.geometry.depth = Infinity, d => d.mode.plane.points = ['X', 'M', 'P'], d => d.fixedPoints[0].name = '__proto__', d => d.movingPoint.from = 'P', d => d.parameter.initial = 9, d => d.exploration = []]) {
    const dsl = box(); mutate(dsl); assert.throws(() => validateSceneDSL(dsl))
  }
  // P is collinear with A,C at an interior parameter .37, not merely at endpoints/default.
  const dsl = box(); dsl.fixedPoints = []
  dsl.movingPoint = { name: 'P', kind: 'lerp', from: 'A1', to: 'B' }
  dsl.fixedPoints = [{ name: 'M', kind: 'lerp', from: 'A1', to: 'B', t: .37 }]
  dsl.mode.plane = { kind: 'points', points: ['A', 'M', 'P'] }
  assert.throws(() => validateSceneDSL(dsl))
  const wrong = box(); wrong.geometry.width = 4
  assert.throws(() => validateCompiledProblem({ supported: true, sceneDsl: wrong }, RECONSTRUCTION_EXAMPLES[0].text))
})
test('offline compilation rejects unknown families or missing dimensions without substituting a cube', () => {
  for (const s of ['圆锥的外接球', '长方体截面，P沿任意线运动', '矩形沿AC翻折，长3宽2', '菱形沿BD翻折，边长2', '墙角型三棱锥外接球，PA=2', '长方体长-3宽2高2，M、N为AB、AD中点，P在C1A1上运动，截面']) assert.equal(compileLocalProblem(s).ok, false, s)
})
test('bounded common-face/section checks distinguish a body diagonal from a valid section chord', () => {
  const m = buildPresetScene('cube-mnp', .25), p = m.points
  assert.equal(checkSurfaceConnection(CUBE, p.A, p.C1, m.section).valid, false)
  assert.equal(checkSurfaceConnection(CUBE, p.M, p.N, m.section).kind, 'face')
  assert.equal(checkSurfaceConnection(CUBE, p.M, p.P, m.section).kind, 'section')
  assert.equal(checkSurfaceConnection(CUBE, vec(-1, 0, 0), p.C, m.section).valid, false)
  assert.equal(checkSurfaceConnection(CUBE, p.A, p.A).kind, 'coincident')
  for (const t of [0, .25, .5, .75, 1]) {
    const scene = buildPresetScene('cube-mnp', t)
    for (const [name, point] of Object.entries(selectablePoints(scene))) assert.ok([point.x, point.y, point.z].every(Number.isFinite), name)
    assert.equal(evaluateStudentLine(scene, { from: 'M', to: 'P' }).valid, true)
  }
  assert.throws(() => evaluateStudentLine(m, { from: 'unknown', to: 'A' }))
  assert.equal(evaluateStudentLine(buildPresetScene('rhombus-fold', 180), { from: 'A', to: 'C' }).valid, true)
  assert.equal(evaluateStudentLine(buildPresetScene('rhombus-fold', 90), { from: 'A', to: 'C' }).valid, false)
})
test('surface checks are invariant under rigid transforms and different scales', () => {
  for (const size of [.01, 1, 100]) {
    const transform = p => vec(100 + size * (p.x * .6 - p.z * .8), -3 + size * p.y, 2 + size * (p.x * .8 + p.z * .6))
    const poly = { ...CUBE, vertices: Object.fromEntries(Object.entries(CUBE.vertices).map(([n, p]) => [n, transform(p)])) }
    assert.equal(checkSurfaceConnection(poly, poly.vertices.A, poly.vertices.B).valid, true)
    assert.equal(checkSurfaceConnection(poly, poly.vertices.A, poly.vertices.C1).valid, false)
    const face = [poly.vertices.A, poly.vertices.B, poly.vertices.C]; assert.ok(Math.hypot(...Object.values(cross(sub(face[1], face[0]), sub(face[2], face[0])))) > 0)
  }
})
test('custom DSL guide snapshots and behavioral correction are canonically recomputed server-side', () => {
  const model = buildSceneDSL(box(), .25)
  const req = { question: '我尝试连接A与C1', intent: 'construction', history: [], sceneState: createSceneFacts(model, false, 1), behaviorEvent: { type: 'aux-line-attempt', from: 'A', to: 'C1', result: { valid: true } } }
  req.sceneState.points.A.x = -999
  const normalized = normalizeGuideRequest(req)
  assert.equal(normalized.sceneState.points.A.x, 3); assert.equal(normalized.behaviorEvent.result.valid, false)
  const reply = buildFallbackReply(normalized)
  assert.match(reply.pedagogyReply, /没有共同落在一个有界表面或当前截面.*先作/)
  assert.equal(reply.directives.setParamValue, null)
  assert.equal(reply.directives.drawAuxLines.length, 1)
  validatePedagogyJson(reply, normalized); validateDirective({ id: 1, ...toDirectorDirective(reply, model) }, model)
  const unsafe = structuredClone(reply); unsafe.directives.setParamValue = .75
  assert.throws(() => validatePedagogyJson(unsafe, normalized))
  normalized.behaviorEvent.from = 'FAKE'; assert.throws(() => normalizeGuideRequest(normalized))
})

test('Beijing condition choices stay inside their two outer questions', () => {
  for (const [stem, first, second] of [
    ['2026 北京 18：在四棱锥 P-ABCD 中，底面为梯形。', '(1) 证明平面 PAD⊥平面 ABCD。',
      '(2) 再从条件①，条件②，条件③这三个条件中选择一个，求二面角 B-PC-D 的余弦值。条件①：PA=PD。条件②：PA⊥BC。条件③：PA=AB。'],
    ['2022 北京 17：在三棱锥 P-ABC 中，M、N 为棱上两点。', '(1) 证明 MN∥平面 PBC。',
      '(2) 再从下列两个条件中选择一个，求点 P 到平面 ABC 的距离。\n- ① AB⊥MN\n- ② BM=MN'],
    ['在三棱锥中，从下列条件中选择一个。', '1. 证明 MN∥BC。', '2. 求长度。\n① AB⊥MN\n② BM=MN'],
  ]) {
    for (const statement of [[stem, first, second].join('\n'), normalizeProblemText([stem, first, second].join('\n')).text]) {
      const plan = readProblemPlan(statement)
      assert.equal(plan.subQuestions.length, 2)
      assert.equal(plan.sharedStem, stem)
      assert.ok(plan.subQuestions[1].includes('①'))
      assert.ok(plan.subQuestions[1].includes('②'))
    }
  }
  const plan = readProblemPlan('条件①：PA=PD。条件②：PA⊥BC。\n(1) 证明。\n(2) 求距离。')
  assert.equal(plan.subQuestions.length, 2)
  assert.match(plan.sharedStem, /条件②/)
})

test('fullwidth periods split outer questions while decimals and nested steps do not', () => {
  const stem = '2022 全国乙文：在四棱锥中，PA=1.5，PB=2。'
  const first = '1。证明 PA⊥平面 ABCD。', second = '2。设 M 为 BC 中点，求距离。'
  assert.deepEqual(readProblemPlan([stem, first, second].join('\n')).subQuestions, [first, second])
  assert.deepEqual(readProblemPlan(normalizeProblemText([stem, first, second].join('\n')).text).subQuestions, [first, second])
  const nested = '2025 全国一卷 17：在四棱锥中。\n(1) 证明两线垂直。\n(2) 设点 P,B,C,D 均在球 O 的球面上。\n  1. 求球半径。\n  2. 求球的表面积。'
  for (const statement of [nested, normalizeProblemText(nested).text, nested.replace('(1)', '1.').replace('(2)', '2.')]) {
    const plan = readProblemPlan(statement)
    assert.equal(plan.subQuestions.length, 2)
    assert.match(plan.subQuestions[1], /求球半径/)
    assert.match(plan.subQuestions[1], /求球的表面积/)
  }
  assert.equal(readProblemPlan('已知长度为 1。另一个数为 2。\n1.5 是长度，求体积。').subQuestionScopes, undefined)
})

function fixedBox(side, fixedPoints, plane) {
  return { version: 1, title: '固定截面', statement: '题设固定截面', geometry: { type: 'box', width: side, depth: side, height: side },
    parameter: { min: 0, max: 0, initial: 0 }, fixedPoints, mode: { kind: 'section', plane }, exploration: DSL_EXPLORATION }
}
const fixedPoint = (name, from, to, t) => ({ name, kind: 'lerp', from, to, t })

test('S21: fixed MNK cuts a cube of side six without a moving point', () => {
  const dsl = validateSceneDSL(fixedBox(6, [fixedPoint('M','A','B',.5), fixedPoint('N','A','D',2/3), fixedPoint('K','A','A1',1/3)], {kind:'points',points:['M','N','K']}))
  const model = buildSceneDSL(dsl, 0)
  assert.equal(dsl.movingPoint, undefined)
  assert.deepEqual(dsl.parameter, {min:0,max:0,initial:0})
  assert.deepEqual(model.movingNames, [])
  assert.equal(model.section.vertices.length, 3)
  near(model.section.area, Math.sqrt(61))
  assert.equal(model.stops.length, 1)
  assert.deepEqual(model.coordinateNames, ['M','N','K'])
  for (const step of model.customDefinition.steps) validateDirective({id:1,...step.directive}, model)
  const collinear = fixedBox(6, [fixedPoint('M','A','B',.25),fixedPoint('N','A','B',.5),fixedPoint('K','A','B',.75)], {kind:'points',points:['M','N','K']})
  assert.throws(() => validateSceneDSL(collinear), /共线|退化/)
})

test('S23: three fixed edge midpoints give the regular hexagon section', () => {
  const dsl = validateSceneDSL(fixedBox(4, [fixedPoint('M','A','B',.5),fixedPoint('N','B','C',.5),fixedPoint('P','C1','D1',.5)], {kind:'points',points:['M','N','P']}))
  const model = buildSceneDSL(dsl, 0)
  assert.equal(model.section.shape, '正六边形')
  assert.equal(model.section.vertices.length, 6)
  near(model.section.area, 12*Math.sqrt(3))
  near(model.section.perimeter, 12*Math.sqrt(2))
})

test('S25: fixed normal plane x+y+2z=6 gives a five-vertex section', () => {
  const source = fixedBox(4, [fixedPoint('Q','D','D1',.75)], {kind:'normal',normal:{x:1,y:1,z:2},point:'Q'})
  const dsl = validateSceneDSL(source), model = buildSceneDSL(dsl, 0)
  assert.equal(model.section.vertices.length, 5)
  assert.equal(model.section.shape, '五边形')
  for (const {point:{x,y,z}} of model.section.vertices) near(x+y+2*z, 6)
  for (const step of model.customDefinition.steps) {
    assert.deepEqual(step.directive.highlightPoints, ['Q'])
    assert.deepEqual(step.directive.drawAuxLines, [])
    validateDirective({id:1,...step.directive}, model)
  }
  for (const normal of [{x:0,y:0,z:0}, {x:Infinity,y:0,z:1}]) assert.throws(() => validateSceneDSL({...source,mode:{kind:'section',plane:{...source.mode.plane,normal}}}))
  assert.throws(() => validateSceneDSL({...source,mode:{kind:'section',plane:{...source.mode.plane,point:'UNKNOWN'}}}))
})

test('box dimensions extend to twenty while other dedicated dimensions retain their limits', () => {
  const source = fixedBox(8, [], {kind:'points',points:['A','B','C']})
  for (const key of ['width','depth','height']) {
    assert.doesNotThrow(() => validateSceneDSL({...source,geometry:{...source.geometry,[key]:20}}))
    assert.throws(() => validateSceneDSL({...source,geometry:{...source.geometry,[key]:20.01}}), /20/)
  }
  for (const geometry of [{type:'rightTetrahedron',a:7,b:2},{type:'squarePyramid',side:7},{type:'rectangle',width:7,depth:2}]) {
    assert.throws(() => validateSceneDSL({...source,geometry}), /6/)
  }
})
