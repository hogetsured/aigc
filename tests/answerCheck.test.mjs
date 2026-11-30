import test from 'node:test'
import assert from 'node:assert/strict'
import { compileLocalCustomProblem, TRAPEZOID_EXAMPLE } from '../shared/customProblem.ts'
import { buildSceneDSL } from '../src/engine/sceneDsl.ts'
import { buildPresetScene } from '../src/data/presets.ts'
import { evaluateStudentAnswer, extractPolyhedronTargets, extractSurfaceTargets } from '../src/engine/answerCheck.ts'
import { validateSurfaceDSL } from '../shared/surfaceCompiler.ts'

test('extractPolyhedronTargets & extractSurfaceTargets surface method-agnostic quantities', () => {
  const compiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  assert.equal(compiled.ok, true)
  const custom = buildSceneDSL(compiled.sceneDsl, compiled.sceneDsl.parameter.initial)
  const customTargets = extractPolyhedronTargets(custom)
  assert.equal(customTargets.length, 1)
  assert.equal(customTargets[0].kind, 'cosine')

  const cube = buildPresetScene('cube-mnp', 0.25)
  const cubeTargets = extractPolyhedronTargets(cube)
  assert.equal(cubeTargets.length, 1)
  assert.equal(cubeTargets[0].kind, 'area')
  assert.equal(evaluateStudentAnswer(cubeTargets[0], '3√3').status, 'match')

  const corner = buildPresetScene('corner-sphere', 2)
  const sphereTargets = extractPolyhedronTargets(corner)
  assert.equal(sphereTargets.length, 1)
  assert.equal(evaluateStudentAnswer(sphereTargets[0], '√3').status, 'match')
  const doubled = evaluateStudentAnswer(sphereTargets[0], '2√3')
  assert.equal(doubled.status, 'mismatch')
  assert.ok(doubled.diagnostics.some(d => d.includes('直径')))

  const coneDsl = validateSurfaceDSL({
    version: 1, kind: 'revolution_solid', shape: 'cone', baseRadius: 3, height: 4,
    showInscribedSphere: true, sectionPlane: { mode: 'axial', zRatio: .5 },
    parameter: { min: 0, max: 1, initial: .72 },
    title: '圆锥与内切球',
    statement: '圆锥的底面半径为 R=3，高为 h=4。',
    formula: String.raw`V=\frac{\pi R^2 h}{3}`,
    guidance: '先看轴截面，再求体积与内切球半径。',
  })
  const coneTargets = extractSurfaceTargets(coneDsl)
  assert.equal(coneTargets.length, 2)
  assert.equal(evaluateStudentAnswer(coneTargets[0], '12π').status, 'match')
  assert.equal(evaluateStudentAnswer(coneTargets[1], '3/2').status, 'match')

  const noOneThird = evaluateStudentAnswer(coneTargets[0], '36π')
  assert.equal(noOneThird.status, 'mismatch')
  assert.ok(noOneThird.diagnostics.some(d => d.includes('1/3')))

  const noPi = evaluateStudentAnswer(coneTargets[0], '12')
  assert.equal(noPi.status, 'mismatch')
  assert.ok(noPi.diagnostics.some(d => d.includes('π')))

  const vivianiDsl = validateSurfaceDSL({
    version: 1, kind: 'integral_region', integralKind: 'triple_integral', integrandExpr: 'z',
    domain: { coord: 'polar', thetaMin: -Math.PI / 2, thetaMax: Math.PI / 2, rMinExpr: '0', rMaxExpr: '2*cos(theta)' },
    zLowExpr: '0', zHighExpr: 'sqrt(4-r^2)', defaultDemoMode: 'ray',
    parameter: { min: 0, max: 1, initial: .5 },
    title: '偏心圆柱与上半球',
    statement: '在公共区域上计算三重积分。',
    domainLabel: String.raw`D_{xy}`,
    zBoundsLabel: String.raw`0\le z\le \sqrt{4-r^2}`,
    formula: String.raw`I=\iiint_\Omega z\,\mathrm{d}V`,
    guidance: '投影到 xOy 平面后再定极坐标范围。',
  })
  assert.equal(extractSurfaceTargets(vivianiDsl).length, 0)
})

test('evaluateStudentAnswer detects sign flips and sin/cos confusion on dihedral cosines', () => {
  const compiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  const custom = buildSceneDSL(compiled.sceneDsl, compiled.sceneDsl.parameter.initial)
  const [target] = extractPolyhedronTargets(custom)

  const flipped = evaluateStudentAnswer(target, String(-target.expected))
  assert.equal(flipped.status, 'mismatch')
  assert.ok(flipped.diagnostics.some(d => d.includes('正负号相反')))

  const swappedSin = evaluateStudentAnswer(target, String(Math.sqrt(1 - target.expected ** 2)))
  assert.equal(swappedSin.status, 'mismatch')
  assert.ok(swappedSin.diagnostics.some(d => d.includes('正弦值与余弦值')))
})

test('representative models flag scale-dependent and underdetermined targets safely', () => {
  const compiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  assert.equal(compiled.ok, true)

  // Scale-only representative model: angle is NOT representativeOnly, distance/volume ARE representativeOnly
  const scaleOnlyDsl = structuredClone(compiled.sceneDsl)
  scaleOnlyDsl.geometry.representative = true
  scaleOnlyDsl.geometry.assumptions = ['已为未定边长赋代表性数值以便三维探究；这些数值下的度量不代表原题的唯一答案。']
  scaleOnlyDsl.geometry.highlightTargets.taskType = 'dihedral'
  const scaleOnlyAngleModel = buildSceneDSL(scaleOnlyDsl, scaleOnlyDsl.parameter.initial)
  const angleTargets = extractPolyhedronTargets(scaleOnlyAngleModel)
  assert.equal(angleTargets.find(t => t.id === 'dihedral-cos')?.representativeOnly, undefined)

  const scaleOnlyVolDsl = structuredClone(scaleOnlyDsl)
  scaleOnlyVolDsl.geometry.highlightTargets = { taskType: 'volume' }
  const scaleOnlyVolModel = buildSceneDSL(scaleOnlyVolDsl, scaleOnlyVolDsl.parameter.initial)
  const volTargets = extractPolyhedronTargets(scaleOnlyVolModel)
  assert.equal(volTargets.find(t => t.id === 'volume')?.representativeOnly, true)

  // Non-scale assumption (e.g., assumed vertex projection): ALL targets including angles are representativeOnly
  const underdeterminedDsl = structuredClone(scaleOnlyDsl)
  underdeterminedDsl.geometry.assumptions = ['题干未确定顶点 P 的投影，代表性构型取 P 在 A 正上方，仅用于空间探究。']
  const underdeterminedModel = buildSceneDSL(underdeterminedDsl, underdeterminedDsl.parameter.initial)
  const underTargets = extractPolyhedronTargets(underdeterminedModel)
  assert.ok(underTargets.length > 0 && underTargets.every(t => t.representativeOnly === true))

  // Surface DSL with symbolicAssumptions marks volume/radius targets as representativeOnly
  const symbolicCone = validateSurfaceDSL({
    version: 1, kind: 'revolution_solid', shape: 'cone', baseRadius: 3, height: 4,
    showInscribedSphere: true, sectionPlane: { mode: 'axial', zRatio: .5 },
    parameter: { min: 0, max: 1, initial: .72 },
    symbolicAssumptions: [{ symbol: 'R', value: 3 }, { symbol: 'h', value: 4 }],
    title: '圆锥（含符号参数）',
    statement: '圆锥的底面半径为 R，高为 h。',
    formula: String.raw`V=\frac{\pi R^2 h}{3}`,
    guidance: '保留符号推导。',
  })
  const surfTargets = extractSurfaceTargets(symbolicCone)
  assert.ok(surfTargets.length === 2 && surfTargets.every(t => t.representativeOnly === true))
})

test('section area coexists with custom volume and point-distance targets', () => {
  const model=buildPresetScene('cube-mnp',.25)
  const multiple={...model,custom:{taskType:'section',volume:8,pointPlaneDistance:2}}
  const targets=extractPolyhedronTargets(multiple)
  assert.deepEqual(targets.map(t=>t.id),['pp-dist','volume','section-area'])
  assert.equal(evaluateStudentAnswer(targets[2],'3√3').status,'match')
  assert.deepEqual(extractPolyhedronTargets({...multiple,section:undefined}).map(t=>t.id),['pp-dist','volume'])
  const representative={...multiple,sceneDsl:{geometry:{type:'custom_polyhedron',representative:true,assumptions:['未定尺寸']}}}
  assert.equal(extractPolyhedronTargets(representative).find(t=>t.id==='section-area').representativeOnly,true)
})

test('angle answer-check aligns target metric with P1/P2 cosine, P6 angle degrees, and dihedral variants', () => {
  const baseCompiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  assert.equal(baseCompiled.ok, true)

  // Astra P2: rectangular base 3x4 (diagonal AC = 5), PA = 12 => PC = 13, cos(PC, ABCD) = 5/13
  const rectPyramidDsl = structuredClone(baseCompiled.sceneDsl)
  rectPyramidDsl.geometry.vertices = { A: [0, 0, 0], B: [3, 0, 0], C: [3, 4, 0], D: [0, 4, 0], P: [0, 0, 12] }
  rectPyramidDsl.geometry.faces = [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']]
  rectPyramidDsl.geometry.highlightTargets = { taskType: 'line_plane_angle', line: ['P', 'C'], plane1: { label: '底面 ABCD', points: ['A', 'B', 'C', 'D'] } }
  rectPyramidDsl.pedagogyPlan = undefined
  rectPyramidDsl.statement = '矩形底四棱锥 P-ABCD 中，AB=3，AD=4，PA⊥底面 ABCD，PA=12。求侧棱 PC 与底面 ABCD 所成角的余弦值。'
  const p2Model = buildSceneDSL(rectPyramidDsl, 0)
  const p2Targets = extractPolyhedronTargets(p2Model)
  assert.equal(p2Targets.length, 1)
  assert.equal(p2Targets[0].id, 'lp-cos')
  assert.equal(p2Targets[0].kind, 'cosine')
  assert.ok(Math.abs(p2Targets[0].expected - 5 / 13) < 1e-9)
  assert.equal(evaluateStudentAnswer(p2Targets[0], '5/13').status, 'match')
  const p2SineInput = evaluateStudentAnswer(p2Targets[0], '12/13')
  assert.equal(p2SineInput.status, 'mismatch')
  assert.ok(p2SineInput.diagnostics.some(d => d.includes('正弦值与余弦值')))
  assert.ok(p2Model.measurements.some(m => m.label === '线面角 cosα' && Math.abs(m.value - 5 / 13) < 1e-6))

  // Astra P1: PA = 5 => cos = sin = 1/sqrt(2), still targets lp-cos (not lp-sin)
  const p1Dsl = structuredClone(rectPyramidDsl)
  p1Dsl.geometry.vertices.P = [0, 0, 5]
  p1Dsl.statement = '矩形底四棱锥 P-ABCD 中，AB=3，AD=4，PA⊥底面 ABCD，PA=5。求侧棱 PC 与底面 ABCD 所成角的余弦值。'
  const p1Model = buildSceneDSL(p1Dsl, 0)
  const [p1Target] = extractPolyhedronTargets(p1Model)
  assert.equal(p1Target.id, 'lp-cos')
  assert.equal(p1Target.kind, 'cosine')
  assert.equal(evaluateStudentAnswer(p1Target, '1/√2').status, 'match')

  // Astra P6: skew lines at 45 degrees, statement asks angle size
  const skewDsl = structuredClone(rectPyramidDsl)
  skewDsl.geometry.vertices = { A: [0, 0, 0], B: [2, 0, 0], C: [2, 2, 0], D: [0, 2, 0], P: [0, 0, 2] }
  skewDsl.geometry.highlightTargets = { taskType: 'line_line_angle', line: ['P', 'B'], line2: ['A', 'D'] }
  skewDsl.statement = '正四棱锥条件中，AB=2，PA=2。求异面直线 PB 与 CD 所成角的大小。'
  const p6Model = buildSceneDSL(skewDsl, 0)
  // For P(0,0,2), B(2,0,0), vector PB=(2,0,-2), A(0,0,0), C(2,2,0) => AC=(2,2,0) => dot=4/(sqrt(8)*sqrt(8))=1/2 (60 deg); instead test AC' vs AB = 45 deg
  skewDsl.geometry.highlightTargets = { taskType: 'line_line_angle', line: ['P', 'B'], line2: ['A', 'B'] }
  const p6Model45 = buildSceneDSL(skewDsl, 0)
  const [p6Target] = extractPolyhedronTargets(p6Model45)
  assert.equal(p6Model.custom.lineLineDegrees !== undefined, true)
  assert.equal(p6Target.id, 'll-deg')
  assert.equal(p6Target.kind, 'angle_deg')
  assert.equal(p6Target.unit, '°')
  assert.ok(Math.abs(p6Target.expected - 45) < 1e-6)
  for (const ans of ['45', '45°', '45度', 'π/4', 'pi/4']) {
    assert.equal(evaluateStudentAnswer(p6Target, ans).status, 'match', `expected ${ans} to match 45°`)
  }
  const trigWrong = evaluateStudentAnswer(p6Target, '√2/2')
  assert.equal(trigWrong.status, 'mismatch')
  assert.ok(trigWrong.diagnostics.some(d => d.includes('角度') && d.includes('三角函数值')))

  // Dihedral sine, tangent, angle_deg, given-condition immunity & multi-question disambiguation
  const customDihedral = buildSceneDSL(baseCompiled.sceneDsl, 0)
  const [cosGivenTarget] = extractPolyhedronTargets({
    ...customDihedral,
    statement: '已知二面角 P-BD-A 为 60°。求二面角 B-PC-D 的余弦值。',
    pedagogyPlan: undefined,
  })
  assert.equal(cosGivenTarget.id, 'dihedral-cos')

  const [sinTarget] = extractPolyhedronTargets({
    ...customDihedral,
    statement: '求二面角 B-PC-D 的正弦值。',
    pedagogyPlan: undefined,
  })
  assert.equal(sinTarget.id, 'dihedral-sin')
  assert.equal(sinTarget.kind, 'sine')
  assert.ok(Math.abs(sinTarget.expected - Math.sqrt(1 - customDihedral.custom.dihedralCosine ** 2)) < 1e-9)

  const [tanTarget] = extractPolyhedronTargets({
    ...customDihedral,
    statement: '求二面角 B-PC-D 的正切值。',
    pedagogyPlan: undefined,
  })
  assert.equal(tanTarget.id, 'dihedral-tan')
  assert.equal(tanTarget.kind, 'tangent')
  const cotInput = evaluateStudentAnswer(tanTarget, String(1 / tanTarget.expected))
  assert.equal(cotInput.status, 'mismatch')
  assert.ok(cotInput.diagnostics.some(d => d.includes('正切值与余切值')))

  const [degTarget] = extractPolyhedronTargets({
    ...customDihedral,
    statement: '求二面角 B-PC-D 的大小。',
    pedagogyPlan: undefined,
  })
  assert.equal(degTarget.id, 'dihedral-deg')
  assert.equal(degTarget.kind, 'angle_deg')

  const multiTargets = extractPolyhedronTargets({
    ...p2Model,
    pedagogyPlan: {
      sharedStem: '在四棱锥 P-ABCD 中。',
      subQuestions: ['(1) 求直线 PC 与底面所成角的余弦值', '(2) 求二面角 B-PC-D 的大小'],
      givenFacts: [],
    },
  })
  assert.equal(multiTargets[0].id, 'lp-cos')

  // Orthogonal tangent fallback (cos = 0 => angle_deg = 90)
  const rightModel = {
    ...customDihedral,
    statement: '求二面角正切值',
    pedagogyPlan: undefined,
    custom: { ...customDihedral.custom, dihedralCosine: 0, dihedralDegrees: 90 },
  }
  const [rightFallback] = extractPolyhedronTargets(rightModel)
  assert.equal(rightFallback.id, 'dihedral-deg')
  assert.equal(rightFallback.expected, 90)
})
