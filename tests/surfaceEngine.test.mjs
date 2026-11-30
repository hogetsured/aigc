import test from 'node:test'
import assert from 'node:assert/strict'
import { compileSurfaceExpr, validateSurfaceExpr, integrate1D, integrate2D, integrate3D } from '../shared/surfaceMath.ts'
import { compileLocalSurfaceProblem, solveGeneralRevolution, solveIntegralRegion, solveRevolutionSolid, validateCompiledSurface, validateSurfaceDSL } from '../shared/surfaceCompiler.ts'
import { evaluateStudentBounds, normalizeStudentBoundExpr } from '../shared/surfaceBoundsCheck.ts'
import { describeAutoRouteNotice, detectDefiniteSurfaceOrIntegral, shouldAutoRouteAfterPolyhedronRefusal } from '../shared/surfaceRouting.ts'

const tau = 2 * Math.PI
const common = { version: 1, title: '曲面模型', statement: '题干', formula: 'V', guidance: '观察截面', parameter: { min: 0, max: 1, initial: .5 } }
const disk = (rMaxExpr = '1', thetaMin = 0, thetaMax = tau) => ({ coord: 'polar', thetaMin, thetaMax, rMinExpr: '0', rMaxExpr })
const square = { coord: 'cartesian', xMin: -1.5, xMax: 1.5, yMinExpr: '-1.5', yMaxExpr: '1.5' }
const region = (domain, zLowExpr, zHighExpr, extra = {}) => ({ ...common, kind: 'integral_region', domain, zLowExpr, zHighExpr,
  integralKind: 'volume', defaultDemoMode: 'ray', domainLabel: 'D', zBoundsLabel: '上下边界', ...extra })
const paraboloids = region(disk(), 'r^2', '2-x^2-y^2')
const solid = (shape, baseRadius, height, extra = {}) => ({ ...common, kind: 'revolution_solid', shape, baseRadius, height, ...extra })
const profile = (extra = {}) => ({ ...common, kind: 'general_revolution', axis: 'x', uMin: 0, uMax: 4,
  outerRadiusExpr: 'sqrt(x)', profileLabel: 'y=\\sqrt{x}', ...extra })

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${actual} within ${tolerance} of ${expected}`)
}

test('safe expressions parse Unicode, implicit products, precedence and allowed functions', () => {
  const expression = compileSurfaceExpr('2x + 2r + 2π + 2(x+1) + 2cos(θ) + r cos(θ) + x(x+1) + (1)(2) + (1) (3)', ['x', 'r', 'theta'])
  near(expression({ x: 2, r: 3, theta: 0 }), 32 + tau)
  assert.deepEqual(expression.variables, ['x', 'r', 'theta'])
  near(compileSurfaceExpr('−2^2 + 2^3^2 + 4×2 · 3 ÷ 2 – 2^-2', [])(), 519.75)
  near(compileSurfaceExpr('sqrt(abs(-9))+sin(pi/2)+cos(0)+tan(0)+asin(0)+acos(1)+atan(0)+exp(0)+ln(e)+log(e)+max(1,min(3,2))+hypot(3,4)', [])(), 15)
  assert.equal(compileSurfaceExpr('sqrt(-1e-12)', [])(), 0)
  assert.ok(Number.isNaN(compileSurfaceExpr('sqrt(-1e-10)', [])()))
  assert.ok(Number.isNaN(compileSurfaceExpr('1/(1/0)', [])()))
  assert.ok(Number.isNaN(compileSurfaceExpr('x', ['x'])(Object.create({ x: 7 }))))
  assert.doesNotThrow(() => validateSurfaceExpr('2x', ['x']))
})

test('safe expressions reject injection, forbidden identifiers, bad arity and oversized ASTs', () => {
  for (const raw of ['window', 'globalThis', 'constructor(1)', '__proto__', 'x.constructor', 'x[0]', 'x=1', 'x;1', 'sin()',
    'sqrt(1,2)', 'pow(2,2)', 'xyz', '2 3', '1  .2', '2^', '(x', '1e999', '+'.repeat(120) + '1', '1'.repeat(161)]) {
    assert.throws(() => validateSurfaceExpr(raw, ['x', 'window', 'globalThis', 'constructor', '__proto__']), /表达式|函数/, raw)
  }
})

test('16- and 24-point Gauss-Legendre rules handle signed and dependent limits', () => {
  for (const n of [16, 24]) {
    near(integrate1D(t => t ** 28, -1, 1, n), 2 / 29)
    near(integrate1D(t => t ** 2, 2, 0, n), -8 / 3)
    near(integrate2D((_u, v) => v, 0, 1, () => 0, u => u, n, n), 1 / 6)
    near(integrate3D((_u, _v, z) => z, 0, 1, () => 0, u => u, () => 0, (_u, v) => v, n, n, n), 1 / 24)
    assert.equal(integrate1D(() => { throw new Error('zero-width interval sampled') }, 1, 1, n), 0)
  }
})

test('cone solves exact metrics, spheres, axial section, and degenerate apex', () => {
  const dsl = validateSurfaceDSL(solid('cone', 3, 4))
  const state = solveRevolutionSolid(dsl, .5)
  assert.equal(state.slantHeight, 5)
  near(state.lateralArea, 15 * Math.PI)
  near(state.totalArea, 24 * Math.PI)
  near(state.volume, 12 * Math.PI)
  near(state.sectorAngleRad, 6 * Math.PI / 5)
  near(state.sectorAngleDeg, 216)
  assert.deepEqual(state.inscribedSphere, { centerZ: 1.5, center: [0, 0, 1.5], radius: 1.5, tangentToAll: true })
  assert.deepEqual(state.circumscribedSphere, { centerZ: .875, center: [0, 0, .875], radius: 3.125, tangentToAll: true })
  assert.deepEqual(state.bounds, { min: [-3, -3, 0], max: [3, 3, 4], center: [0, 0, 2] })
  assert.equal(state.section.shape, '圆')
  assert.equal(state.section.z0, 2)
  assert.equal(state.section.radius, 1.5)
  near(state.section.area, 2.25 * Math.PI)
  const axial = solveRevolutionSolid(dsl, 0, 'axial').section
  assert.equal(axial.shape, '等腰三角形')
  assert.equal(axial.area, 12)
  assert.equal(axial.contour.length, 3)
  assert.deepEqual(solveRevolutionSolid(dsl, 1).section.contour, [[0, 0, 4]])
})

test('cylinder, frustum and sphere solve exact metrics and sphere tangency', () => {
  const cylinder = validateSurfaceDSL(solid('cylinder', 2, 5, { topRadius: 500 }))
  const c = solveRevolutionSolid(cylinder, .5, 'axial')
  near(c.volume, 20 * Math.PI)
  near(c.lateralArea, 20 * Math.PI)
  near(c.totalArea, 28 * Math.PI)
  assert.equal(c.slantHeight, 5)
  assert.equal(c.inscribedSphere.radius, 2)
  assert.equal(c.inscribedSphere.tangentToAll, false)
  assert.equal(c.circumscribedSphere.radius, Math.hypot(2, 2.5))
  assert.equal(c.section.shape, '矩形')
  assert.equal(c.section.area, 20)
  assert.equal(cylinder.topRadius, undefined)
  const f = solveRevolutionSolid(validateSurfaceDSL(solid('frustum', 3, 4, { topRadius: 1 })), .5, 'axial')
  near(f.slantHeight, Math.sqrt(20))
  near(f.lateralArea, 4 * Math.PI * Math.sqrt(20))
  near(f.totalArea, f.lateralArea + 10 * Math.PI)
  near(f.volume, 52 * Math.PI / 3)
  near(f.inscribedSphere.radius, 3 * (Math.sqrt(20) - 2) / 4)
  near(f.circumscribedSphere.centerZ, 1)
  near(f.circumscribedSphere.radius, Math.sqrt(10))
  assert.equal(f.section.shape, '等腰梯形')
  assert.equal(f.section.area, 16)
  const widerTop = solveRevolutionSolid(validateSurfaceDSL(solid('frustum', 1, 4, { topRadius: 3 })), .5)
  near(widerTop.inscribedSphere.centerZ, 4 - f.inscribedSphere.radius)
  assert.deepEqual(widerTop.bounds.max, [3, 3, 4])
  const s = solveRevolutionSolid(validateSurfaceDSL(solid('sphere', 3)), .25)
  near(s.volume, 36 * Math.PI)
  near(s.totalArea, 36 * Math.PI)
  assert.equal(s.slantHeight, null)
  assert.deepEqual(s.inscribedSphere, { centerZ: 3, center: [0, 0, 3], radius: 3, tangentToAll: true })
  assert.deepEqual(s.circumscribedSphere, s.inscribedSphere)
  near(s.section.area, 6.75 * Math.PI)
})

test('tilted sections follow the plane, cap bounds, and cone conic classification', () => {
  const p = { min: -1, max: 1, initial: 0 }
  const sectionPlane = { mode: 'tilted', zRatio: .5, tiltDeg: 30 }
  const dsl = validateSurfaceDSL(solid('cylinder', 2, 5, { parameter: p, sectionPlane }))
  const section = solveRevolutionSolid(dsl, 0).section
  assert.equal(section.shape, '椭圆')
  near(section.area, 4 * Math.PI / Math.cos(Math.PI / 6))
  for (const [x, y, z] of section.contour) {
    near(z, section.z0 + x * Math.tan(Math.PI / 6))
    near(Math.hypot(x, y), 2)
  }
  for (const [tiltDeg, shape] of [[25, '椭圆'], [Math.atan(4 / 3) * 180 / Math.PI, '抛物线'], [70, '双曲线']]) {
    const dsl = validateSurfaceDSL(solid('cone', 3, 4, { sectionPlane: { mode: 'tilted', tiltDeg, zRatio: .6 } }))
    const result = solveRevolutionSolid(dsl, .5).section
    near(result.z0, 2.4)
    assert.equal(result.shape, shape)
    assert.ok(result.area > 0)
    assert.ok(result.contour.every(([x, y, z]) => z >= 0 && z <= 4 && Math.hypot(x, y) <= 3 * (1 - z / 4) + 1e-10))
  }
  const s = solveRevolutionSolid(validateSurfaceDSL(solid('sphere', 2, 4, { sectionPlane })), .25).section
  for (const [x, y, z] of s.contour) {
    near(Math.hypot(x, y, z - 2), 2)
    near(z, s.z0 + x * Math.tan(Math.PI / 6))
  }
})

test('both quadrature orders match analytic volumes and the weighted triple integral', () => {
  const eccentricDisk = disk('2cos(theta)', -Math.PI / 2, Math.PI / 2)
  const upperEccentric = 8 * Math.PI / 3 - 32 / 9
  const cases = [
    [paraboloids, Math.PI, Math.PI, Math.PI],
    [region(disk('sqrt(2)'), 'sqrt(x^2+y^2)', 'sqrt(4-r^2)'), tau, 8 * Math.PI / 3 * (2 - Math.sqrt(2))],
    [region(square, '0', '2+0.5*(x^2-y^2)'), 9, 18],
    [region(eccentricDisk, '0', 'sqrt(4-r^2)'), Math.PI, upperEccentric],
    [region(eccentricDisk, '-sqrt(4-r^2)', 'sqrt(4-r^2)'), Math.PI, 16 * Math.PI / 3 - 64 / 9],
    [{ ...paraboloids, integralKind: 'triple_integral', integrandExpr: 'z' }, Math.PI, Math.PI, Math.PI],
    [{ ...paraboloids, integralKind: 'double_integral', integrandExpr: '2+r^2' }, Math.PI, Math.PI, 7 * Math.PI / 3],
  ]
  for (const [dsl, area, volume, integralValue = volume] of cases) {
    const result = solveIntegralRegion(validateSurfaceDSL(dsl), .33)
    near(result.domainArea, area, 1e-4)
    near(result.volume, volume, 1e-4)
    near(result.integralValue, integralValue, 1e-4)
  }
  for (const n of [16, 24]) {
    near(integrate2D((theta, r) => r * Math.sqrt(4 - r ** 2), -Math.PI / 2, Math.PI / 2, () => 0, theta => 2 * Math.cos(theta), n, n), upperEccentric, 1e-4)
    near(integrate3D((_theta, r, z) => r * z, 0, tau, () => 0, () => 1, (_theta, r) => r ** 2, (_theta, r) => 2 - r ** 2, n, n, n), Math.PI, 1e-4)
  }
})

test('ray and slice outputs share projection coordinates, bounds and the sampled mesh', () => {
  const dsl = validateSurfaceDSL(paraboloids)
  const ray = solveIntegralRegion(dsl, 0)
  assert.equal(ray.mode, 'ray')
  assert.ok(ray.ray.r > 0 && ray.ray.r < 1)
  near(ray.ray.x, ray.ray.r * Math.cos(ray.ray.theta))
  near(ray.ray.y, ray.ray.r * Math.sin(ray.ray.theta))
  near(ray.ray.thickness, 2 - 2 * ray.ray.r ** 2)
  assert.deepEqual(ray.bounds, { min: [-1, -1, 0], max: [1, 1, 2], center: [0, 0, 1] })
  assert.equal(ray.mesh.uSteps, 36)
  assert.equal(ray.mesh.vSteps, 36)
  assert.equal(ray.mesh.lower.length, 37 ** 2)
  assert.equal(ray.mesh.upper.length, 37 ** 2)
  assert.equal(ray.mesh.indices.length, 36 ** 2 * 6)
  const slice = solveIntegralRegion(dsl, .25, 'slice')
  assert.equal(slice.mode, 'slice')
  near(slice.slice.z0, .5)
  near(slice.slice.area, Math.PI / 2, .003)
  assert.ok(slice.slice.contours.length >= 96)
  for (const segment of slice.slice.contours) for (const [x, y] of segment) near(Math.hypot(x, y), Math.SQRT1_2, .0001)
  const box = solveIntegralRegion(validateSurfaceDSL(region(square, '0', '1')), .5, 'slice').slice
  near(box.area, 9)
  assert.equal(box.contours.length, 4 * 96)
  const thin = solveIntegralRegion(validateSurfaceDSL(region(square, 'x', 'x+0.001')), .481, 'slice').slice
  near(thin.area, .003)
  assert.ok(thin.contours.length > 0)
  const pinched = { ...square, yMinExpr: '0', yMaxExpr: 'x^2' }
  const pinchRay = solveIntegralRegion(validateSurfaceDSL(region(pinched, '0', '1')), .25).ray
  assert.ok(pinchRay.y > 0 && pinchRay.y < pinchRay.x ** 2)
})

test('validation rejects invalid dimensions, variable scopes, inverted and empty regions', () => {
  assert.throws(() => validateSurfaceDSL(solid('cone', 3)), /高度/)
  assert.throws(() => validateSurfaceDSL(solid('sphere', 3, 5)), /直径/)
  assert.throws(() => validateSurfaceDSL(solid('frustum', 3, 4, { topRadius: 3 })), /半径须不同/)
  assert.throws(() => validateSurfaceDSL(solid('frustum', 3, 4, { topRadius: 0 })), /半径须大于/)
  assert.throws(() => validateSurfaceDSL(region(square, '2', '1')), /z 上下界颠倒/)
  assert.throws(() => validateSurfaceDSL(region(square, '0', 'abs(x)-0.7')), /z 上下界颠倒/)
  assert.throws(() => validateSurfaceDSL(region(disk(), '1', '1')), /体积/)
  assert.throws(() => validateSurfaceDSL(region(disk('0'), '0', '1')), /面积/)
  assert.throws(() => validateSurfaceDSL(region(disk('-1'), '0', '1')), /投影上下界颠倒/)
  assert.throws(() => validateSurfaceDSL(region({ ...disk(), rMinExpr: '-1' }, '0', '1')), /半径须非负/)
  assert.throws(() => validateSurfaceDSL(region({ ...disk(), rMaxExpr: 'x' }, '0', '1')), /r 上界无效/)
  assert.throws(() => validateSurfaceDSL(region(square, '0', 'r')), /z 上界无效/)
  assert.throws(() => validateSurfaceDSL(region(square, '0', '1', { integrandExpr: 'sqrt(-z)' })), /被积函数.*有限/)
  assert.throws(() => validateSurfaceDSL(region(disk('1', 0, 7), '0', '1')), /角区间/)
})

test('compiled model accepts bare and wrapped DSL and restores the original statement', () => {
  const dsl = solid('cone', 3, 4, { statement: ' **见输入题干** ' })
  const original = '圆锥底面半径为 3，高为 4。'
  for (const raw of [dsl, { supported: true, surfaceDsl: { ...dsl, statement: '' }, scratchpad: 'ignored' }]) {
    const reply = validateCompiledSurface(raw, original)
    assert.equal(reply.surfaceDsl.statement, original)
    assert.equal(reply.surfaceDsl.shape, 'cone')
    assert.equal(reply.scratchpad, undefined)
  }
  const latexStmt = String.raw`交换积分次序并计算 $\int_0^1\left(\int_x^1 e^{y^2}\,\mathrm{d}y\right)\mathrm{d}x$。`
  assert.equal(validateCompiledSurface({ supported: true, surfaceDsl: { ...dsl, statement: '见输入题干' } }, latexStmt).surfaceDsl.statement, latexStmt)
  assert.deepEqual(validateCompiledSurface({ supported: false, message: '缺少尺寸。' }, original), { ok: false, message: '缺少尺寸。' })
})

test('local compiler recognizes canonical solids and curved regions without inventing missing dimensions', () => {
  const cone = compileLocalSurfaceProblem('2023 年圆锥题：已知圆锥的底面半径为 3，母线长为 5，求体积。')
  assert.equal(cone.surfaceDsl.shape, 'cone')
  near(cone.surfaceDsl.height, 4)
  near(compileLocalSurfaceProblem('圆锥的高为4，母线长为5，求侧面积。').surfaceDsl.baseRadius, 3)
  assert.equal(compileLocalSurfaceProblem('圆柱的直径为4，高为5，求体积。').surfaceDsl.shape, 'cylinder')
  assert.equal(compileLocalSurfaceProblem('圆台的上底半径为1，下底半径为3，高为4，求体积。').surfaceDsl.topRadius, 1)
  assert.equal(compileLocalSurfaceProblem('球的半径为3，求表面积。').surfaceDsl.height, 6)
  const double = compileLocalSurfaceProblem(String.raw`求双抛物面 $z=x^{2}+y^2$ 与 $z=2-x^2-y^{2}$ 所围区域的体积。`)
  assert.equal(double.surfaceDsl.kind, 'integral_region')
  near(solveIntegralRegion(double.surfaceDsl, .5).volume, Math.PI)
  const weighted = compileLocalSurfaceProblem('在 z=x^2+y^2 和 z=2-x^2-y^2 所围区域上计算三重积分 z dV。')
  assert.equal(weighted.surfaceDsl.integrandExpr, 'z')
  const iceCream = compileLocalSurfaceProblem(String.raw`求 $z=\sqrt{x^2+y^2}$ 与 $x^2+y^2+z^2=4$ 所围区域的体积。`)
  near(solveIntegralRegion(iceCream.surfaceDsl, .5).volume, 8 * Math.PI / 3 * (2 - Math.sqrt(2)))
  const saddle = compileLocalSurfaceProblem('求 z=2+0.5*(x^2-y^2) 在 [-1.5,1.5]^2 范围与 z=0 围成的体积。')
  near(solveIntegralRegion(saddle.surfaceDsl, .5).volume, 18)
  const eccentric = compileLocalSurfaceProblem('求 0≤r≤2cos(θ)，0≤z≤sqrt(4-r^2) 围成的体积。')
  near(solveIntegralRegion(eccentric.surfaceDsl, .5).volume, 8 * Math.PI / 3 - 32 / 9, 1e-4)
  assert.equal(compileLocalSurfaceProblem('圆锥的底面半径为3，求体积。').ok, false)
  assert.equal(compileLocalSurfaceProblem('圆锥的底面半径为3，高为4，母线长为6。').ok, false)
  assert.equal(compileLocalSurfaceProblem('求三棱锥的外接球，球的半径为3。').ok, false)
})

test('Y-type Cartesian strips integrate over the second plane variable with the correct scope', () => {
  const domain = { coord: 'cartesian_y', yMin: 0, yMax: 1, xMinExpr: 'y^2', xMaxExpr: 'y' }
  const dsl = validateSurfaceDSL(region(domain, '0', '1+y', { integralKind: 'double_integral', integrandExpr: 'y' }))
  const solved = solveIntegralRegion(dsl, .5, 'ray', { rayPoint: [1, .5] })
  near(solved.domainArea, 1 / 6)
  near(solved.volume, 1 / 4)
  near(solved.integralValue, 2 / 15)
  assert.ok(solved.ray.x > .25 && solved.ray.x < .5)
  near(solved.ray.y, .5)
  assert.throws(() => validateSurfaceDSL(region({ ...domain, xMinExpr: 'x' }, '0', '1')), /x 下界无效/)
  assert.throws(() => validateSurfaceDSL(region({ ...domain, yMax: 0 }, '0', '1')), /y的上界/)
})

test('integrals bind world variables across all orientations and place meshes, rays and slices in world coordinates', () => {
  const xRegion = validateSurfaceDSL(region(disk(), 'y^2+z^2', '1', {
    axis: 'x', integralKind: 'triple_integral', integrandExpr: 'x',
  }))
  const { ray, mesh, bounds, volume, integralValue } = solveIntegralRegion(xRegion, .5, 'ray', { rayPoint: [.3, .4] })
  near(volume, Math.PI / 2)
  near(integralValue, Math.PI / 3)
  assert.deepEqual(bounds.min, [0, -1, -1])
  bounds.max.forEach(value => near(value, 1))
  bounds.center.forEach((value, i) => near(value, i === 0 ? .5 : 0))
  assert.equal(ray.axis, 'x')
  assert.equal(ray.planeLabel, 'yz')
  assert.deepEqual(mesh.upper[0], [1, 0, 0])
  for (const [actual, expected] of [[ray.rayStart, [.25, .3, .4]], [ray.rayEnd, [1, .3, .4]], [ray.projPoint, [0, .3, .4]]]) {
    actual.forEach((value, i) => near(value, expected[i]))
  }
  const { slice } = solveIntegralRegion(xRegion, 0, 'slice', { sliceZ: .5 })
  assert.equal(slice.z0, .5)
  assert.equal(slice.w0, .5)
  near(slice.area, Math.PI / 2, .003)
  assert.deepEqual(slice.quad3D, [[.5, -1, -1], [.5, 1, -1], [.5, 1, 1], [.5, -1, 1]])
  assert.equal(slice.contourSegments3D.length, slice.contours.length)
  for (const [w, p1, p2] of slice.contourSegments3D.flat()) {
    assert.equal(w, .5)
    near(Math.hypot(p1, p2), Math.SQRT1_2, .0001)
  }
  assert.equal(slice.intersectionSegments3D.length, 36)
  for (const [w, p1, p2] of slice.intersectionSegments3D.flat()) {
    near(w, 1)
    near(Math.hypot(p1, p2), 1)
  }
  assert.equal(slice.dropPoints3D.length, 6)
  for (const point of slice.dropPoints3D) near(point[0], 1)
  assert.equal(solveIntegralRegion(xRegion, 0, 'slice', { sliceZ: 18 }).slice.w0, bounds.max[0])
  assert.equal(solveIntegralRegion(xRegion, 0, 'slice', { sliceZ: -18 }).slice.w0, 0)

  const yDomain = { coord: 'cartesian_y', yMin: 1, yMax: 2, xMinExpr: '0', xMaxExpr: 'z' }
  const yRegion = validateSurfaceDSL(region(yDomain, '0', 'x+z', { axis: 'y', integrandExpr: 'z' }))
  const oriented = solveIntegralRegion(yRegion, .5, 'ray', { rayPoint: [.5, 1.5] })
  assert.equal(oriented.planeLabel, 'xz')
  assert.deepEqual(oriented.ray.rayEnd, [.5, 2, 1.5])
  assert.deepEqual(oriented.bounds.max, [2, 4, 2])
  near(oriented.integralValue, 45 / 8)
  assert.throws(() => validateSurfaceDSL({ ...yRegion, zHighExpr: 'y' }), /y 上界无效/)
  assert.throws(() => validateSurfaceDSL({ ...yRegion, zHighExpr: 'theta' }), /y 上界无效/)
})

test('directed rays wrap polar angles and clamp exterior targets strictly inside strips', () => {
  const polar = validateSurfaceDSL(region(disk('1', -Math.PI / 4, Math.PI / 4), '0', '2'))
  const { ray: inside } = solveIntegralRegion(polar, .2, 'ray', { rayPoint: [.5, -.5] })
  near(inside.r, Math.SQRT1_2)
  near(inside.theta, -Math.PI / 4)
  const { ray: clamped } = solveIntegralRegion(polar, .2, 'ray', { rayPoint: [0, 8] })
  assert.ok(clamped.r < 1 && clamped.r > .999)
  near(clamped.theta, Math.PI / 4)
  const { ray: centre } = solveIntegralRegion(polar, .2, 'ray', { rayPoint: [0, 0] })
  assert.ok(centre.r > 0 && centre.r < .001)
  const { ray } = solveIntegralRegion(validateSurfaceDSL(region(square, '0', '2')), .5, 'ray', { rayPoint: [-10, 10] })
  assert.ok(ray.x > -1.5 && ray.x < -1.499 && ray.y < 1.5 && ray.y > 1.499)
  assert.equal(ray.thickness, 2)
  const pinched = validateSurfaceDSL(region({ ...square, yMinExpr: '0', yMaxExpr: 'x^2' }, '0', '1'))
  const { ray: atPinch } = solveIntegralRegion(pinched, .5, 'ray', { rayPoint: [0, 0] })
  assert.ok(atPinch.y > 0 && atPinch.y < atPinch.x ** 2)
  assert.doesNotThrow(() => validateSurfaceDSL(region(disk(), '0', 'sqrt(1-x^2-y^2)')))
})

test('rotated solids keep axial measures and classify runtime tilted cone sections', () => {
  const cylinder = validateSurfaceDSL(solid('cylinder', 2, 6, { axis: 'x' }))
  const solvedCylinder = solveRevolutionSolid(cylinder, .5)
  assert.deepEqual(solvedCylinder.bounds, { min: [0, -2, -2], max: [6, 2, 2], center: [3, 0, 0] })
  assert.deepEqual(solvedCylinder.inscribedSphere.center, [3, 0, 0])
  assert.deepEqual(solvedCylinder.circumscribedSphere.center, [3, 0, 0])
  assert.ok(solvedCylinder.section.contour.every(point => point[0] === 3))
  assert.ok(solvedCylinder.axialOutline.every(point => point[1] === 0))
  const cone = validateSurfaceDSL(solid('cone', 3, 4, { axis: 'y' }))
  const solvedCone = solveRevolutionSolid(cone, .5)
  assert.equal(solvedCone.axis, 'y')
  assert.deepEqual(solvedCone.bounds.max, [3, 4, 3])
  assert.deepEqual(solvedCone.inscribedSphere.center, [0, 1.5, 0])
  const criticalAngle = Math.atan(4 / 3) * 180 / Math.PI
  for (const [input, tilt, shape] of [[-5, 0, '圆'], [30, 30, '椭圆'], [criticalAngle, criticalAngle, '抛物线'], [70, 70, '双曲线'], [120, 89, '双曲线']]) {
    const { section } = solveRevolutionSolid(cone, .5, 'tilted', { tiltDeg: input })
    assert.equal(section.shape, shape)
    assert.equal(section.tiltDeg, tilt)
    assert.ok(section.area > 0)
  }
  assert.equal(solveRevolutionSolid(cone, .5, 'axial', { tiltDeg: 25 }).section.tiltDeg, 90)
  assert.equal(solveRevolutionSolid(cone, .5, 'horizontal', { tiltDeg: 25 }).section.tiltDeg, 0)
})

test('general revolutions integrate disk and washer volumes and lateral areas', () => {
  const dsl = validateSurfaceDSL(profile())
  const solved = solveGeneralRevolution(dsl, .5)
  near(solved.volume, 8 * Math.PI)
  near(solved.lateralArea, Math.PI / 6 * (17 ** 1.5 - 1), 1e-7)
  assert.equal(solved.innerLateralArea, 0)
  assert.deepEqual(solved.bounds, { min: [0, -2, -2], max: [4, 2, 2], center: [2, 0, 0] })
  assert.equal(solved.mesh.outerPts.length, (solved.mesh.uSteps + 1) * (solved.mesh.vSteps + 1))
  assert.equal(solved.mesh.indices.length, solved.mesh.uSteps * solved.mesh.vSteps * 6)
  assert.deepEqual(solved.mesh.outerFnPts.at(-1), [4, 2, 0])
  assert.ok(solved.section.outerContour.every(point => point[0] === 2))
  assert.deepEqual(solved.section.innerContour, [])
  near(solved.section.area, 2 * Math.PI)
  assert.equal(solveGeneralRevolution(dsl, -1).section.u0, 0)
  const washer = validateSurfaceDSL(profile({ axis: 'y', uMin: 1, uMax: 3, outerRadiusExpr: '2+y-u',
    innerRadiusExpr: '1', defaultSectionMode: 'axial' }))
  const hollow = solveGeneralRevolution(washer, 1)
  near(hollow.volume, 6 * Math.PI)
  near(hollow.lateralArea, 8 * Math.PI)
  near(hollow.innerLateralArea, 4 * Math.PI)
  hollow.bounds.max.forEach((value, i) => near(value, i === 1 ? 3 : 2))
  assert.equal(hollow.section.mode, 'axial')
  assert.equal(hollow.section.axialPolygons.length, 2)
  assert.ok(hollow.section.axialPolygons.flat().every(point => point[2] === 0 && Math.abs(point[0]) >= 1))
  near(hollow.section.area, 4)
  near(solveGeneralRevolution(washer, 1, 'disk').section.area, 3 * Math.PI)
  assert.equal(validateSurfaceDSL(profile({ axis: undefined, outerRadiusExpr: 'sqrt(z)' })).axis, 'z')
  assert.throws(() => validateSurfaceDSL(profile({ uMax: 0 })), /轴向区间/)
  assert.throws(() => validateSurfaceDSL(profile({ outerRadiusExpr: 'y' })), /外半径无效/)
  assert.throws(() => validateSurfaceDSL(profile({ outerRadiusExpr: '1/u' })), /半径须为有限/)
  assert.throws(() => validateSurfaceDSL(profile({ innerRadiusExpr: '1' })), /内半径 ≤ 外半径/)
  assert.throws(() => validateSurfaceDSL(profile({ innerRadiusExpr: 'sqrt(u)' })), /体积/)
})

test('optional symbolic assumptions and teaching metadata round-trip and enforce limits', () => {
  const metadata = {
    symbolicAssumptions: [{ symbol: 'R', value: 2, note: '演示半径' }, { symbol: 'a', value: -1 }],
    teachingSteps: ['识别投影', '选坐标系', '确定积分界'],
    axisStrategy: '沿 z 轴分层',
    commonPitfalls: ['记得极坐标雅可比', '检查角度范围'],
  }
  const base = profile({ formula: 'V=\\pi R^2h' })
  assert.deepEqual(validateSurfaceDSL({ ...base, ...metadata }), { ...base, ...metadata })
  assert.deepEqual(validateSurfaceDSL(base), base)
  for (const [extra, label] of [
    [{ symbolicAssumptions: Array(7).fill(metadata.symbolicAssumptions[0]) }, /符号假设/],
    [{ symbolicAssumptions: [{ symbol: '   ', value: 2 }] }, /符号/],
    [{ symbolicAssumptions: [{ symbol: 'a'.repeat(21), value: 2 }] }, /符号/],
    [{ symbolicAssumptions: [{ symbol: 'R', value: 0 }] }, /非零/],
    [{ symbolicAssumptions: [{ symbol: 'R', value: Infinity }] }, /有限/],
    [{ symbolicAssumptions: [{ symbol: 'R', value: 1, note: '字'.repeat(81) }] }, /备注/],
    [{ teachingSteps: ['一步'] }, /教学步骤/],
    [{ teachingSteps: ['一步', '二步', ' '] }, /教学步骤/],
    [{ teachingSteps: ['一步', '二步', '字'.repeat(301)] }, /教学步骤/],
    [{ axisStrategy: 42 }, /选轴策略/],
    [{ axisStrategy: '字'.repeat(501) }, /选轴策略/],
    [{ commonPitfalls: [] }, /常见易错点/],
    [{ commonPitfalls: Array(6).fill('一步') }, /常见易错点/],
    [{ commonPitfalls: ['字'.repeat(301)] }, /常见易错点/],
  ]) assert.throws(() => validateSurfaceDSL({ ...base, ...extra }), label)
})

test('convergent improper multiple integrals validate and compute accurately while divergent ones are rejected', () => {
  const quarterDisk = disk('2', 0, Math.PI / 2)
  const q7Polar = validateSurfaceDSL(region(quarterDisk, '0', '1', { integralKind: 'double_integral', integrandExpr: '1/r' }))
  near(solveIntegralRegion(q7Polar, .5).integralValue, Math.PI)
  const q7CartExpr = validateSurfaceDSL(region(quarterDisk, '0', '1', { integralKind: 'double_integral', integrandExpr: '1/sqrt(x^2+y^2)' }))
  near(solveIntegralRegion(q7CartExpr, .5).integralValue, Math.PI)
  const mildPower = validateSurfaceDSL(region(disk('4', 0, Math.PI / 2), '0', '1', { integralKind: 'double_integral', integrandExpr: '1/r^1.5' }))
  near(solveIntegralRegion(mildPower, .5).integralValue, 2 * Math.PI, 1e-4)
  const logDisk = validateSurfaceDSL(region(disk('1', 0, tau), '0', '1', { integralKind: 'double_integral', integrandExpr: 'ln(r)' }))
  near(solveIntegralRegion(logDisk, .5).integralValue, -Math.PI / 2, 1e-4)
  assert.throws(
    () => validateSurfaceDSL(region(quarterDisk, '0', '1', { integralKind: 'double_integral', integrandExpr: '1/(x^2+y^2)' })),
    /发散|不可积|有限/,
  )
})

test('sweep strips follow polar theta rays, swapped Cartesian splits, critical levels, and inscribed tangency', () => {
  const eccentric = validateSurfaceDSL(region(disk('2*cos(theta)', -Math.PI / 2, Math.PI / 2), '0', 'sqrt(4-r^2)'))
  const atStart = solveIntegralRegion(eccentric, 0, 'ray')
  const atMid = solveIntegralRegion(eccentric, .5, 'ray')
  const atEnd = solveIntegralRegion(eccentric, 1, 'ray')
  near(atStart.sweep.uValue, -Math.PI / 2)
  assert.ok(atStart.sweep.stripLength < 1e-6)
  near(atMid.sweep.uValue, 0)
  near(atMid.sweep.stripLength, 2)
  near(atEnd.sweep.uValue, Math.PI / 2)
  assert.ok(atEnd.sweep.stripLength < 1e-6)

  const vShape = validateSurfaceDSL(region({ coord: 'cartesian', xMin: -1, xMax: 1, yMinExpr: '0', yMaxExpr: 'abs(x)' }, '0', '1'))
  const swapped = solveIntegralRegion(vShape, .5, 'ray', { swapCartesianOrder: true })
  assert.equal(swapped.swappedSweep.varSymbol, 'y')
  assert.equal(swapped.swappedSweep.intervals.length, 2)
  near(swapped.swappedSweep.intervals[0].uStart, -1, .02)
  near(swapped.swappedSweep.intervals[0].uEnd, -.5, .02)
  near(swapped.swappedSweep.intervals[1].uStart, .5, .02)
  near(swapped.swappedSweep.intervals[1].uEnd, 1, .02)

  const withCrit = validateSurfaceDSL({ ...paraboloids, criticalLevels: [{ value: 1, label: 'z = 1' }] })
  assert.equal(withCrit.criticalLevels.length, 1)
  assert.throws(() => validateSurfaceDSL({ ...paraboloids, criticalLevels: [{ value: 5, label: 'out' }] }), /超出立体高度/)

  const coneSolved = solveRevolutionSolid(validateSurfaceDSL(solid('cone', 3, 4)), .5, 'axial')
  assert.ok(coneSolved.inscribedTangency)
  const { center, baseFoot, slantFoot, baseEdge, apexOrTop } = coneSolved.inscribedTangency
  const vRad = [slantFoot[0] - center[0], slantFoot[1] - center[1], slantFoot[2] - center[2]]
  const vSlant = [apexOrTop[0] - baseEdge[0], apexOrTop[1] - baseEdge[1], apexOrTop[2] - baseEdge[2]]
  near(vRad[0] * vSlant[0] + vRad[1] * vSlant[1] + vRad[2] * vSlant[2], 0)
  near(Math.hypot(...vRad), coneSolved.inscribedSphere.radius)
  near(Math.hypot(baseFoot[0] - center[0], baseFoot[1] - center[1], baseFoot[2] - center[2]), coneSolved.inscribedSphere.radius)
})

test('student bounds self-check detects matches, cross-order equivalence, red volumetric mismatches and negative-radius hints', () => {
  assert.equal(normalizeStudentBoundExpr('2cosθ + √(4-r²)'), '2cos(theta) + sqrt(4-r^2)')
  const eccentric = validateSurfaceDSL(region(disk('2*cos(theta)', -Math.PI / 2, Math.PI / 2), '0', 'sqrt(4-r^2)'))

  const matched = evaluateStudentBounds(eccentric, {
    coord: 'polar', outerMin: '-π/2', outerMax: 'π/2', innerMin: '0', innerMax: '2cosθ', zLow: '0', zHigh: '√(4-r²)',
  })
  assert.equal(matched.status, 'match')

  const oversized = evaluateStudentBounds(eccentric, {
    coord: 'polar', outerMin: '0', outerMax: '2π', innerMin: '0', innerMax: '2', zLow: '0', zHigh: '2',
  })
  assert.equal(oversized.status, 'mismatch')
  assert.ok(oversized.extraRatio > 1.5)
  assert.ok(oversized.diagnostics.some(d => d.includes('多')))

  const invalidPolar = evaluateStudentBounds(eccentric, {
    coord: 'polar', outerMin: '0', outerMax: '2π', innerMin: '0', innerMax: '2cos(theta)', zLow: '0', zHigh: 'sqrt(4-r^2)',
  })
  assert.equal(invalidPolar.status, 'invalid')
  assert.ok(invalidPolar.hint && invalidPolar.hint.includes('[-π/2, π/2]'))

  const tri = validateSurfaceDSL(region({ coord: 'cartesian', xMin: 0, xMax: 1, yMinExpr: 'x', yMaxExpr: '1' }, '0', '1', { integralKind: 'double_integral' }))
  const crossOrderMatch = evaluateStudentBounds(tri, {
    coord: 'cartesian_y', outerMin: '0', outerMax: '1', innerMin: '0', innerMax: 'y', zLow: '0', zHigh: '1',
  })
  assert.equal(crossOrderMatch.status, 'match')
})

test('I17: cylindrical xz uses exactly one polar Jacobian', () => {
  for (const integrandExpr of ['r*cos(theta)*z', 'x*z']) {
    const dsl = validateSurfaceDSL(region(disk('3', 0, Math.PI/2), 'r', '3', {integralKind:'triple_integral',integrandExpr}))
    const result = solveIntegralRegion(dsl, .5)
    near(result.integralValue, 16.2, 1e-4)
    near(result.volume, 2.25*Math.PI, 1e-8)
  }
})

test('X47: compiled numeric radius and height are not symbolic assumptions', () => {
  const symbolicAssumptions = [{symbol:'R',value:5},{symbol:'h',value:12}]
  const source = solid('cone',5,12,{symbolicAssumptions,statement:'见输入题干'})
  const result = validateCompiledSurface({supported:true,surfaceDsl:source}, '圆锥底面半径为 5，高为 12。求体积。')
  assert.equal(result.ok,true)
  assert.equal(result.surfaceDsl.symbolicAssumptions,undefined)
  assert.deepEqual(source.symbolicAssumptions,symbolicAssumptions)
  assert.equal(validateCompiledSurface(source,'圆锥底面半径为 R=5，高为 h=12。').surfaceDsl.symbolicAssumptions,undefined)
  assert.deepEqual(validateCompiledSurface(source,'圆锥底面半径为 5a，高为 12/a。').surfaceDsl.symbolicAssumptions,symbolicAssumptions)
  const genuine = [{symbol:'R',value:2},{symbol:'h',value:3}]
  assert.deepEqual(validateCompiledSurface(solid('cone',2,3,{symbolicAssumptions:genuine}), '圆锥底面半径为 R，高为 h。').surfaceDsl.symbolicAssumptions,genuine)
  const mixed = validateCompiledSurface(source,'圆锥底面半径为 5，高为 h。').surfaceDsl
  assert.deepEqual(mixed.symbolicAssumptions,[{symbol:'h',value:12}])
  assert.deepEqual(validateCompiledSurface(source,'圆锥尺寸未给出。').surfaceDsl.symbolicAssumptions,symbolicAssumptions)
  assert.deepEqual(validateCompiledSurface(source,'圆锥底面半径为 R，高为 12。').surfaceDsl.symbolicAssumptions,[{symbol:'R',value:5}])
})

test('numeric assumption filtering remains conservative across surface families', () => {
  const symbolicAssumptions = [{symbol:'R',value:2},{symbol:'h',value:3},{symbol:'a',value:1}]
  for (const source of [region(disk('2'),'0','3'),profile()]) {
    const dsl = {...source,symbolicAssumptions}
    assert.deepEqual(validateCompiledSurface(dsl,'半径为 2，高为 3。').surfaceDsl.symbolicAssumptions,[{symbol:'a',value:1}])
    assert.deepEqual(validateCompiledSurface(dsl,'半径为 R，高为 h，a 未赋值。').surfaceDsl.symbolicAssumptions,symbolicAssumptions)
    assert.deepEqual(validateCompiledSurface(dsl,'半径为 2，高为 3，另有函数 R(x)。').surfaceDsl.symbolicAssumptions,[{symbol:'R',value:2},{symbol:'a',value:1}])
  }
  const frustum = solid('frustum',2,3,{topRadius:1,symbolicAssumptions})
  assert.deepEqual(validateCompiledSurface(frustum,'圆台底面半径为 2，高为 3。').surfaceDsl.symbolicAssumptions,[{symbol:'R',value:2},{symbol:'a',value:1}])
})

test('automatic cross-engine routing detects definite surface/integral problems with zero polyhedron false positives', () => {
  assert.equal(
    detectDefiniteSurfaceOrIntegral('直圆锥的底面半径为 5，高为 12。一个球的球心 O 在圆锥轴上，该球在圆锥内部，与圆锥底面和侧面均相切。'),
    'surface',
  )
  assert.equal(
    detectDefiniteSurfaceOrIntegral('已知直圆柱的底面半径为 2，高为 4\\pi。在圆柱下底面圆周上取一点 A...'),
    'surface',
  )
  assert.equal(
    detectDefiniteSurfaceOrIntegral('直圆锥底面半径为 3，高为 4。过圆锥侧面一点作不平行于底面的平面截该圆锥。'),
    'surface',
  )
  assert.equal(
    detectDefiniteSurfaceOrIntegral('计算 \\int_0^1 dx \\int_{x^2}^{1} x\\sin(y^2)\\,dy（交换积分次序）。'),
    'integral',
  )
  assert.equal(
    detectDefiniteSurfaceOrIntegral('计算二重积分 \\iint_D e^{x+y}\\,d\\sigma，其中 D 是由 x=0, y=0, x+y=1 围成的区域。'),
    'integral',
  )
  assert.equal(
    detectDefiniteSurfaceOrIntegral('设 \\Omega = \\{(x,y,z) \\mid x \\ge 0, y \\ge 0, \\sqrt{x^2+y^2} \\le z \\le 3\\}，用柱坐标计算 \\iiint_\\Omega xz\\,dV。'),
    'integral',
  )

  // Polyhedron circumspheres/inspheres and sections must remain in the polyhedron workspace.
  for (const poly of [
    '四棱锥 P-ABCD 的底面为边长5的正方形，PA⊥底面ABCD，二面角P-BD-A为60°。',
    '在棱长为 4 的正方体 ABCD-A1B1C1D1 中，M,N,P 分别为 BC,DD1,A1B1 的中点，求截面面积。',
    '在四棱锥 P-ABCD 中，底面是矩形，求该四棱锥外接球的半径。',
    '三棱锥 P-ABC 中 PA,PB,PC 两两垂直，内切球与各面相切，求外接球半径。',
    '正八面体被两个平行平面所截，求两截面面积。',
  ]) {
    assert.equal(detectDefiniteSurfaceOrIntegral(poly), null, `False positive on: ${poly}`)
  }

  assert.equal(shouldAutoRouteAfterPolyhedronRefusal('球 O 内两个平行截面圆半径分别为 3 和 4，求球表面积。', '支持截面、翻折...'), true)
  assert.equal(shouldAutoRouteAfterPolyhedronRefusal('正八面体各棱长为 2，求截面面积。', '不支持正八面体'), false)
  assert.equal(shouldAutoRouteAfterPolyhedronRefusal('直三棱柱求体积。', '请明确底面边长与高度。'), false)
  assert.ok(describeAutoRouteNotice('integral').includes('重积分'))
  assert.ok(describeAutoRouteNotice('integral').includes('AI 曲面/重积分建模'))
  assert.ok(describeAutoRouteNotice('surface').includes('旋转体'))
  assert.ok(describeAutoRouteNotice('surface').includes('AI 曲面/重积分建模'))
  assert.ok(describeAutoRouteNotice('refusal').includes('自动切换'))
  assert.ok(!describeAutoRouteNotice('integral').includes('实验功能'))
  assert.ok(!describeAutoRouteNotice('surface').includes('实验功能'))
  assert.ok(!describeAutoRouteNotice('refusal').includes('实验功能'))
})
