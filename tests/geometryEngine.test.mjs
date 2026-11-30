import test from 'node:test'
import assert from 'node:assert/strict'
import { vec, add, sub, scale, dot, cross, norm, distance, lerp, unit, mathToScene, sceneToMath, rotateAroundLine, solvePolyhedronSection, solveFoldingScene, solveSphereScene } from '../src/engine/geometryEngine.ts'
import { CUBE, solveTestSection, createSceneModel } from '../src/engine/scenes.ts'
import { validateDirective } from '../src/engine/validateDirective.ts'
import { interpolateParameter } from '../src/engine/parameterAnimation.ts'

const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`)
const nearPoint = (a, b, epsilon = 1e-8) => near(distance(a, b), 0, epsilon)

test('parameter animation stays in bounds when the first rAF timestamp predates performance.now()', () => {
  for (const [from, to] of [[0, 1], [1, 0]]) {
    assert.deepEqual(interpolateParameter(from, to, -0.1, 1200, 0, 1), { value: from, complete: false })
    const middle = interpolateParameter(from, to, 600, 1200, 0, 1)
    assert.ok(middle.value > 0 && middle.value < 1)
    assert.equal(middle.complete, false)
    assert.deepEqual(interpolateParameter(from, to, 1220, 1200, 0, 1), { value: to, complete: true })
    assert.deepEqual(interpolateParameter(from, to, -1, 0, 0, 1), { value: to, complete: true })
  }
  assert.equal(interpolateParameter(-Number.EPSILON, .5, -1, 1200, 0, 1).value, 0)
  assert.equal(interpolateParameter(.5, 1 + Number.EPSILON, 1200, 1200, 0, 1).value, 1)
})

test('textbook mapping is orthogonal, right-handed, centered, and invertible', () => {
  assert.deepEqual(mathToScene(vec(2, 0, 0), vec(1, 1, 1)), [-1, -1, 1])
  const map = p => { const s = mathToScene(p); return vec(...s) }
  nearPoint(cross(map(vec(1, 0, 0)), map(vec(0, 1, 0))), map(vec(0, 0, 1)))
  const p = vec(2.2, -3, 4), center = vec(3, 4, 1)
  nearPoint(sceneToMath(mathToScene(p, center), center), p)
})

test('MNP critical sections follow the requested exact sequence', () => {
  const expected = [[0, '五边形', 5], [0.25, '正六边形', 6], [0.5, '等腰梯形', 4], [0.75, '矩形', 4], [1, '三角形', 3]]
  for (const [t, shape, count] of expected) {
    const { section } = solveTestSection(t)
    assert.equal(section.shape, shape, `t=${t}`)
    assert.equal(section.vertices.length, count)
  }
  const hex = solveTestSection(0.25).section
  hex.edgeLengths.forEach(length => near(length, Math.sqrt(2)))
  near(hex.area, 3 * Math.sqrt(3)); near(hex.perimeter, 6 * Math.sqrt(2))
  near(solveTestSection(0.75).section.area, 2 * Math.sqrt(2))
  near(solveTestSection(0.75).section.perimeter, 4 + 2 * Math.sqrt(2))
  near(solveTestSection(1).section.area, 1.5)
})

test('1001 parameter samples obey the analytic plane, stay on the boundary, and have no duplicate/collinear vertices', () => {
  for (let i = 0; i <= 1000; i++) {
    const t = i / 1000, { section } = solveTestSection(t)
    assert.ok(section.area > 0)
    const points = section.vertices.map(hit => hit.point)
    for (const [j, p] of points.entries()) {
      near(p.x - p.y + (1.5 - 2 * t) * p.z, 1)
      assert.ok([p.x, p.y, p.z].every(v => v >= -1e-9 && v <= 2 + 1e-9))
      assert.ok([p.x, p.y, p.z].some(v => Math.abs(v) < 1e-9 || Math.abs(v - 2) < 1e-9))
      for (let k = j + 1; k < points.length; k++) assert.ok(distance(p, points[k]) > 1e-9)
      const next = points[(j + 1) % points.length], after = points[(j + 2) % points.length]
      assert.ok(dot(cross(sub(next, p), sub(after, next)), section.plane.normal) > 0)
    }
    const triangleArea = points.slice(1, -1).reduce((sum, p, j) => sum + norm(cross(sub(p, points[0]), sub(points[j + 2], points[0]))) / 2, 0)
    near(section.area, triangleArea)
    if (i > 0 && i < 500) assert.equal(section.shape, i === 250 ? '正六边形' : '六边形')
    if (i > 500 && i < 1000) assert.equal(section.shape, i === 750 ? '矩形' : '等腰梯形')
  }
})

test('coplanar face, tangent edge, tangent vertex, empty plane, reversed normal, and invalid input', () => {
  const cut = (normal, point) => solvePolyhedronSection(CUBE, { kind: 'normal', normal, point })
  near(cut(vec(0, 0, 1), vec()).area, 4)
  assert.equal(cut(vec(1, 1, 0), vec()).kind, 'segment')
  assert.equal(cut(vec(1, 1, 1), vec()).kind, 'point')
  assert.equal(cut(vec(0, 0, 1), vec(0, 0, 3)).kind, 'empty')
  assert.deepEqual(cut(vec(1, -1, 1), vec(1, 0, 0)).vertices, cut(vec(-1, 1, -1), vec(1, 0, 0)).vertices)
  assert.throws(() => solvePolyhedronSection(CUBE, { kind: 'points', points: [vec(), vec(1, 0, 0), vec(2, 0, 0)] }), /共线/)
  assert.throws(() => cut(vec(), vec()), /非零/)
  assert.throws(() => solveTestSection(1.1), /参数/)
})

test('section area and perimeter are invariant under translation and scale quadratically / linearly', () => {
  for (const factor of [1e-5, 0.1, 7, 1e5]) {
    const offset = vec(17 * factor, -9 * factor, 4 * factor)
    const transform = p => add(scale(p, factor), offset)
    const poly = { ...CUBE, vertices: Object.fromEntries(Object.entries(CUBE.vertices).map(([name, p]) => [name, transform(p)])) }
    const result = solvePolyhedronSection(poly, { kind: 'normal', normal: vec(1, -1, 1), point: transform(vec(1, 0, 0)) })
    assert.equal(result.shape, '正六边形')
    near(result.area / factor ** 2, 3 * Math.sqrt(3), 1e-7)
    near(result.perimeter / factor, 6 * Math.sqrt(2), 1e-7)
  }
})

test('Rodrigues rotation preserves hinge projections and distances, including 0/90/180 degrees', () => {
  const h1 = vec(1, 2, 3), h2 = vec(2, 4, 5), p = vec(3, -1, 2), axis = unit(sub(h2, h1))
  for (let deg = 0; deg <= 180; deg += 5) {
    const rotated = rotateAroundLine(p, h1, h2, deg * Math.PI / 180)
    near(distance(rotated, h1), distance(p, h1))
    near(dot(sub(rotated, h1), axis), dot(sub(p, h1), axis))
    nearPoint(rotateAroundLine(rotated, h1, h2, -deg * Math.PI / 180), p)
  }
  for (const angle of [0, 90, 180]) {
    const model = createSceneModel(1, angle), fold = model.folding
    near(fold.dihedralDegrees, angle)
    const hingeAxis = unit(sub(...[fold.hinge[1], fold.hinge[0]]))
    for (const arm of fold.arms) near(dot(sub(arm, fold.hingeMidpoint), hingeAxis), 0)
    for (const p of fold.trajectories.P) near(distance(p, vec(0, 1, 0)), 2)
    nearPoint(fold.angleArc[0], lerp(fold.hingeMidpoint, fold.arms[0], 0.55))
    nearPoint(fold.angleArc.at(-1), lerp(fold.hingeMidpoint, fold.arms[1], 0.55))
  }
  assert.throws(() => solveFoldingScene({ points: { P: vec(1, 0, 0) }, movingPoints: ['P'], hinge: [vec(), vec(0, 1, 0)], angleDegrees: 181, fixedReference: vec(1, 0, 0) }))
})

test('circumsphere, base circle, right triangle, and orthogonal-box completion are computed', () => {
  const { sphere } = createSceneModel(2, 0.5)
  nearPoint(sphere.center, vec(1, 1, 1)); near(sphere.radius, Math.sqrt(3))
  nearPoint(sphere.baseCenter, vec(1, 1, 0)); near(sphere.baseRadius, Math.sqrt(2))
  const [o, o1, a] = sphere.characteristicTriangle
  near(dot(sub(o, o1), sub(a, o1)), 0)
  assert.equal(sphere.completionBox.edges.length, 12)
  for (const p of Object.values(sphere.completionBox.vertices)) near(distance(p, sphere.center), sphere.radius)
  for (const p of sphere.baseCircle) { near(distance(p, sphere.baseCenter), sphere.baseRadius); near(p.z, 0) }
  for (const circle of [...sphere.latitudeCircles, ...sphere.longitudeCircles, sphere.equator]) for (const p of circle) near(distance(p, sphere.center), sphere.radius)
})

test('sphere solver handles a rotated/translated tetrahedron and rejects non-cospherical/coplanar data', () => {
  const center = vec(4, -3, 8), radius = 3
  const vertices = { A: add(center, vec(3, 0, 0)), B: add(center, vec(0, 3, 0)), C: add(center, vec(0, 0, 3)), D: add(center, vec(-3, 0, 0)) }
  const sphere = solveSphereScene({ vertices, baseFace: ['A', 'B', 'C'], completeRightTetrahedron: true })
  nearPoint(sphere.center, center); near(sphere.radius, radius); assert.equal(sphere.completionBox, null)
  assert.throws(() => solveSphereScene({ vertices: { ...vertices, E: vec(20, 20, 20) }, baseFace: ['A', 'B', 'C'] }), /不共球/)
  assert.throws(() => solveSphereScene({ vertices: { A: vec(), B: vec(1, 0, 0), C: vec(0, 1, 0), D: vec(1, 1, 0) }, baseFace: ['A', 'B', 'C'] }), /共面/)
})

test('multiple folding points retain pairwise distances and the hinge is invariant', () => {
  const points = { P: vec(2, 1, 0), Q: vec(1, 2, 0), H1: vec(), H2: vec(0, 3, 0) }
  const result = solveFoldingScene({ points, movingPoints: ['P', 'Q', 'H1', 'H2'], hinge: [points.H1, points.H2], angleDegrees: 73.5, fixedReference: points.P })
  near(distance(result.points.P, result.points.Q), distance(points.P, points.Q))
  nearPoint(result.points.H1, points.H1); nearPoint(result.points.H2, points.H2)
})

test('generic tetrahedron sections and scale-independent normal mode agree', () => {
  const poly = createSceneModel(2, 0.5).polyhedron
  const section = solvePolyhedronSection(poly, { kind: 'normal', point: vec(1, 0, 0), normal: vec(1, 1, 1) })
  assert.equal(section.shape, '正三角形'); near(section.area, Math.sqrt(3) / 2)
  const cubeSection = solvePolyhedronSection(CUBE, { kind: 'normal', point: vec(1, 0, 0), normal: vec(2, -2, 2) })
  assert.deepEqual(cubeSection.vertices, solveTestSection(0.25).section.vertices)
})

test('a rotated right tetrahedron produces a correctly oriented completion box', () => {
  const vertices = createSceneModel(2, 0.5).polyhedron.vertices
  const transform = p => add(rotateAroundLine(p, vec(), vec(1, 2, 3), 0.7), vec(7, -4, 3))
  const result = solveSphereScene({ vertices: Object.fromEntries(Object.entries(vertices).map(([name, p]) => [name, transform(p)])), baseFace: ['A', 'B', 'C'], completeRightTetrahedron: true })
  nearPoint(result.center, transform(vec(1, 1, 1)))
  assert.equal(result.completionBox.edges.length, 12)
  for (const [a, b] of result.completionBox.edges) near(distance(result.completionBox.vertices[a], result.completionBox.vertices[b]), 2)
})

test('director rejects unknown points, non-finite coordinates, and invalid critical parameters', () => {
  const model = createSceneModel(0, 0.25)
  assert.doesNotThrow(() => validateDirective({ id: 1, ...model.demo }, model))
  assert.throws(() => validateDirective({ id: 1, highlightPoints: ['Z'] }, model), /未知点/)
  assert.throws(() => validateDirective({ id: 2, setParamValue: 90 }, model), /范围/)
  assert.throws(() => validateDirective({ id: 3, cameraPosition: vec(NaN, 0, 0) }, model), /有限/)
  assert.throws(() => validateDirective({ id: 4, cameraPosition: model.center }, model), /重合/)
  assert.throws(() => validateDirective({ id: 5, durationMs: -100 }, model), /时长/)
})
