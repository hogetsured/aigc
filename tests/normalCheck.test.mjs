import test from 'node:test'
import assert from 'node:assert/strict'
import { compileLocalCustomProblem, TRAPEZOID_EXAMPLE } from '../shared/customProblem.ts'
import { buildSceneDSL } from '../src/engine/sceneDsl.ts'
import { buildPresetScene } from '../src/data/presets.ts'
import { evaluateStudentNormal, extractCheckablePlanes } from '../src/engine/normalCheck.ts'

test('extractCheckablePlanes extracts custom planes, live cube sections, and skips sphere/folding models', () => {
  const compiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
  assert.equal(compiled.ok, true)
  const customModel = buildSceneDSL(compiled.sceneDsl, compiled.sceneDsl.parameter.initial)
  const customPlanes = extractCheckablePlanes(customModel)
  assert.equal(customPlanes.length, 2)
  assert.ok(customPlanes[0].edges[0].label.startsWith('棱 '))
  assert.ok(customPlanes[0].edges[1].label.startsWith('棱 '))

  const cubeSection = buildPresetScene('cube-mnp', 0.25)
  const sectionPlanes = extractCheckablePlanes(cubeSection)
  assert.equal(sectionPlanes.length, 1)
  assert.equal(sectionPlanes[0].id, 'section')
  assert.ok(sectionPlanes[0].label.includes('正六边形'))

  const sphere = buildPresetScene('pyramid-sphere', 2)
  assert.equal(extractCheckablePlanes(sphere).length, 0)

  const fold = buildPresetScene('rhombus-fold', 90)
  assert.equal(extractCheckablePlanes(fold).length, 0)
})

test('evaluateStudentNormal verifies scalar/reversed/radical normals, rejects zero vector, and diagnoses tilted angles', () => {
  const cubeSection = buildPresetScene('cube-mnp', 0.25)
  const [plane] = extractCheckablePlanes(cubeSection)
  // At t=0.25 for cube-mnp, normal is parallel to (1, -1, 1).
  assert.equal(evaluateStudentNormal(plane, ['0', '0', '0']).status, 'invalid')

  const exact = evaluateStudentNormal(plane, ['1', '-1', '1'])
  assert.equal(exact.status, 'match')
  assert.equal(exact.overlay.matched, true)

  const scaledReversed = evaluateStudentNormal(plane, ['-2', '2', '-2'])
  assert.equal(scaledReversed.status, 'match')

  const radicalFrac = evaluateStudentNormal(plane, ['√3/2', '-sqrt(3)/2', 'sqrt(3)/2'])
  assert.equal(radicalFrac.status, 'match')

  const signFlipped = evaluateStudentNormal(plane, ['1', '1', '1'])
  assert.equal(signFlipped.status, 'mismatch')
  assert.equal(signFlipped.signFlipHint, true)
  assert.equal(signFlipped.overlay.matched, false)
  assert.ok(signFlipped.tiltDeg > 60)
  assert.ok(signFlipped.diagnostics.some(d => d.includes('正负号')))

  const randomTilted = evaluateStudentNormal(plane, ['1', '0', '0'])
  assert.equal(randomTilted.status, 'mismatch')
  assert.equal(randomTilted.signFlipHint, false)
  assert.ok(randomTilted.diagnostics.some(d => d.includes('°')))
})
