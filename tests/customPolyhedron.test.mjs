import test from 'node:test'
import assert from 'node:assert/strict'
import { compileLocalProblem, restoreParentProblem, validateCompiledProblem } from '../shared/problemCompiler.ts'
import { RHOMBUS_PYRAMID_EXAMPLE, TRAPEZOID_EXAMPLE, modeledProblemText, modeledSubQuestionFromProblem, targetsFromProblem, validateCustomProblemFacts, movingPointFromProblem } from '../shared/customProblem.ts'
import { readProblemPlan } from '../src/engine/pedagogyPlan.ts'
import { extractPolyhedronTargets } from '../src/engine/answerCheck.ts'
import { extractCheckablePlanes } from '../src/engine/normalCheck.ts'
import { buildSceneDSL, validateSceneDSL } from '../src/engine/sceneDsl.ts'
import { customPolyhedron, refsPlanes, validateCustomGeometry } from '../src/engine/customPolyhedron.ts'
import { distance, dot, mathToScene, solveCustomPolyhedron, sub, vec } from '../src/engine/geometryEngine.ts'
import { CustomPolyhedronVisual } from '../src/engine/customRenderer.ts'
import { ArrowHelper, Mesh, Texture, Vector3 } from 'three'
import { createSceneFacts, normalizeGuideRequest, buildFallbackReply, toDirectorDirective, validatePedagogyJson } from '../shared/socratic.ts'
import { validateDirective } from '../src/engine/validateDirective.ts'
import { normalizePlane } from '../src/engine/planeHighlights.ts'
import { buildPresetScene } from '../src/data/presets.ts'
import { AuxiliaryVisual, MathSceneVisual } from '../src/engine/sceneRenderer.ts'
import { systemPrompt } from '../server/prompt.ts'
const near = (a, b, e = 1e-8) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`)
function dsl() { const result = compileLocalProblem(TRAPEZOID_EXAMPLE); assert.equal(result.ok, true, result.message); return result.sceneDsl }

test('point-plane questions and numerical facts recognize unlabeled points and all face prefixes', () => {
  const geometry = {
    vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [0, 2, 0], A1: [0, 0, 2], B1: [2, 0, 2], C1: [0, 2, 2], M: [1, 1, 0], D: [1, 0, 2] },
    faces: [['A', 'B', 'C'], ['A1', 'B1', 'C1'], ['A', 'B', 'B1', 'A1'], ['B', 'C', 'C1', 'B1'], ['C', 'A', 'A1', 'C1']],
  }
  for (const [phrase, point, plane, expected] of [
    ['A1 到侧面 BB1C1C', 'A1', ['B', 'B1', 'C1', 'C'], Math.SQRT2],
    ['C1 到底面 ABC', 'C1', ['A', 'B', 'C'], 2],
    ['C 到平面 AMC1', 'C', ['A', 'M', 'C1'], 2 / Math.sqrt(3)],
    ['点 D 到面 BCC1B1', 'D', ['B', 'C', 'C1', 'B1'], 1 / Math.SQRT2],
  ]) {
    for (const suffix of ['距离', '的距离']) {
      const statement = '求 ' + phrase + suffix + '。'
      const target = targetsFromProblem(statement)
      assert.equal(target.taskType, 'point_plane_dist')
      assert.equal(target.point, point)
      assert.deepEqual(target.plane1.points, plane)
      const source = dsl()
      const custom = { type: 'custom_polyhedron', originVertex: 'A', ...geometry, highlightTargets: target }
      const { sceneDsl } = validateCompiledProblem({ ...source, geometry: custom }, statement)
      near(buildSceneDSL(sceneDsl, 0).custom.pointPlaneDistance, expected)
      const facts = '已知 ' + phrase + suffix + '='
      assert.doesNotThrow(() => validateCustomProblemFacts(sceneDsl.geometry, facts + expected.toFixed(10) + '。'))
      assert.throws(() => validateCustomProblemFacts(sceneDsl.geometry, facts + '9。'), /距离.*残差/)
    }
  }
  assert.equal(targetsFromProblem('求 AB 到侧面 ABC 的距离。'), null)
  const statement = '求点 D 到平面 BCC1B1 的距离，点 D 到平面 BCC1B1 的距离。'
  assert.equal(targetsFromProblem(statement).point, 'D')
  assert.equal(targetsFromProblem('求 C1A 与底面 ABC 所成角。').taskType, 'line_plane_angle')
  assert.equal(targetsFromProblem('证明 C1A1 平行于底面 ABC。').taskType, 'line_plane_angle')
  assert.deepEqual(targetsFromProblem('证明 AA1 垂直于底面 ABC。').line, ['A', 'A1'])
})

test('plane-plane perpendicular proofs keep both named planes through target and fact validation', () => {
  const source = dsl()
  for (const [relation, points, vertices, faces] of [
    ['平面 PAM⊥平面 PBD', [['P', 'A', 'M'], ['P', 'B', 'D']],
      { A: [0, Math.SQRT2, 0], B: [1, Math.SQRT2, 0], C: [1, 0, 0], D: [0, 0, 0], M: [1, Math.SQRT2 / 2, 0], P: [0, 0, 1] }, source.geometry.faces],
    ['平面 BED⊥平面 ACD', [['B', 'E', 'D'], ['A', 'C', 'D']],
      { D: [0, 0, 0], A: [Math.SQRT2, 0, 0], C: [0, Math.SQRT2, 0], B: [Math.SQRT2 / 2, Math.SQRT2 / 2, Math.sqrt(3)], E: [Math.SQRT2 / 2, Math.SQRT2 / 2, 0] },
      [['A', 'C', 'D'], ['A', 'C', 'B'], ['C', 'D', 'B'], ['D', 'A', 'B']]],
  ]) {
    const statement = '证明 ' + relation + '。'
    const target = targetsFromProblem(statement)
    assert.equal(target.taskType, 'perpendicular')
    assert.deepEqual([target.plane1.points, target.plane2.points], points)
    assert.equal(target.line, undefined)
    assert.equal(targetsFromProblem(statement.replace('证明 平面', '证明 ')), null)
    assert.equal(targetsFromProblem(statement.replace('证明 平面', '证明 面')).line, undefined)
    const geometry = { type: 'custom_polyhedron', originVertex: 'A', vertices, faces, highlightTargets: target }
    const { sceneDsl } = validateCompiledProblem({ ...source, geometry }, statement)
    const metric = buildSceneDSL(sceneDsl, 0).custom
    assert.equal(metric.perpendicularKind, '面面')
    near(metric.perpendicularResidual, 0)
    assert.doesNotThrow(() => validateCustomProblemFacts(sceneDsl.geometry, '已知 ' + relation.replace(/^平面/, '侧面').replace('⊥平面', '垂直于底面') + '。'))
    const wrong = { ...sceneDsl.geometry, highlightTargets: { taskType: 'perpendicular', line: points[0].slice(1), plane1: target.plane2 } }
    assert.throws(() => validateCustomProblemFacts(wrong, statement), /目标点\/线\/面/)
  }
})

test('segment-ratio facts accept coefficients and divisors on both sides without confusing absolute lengths', () => {
  const geometry = { ...dsl().geometry, vertices: {
    A: [0, 0, 0], B: [2, 0, 0], C: [2, 2, 0], D: [-1, 2, 0], E: [-1, 2, 1], D1: [-1, 2, 3],
    A1: [2, 0, 4], B1: [2, 0, 3], F: [2, 0, 2], P: [0, 0, 2],
  } }
  for (const [valid, invalid, rejectedEdge] of [
    ['2DE=ED1', '3DE=ED1', 'DE'],
    ['BF=2FB1', 'BF=3FB1', 'BF'],
    ['3AB=2CD', '3AB=4CD', 'AB'],
    ['A1B=2BC', 'A1B=3BC', 'A1B'],
    ['DE=ED1/2', 'DE=ED1/3', 'DE'],
    ['2·DE/4=3×ED1/12', '2·DE/3=3×ED1/12', 'DE'],
    ['PA=2', 'PA=3', 'PA'],
  ]) {
    assert.doesNotThrow(() => validateCustomProblemFacts(geometry, valid + '。'))
    assert.throws(() => validateCustomProblemFacts(geometry, invalid + '。'), new RegExp('边 ' + rejectedEdge + ' 题设应为'))
  }
  const scaledLength = { ...geometry, vertices: { ...geometry.vertices, E: [-1, 2, .5] } }
  for (const equation of ['2DE=1', '2×DE=1']) {
    assert.doesNotThrow(() => validateCustomProblemFacts(scaledLength, equation + '。'))
  }
  const chain = { ...geometry, vertices: { ...geometry.vertices, C: [0, 2, 0] } }
  assert.doesNotThrow(() => validateCustomProblemFacts(chain, 'PA=AC=2。'))
  assert.throws(() => validateCustomProblemFacts(geometry, 'PA=AC=2。'), /边 AC 题设应为/)
  assert.throws(() => validateCustomProblemFacts({ ...chain, vertices: { ...chain.vertices, P: [0, 0, 3] } }, 'PA=AC=2。'), /边 PA 题设应为/)
})

test('each independent pyramid question compiles only its own conditions and retains the whole problem on switch', () => {
  const stem = '在四棱锥 P-ABCD 中，AB=√3，CD=1，PA=2，PA⊥平面 ABCD。'
  const first = '(1) 当 AD⊥PB 时，证明直线 AD 平行于平面 PBC。'
  const second = '(2) 当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。'
  const statement = [stem, first, second].join('\n')
  const root3 = Math.sqrt(3)
  const { geometry, ...base } = dsl()
  const inverse = { ...base, pedagogyPlan: { givenFacts: ['AD⊥PB'] }, geometry: {
    ...geometry,
    vertices: { A: [0, 0, 0], B: [root3, 0, 0], C: [root3, 1, 0], P: [0, 0, 2], D: [root3 / 2, 3 / 2, 0] },
    highlightTargets: { taskType: 'dihedral', hinge: ['P', 'C'], sidePoints: ['D', 'A'],
      plane1: { label: '面 DPC', points: ['D', 'P', 'C'] }, plane2: { label: '面 ACP', points: ['A', 'C', 'P'] } },
  } }
  const partTwo = validateCompiledProblem(inverse, statement).sceneDsl
  const model = buildSceneDSL(partTwo, 0)
  const { A, B, C, D, P } = model.points
  near(distance(A, D), root3)
  near(distance(C, D), 1)
  near(dot(sub(D, A), sub(C, D)), 0)
  assert.notEqual(dot(sub(D, A), sub(B, P)), 0)
  near(Math.sin(model.custom.dihedralDegrees * Math.PI / 180), Math.sqrt(42) / 7)
  assert.equal(partTwo.pedagogyPlan.subQuestionScopes.find(scope => scope.modeled).index, 1)
  assert.ok(partTwo.pedagogyPlan.givenFacts.every(fact => !fact.includes('AD⊥PB')))
  assert.equal(targetsFromProblem(statement).taskType, 'dihedral')
  assert.throws(() => validateCompiledProblem(inverse, statement.replace('√42/7', '1/2')), /正弦值.*残差/)
  const wrongTarget = structuredClone(inverse)
  wrongTarget.geometry.highlightTargets = { taskType: 'perpendicular', line: ['P', 'A'], line2: ['C', 'D'] }
  assert.throws(() => validateCompiledProblem(wrongTarget, statement), /目标点\/线\/面/)

  const proof = { ...base, pedagogyPlan: undefined, geometry: { ...geometry,
    vertices: { A: [0, 0, 0], B: [root3, 0, 0], C: [1, 2, 0], P: [0, 0, 2], D: [0, 2, 0] },
    highlightTargets: { taskType: 'perpendicular', line: ['B', 'P'], line2: ['A', 'D'] },
  } }
  assert.equal(validateCompiledProblem(proof, statement).sceneDsl.pedagogyPlan.subQuestionScopes.find(scope => scope.modeled).index, 0)
  const scoped = modeledProblemText(partTwo.statement, 0)
  assert.equal(scoped, [stem, first].join('\n'))
  const parallel = { taskType: 'line_plane_angle', line: ['A', 'D'], plane1: { label: '面PBC', points: ['P', 'B', 'C'] } }
  assert.deepEqual(targetsFromProblem(scoped), parallel)
  const parallelProof = { ...proof, geometry: { ...proof.geometry, highlightTargets: parallel } }
  assert.equal(validateCompiledProblem(parallelProof, statement).sceneDsl.pedagogyPlan.subQuestionScopes.find(scope => scope.modeled).index, 0)
  assert.equal(targetsFromProblem('已知 AD∥平面 PBC。求棱 PD 的长度。'), null)
  const misScoped = { ...inverse, pedagogyPlan: { subQuestions: [first, second], subQuestionScopes: [{ index: 0, modeled: true, independentGeometry: false }] } }
  assert.throws(() => validateCompiledProblem(misScoped, statement), /AD⊥PB.*残差/)
  const focused = validateCompiledProblem(proof, scoped).sceneDsl
  const switched = validateSceneDSL(restoreParentProblem(partTwo, focused, 0))
  assert.equal(switched.statement, statement)
  assert.equal(switched.pedagogyPlan.sharedStem, stem)
  assert.deepEqual(switched.pedagogyPlan.subQuestions, [first, second])
  assert.deepEqual(switched.pedagogyPlan.subQuestionScopes.map(scope => scope.modeled), [true, false])
  near(buildSceneDSL(switched, 0).custom.perpendicularResidual, 0)
  assert.throws(() => validateCompiledProblem(inverse, scoped), /AD⊥PB.*残差/)

  const request = normalizeGuideRequest({ question: '该怎么开始？', subQuestionIndex: 0, sceneState: createSceneFacts(model, false, 1) })
  assert.match(systemPrompt(request), /严格只解答第\(1\)问/)
  assert.match(systemPrompt(request), /其他小问独有的条件/)
  assert.match(systemPrompt(request), /当前 3D 坐标按第\(2\)问的条件构建/)
  const fallback = buildFallbackReply(request)
  assert.match(fallback.pedagogyReply, /切换到第\(1\)问的 3D 视图/)
  assert.deepEqual(fallback.directives.drawAuxLines, [])
  const switchedRequest = { ...request, sceneState: createSceneFacts(buildSceneDSL(switched, 0), false, 1) }
  assert.doesNotMatch(systemPrompt(switchedRequest), /当前 3D 坐标按第/)
})

test('inverse targets can bind to an explicit line-plane or distance condition before the question verb', () => {
  const stem = TRAPEZOID_EXAMPLE.split('求')[0]
  const plane1 = { label: '底面', points: ['A', 'B', 'C', 'D'] }
  const base = dsl()
  for (const [condition, value, target] of [
    ['直线 PB 与平面 ABCD 所成角的正弦值', '3/5', { taskType: 'line_plane_angle', line: ['P', 'B'], plane1 }],
    ['点 P 到平面 ABCD 的距离', '3', { taskType: 'point_plane_dist', point: 'P', plane1 }],
  ]) {
    const statement = stem + '(1) 当' + condition + '为' + value + '时，求棱 PA 的长。'
    const source = { ...base, geometry: { ...base.geometry, highlightTargets: target } }
    assert.equal(validateCompiledProblem(source, statement).ok, true)
    assert.throws(() => validateCompiledProblem(source, statement.replace('为' + value + '时', '为1/2时')), /残差/)
  }
})

test('an EF fold accepts prime vertices and a triangulated hull while still verifying intact and post-fold conditions', () => {
  const statement = "在直角梯形 ABCD 中，AB∥CD，∠DAB=90°，AB=4，AD=2，F 为 CD 中点，EB=3，FC=1，EF=2。沿 EF 将四边形 ADFE 翻折 60°，使 A、D 分别移到 A′、D′，形成 A′D′EFCB。A′D′=2，N′ 为 A′D′ 的中点，D′N′=A′D′/2。求二面角 A′-EF-B 的余弦值。"
  const height = Math.sqrt(3) / 2
  const source = { ...dsl(), pedagogyPlan: undefined, fixedPoints: [{ name: 'N′', kind: 'lerp', from: 'A′', to: "D'", t: .5 }],
    exploration: [{ title: '识图', question: '找出折痕。', directive: { highlightPoints: ['A′', 'N′'], drawAuxLines: [['D′', 'E']] } }, ...dsl().exploration.slice(1)],
    geometry: {
      type: 'custom_polyhedron', originVertex: 'E', representative: true, assumptions: ['按题设取示意坐标以展示折后构型。'],
      vertices: { 'A′': [.5, 0, height], "D'": [.5, 2, height], E: [1, 0, 0], F: [1, 2, 0], C: [2, 2, 0], B: [4, 0, 0] },
      faces: [['A′', 'D′', 'F', 'E'], ['A′', 'D′', 'B'], ['D′', 'C', 'B'], ['A′', 'E', 'B'], ['D′', 'F', 'C'], ['E', 'F', 'C', 'B']],
      highlightTargets: { taskType: 'dihedral', plane1: { label: '折起面', points: ['A′', 'E', 'F'] },
        plane2: { label: '固定面', points: ['E', 'F', 'B'] }, hinge: ['E', 'F'], sidePoints: ['A′', 'B'] },
    },
  }
  const { sceneDsl } = validateCompiledProblem(source, statement)
  const model = buildSceneDSL(sceneDsl, 0)
  const shared = statement.replace('N′ 为 A′D′ 的中点，D′N′=A′D′/2。求二面角', '\n(1) N′ 为 A′D′ 的中点，求证 EF⊥平面 A′EB。\n(2) 求二面角')
  assert.equal(validateCompiledProblem(source, shared).ok, true)
  assert.equal(validateCompiledProblem(source, statement.replace('。沿 EF', '。\n(1) 沿 EF')).ok, true)
  assert.equal(sceneDsl.geometry.representative, true)
  assert.equal(Object.hasOwn(model.points, 'A'), false)
  assert.equal(Object.hasOwn(model.points, 'D'), false)
  assert.deepEqual(model.points["N'"], vec(.5, 1, height))
  near(model.custom.dihedralDegrees, 120)
  assert.deepEqual(sceneDsl.exploration[0].directive.highlightPoints, ["A'", "N'"])
  assert.equal(sceneDsl.exploration[0].directive.drawAuxLines[0].from, "D'")
  assert.throws(() => validateCompiledProblem(source, statement.replace('EB=3', 'EB=4')), /边 EB 题设应为/)
  assert.throws(() => validateCompiledProblem(source, statement.replace('A′D′=2', 'A′D′=3')), /边 A'D' 题设应为/)
  const wrongMidpoint = structuredClone(source)
  wrongMidpoint.fixedPoints[0].t = .4
  assert.throws(() => validateCompiledProblem(wrongMidpoint, shared), /N' 应为 A'D' 的中点/)
  assert.throws(() => validateCompiledProblem(wrongMidpoint, statement.replace('，D′N′=A′D′/2', '')), /N' 应为 A'D' 的中点/)
  assert.throws(() => validateCompiledProblem(wrongMidpoint, statement), /边 D'N' 题设应为/)
  const invalidHull = structuredClone(source)
  invalidHull.geometry.faces.splice(1, 2, ['A′', 'D′', 'C', 'B'])
  assert.throws(() => validateCompiledProblem(invalidHull, statement), /不共面/)
  const withMotion = validateSceneDSL({ ...source, statement, movingPoint: { name: 'P′', kind: 'lerp', from: 'A′', to: 'B' }, parameter: { min: 0, max: 1, initial: .5 } })
  assert.deepEqual(withMotion.movingPoint, { name: "P'", kind: 'lerp', from: "A'", to: 'B' })
  assert.deepEqual(buildSceneDSL(withMotion, 1).points["P'"], model.points.B)
})

test('plane references tokenize complete names and validate the cyclic polygon with scale-aware tolerances', () => {
  const points = { A: vec(), A1: vec(0, 0, 0), B: vec(2, 0, 0), C: vec(2, 2, 0), D: vec(0, 2, 0), M: vec(1, 0, 0), P: vec(1, 1, 1) }
  const normalized = normalizePlane('四边形 A₁、C、B、D', points)
  assert.equal(normalized.names[0], 'A1')
  assert.deepEqual([...normalized.names].sort(), ['A1', 'B', 'C', 'D'])
  assert.equal(distance(points.A1, points[normalized.names[1]]), 2, 'opposite corners are not neighbors')
  assert.deepEqual(normalizePlane(normalized.names, points).names, normalized.names)
  assert.deepEqual(normalized.centroid, vec(1, 1, 0))
  assert.deepEqual(normalizePlane(['A₁', 'B', 'C', 'A₁'], points).names, ['A1', 'B', 'C'])
  assert.throws(() => normalizePlane('平面 A₁ B Z', points), /unknown point/)
  assert.throws(() => normalizePlane(['A', 'A', 'B'], points), /3–8 distinct/)
  assert.throws(() => normalizePlane('面 ABM', points), /collinear/)
  assert.throws(() => normalizePlane(['A', 'B', 'C', 'P'], points), /coplanar/)
  assert.doesNotThrow(() => normalizePlane(['A', 'B', 'C', 'D'], { ...points, D: vec(0, 2, .001) }))
  assert.throws(() => normalizePlane(['A', 'B', 'C'], { ...points, C: vec(1, 1e-6, 0) }), /collinear/)
})

test('both directive validators enforce the plane limit and fixed-parameter intersection rule', () => {
  const model = buildPresetScene('cube-mnp', .2)
  const req = { intent: 'stage', sceneState: createSceneFacts(model, false, 1) }
  const reply = buildFallbackReply({ ...req, question: '高亮顶面' })
  const plane = ['A', 'B', 'IDD1']
  assert.ok(req.sceneState.points.IDD1)
  const checkBoth = (directive, pattern) => {
    const checks = [
      () => validateDirective({ id: 1, ...directive }, model),
      () => validatePedagogyJson({ ...reply, directives: { ...reply.directives, ...directive } }, req),
    ]
    for (const check of checks) {
      if (pattern) assert.throws(check, pattern)
      else assert.doesNotThrow(check)
    }
  }
  checkBoth({ highlightCustomPlanes: [plane], setParamValue: .2 })
  checkBoth({ highlightCustomPlanes: [plane], setParamValue: .5 }, /Transient intersections/)
  checkBoth({ highlightFaces: [plane.join('')], setParamValue: .5 }, /Transient intersections/)
  checkBoth({ highlightCustomPlanes: [['A', 'B', 'C'], ['A', 'C', 'D'], ['A', 'B', 'A1'], ['C', 'D', 'D1'], ['A', 'B', 'B1']] }, /up to 4/)
  checkBoth({ highlightCustomPlanes: [['A', 'B', 'C', 'D', 'A1', 'B1', 'C1', 'D1', 'P']] }, /3–8 distinct/)
  assert.deepEqual(validateDirective({ id: 1, highlightFaces: ['顶面 B₁ D₁ A₁ C₁'] }, model).highlightFaces, [model.polyhedron.faces[1].join('')])
  assert.deepEqual(validateDirective({ id: 1, highlightFaces: ['平面 A₁BD'] }, model).highlightCustomPlanes, [['A1', 'B', 'D']])
})

function mockLabelDocument(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  class Element {
    style = {}
    parentNode = null
    ownerDocument = { defaultView: { Element } }
    classList = { add: (...names) => { this.className = [this.className, ...names].join(' ') }, toggle() {} }
    append() {}
    setAttribute() {}
    remove() { this.removed = true }
  }
  globalThis.document = { createElement: () => new Element() }
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
  })
}

function movingDihedral() {
  const source = dsl()
  return {
    ...source,
    geometry: {
      type: 'custom_polyhedron', originVertex: 'A',
      vertices: {
        A: [0, 0, 0], B: [2, 0, 0], C: [2, 2, 0], D: [0, 2, 0],
        A1: [0, 0, 4], B1: [2, 0, 4], C1: [2, 2, 4], D1: [0, 2, 4],
        A2: [0, 0, 1], B2: [2, 0, 2], C2: [2, 2, 3], D2: [0, 2, 2],
      },
      faces: [['A', 'B', 'C', 'D'], ['A1', 'B1', 'C1', 'D1'], ['A', 'B', 'B1', 'A1'], ['B', 'C', 'C1', 'B1'], ['C', 'D', 'D1', 'C1'], ['D', 'A', 'A1', 'D1']],
      highlightTargets: {
        taskType: 'dihedral', hinge: ['A2', 'C2'], sidePoints: ['P', 'D2'],
        plane1: { label: '面PA2C2', points: ['P', 'A2', 'C2'] },
        plane2: { label: '面A2C2D2', points: ['A2', 'C2', 'D2'] },
      },
    },
    movingPoint: { name: 'P', kind: 'lerp', from: 'B', to: 'B1' },
    parameter: { min: 0, max: 1, initial: .25 },
    fixedPoints: [],
  }
}

test('G42 moving half-plane reaches 150° twice and opens to 180° at the midpoint', () => {
  const statement = '正四棱柱 ABCD-A1B1C1D1 满足 AB=2、AA1=4。A2、B2、C2、D2 依次在四条侧棱上，AA2=1、BB2=DD2=2、CC2=3。点 P 在 BB1 上运动，当二面角 P-A2C2-D2 为 150° 时求 B2P。'
  const { sceneDsl } = validateCompiledProblem(movingDihedral(), statement)
  for (const [t, expected] of [[.25, 150], [.5, 180], [.75, 150]]) {
    const model = buildSceneDSL(sceneDsl, t)
    near(model.custom.dihedralDegrees, expected)
    assert.deepEqual(model.custom.intersection.names, ['A2', 'C2'])
    near(distance(model.points.P, model.points.B2), t === .5 ? 0 : 1)
  }
  // A proportion point derived from P remains affine and names the same moving half-plane.
  const constructed = movingDihedral(), targets = constructed.geometry.highlightTargets
  constructed.fixedPoints = [{ name: 'Q', kind: 'lerp', from: 'A2', to: 'P', t: .5 }]
  targets.plane1.points[0] = targets.sidePoints[0] = 'Q'
  near(buildSceneDSL(validateSceneDSL(constructed), .75).custom.dihedralDegrees, 150)
})

test('dynamic dihedral validation checks the entire domain and keeps the hinge fixed', () => {
  const crossing = movingDihedral()
  crossing.movingPoint.to = 'D1' // The path meets A2C2 at t=.5, with nondegenerate endpoints and initial value.
  crossing.parameter = { min: .2, initial: .3, max: .8 }
  assert.throws(() => validateSceneDSL(crossing), /动点区间内二面角目标平面的三点共线/)
  assert.throws(() => validateSceneDSL({ ...crossing, parameter: { min: .5, initial: .75, max: 1 } }), /三点共线/)
  assert.doesNotThrow(() => validateSceneDSL({ ...crossing, parameter: { min: .6, initial: .75, max: .9 } }))

  const twoMoving = movingDihedral()
  twoMoving.fixedPoints = [{ name: 'Q', kind: 'lerp', from: 'P', to: 'A2', t: .5 }]
  twoMoving.geometry.highlightTargets.plane1.points[1] = 'Q'
  assert.throws(() => validateSceneDSL(twoMoving), /每个半平面最多允许一个动点/)
  const movingHinge = movingDihedral(), targets = movingHinge.geometry.highlightTargets
  targets.hinge = ['P', 'A2']
  targets.plane2.points = ['P', 'A2', 'D2']
  targets.sidePoints = ['C2', 'D2']
  assert.throws(() => validateSceneDSL(movingHinge), /公共棱必须固定/)
  delete targets.hinge
  assert.throws(() => validateSceneDSL(movingHinge), /公共棱必须固定/)

  const fixedPlaneTask = movingDihedral()
  const { plane1 } = fixedPlaneTask.geometry.highlightTargets
  for (const target of [
    { taskType: 'line_plane_angle', plane1, line: ['A', 'C'] },
    { taskType: 'point_plane_dist', plane1, point: 'B2' },
    { taskType: 'perpendicular', plane1, line: ['A', 'C'] },
  ]) {
    fixedPlaneTask.geometry.highlightTargets = target
    assert.throws(() => validateSceneDSL(fixedPlaneTask), /需要固定目标平面/)
  }
})

test('moving half-plane geometry, labels and normal arrow update in place with the parameter', t => {
  mockLabelDocument(t)
  const scene = validateSceneDSL(movingDihedral())
  const visual = new CustomPolyhedronVisual()
  t.after(() => visual.dispose())
  const before = buildSceneDSL(scene, .25), after = buildSceneDSL(scene, .75)
  assert.equal(before.id, after.id)
  visual.update(before, true, null, true, false)
  const fill = visual.group.children.find(node => node.renderOrder === 3)
  const outline = visual.group.children.find(node => node.renderOrder === 4)
  const arrow = visual.group.children.find(node => node instanceof ArrowHelper)
  const planeLabel = visual.group.children.find(node => node.element?.className.includes('custom-plane-label plane1'))
  const normalLabel = visual.group.children.find(node => node.element?.textContent === 'n₁')
  const fixedFill = visual.group.children.filter(node => node.renderOrder === 3)[1]
  const position = node => node.geometry.getAttribute('position')
  const previous = [fill, outline, fixedFill].map(node => [...position(node).array])
  const oldLabel = planeLabel.position.clone(), oldNormalLabel = normalLabel.position.clone()
  const fillBuffer = position(fill), outlineBuffer = position(outline)

  visual.update(after, true, null, true, false)
  assert.equal(position(fill), fillBuffer)
  assert.equal(position(outline), outlineBuffer)
  assert.notDeepEqual([...fillBuffer.array], previous[0])
  assert.notDeepEqual([...outlineBuffer.array], previous[1])
  assert.deepEqual([...position(fixedFill).array], previous[2])
  const point = new Vector3(...mathToScene(after.points.P, after.center))
  for (const buffer of [fillBuffer, outlineBuffer]) {
    assert.ok(Array.from({ length: buffer.count }, (_, i) => new Vector3().fromBufferAttribute(buffer, i)).some(p => p.distanceTo(point) < 1e-8))
  }
  assert.equal(planeLabel.position.equals(oldLabel), false)
  assert.equal(normalLabel.position.equals(oldNormalLabel), false)
  const { centroid, unitNormal } = after.custom.plane1
  const normal = new Vector3(...mathToScene(unitNormal))
  const origin = new Vector3(...mathToScene(centroid, after.center))
  near(arrow.position.distanceTo(origin), 0)
  near(new Vector3(0, 1, 0).applyQuaternion(arrow.quaternion).distanceTo(normal), 0)
  near(normalLabel.position.distanceTo(origin.addScaledVector(normal, 1.28)), 0)
})

test('plane fills, screen outlines and labels render together and are disposed when cleared', t => {
  mockLabelDocument(t)
  const model = buildSceneDSL(dsl(), 0), texture = new Texture(), visual = new MathSceneVisual(model, texture)
  const names = [['P', 'A', 'C']]
  const base = model.polyhedron.faces[0].join('')
  visual.update(model, false, new Set(), 0, false, false, null, [base], names)
  const overlays = []
  visual.group.traverse(node => overlays.push(node))
  const label = overlays.find(node => node.element?.className.includes('custom-highlight-plane-label'))
  assert.equal(label.visible, true)
  assert.equal(label.element.textContent, '面 PAC')
  const fill = overlays.find(node => node.material?.color?.getHex() === 0x0d9488 && node.renderOrder === 3)
  const outline = overlays.find(node => node.material?.linewidth === 2.6)
  const faceOutline = overlays.find(node => node.material?.linewidth === 2.5 && node.visible)
  assert.equal(fill.material.opacity, .34)
  assert.equal(fill.material.depthTest, false)
  assert.equal(fill.geometry.drawRange.count, 3)
  assert.equal(outline.geometry.instanceCount, 3)
  assert.equal(faceOutline.geometry.instanceCount, 4)
  assert.equal(overlays.filter(node => node.material?.opacity === .36 && node.visible).length, 1)
  let disposed = 0
  for (const resource of [fill.geometry, fill.material, outline.geometry, outline.material]) resource.addEventListener('dispose', () => disposed++)
  visual.update(model, false, new Set(), 10, false, false, null, [], [])
  assert.equal(disposed, 4)
  assert.equal(label.element.removed, true)
  assert.equal(faceOutline.visible, false)
  assert.equal(overlays.filter(node => node.material?.opacity === .08 && node.visible).length, model.polyhedron.faces.length)
  visual.dispose()
  texture.dispose()
})

test('target dimming, selective normals and auxiliary endpoints remain independent', t => {
  mockLabelDocument(t)
  const model = buildSceneDSL(dsl(), 0), texture = new Texture()
  const preset = new CustomPolyhedronVisual(), math = new MathSceneVisual(model, texture)
  preset.update(model, true, null, true, true)
  const fills = preset.group.children.filter(node => node.renderOrder === 3)
  const outlines = preset.group.children.filter(node => node.renderOrder === 4)
  const normals = preset.group.children.filter(node => node.element?.className.includes('normal-label'))
  assert.deepEqual(fills.map(node => node.material.opacity), [.05, .05])
  assert.deepEqual(outlines.map(node => node.visible), [false, false])
  assert.deepEqual(normals.map(node => node.visible), [true, true])
  preset.update(model, true, ['plane1'], true, false)
  assert.deepEqual(outlines.map(node => node.visible), [true, false])
  assert.deepEqual(normals.map(node => node.visible), [true, false])
  preset.update(model, true, [], true, false)
  assert.ok(normals.every(node => !node.visible))

  const aux = new AuxiliaryVisual([{ from: 'A', to: 'C', label: 'AC' }])
  aux.update(math, model.center, 650)
  const [line, glow, label, a, c] = aux.group.children
  assert.equal(line.material.dashed, true)
  assert.equal(line.material.opacity, .98)
  assert.equal(glow.material.opacity, .22)
  assert.equal(label.visible, true)
  for (const [marker, point] of [[a, model.points.A], [c, model.points.C]]) {
    assert.equal(marker.visible, true)
    assert.deepEqual(marker.position.toArray(), mathToScene(point, model.center))
  }
  aux.dispose()
  assert.equal(label.element.removed, true)
  preset.dispose()
  math.dispose()
  texture.dispose()
})

test('custom overlays hide a vanished intersection and recover on a later valid frame', t => {
  mockLabelDocument(t)
  const start = buildPresetScene('cube-mnp', .2), changed = buildPresetScene('cube-mnp', .25)
  const texture = new Texture(), visual = new MathSceneVisual(start, texture)
  const references = [['A', 'B', 'IDD1']]
  const update = model => visual.update(model, false, new Set(), 0, false, false, null, [], references)
  update(start)
  const group = visual.group.children.find(node => node.children.some(child => child.element?.className.includes('custom-highlight-plane-label')))
  assert.ok(group.children.every(node => node.visible))
  update(changed)
  assert.ok(group.children.every(node => !node.visible))
  update(start)
  assert.ok(group.children.every(node => node.visible))
  visual.dispose()
  texture.dispose()
})

test('formatted pyramid text preserves lengths, subquestions and the actual geometry targets', () => {
  const base = String.raw`> 在**四棱锥** $P-ABCD$ 中，底面是直角梯形，$AB\parallel CD$，$AD\bot AB$，$AB=4$，$CD=AD=2$，$PA \perp$ 平面 $ABCD$，$PA=\frac{2\sqrt{9}}{2}$。`
  for (const [task, type] of [
    [String.raw`求二面角 $\text{B-PC-D}$ 的余弦值。`, 'dihedral'],
    [String.raw`求直线 $\overline{PB}$ 与平面 $\mathrm{ABCD}$ 所成的角。`, 'line_plane_angle'],
    [String.raw`求点 $A$ 到平面 $\mathbf{PCD}$ 的距离。`, 'point_plane_dist'],
  ]) {
    const statement = `${base}\n- (1) ${task}`
    const result = compileLocalProblem(statement)
    assert.equal(result.ok, true, result.message)
    assert.ok(result.sceneDsl.pedagogyPlan.subQuestions[0].startsWith('(1)'))
    assert.equal(result.sceneDsl.geometry.highlightTargets.taskType, type)
    assert.equal(result.sceneDsl.geometry.representative, false)
    assert.equal(result.sceneDsl.geometry.vertices.P[2], 3)
    assert.doesNotThrow(() => validateCustomProblemFacts(result.sceneDsl.geometry, statement))
    const changed = structuredClone(result.sceneDsl.geometry)
    changed.vertices.D[1] = 3
    assert.throws(() => validateCustomProblemFacts(changed, statement), /边 (?:AD|CD) 题设应为/)
  }
})

test('chained equalities verify every named edge against the same numeric or radical length', () => {
  const geometry = {
    type: 'custom_polyhedron', originVertex: 'C',
    vertices: { A: [2,0,0], B: [0,2,0], C: [0,0,0], P: [1,1,Math.sqrt(5)] },
    faces: [['A','B','C'], ['P','A','B'], ['P','B','C'], ['P','C','A']],
    highlightTargets: { taskType: 'point_plane_dist', plane1: { label: '底面', points: ['A','B','C'] }, point: 'P' },
  }
  const statement = String.raw`三棱锥 P-ABC，PA=PB=PC=\sqrt{7}，AC=BC=2。求点P到平面ABC的距离。`
  const scene = { ...dsl(), geometry, pedagogyPlan: undefined }
  assert.equal(validateCompiledProblem(scene, statement).ok, true)
  for (const [point, index] of [['A', 0], ['B', 1], ['C', 0]]) {
    const wrong = structuredClone(scene)
    wrong.geometry.vertices[point][index] += 0.1
    assert.throws(() => validateCompiledProblem(wrong, statement), new RegExp(`边 P${point} 题设应为 2\\.645751，.*当前坐标算得 \\d\\.\\d+`))
  }
  const wrongHeight = structuredClone(scene)
  wrongHeight.geometry.vertices.P[2] = 2
  assert.throws(() => validateCompiledProblem(wrongHeight, statement), /边 PA 题设应为 2\.645751.*2\.449490/)
  const wrongBase = structuredClone(geometry)
  wrongBase.vertices.B[1] = 2.1
  assert.throws(() => validateCustomProblemFacts(wrongBase, 'AC=BC=2'), /边 BC 题设应为 2\.000000.*2\.100000/)
})

test('rhombus pyramid preserves the radical, equilateral face, proof target and moving line-plane maximum', () => {
  const result = compileLocalProblem(RHOMBUS_PYRAMID_EXAMPLE)
  assert.equal(result.sceneDsl?.pedagogyPlan.subQuestions.length, 2)
  assert.equal(result.ok, true, result.message)
  const dsl = result.sceneDsl
  assert.equal(dsl.geometry.representative, false)
  assert.deepEqual(dsl.movingPoint, { name: 'M', from: 'P', to: 'D', kind: 'lerp' })
  const start = buildSceneDSL(dsl, 0), best = buildSceneDSL(dsl, 3 / 8), end = buildSceneDSL(dsl, 1)
  near(distance(start.points.P, start.points.B), Math.sqrt(3))
  near(distance(start.points.P, start.points.A), 2)
  near(distance(start.points.P, start.points.D), 2)
  near(dot(sub(start.points.P, start.points.B), sub(start.points.C, start.points.B)), 0)
  assert.deepEqual(start.points.M, start.points.P)
  assert.deepEqual(end.points.M, end.points.D)
  assert.equal(start.id, end.id)
  near(best.custom.linePlaneSine, Math.sqrt(12 / 13))
  near(best.measurements.find(x => x.label === 'sinα 最大值').value, best.custom.linePlaneSine)
  near(best.stops.find(x => x.label === '取极值').value, 3 / 8)
  assert.ok(start.custom.linePlaneSine < best.custom.linePlaneSine && end.custom.linePlaneSine < best.custom.linePlaneSine)
  const request = normalizeGuideRequest({ question: '比较动点位置', history: [], intent: 'vector', sceneState: createSceneFacts(best, true, 2) })
  assert.equal(request.sceneState.parameter.value, 3 / 8)
  near(request.sceneState.points.M.x, 1.375)
  const reply = buildFallbackReply(request)
  reply.directives.setParamValue = 1
  validateDirective({ id: 1, ...toDirectorDirective(validatePedagogyJson(reply, request), best) }, best)
})

test('compiler does not freeze a stated moving point, change its path, or guess a damaged radical', () => {
  const result = compileLocalProblem(RHOMBUS_PYRAMID_EXAMPLE)
  assert.equal(result.ok, true, result.message)
  for (const change of [
    dsl => { delete dsl.movingPoint },
    dsl => { dsl.movingPoint.to = 'A' },
    dsl => { dsl.geometry.vertices.P[2] = 1 },
    dsl => { dsl.geometry.highlightTargets.line = ['D', 'M'] },
  ]) {
    const candidate = structuredClone(result.sceneDsl)
    change(candidate)
    assert.throws(() => validateCompiledProblem(candidate, RHOMBUS_PYRAMID_EXAMPLE))
  }
  const damaged = RHOMBUS_PYRAMID_EXAMPLE.replace('PB=√3', 'P\nB\n=\n3\nPB= \n3\n\u200b')
  assert.match(compileLocalProblem(damaged).message, /根号/)
})

test('the rendered target segment stays attached to the live points at both ends and in the interior', () => {
  const { sceneDsl } = compileLocalProblem(RHOMBUS_PYRAMID_EXAMPLE)
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => ({ style: {}, classList: { add() {} }, setAttribute() {}, remove() {} }) }
  const visual = new CustomPolyhedronVisual()
  try {
    for (const t of [.14, .82, 0, 1]) {
      const model = buildSceneDSL(sceneDsl, t)
      visual.update(model, false, null)
      const segments = visual.group.children.filter(node => node instanceof Mesh && node.material.color.getHex() === 0xfbbf24)
      assert.equal(segments.length, 2, 'one core segment and its glow')
      const a = new Vector3(...mathToScene(model.points.B, model.center))
      const b = new Vector3(...mathToScene(model.points.M, model.center))
      for (const mesh of segments) {
        mesh.updateMatrixWorld(true)
        near(mesh.localToWorld(new Vector3(0, -.5, 0)).distanceTo(a), 0)
        near(mesh.localToWorld(new Vector3(0, .5, 0)).distanceTo(b), 0)
      }
    }
  } finally {
    visual.dispose()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('right-trapezoid pyramid computes the SPECIFIED obtuse dihedral rather than an absolute normal angle', () => {
  const model = buildSceneDSL(dsl(), 0), r = model.custom
  assert.equal(model.kind, 'custom_polyhedron'); assert.equal(model.originName, 'A')
  near(r.dihedralCosine, -Math.sqrt(17 / 26)); assert.ok(r.dihedralDegrees > 90)
  near(r.dihedralDegrees, Math.acos(-Math.sqrt(17 / 26)) * 180 / Math.PI)
  assert.deepEqual(r.plane1.normal, vec(-6, -6, -8)); assert.deepEqual(r.plane2.normal, vec(0, 6, 4))
  for (const plane of [r.plane1, r.plane2]) for (const p of plane.points) near(dot(plane.normal, sub(p, plane.points[0])), 0)
  near(distance(r.intersection.from, r.intersection.to), Math.sqrt(17))
  for (const step of model.customDefinition.steps) validateDirective({ id: 1, ...step.directive }, model)
})
test('dihedral side choice is invariant under plane winding, swapping planes, translation, rotation and scaling', () => {
  const original = dsl().geometry
  for (const scale of [.2, 1, 20]) {
    const g = structuredClone(original)
    g.vertices = Object.fromEntries(Object.entries(g.vertices).map(([n, [x, y, z]]) => [n, [8 + scale * (x * .6 - z * .8), -3 + scale * y, 5 + scale * (x * .8 + z * .6)]]))
    g.highlightTargets.plane1.points.reverse(); g.highlightTargets.plane2.points.reverse()
    const canonical = validateCustomGeometry(g), r = solveCustomPolyhedron(customPolyhedron(canonical), canonical.highlightTargets)
    near(r.dihedralCosine, -Math.sqrt(17 / 26))
    const t = structuredClone(canonical.highlightTargets); [t.plane1, t.plane2] = [t.plane2, t.plane1]; t.sidePoints.reverse()
    near(solveCustomPolyhedron(customPolyhedron(canonical), t).dihedralCosine, r.dihedralCosine)
  }
})
test('line-plane sine, point-plane distance and each kind of perpendicular test use deterministic vectors', () => {
  const g = dsl().geometry, p = customPolyhedron(g), base = { label: '底面ABCD', points: ['A', 'B', 'C', 'D'] }
  const angle = solveCustomPolyhedron(p, { taskType: 'line_plane_angle', plane1: base, line: ['P', 'B'] })
  near(angle.linePlaneSine, 3 / 5); near(angle.linePlaneDegrees, Math.asin(3 / 5) * 180 / Math.PI)
  near(solveCustomPolyhedron(p, { taskType: 'point_plane_dist', plane1: base, point: 'P' }).pointPlaneDistance, 3)
  for (const t of [
    { taskType: 'perpendicular', plane1: base, line: ['P', 'A'] },
    { taskType: 'perpendicular', line: ['A', 'B'], line2: ['A', 'D'] },
    { taskType: 'perpendicular', plane1: base, plane2: { label: '面PAD', points: ['P', 'A', 'D'] } },
  ]) { const r = solveCustomPolyhedron(p, t); assert.equal(r.perpendicular, true); near(r.perpendicularResidual, 0) }
  assert.equal(solveCustomPolyhedron(p, { taskType: 'perpendicular', plane1: base, line: ['P', 'B'] }).perpendicular, false)
})
test('degenerate targets, incomplete boundaries, concave/nonplanar faces and false exam constraints are rejected', () => {
  for (const mutate of [
    g => g.edges.pop(), g => g.faces.pop(), g => g.vertices.P = [0, 0, 0], g => g.vertices.C = [1, .3, 0],
    g => g.vertices.D[2] = .2, g => g.highlightTargets.plane1.points = ['A', 'A', 'P'],
    g => g.highlightTargets.hinge = ['A', 'B'], g => g.originVertex = 'Z', g => g.vertices.P[0] = Infinity,
    g => g.highlightTargets.sidePoints = ['P', 'D'],
  ]) { const g = dsl().geometry; mutate(g); assert.throws(() => validateCustomGeometry(g)) }
  const wrong = dsl(); wrong.geometry.vertices.P = [1, 0, 3]
  assert.throws(() => validateCompiledProblem({ supported: true, sceneDsl: wrong }, TRAPEZOID_EXAMPLE))
  const badScript = dsl(); badScript.exploration[0].directive = { highlightPoints: ['Z'] }; assert.throws(() => validateSceneDSL(badScript))
  assert.throws(() => validateCompiledProblem({ supported: true, sceneDsl: dsl() }, '长方体长3宽2高2，M、N为AB、AD中点，P在C1A1上运动，求平面MNP的截面。'))
})
test('underspecified exam text produces a clearly marked representative model, not a claimed unique answer', () => {
  const statement = '底面为直角梯形的四棱锥P-ABCD，求二面角B-PC-D的余弦值'
  const r = compileLocalProblem(statement); assert.equal(r.ok, true); assert.equal(r.sceneDsl.geometry.representative, true)
  assert.ok(r.sceneDsl.geometry.assumptions.join().includes('代表性'))
  const model = buildSceneDSL(r.sceneDsl, 0), request = { question: '我该如何建系？', history: [], intent: 'next', sceneState: createSceneFacts(model, false, 1) }
  const reply = buildFallbackReply(normalizeGuideRequest(request)); assert.ok(reply.pedagogyReply.includes('不能当作原题唯一答案'))
  assert.equal(reply.directives.setParamValue, null)
})
test('custom facts include exact computed normals and translated display coordinates; AI can focus planes and normals', () => {
  const source = dsl(); source.geometry.vertices = Object.fromEntries(Object.entries(source.geometry.vertices).map(([n, [x, y, z]]) => [n, [x + 2, y + 3, z + 4]]))
  const model = buildSceneDSL(validateSceneDSL(source), 0), facts = createSceneFacts(model, false, 1)
  assert.deepEqual(facts.mathematicalCoordinates.A, vec()); near(facts.custom.dihedralCosine, -Math.sqrt(17 / 26))
  const req = normalizeGuideRequest({ question: '提示下一步', history: [], intent: 'next', sceneState: facts })
  const reply = buildFallbackReply(req); reply.directives.highlightPlanes = ['plane2']; reply.directives.toggleNormals = true
  const parsed = validatePedagogyJson(reply, req); validateDirective({ id: 1, ...toDirectorDirective(parsed, model) }, model)
  reply.directives.highlightPlanes = ['invented']; assert.throws(() => validatePedagogyJson(reply, req))
})
test('nullable no-op director fields and known plane label aliases normalize without admitting invented planes', () => {
  const s = dsl(); s.movingPoint = null; s.fixedPoints = null
  s.exploration[0].directive = { cameraPreset: null, highlightPlanes: null, drawAuxLines: null, toggleAxes: null, toggleNormals: null }
  s.exploration[1].directive = { highlightPlanes: ['面BPC', 'PCD'], drawAuxLines: [['P', 'C']] }
  const valid = validateSceneDSL(s)
  assert.deepEqual(valid.exploration[1].directive.highlightPlanes, ['plane1', 'plane2'])
  assert.deepEqual(valid.exploration[1].directive.drawAuxLines, [{ from: 'P', to: 'C' }])
  assert.doesNotThrow(() => buildSceneDSL(valid, 0))
})
test('plane references recognize Chinese prefixes and unordered named point sets', () => {
  const s = dsl()
  s.exploration[0].directive = { highlightPlanes: [' 面CPB ', '平面 DPC', 'BCP', 'plane2'] }
  assert.deepEqual(validateSceneDSL(s).exploration[0].directive.highlightPlanes, ['plane1', 'plane2'])
  const p = examPrism()
  const targets = p.geometry.highlightTargets
  assert.deepEqual(refsPlanes(['平面 MCA1', 'CBA'], targets), ['plane1', 'plane2'])
  for (const reference of ['A1CMZ', 'A1CA1', 'C1MA', 'MCA1!']) assert.throws(() => refsPlanes([reference], targets), /高亮平面/)
})

test('compiler accepts a bare SceneDSL envelope and reports exact invalid field paths', () => {
  const valid = dsl()
  assert.deepEqual(validateCompiledProblem(valid, TRAPEZOID_EXAMPLE), validateCompiledProblem({ supported: true, sceneDsl: valid }, TRAPEZOID_EXAMPLE))
  assert.equal(validateCompiledProblem({ ...valid, supported: false }, TRAPEZOID_EXAMPLE).ok, false)
  assert.throws(() => validateCompiledProblem({ ...valid, sceneDsl: null }, TRAPEZOID_EXAMPLE), /sceneDsl 必须是 JSON 对象/)
  for (const [update, error] of [
    [s => { s.geometry = [] }, /sceneDsl\.geometry 必须是 JSON 对象/],
    [s => { s.geometry.vertices = [] }, /geometry\.vertices 必须是点名字典/],
    [s => { s.geometry.highlightTargets = ['PAB'] }, /geometry\.highlightTargets 必须是对象/],
    [s => { s.geometry.faces.push(['A', 'P', 'C']) }, /非凸.*内部对角面.*闭合凸壳外表面/],
  ]) {
    const invalid = structuredClone(valid); update(invalid)
    assert.throws(() => validateCompiledProblem(invalid, TRAPEZOID_EXAMPLE), error)
  }
})

const pyramidSphere = {
  type: 'custom_polyhedron', originVertex: 'B',
  vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [2, 2, 0], D: [0, 2, 0], P: [1, 1, 1], O: [1, 1, 0] },
  faces: [['A', 'B', 'C', 'D'], ['A', 'B', 'P'], ['B', 'C', 'P'], ['C', 'D', 'P'], ['D', 'A', 'P']],
  highlightTargets: { taskType: 'circumsphere' },
}

test('custom circumcenters and radii are exact for an equilateral prism, tetrahedron and square pyramid', () => {
  const h = Math.sqrt(3)
  const prism = { ...pyramidSphere, vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [1, h, 0], A1: [0, 0, 3], B1: [2, 0, 3], C1: [1, h, 3] }, faces: examPrism().geometry.faces }
  const tetrahedron = { ...pyramidSphere, vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [0, 4, 0], P: [0, 0, 6] }, faces: [['A', 'B', 'C'], ['A', 'B', 'P'], ['B', 'C', 'P'], ['C', 'A', 'P']] }
  for (const [geometry, center, radius] of [[prism, vec(1, h / 3, 1.5), Math.sqrt(43 / 12)], [tetrahedron, vec(1, 2, 3), Math.sqrt(14)], [pyramidSphere, vec(1, 1, -.5), 1.5]]) {
    const scene = validateSceneDSL({ ...dsl(), geometry })
    const model = buildSceneDSL(scene, 0), { sphere, custom: { circumsphere } } = model
    near(distance(circumsphere.center, center), 0); near(circumsphere.radius, radius); near(circumsphere.maxResidual, 0)
    assert.deepEqual(new Set(circumsphere.vertices), new Set(geometry.faces.flat()))
    assert.deepEqual(model.points[model.coordinateNames[0]], sphere.center)
    assert.equal(model.status, '外接球半径')
    assert.deepEqual(model.measurements.map(m => [m.label, m.digits]), [['外接球半径 R', 6], ['球径 2R', 6]])
    near(model.measurements[0].value, radius); near(model.measurements[1].value, radius * 2)
    near(distance(sphere.center, center), 0); near(sphere.radius, radius)
    for (const circle of [sphere.equator, sphere.baseCircle, ...sphere.latitudeCircles, ...sphere.longitudeCircles]) {
      assert.ok(circle.length > 3)
      for (const point of circle) near(distance(point, center), radius)
    }
    const facts = createSceneFacts(model, false, 1)
    near(distance(facts.mathematicalCoordinates[model.coordinateNames[0]], sub(center, model.origin)), 0)
    assert.match(model.formula, /=R$/)
    if (geometry.vertices.O) {
      assert.deepEqual(model.points.O, vec(...geometry.vertices.O)); assert.ok(model.points.O_sphere)
      assert.match(model.formula, /O'/)
    } else assert.ok(model.points.O)
    const moved = customPolyhedron(scene.geometry)
    const transform = ({x, y, z}) => vec(32 - 2*z, -15 + 2*x, 49 + 2*y)
    moved.vertices = Object.fromEntries(Object.entries(moved.vertices).map(([n, p]) => [n, transform(p)]))
    const recomputed = solveCustomPolyhedron(moved, { taskType: 'circumsphere', sphereVertices: circumsphere.vertices.toReversed() }).circumsphere
    near(distance(recomputed.center, transform(center)), 0); near(recomputed.radius, radius * 2)
  }
})

test('circumsphere validation checks every selected vertex and rejects coplanar and mutable selections', () => {
  const geometry = structuredClone(pyramidSphere)
  geometry.vertices.C = [2.0001, 2, 0]
  let polyhedron = customPolyhedron(validateCustomGeometry(geometry))
  const measured = solveCustomPolyhedron(polyhedron, geometry.highlightTargets).circumsphere
  assert.ok(measured.maxResidual > 0 && measured.maxResidual < measured.radius * 1e-3)
  polyhedron = customPolyhedron(validateCustomGeometry(pyramidSphere))
  assert.throws(() => solveCustomPolyhedron(polyhedron, { taskType: 'circumsphere', sphereVertices: ['A', 'B', 'C', 'D'] }), /顶点共面/)
  geometry.vertices.C = [3, 2, 0]
  assert.throws(() => validateCustomGeometry(geometry), /顶点不共球.*残差.*容差/)
  geometry.highlightTargets.sphereVertices = ['A', 'B', 'D', 'P']
  const validated = validateSceneDSL({ ...dsl(), geometry })
  const model = buildSceneDSL(validated, 0)
  assert.deepEqual(model.custom.circumsphere.vertices, ['A', 'B', 'D', 'P'])
  near(distance(model.sphere.center, vec(1, 1, -.5)), 0)
  assert.notEqual(distance(model.sphere.center, model.points.C), model.sphere.radius)
  for (const [sphereVertices, diagnostic] of [
    [['A', 'B', 'C', 'D'], /顶点共面/], [['A', 'B', 'C'], /至少四个/],
    [['A', 'A', 'B', 'D'], /不重复/], [['A', 'B', 'D', 'Z'], /不存在的点 Z/],
  ]) assert.throws(() => validateCustomGeometry({ ...geometry, highlightTargets: { taskType: 'circumsphere', sphereVertices } }), diagnostic)
  geometry.highlightTargets.sphereVertices = ['A', 'B', 'D', 'Q']
  assert.throws(() => validateSceneDSL({ ...dsl(), geometry, movingPoint: { name: 'Q', kind: 'lerp', from: 'A', to: 'P' } }), /顶点必须为固定点/)
})
test('a generic oblique triangular prism and tetrahedron share the same validated engine', () => {
  for (const g of [
    { type: 'custom_polyhedron', vertices: { A:[0,0,0],B:[2,0,0],C:[0,2,0],A1:[1,1,3],B1:[3,1,3],C1:[1,3,3] }, edges:[['A','B'],['B','C'],['C','A'],['A1','B1'],['B1','C1'],['C1','A1'],['A','A1'],['B','B1'],['C','C1']], faces:[['A','B','C'],['A1','B1','C1'],['A','B','B1','A1'],['B','C','C1','B1'],['C','A','A1','C1']], originVertex:'A', highlightTargets:{taskType:'line_plane_angle',plane1:{label:'底面',points:['A','B','C']},line:['A','A1']} },
    { type:'custom_polyhedron', vertices:{ A:[0,0,0],B:[2,0,0],C:[0,2,0],P:[1,1,3] }, edges:[['A','B'],['B','C'],['C','A'],['P','A'],['P','B'],['P','C']],faces:[['A','B','C'],['P','A','B'],['P','B','C'],['P','C','A']],originVertex:'A',highlightTargets:{taskType:'point_plane_dist',plane1:{label:'底面',points:['A','B','C']},point:'P'} },
  ]) { const c = validateCustomGeometry(g), r = solveCustomPolyhedron(customPolyhedron(c), c.highlightTargets); assert.ok(Object.values(r).length); if (r.linePlaneSine !== undefined) near(r.linePlaneSine,3/Math.sqrt(11)); else near(r.pointPlaneDistance,3) }
})

function examPrism() {
  return {
    version: 1, title: '三棱柱平面夹角', statement: '直三棱柱平面夹角',
    geometry: { type: 'custom_polyhedron', vertices: {
      A: [0,0,0], B: [2*Math.sqrt(3),0,0], C: [0,2,0],
      A1: [0,0,3], B1: [2*Math.sqrt(3),0,3], C1: [0,2,3],
    }, faces: [['A','B','C'], ['A1','B1','C1'], ['A','B','B1','A1'], ['B','C','C1','B1'], ['C','A','A1','C1']],
    originVertex: 'A', representative: false, assumptions: [], highlightTargets: {
      taskType: 'dihedral', plane1: { label: '面A1CM', points: ['A1','C','M'] }, plane2: { label: '面ABC', points: ['A','B','C'] },
    } },
    fixedPoints: [{ name: 'M', kind: 'lerp', from: 'A1', to: 'B1', t: .5 }],
    mode: { kind: 'custom_polyhedron' }, exploration: dsl().exploration.map(({title,question})=>({title,question})),
  }
}

test('planes with only one or zero named common points compute the acute plane angle without a hinge', () => {
  const source = examPrism(), valid = validateSceneDSL(source), model = buildSceneDSL(valid, 0)
  assert.equal(model.custom.isPlaneAngle, true)
  assert.equal(model.custom.intersection, undefined)
  near(model.custom.dihedralCosine, 2/Math.sqrt(13))
  near(model.custom.dihedralDegrees, Math.acos(2/Math.sqrt(13))*180/Math.PI)
  assert.equal(model.measurements[0].label, '平面夹角 cosφ')
  assert.equal(model.measurements[1].label, '平面夹角 φ')
  const p = customPolyhedron(valid.geometry)
  for (const [names, expected] of [[['A1','B1','C1'], 1], [['A','B','B1'], 0]]) {
    const targets = { taskType: 'dihedral', plane1: {label:'底面',points:['A','B','C']}, plane2:{label:'另一平面',points:names} }
    const result = solveCustomPolyhedron(p, targets)
    near(result.dihedralCosine, expected)
    assert.equal(result.isPlaneAngle, true)
    if (expected === 0) assert.ok(result.intersection, 'shared points still locate the highlighted intersection')
  }
  const target = structuredClone(valid.geometry.highlightTargets)
  target.plane1.points.reverse(); target.plane2.points.reverse()
  near(solveCustomPolyhedron(p, target).dihedralCosine, model.custom.dihedralCosine)
  target.hinge = ['A','B']
  assert.throws(() => solveCustomPolyhedron(p,target), /指定二面角棱/)
})

test('subscript names, radical coefficients and multipart targets preserve both explicit questions', () => {
  const statement = String.raw`直三棱柱ABC-A_1B₁C1，AB=2\sqrt{3}，AA₁=3，M为A1B1的中点。(1)证明AA1⊥平面ABC；(2)求平面A_1CM与平面ABC夹角的余弦值。`
  const valid = validateCompiledProblem({supported:true,sceneDsl:examPrism()}, statement)
  assert.equal(valid.ok, true)
  assert.equal(valid.sceneDsl.geometry.representative, false)
  assert.equal(targetsFromProblem(statement).taskType, 'dihedral')
  assert.deepEqual(targetsFromProblem(statement).plane1.points, ['A1','C','M'])
  const proof = examPrism()
  proof.geometry.highlightTargets = { taskType:'perpendicular', line:['A','A1'], plane1:{label:'底面',points:['A','B','C']} }
  assert.equal(validateCompiledProblem(proof,statement).ok,true)
  proof.geometry.highlightTargets.line = ['B','C1']
  assert.throws(()=>validateCompiledProblem(proof,statement), /目标/)
  assert.deepEqual(movingPointFromProblem('M₁沿棱A_1B1运动'),{name:'M1',kind:'lerp',from:'A1',to:'B1'})
  assert.deepEqual(targetsFromProblem('求二面角A1-BC-D1的正弦值').sidePoints,['A1','D1'])
  for (const [literal,value] of [['2√3',2*Math.sqrt(3)],['3√2',3*Math.sqrt(2)],['√6/2',Math.sqrt(6)/2],[String.raw`2\sqrt{3}`,2*Math.sqrt(3)],[String.raw`\frac{\sqrt{6}}{2}`,Math.sqrt(6)/2],['3/2',1.5]]) {
    const g = structuredClone(valid.sceneDsl.geometry)
    g.vertices.B = [value,0,0]
    assert.doesNotThrow(()=>validateCustomProblemFacts(g,'AB='+literal+'。'))
    g.vertices.B[0] += .02
    assert.throws(()=>validateCustomProblemFacts(g,'AB='+literal+'。'), /边 AB 题设应为 .*当前坐标算得/)
  }
  const approximate = structuredClone(valid.sceneDsl.geometry)
  approximate.vertices.B[0] = 3.4641
  assert.doesNotThrow(()=>validateCustomProblemFacts(approximate,'AB=2√3。'))
  approximate.vertices.A1[0] = .02
  assert.throws(()=>validateCustomProblemFacts(approximate,'AA1⊥平面ABC。'),/AA1⊥平面ABC.*残差/)
})

test('coplanar scrambled faces normalize before edge derivation while real concavity and nonplanarity fail diagnostically', () => {
  for (const explicitEdges of [true, false]) {
    const g = dsl().geometry
    g.faces[0] = ['A','B','D','C']
    if (!explicitEdges) delete g.edges
    const normalized = validateCustomGeometry(g)
    assert.deepEqual(new Set(normalized.edges.map(e=>e.sort().join('-'))),new Set(dsl().geometry.edges.map(e=>e.sort().join('-'))))
    near(solveCustomPolyhedron(customPolyhedron(normalized),normalized.highlightTargets).dihedralCosine,-Math.sqrt(17/26))
    assert.deepEqual(validateCustomGeometry(normalized).faces,normalized.faces)
  }
  const approximate = dsl().geometry
  approximate.vertices.D[2] = .0001
  assert.doesNotThrow(()=>validateCustomGeometry(approximate))
  approximate.vertices.D[2] = .12
  assert.throws(()=>validateCustomGeometry(approximate),/面 \[.*\] 不共面，最大偏离/)
  const missing = dsl().geometry
  missing.faces.pop()
  assert.throws(()=>validateCustomGeometry(missing),/边 [A-Z]-[A-Z] 被 1 个面引用/)
  const concave = dsl().geometry
  concave.vertices.C = [1,.3,0]
  assert.throws(()=>validateCustomGeometry(concave),/非凸/)
})

test('highlightFaces and highlightCustomPlanes accept nested and flat vertex-list forms from live models', () => {
  const model = buildSceneDSL(dsl(), 0)
  const req = normalizeGuideRequest({ question: '高亮底面ABCD并转到俯视角', history: [], intent: 'stage', sceneState: createSceneFacts(model, true, 1) })
  const base = {
    pedagogyReply: '已高亮底面 ABCD 并切换俯视。',
    scaffoldLevel: 1, nextSuggestedStep: 1, actionLabel: '高亮底面',
    directives: { cameraPreset: 'top', highlightPoints: [], drawAuxLines: [], setParamValue: null, toggleAxes: null },
  }
  for (const highlightFaces of [['ABCD'], [['A', 'B', 'C', 'D']], ['A', 'B', 'C', 'D'], ['平面ADCB']]) {
    const parsed = validatePedagogyJson({ ...base, directives: { ...base.directives, highlightFaces } }, req)
    assert.deepEqual(parsed.directives.highlightFaces, ['ADCB'])
  }
  for (const highlightCustomPlanes of [[['P', 'A', 'C']], ['P', 'A', 'C'], ['平面PAC']]) {
    const parsed = validatePedagogyJson({ ...base, directives: { ...base.directives, highlightCustomPlanes } }, req)
    assert.deepEqual(new Set(parsed.directives.highlightCustomPlanes[0]), new Set(['P', 'A', 'C']))
  }
})

function fixedBox() {
  return {
    type: 'custom_polyhedron', originVertex: 'A', representative: false,
    assumptions: ['以 A 为原点，AB、AD、AA1 分别沿 x、y、z 轴建系。'],
    vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [2, 4, 0], D: [0, 4, 0],
      A1: [0, 0, 3], B1: [2, 0, 3], C1: [2, 4, 3], D1: [0, 4, 3] },
    faces: [['A', 'B', 'C', 'D'], ['A1', 'B1', 'C1', 'D1'], ['A', 'B', 'B1', 'A1'],
      ['B', 'C', 'C1', 'B1'], ['C', 'D', 'D1', 'C1'], ['D', 'A', 'A1', 'D1']],
    highlightTargets: { taskType: 'point_plane_dist', point: 'A1', plane1: { label: '底面', points: ['A', 'B', 'C'] } },
  }
}

test('coordinate assumptions do not make determined dimensions representative', () => {
  const geometry = fixedBox()
  const normalized = validateCustomGeometry(geometry)
  assert.equal(normalized.representative, false)
  assert.deepEqual(normalized.assumptions, geometry.assumptions)
  const source = { ...dsl(), fixedPoints: [], geometry }
  const statement = '长方体 ABCD-A1B1C1D1，AB=2，AA1=3，AD=4。求点 A1 到平面 ABCD 的距离。'
  const compiled = validateCompiledProblem(source, statement).sceneDsl
  assert.equal(compiled.geometry.representative, false)
  assert.deepEqual(compiled.geometry.assumptions, geometry.assumptions)
  assert.equal(validateCompiledProblem(source, '长方体 ABCD-A1B1C1D1。求点 A1 到平面 ABCD 的距离。').sceneDsl.geometry.representative, true)
  assert.throws(() => validateCustomGeometry({ ...geometry, representative: true, assumptions: [] }), /必须说明/)
})

test('shared-edge planes stay unsigned unless hinge or side points explicitly orient the dihedral', () => {
  const polyhedron = { vertices: { B1: vec(), C: vec(0, 0, 1), M: vec(1, 0, 0), B: vec(-Math.sqrt(8), Math.sqrt(3), 0) }, edges: [], faces: [] }
  const target = { taskType: 'dihedral', plane1: { label: 'CB1M', points: ['C', 'B1', 'M'] },
    plane2: { label: 'BB1C', points: ['B', 'B1', 'C'] } }
  const cosine = 2 * Math.sqrt(22) / 11
  for (const reversed of [false, true]) {
    const unsigned = structuredClone(target)
    if (reversed) unsigned.plane2.points.reverse()
    const result = solveCustomPolyhedron(polyhedron, unsigned)
    assert.equal(result.isPlaneAngle, true)
    near(result.dihedralCosine, cosine)
    near(result.dihedralDegrees, Math.acos(cosine) * 180 / Math.PI)
    near(result.dihedralDegrees, result.planeAcuteDegrees)
    assert.deepEqual(new Set(result.intersection.names), new Set(['B1', 'C']))
  }
  for (const orientation of [{ hinge: ['B1', 'C'] }, { sidePoints: ['M', 'B'] }, { hinge: ['B1', 'C'], sidePoints: ['M', 'B'] }]) {
    const result = solveCustomPolyhedron(polyhedron, { ...target, ...orientation })
    assert.ok(!result.isPlaneAngle)
    near(result.dihedralCosine, -cosine)
    near(result.dihedralDegrees, Math.acos(-cosine) * 180 / Math.PI)
  }
  assert.throws(() => solveCustomPolyhedron(polyhedron, { ...target, sidePoints: ['C', 'B'] }), /均落在棱/)
})

test('equivalent target planes match by coordinates including reversed order and different point counts', () => {
  const geometry = fixedBox()
  for (const [phrase, targets] of [
    ['平面 ACC1A1 与平面 BB1CC1 所成的角', { taskType: 'dihedral',
      plane1: { label: '对角面', points: ['A', 'C', 'C1'] }, plane2: { label: '侧面', points: ['B', 'B1', 'C'] } }],
    ['点 A1 到平面 ABCD 的距离', geometry.highlightTargets],
  ]) {
    const statement = '求' + phrase + '。'
    assert.doesNotThrow(() => validateCustomProblemFacts({ ...geometry, highlightTargets: targets }, statement))
    const reversed = structuredClone(targets)
    reversed.plane1.points.reverse()
    if (reversed.plane2) [reversed.plane1, reversed.plane2] = [reversed.plane2, reversed.plane1]
    assert.doesNotThrow(() => validateCustomProblemFacts({ ...geometry, highlightTargets: reversed }, statement))
  }
  const statement = '求点 A1 到平面 ABCD 的距离。'
  for (const names of [['A1', 'B1', 'C1'], ['A', 'B', 'C1'], ['A', 'B', 'Missing'], ['A', 'B', 'E']]) {
    const invalid = { ...geometry, vertices: { ...geometry.vertices, E: [1, 0, 0] },
      highlightTargets: { ...geometry.highlightTargets, plane1: { label: '错误面', points: names } } }
    assert.throws(() => validateCustomProblemFacts(invalid, statement), /目标点\/线\/面/)
  }
  const nonplanar = { ...geometry, vertices: { ...geometry.vertices, D: [0, 4, 1] } }
  assert.throws(() => validateCustomProblemFacts(nonplanar, statement), /目标点\/线\/面/)
  for (const factor of [.001, 100]) {
    const scaled = { ...geometry, vertices: Object.fromEntries(Object.entries(geometry.vertices).map(([name, p]) => [name, p.map(x => (x + 7) * factor)])) }
    assert.doesNotThrow(() => validateCustomProblemFacts(scaled, statement))
    scaled.vertices.D[2] += factor * .1
    assert.throws(() => validateCustomProblemFacts(scaled, statement), /目标点\/线\/面/)
  }
})

test('Chinese plane dihedrals, pyramid heights and points on a sphere identify existing task types', () => {
  for (const phrase of ['所成二面角', '所成的二面角']) {
    const target = targetsFromProblem('求平面 ACC1 与平面 BB1C ' + phrase + '的余弦值。')
    assert.equal(target.taskType, 'dihedral')
    assert.deepEqual(target.plane1.points, ['A', 'C', 'C1'])
    assert.deepEqual(target.plane2.points, ['B', 'B1', 'C'])
    assert.equal(target.hinge, undefined)
    assert.equal(target.sidePoints, undefined)
  }
  for (const [pyramid, point, names] of [['三棱锥 P-ABC', 'P', ['A', 'B', 'C']], ['四棱锥 A1-BB1C1C', 'A1', ['B', 'B1', 'C1', 'C']]]) {
    const target = targetsFromProblem('求' + pyramid + '的高。')
    assert.equal(target.taskType, 'point_plane_dist')
    assert.equal(target.point, point)
    assert.deepEqual(target.plane1.points, names)
  }
  for (const phrase of ['均在球 O 的球面上', '在球的球面上', '均在球O球面上']) {
    for (const prefix of ['', '(1) 证明 PB⊥BC。(2) ']) {
      assert.equal(targetsFromProblem(prefix + '点 P,B,C,D ' + phrase + '，求球 O 的表面积。').taskType, 'circumsphere')
    }
  }
  assert.equal(targetsFromProblem('点 P,B,C,D 均在球 O 的球面上。\n(1) 求球 O 的表面积。').taskType, 'circumsphere')
  assert.equal(targetsFromProblem('求三棱锥 P-BCD 的外接球半径。').taskType, 'circumsphere')
})


test('bare single-character LaTeX radicals and fractions normalize without truncating coefficients', () => {
  const geometry = fixedBox()
  geometry.vertices.B = [2 * Math.sqrt(3), 0, 0]
  geometry.vertices.C = [2 * Math.sqrt(3), 4, 0]
  geometry.vertices.B1 = [2 * Math.sqrt(3), 0, 3]
  geometry.vertices.C1 = [2 * Math.sqrt(3), 4, 3]
  assert.doesNotThrow(() => validateCustomProblemFacts(geometry, String.raw`长方体中 $AB=2\sqrt3$，$AA_1=3$，$AD=4$。求点 $A_1$ 到平面 $ABCD$ 的距离。`))
  geometry.vertices.B = [2, 0, 0]
  assert.throws(() => validateCustomProblemFacts(geometry, String.raw`$AB=2\sqrt3$。`), /边 AB 题设应为 3\.464102/)
  const half = fixedBox()
  half.vertices.B = [0.5, 0, 0]
  assert.doesNotThrow(() => validateCustomProblemFacts(half, String.raw`$AB=\frac12$。`))
})

test('line_line_angle, line_plane_dist, and volume compute exact deterministic measurements', () => {
  const box = fixedBox()
  // Skew line-line angle: A(0,0,0)-B1(2,0,3) vs A(0,0,0)-C(2,4,0) => cos = 4 / (sqrt(13)*sqrt(20)) = 2 / sqrt(65)
  const llScene = validateSceneDSL({ ...dsl(), fixedPoints: [], geometry: { ...box, highlightTargets: { taskType: 'line_line_angle', line: ['A', 'B1'], line2: ['A', 'C'] } } })
  const llModel = buildSceneDSL(llScene, 0)
  near(llModel.custom.lineLineCosine, 2 / Math.sqrt(65))
  near(llModel.custom.lineLineDegrees, Math.acos(2 / Math.sqrt(65)) * 180 / Math.PI)
  assert.equal(llModel.measurements[0].label, '线线角 cosθ')
  assert.equal(targetsFromProblem('求异面直线 PD 与 AC 所成角的大小。').taskType, 'line_line_angle')

  // Line-plane distance: A1B1 ∥ ABCD, dist = 3; non-parallel AB1 rejected
  const lpScene = validateSceneDSL({ ...dsl(), fixedPoints: [], geometry: { ...box, highlightTargets: { taskType: 'line_plane_dist', line: ['A1', 'B1'], plane1: { label: '底面', points: ['A', 'B', 'C', 'D'] } } } })
  const lpModel = buildSceneDSL(lpScene, 0)
  near(lpModel.custom.linePlaneDistance, 3)
  assert.equal(lpModel.measurements[0].label, '线面距 d')
  assert.throws(() => validateCustomGeometry({ ...box, highlightTargets: { taskType: 'line_plane_dist', line: ['A', 'B1'], plane1: { label: '底面', points: ['A', 'B', 'C', 'D'] } } }), /不平行/)
  assert.equal(targetsFromProblem('求直线 DE 到平面 BCC1B1 的距离。').taskType, 'line_plane_dist')

  // Volume: full box = 24, sub-tetrahedron A1-BCD = 4, 5-vertex sub-pyramid A1-ABCD = 8
  const fullVol = buildSceneDSL(validateSceneDSL({ ...dsl(), fixedPoints: [], geometry: { ...box, highlightTargets: { taskType: 'volume' } } }), 0)
  near(fullVol.custom.volume, 24)
  assert.equal(fullVol.measurements[0].label, '几何体体积 V')
  const tetVol = buildSceneDSL(validateSceneDSL({ ...dsl(), fixedPoints: [], geometry: { ...box, highlightTargets: { taskType: 'volume', volumeVertices: ['A1', 'B', 'C', 'D'] } } }), 0)
  near(tetVol.custom.volume, 4)
  assert.equal(tetVol.measurements[0].label, '子几何体体积 V')
  const pyrVol = buildSceneDSL(validateSceneDSL({ ...dsl(), fixedPoints: [], geometry: { ...box, highlightTargets: { taskType: 'volume', volumeVertices: ['A1', 'A', 'B', 'C', 'D'] } } }), 0)
  near(pyrVol.custom.volume, 8)
  assert.deepEqual(targetsFromProblem('求三棱锥 A1-BC1D 的体积。'), { taskType: 'volume', volumeVertices: ['A1', 'B', 'C1', 'D'] })

  // Dynamic volume with moving point F along A-A1
  const dynVolScene = validateSceneDSL({
    ...dsl(), fixedPoints: [],
    movingPoint: { name: 'F', kind: 'lerp', from: 'A', to: 'A1' },
    parameter: { min: 0, max: 1, initial: 0.5 },
    geometry: { ...box, highlightTargets: { taskType: 'volume', volumeVertices: ['F', 'B', 'C', 'D'] } },
  })
  near(buildSceneDSL(dynVolScene, 0).custom.volume, 0)
  near(buildSceneDSL(dynVolScene, 0.5).custom.volume, 2)
  near(buildSceneDSL(dynVolScene, 1).custom.volume, 4)
})

test('undirected dynamic plane angle works without a fixed hinge when the moving 3-point plane stays non-collinear', () => {
  const prism = examPrism()
  const dyn = {
    ...prism,
    fixedPoints: [
      { name: 'E', kind: 'lerp', from: 'A', to: 'C', t: 0.5 },
      { name: 'F', kind: 'lerp', from: 'C', to: 'C1', t: 0.5 },
    ],
    movingPoint: { name: 'D', kind: 'lerp', from: 'A1', to: 'B1' },
    parameter: { min: 0, max: 1, initial: 0.5 },
    geometry: {
      ...prism.geometry,
      highlightTargets: {
        taskType: 'dihedral',
        plane1: { label: '面DEF', points: ['D', 'E', 'F'] },
        plane2: { label: '面BB1C1C', points: ['B', 'B1', 'C1', 'C'] },
      },
    },
  }
  const validated = validateSceneDSL(dyn)
  for (const t of [0, 0.5, 1]) {
    const model = buildSceneDSL(validated, t)
    assert.equal(model.custom.isPlaneAngle, true)
    assert.ok(model.custom.dihedralCosine >= 0 && model.custom.dihedralCosine <= 1)
    assert.ok(model.custom.dihedralDegrees >= 0 && model.custom.dihedralDegrees <= 90)
  }
})

test('validateCompiledProblem populates deterministic verifiedFacts and discards model-spoofed entries', () => {
  const local = compileLocalProblem(TRAPEZOID_EXAMPLE)
  assert.equal(local.ok, true)
  const localFacts = local.sceneDsl.geometry.verifiedFacts
  assert.ok(Array.isArray(localFacts) && localFacts.length >= 5)
  for (const expected of ['AB = 4', 'CD = 2', 'AD = 2', 'PA = 3', '底面 ABCD 直角梯形', '求解目标与题干一致']) {
    assert.ok(localFacts.includes(expected), `missing ${expected} in ${JSON.stringify(localFacts)}`)
  }
  const spoofed = {
    ...local.sceneDsl,
    geometry: {
      ...local.sceneDsl.geometry,
      verifiedFacts: ['伪造已核验条件 X=999'],
    },
  }
  const compiled = validateCompiledProblem({ supported: true, sceneDsl: spoofed }, TRAPEZOID_EXAMPLE)
  assert.equal(compiled.ok, true)
  assert.ok(!compiled.sceneDsl.geometry.verifiedFacts.includes('伪造已核验条件 X=999'))
  assert.deepEqual(compiled.sceneDsl.geometry.verifiedFacts, localFacts)
})

function sectionPyramid() {
  return { version:1, title:'矩形底面棱锥截面', statement:'四棱锥 P-ABCD 底面为6×8矩形，顶点P在底面中心正上方，高为9。M为PB中点，求截面ACM的面积。',
    geometry:{type:'custom_polyhedron', originVertex:'A', representative:false, assumptions:[],
      vertices:{A:[0,0,0],B:[6,0,0],C:[6,8,0],D:[0,8,0],P:[3,4,9]},
      faces:[['A','B','C','D'],['P','A','B'],['P','B','C'],['P','C','D'],['P','D','A']],
      highlightTargets:{taskType:'section',plane1:{label:'截面ACM',points:['A','C','M']}}},
    fixedPoints:[{name:'M',kind:'lerp',from:'P',to:'B',t:.5}], mode:{kind:'custom_polyhedron'}, exploration:dsl().exploration.map(({title,question})=>({title,question})) }
}

test('S28: intact rectangular pyramid deterministically produces the ACM section', () => {
  const source=sectionPyramid(), reply=validateCompiledProblem({supported:true,sceneDsl:source},source.statement)
  assert.equal(reply.ok,true)
  const valid=reply.sceneDsl, model=buildSceneDSL(valid,0)
  assert.equal(model.kind,'custom_polyhedron')
  assert.equal(model.polyhedron.faces.length,5)
  assert.equal(model.polyhedron.edges.length,8)
  assert.equal(model.section.kind,'polygon')
  assert.equal(model.section.vertices.length,3)
  near(model.section.area,51/2)
  near(model.section.perimeter,10+Math.sqrt(178)/2+Math.sqrt(234)/2)
  const targets=extractPolyhedronTargets(model)
  assert.deepEqual(targets.map(t=>t.id),['section-area'])
  near(targets[0].expected,51/2)
  assert.equal(targets[0].representativeOnly,undefined)
  assert.equal(model.custom.section,model.section)
  assert.equal(model.custom.plane1,undefined)
  assert.equal(model.custom.plane2,undefined)
  assert.deepEqual(extractCheckablePlanes(model),[])
  near(model.measurements.find(m=>m.label==='截面面积 S').value,51/2)
  near(model.measurements.find(m=>m.label==='周长 L').value,model.section.perimeter)
  for (const step of model.customDefinition.steps) {
    assert.equal(step.directive.toggleAxes,false)
    assert.equal(step.directive.toggleNormals,false)
    assert.deepEqual(step.directive.highlightPlanes,[])
    validateDirective({id:1,...step.directive},model)
  }
  const facts=createSceneFacts(model,false,1)
  near(facts.section.area,51/2)
  near(normalizeGuideRequest({question:'如何作截面？',sceneState:facts}).sceneState.section.area,51/2)
})

test('custom section planes normalize arrays and objects and validate all input points', () => {
  const source=sectionPyramid()
  for (const normal of [[36,-27,-24],{x:36,y:-27,z:-24}]) {
    const geometry={...source.geometry,vertices:{...source.geometry.vertices,M:[4.5,2,4.5]},highlightTargets:{taskType:'section',sectionPlane:{kind:'normal',normal,point:'A'}}}
    const valid=validateCustomGeometry(geometry)
    assert.deepEqual(valid.highlightTargets.sectionPlane.normal,{x:36,y:-27,z:-24})
    near(solveCustomPolyhedron(customPolyhedron(valid),valid.highlightTargets).section.area,51/2)
    const scene=validateSceneDSL({...source,geometry:{...geometry,vertices:source.geometry.vertices}})
    near(buildSceneDSL(scene,0).section.area,51/2)
    const reversed=validateCustomGeometry({...geometry,faces:geometry.faces.map(f=>f.toReversed())})
    near(solveCustomPolyhedron(customPolyhedron(reversed),reversed.highlightTargets).section.area,51/2)
  }
  const geometry={...source.geometry,vertices:{...source.geometry.vertices,M:[4.5,2,4.5]}}
  for (const highlightTargets of [
    {taskType:'section'},
    {taskType:'section',sectionPlane:{kind:'normal',normal:[0,0,0],point:'A'}},
    {taskType:'section',sectionPlane:{kind:'normal',normal:[1,0,Infinity],point:'A'}},
    {taskType:'section',sectionPlane:{kind:'normal',normal:[1,0],point:'A'}},
    {taskType:'section',sectionPlane:{kind:'normal',normal:[1,0,0],point:'X'}},
    {taskType:'section',plane1:{label:'共线',points:['A','B','A']}},
    {taskType:'section',plane1:{label:'不共面',points:['A','B','C','P']}},
    {...source.geometry.highlightTargets,sectionPlane:{kind:'normal',normal:[1,0,0],point:'A'}},
  ]) assert.throws(()=>validateCustomGeometry({...geometry,highlightTargets}))
  const fourPoints=validateCustomGeometry({...geometry,highlightTargets:{taskType:'section',plane1:{label:'底面',points:['A','B','C','D']}}})
  near(solveCustomPolyhedron(customPolyhedron(fourPoints),fourPoints.highlightTargets).section.area,48)
})

test('custom section mesh renders alongside custom overlays and disposes resources', t => {
  mockLabelDocument(t)
  const model=buildSceneDSL(validateSceneDSL(sectionPyramid()),0), texture=new Texture()
  const math=new MathSceneVisual(model,texture), custom=new CustomPolyhedronVisual()
  math.update(model,false,new Set(),0)
  custom.update(model,false,[],false)
  assert.ok(math.sectionMesh)
  assert.equal(math.sectionMesh.geometry.drawRange.count,3)
  assert.equal(math.sectionOutline.visible,true)
  assert.equal(math.sectionDots.filter(dot=>dot.visible).length,3)
  assert.deepEqual(custom.planes,[])
  assert.deepEqual(custom.targetLines,[])
  assert.equal(custom.group.children.length,1)
  assert.equal(custom.group.children[0].children.length,0)
  let disposed=false
  math.sectionMesh.geometry.addEventListener('dispose',()=>{disposed=true})
  custom.dispose(); math.dispose(); texture.dispose()
  assert.equal(disposed,true)
})

test('S18: a height determined by the given dihedral keeps numerical answer checking', () => {
  const source=sectionPyramid()
  source.statement='四棱锥 P-ABCD 的底面为边长5的正方形，PA⊥底面ABCD，二面角P-BD-A为60°。求二面角P-BD-A的余弦值。'
  source.fixedPoints=[]
  source.geometry.vertices={A:[0,0,0],B:[5,0,0],C:[5,5,0],D:[0,5,0],P:[0,0,5*Math.sqrt(6)/2]}
  source.geometry.highlightTargets={taskType:'dihedral',plane1:{label:'面PBD',points:['P','B','D']},plane2:{label:'面ABD',points:['A','B','D']},hinge:['B','D'],sidePoints:['P','A']}
  const valid=validateCompiledProblem(source,source.statement).sceneDsl, model=buildSceneDSL(valid,0)
  assert.equal(valid.geometry.representative,false)
  assert.deepEqual(valid.geometry.assumptions,[])
  near(model.custom.dihedralDegrees,60)
  const [target]=extractPolyhedronTargets(model)
  near(target.expected,.5)
  assert.equal(target.representativeOnly,undefined)
})

test('S33: assigned cuboid dimensions remain determined alongside a moving parameter', () => {
  const source={...dsl(),fixedPoints:[],geometry:{...fixedBox(),representative:false,assumptions:[]},
    statement:'在长方体 $ABCD-A_1B_1C_1D_1$ 中，$AB=6$、$AD=4$、$AA_1=8$。点 $M$ 在线段 $B_1D_1$ 上运动，满足 $AM/AB=CN/CC_1=t$，$0\\le t\\le1$。求AM与平面ABCD所成角的正弦值。',
    movingPoint:{name:'M',kind:'lerp',from:'B1',to:'D1'},parameter:{min:0,max:1,initial:.25}}
  for (const point of Object.values(source.geometry.vertices)) { point[0]*=3;point[2]*=8/3 }
  source.geometry.highlightTargets={taskType:'line_plane_angle',line:['A','M'],plane1:{label:'底面',points:['A','B','C','D']}}
  const valid=validateCompiledProblem(source,source.statement).sceneDsl
  assert.equal(valid.geometry.representative,false)
  assert.deepEqual(valid.geometry.assumptions,[])
  for (const t of [0,.25,1]) {
    const model=buildSceneDSL(valid,t), [target]=extractPolyhedronTargets(model)
    assert.equal(target.representativeOnly,undefined)
    near(target.expected,8/Math.hypot(model.points.M.x,model.points.M.y,8))
  }
})

test('S28: colon segment ratio PM:MB=1:2 is not misread as MB=1 while explicit AB=6 still validates', () => {
  const s28Statement = '四棱锥 P-ABCD 的底面为矩形，AB=6、AD=8，PA⊥平面 ABCD，PA=9。点 M 在 PB 上且 PM:MB=1:2。\n1. 证明平面 ACM 将四棱锥分成两个部分，并说明哪一个部分是三棱锥。\n2. 求所得两部分的体积比。'
  const geometry = {
    type: 'custom_polyhedron',
    originVertex: 'A',
    representative: false,
    assumptions: [],
    vertices: { A: [0, 0, 0], B: [6, 0, 0], C: [6, 8, 0], D: [0, 8, 0], P: [0, 0, 9], M: [2, 0, 6] },
    faces: [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']],
    highlightTargets: { taskType: 'section', plane1: { label: '面ACM', points: ['A', 'C', 'M'] } },
  }
  const facts = validateCustomProblemFacts(geometry, s28Statement)
  assert.ok(facts.includes('AB = 6'))
  assert.ok(facts.includes('AD = 8'))
  assert.ok(facts.includes('PA = 9'))
  assert.doesNotThrow(() => validateCustomProblemFacts(geometry, s28Statement, 0))
  assert.throws(
    () => validateCustomProblemFacts({ ...geometry, vertices: { ...geometry.vertices, B: [5, 0, 0] } }, s28Statement),
    /边 AB 题设应为 6\.000000/,
  )
})

test('independent sub-questions (including one-sided new conditions) default to Part 1 while shared-geometry keeps quantitative target', () => {
  const oneSided = '在四棱锥 P-ABCD 中，PA⊥平面 ABCD，AB=2，AD=2。\n(1) 求证 PB⊥CD。\n(2) 若二面角 A-CP-D 为 60°，求点 A 到平面 PCD 的距离。'
  const oneSidedPlan = readProblemPlan(oneSided)
  assert.deepEqual(oneSidedPlan.subQuestionScopes?.map(s => Boolean(s.independentGeometry)), [true, true])
  assert.equal(modeledSubQuestionFromProblem(oneSided, undefined, undefined, undefined, true), 0)

  const sharedGeom = '在四棱锥 P-ABCD 中，PA⊥平面 ABCD，底面 ABCD 为矩形，AB=4，AD=3，PA=2。M 为 PB 中点。\n(1) 求证 PA⊥CD。\n(2) 求 AM 与平面 ABCD 所成角。'
  const sharedPlan = readProblemPlan(sharedGeom)
  assert.deepEqual(sharedPlan.subQuestionScopes?.map(s => Boolean(s.independentGeometry)), [false, false])
  assert.equal(modeledSubQuestionFromProblem(sharedGeom, undefined, undefined, undefined, false), 1)
})
