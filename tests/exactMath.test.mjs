import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPresetScene } from '../src/data/presets.ts'
import { formatExactCoordinateLatex, formatExactCoordinateUnicode, formatExactNumberLatex, recognizeExactValue } from '../src/engine/exactMath.ts'
import { formatCoordinates, vec } from '../src/engine/geometryEngine.ts'

test('special measurements use reduced radicals with canonical signs and coefficients', () => {
  for (const [value, latex, unicode] of [
    [Math.sqrt(3), String.raw`\sqrt{3}`, '√3'],
    [Math.sqrt(6), String.raw`\sqrt{6}`, '√6'],
    [2 * Math.sqrt(3), String.raw`2\sqrt{3}`, '2√3'],
    [3 * Math.sqrt(3), String.raw`3\sqrt{3}`, '3√3'],
    [6 * Math.SQRT2, String.raw`6\sqrt{2}`, '6√2'],
    [Math.sqrt(17) / 2, String.raw`\tfrac{\sqrt{17}}{2}`, '√17/2'],
    [Math.SQRT2, String.raw`\sqrt{2}`, '√2'],
    [-Math.sqrt(3) / 2, String.raw`-\tfrac{\sqrt{3}}{2}`, '-√3/2'],
    [-7 * Math.sqrt(3) / 15, String.raw`-\tfrac{7\sqrt{3}}{15}`, '-7√3/15'],
  ]) assert.deepEqual(recognizeExactValue(value), { exact: true, latex, unicode })
  assert.deepEqual(recognizeExactValue(-0), { exact: true, latex: '0', unicode: '0' })
  assert.equal(recognizeExactValue(Math.sqrt(3) + 5e-10).exact, true)
  assert.equal(recognizeExactValue(Math.sqrt(3) + 2e-9).exact, false)
  assert.equal(recognizeExactValue(2 - 5e-10).exact, true)
  assert.equal(recognizeExactValue(2 - 2e-9).exact, false)
})

test('only bounded reduced rational fractions are eligible and they can be disabled', () => {
  for (const [p, q] of [[1, 2], [3, 2], [-1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [3, 5], [9, 5], [12, 5], [16, 5], [5, 6], [25, 6]]) {
    const sign = p < 0 ? '-' : ''
    assert.deepEqual(recognizeExactValue(p / q), { exact: true, latex: `${sign}\\tfrac{${Math.abs(p)}}{${q}}`, unicode: `${p}/${q}` })
  }
  for (const value of [1 / 7, 26 / 5, 25 * Math.SQRT2, Math.sqrt(23), 2.34, 1.17, 2.0734, -0.808608, NaN, Infinity]) {
    assert.deepEqual(recognizeExactValue(value), { exact: false }, String(value))
  }
  assert.deepEqual(recognizeExactValue(3 / 2, { allowFractions: false }), { exact: false })
  assert.equal(recognizeExactValue(Math.SQRT2 / 2, { allowFractions: false }).exact, true)
})

test('angles accept only whole and half degrees with their respective tolerances', () => {
  for (const value of [0, 30, 45, 60, 73.5, 89.5, 90, 120, 135, 150, 180, -1.5]) {
    assert.deepEqual(recognizeExactValue(value, { unit: '°' }), { exact: true, latex: `${value}^\\circ`, unicode: `${value}°` })
  }
  for (const value of [143.960107, Math.SQRT2, 1 / 3, 73.5 + 6e-10]) {
    assert.deepEqual(recognizeExactValue(value, { unit: '°' }), { exact: false })
  }
  assert.equal(recognizeExactValue(90 + 6e-10, { unit: '°' }).exact, true)
  assert.equal(recognizeExactValue(73.5 + 4e-10, { unit: '°' }).exact, true)
})

test('decimal fallback and high-precision tooltips preserve the original measurements', () => {
  assert.deepEqual(formatExactNumberLatex(Math.sqrt(6)), { exact: true, latex: '=\\sqrt{6}', tooltip: '精确值 √6 ≈ 2.449489742783' })
  assert.equal(formatExactNumberLatex(90, { unit: '°' }).latex, '=90^\\circ')
  assert.equal(formatExactNumberLatex(-0.808608, { digits: 6 }).latex, '\\approx -0.808608')
  assert.equal(formatExactNumberLatex(143.960107, { unit: '°', digits: 6 }).latex, '\\approx 143.960107^\\circ')
  assert.equal(formatExactNumberLatex(3 / 2, { inline: false }).latex, '=\\frac{3}{2}')
})

test('the live rhombus uses exact special positions and decimals at 73.5 degrees without changing scene facts', () => {
  const right = buildPresetScene('rhombus-fold', 90)
  const sixty = buildPresetScene('rhombus-fold', 60)
  const general = buildPresetScene('rhombus-fold', 73.5)
  assert.equal(formatExactCoordinateLatex('A', right.points.A), String.raw`A(0,\,0,\,\sqrt{3})`)
  assert.equal(formatExactCoordinateLatex('A', sixty.points.A), String.raw`A\!\left(0,\,\tfrac{\sqrt{3}}{2},\,\tfrac{3}{2}\right)`)
  assert.equal(formatExactCoordinateLatex('A', general.points.A), String.raw`A(0,\,0.4919,\,1.6607)`)
  assert.equal(formatExactCoordinateUnicode(right.points.A), '(0, 0, √3)')
  assert.equal(formatExactCoordinateUnicode(sixty.points.A), '(0, √3/2, 3/2)')
  assert.equal(formatExactCoordinateUnicode(general.points.A), '(0, 0.492, 1.661)')
  assert.equal(formatCoordinates(right.points.A, 4), '(0, 0, 1.7321)')
  assert.equal(formatExactNumberLatex(right.measurements[1].value).latex, '=\\sqrt{6}')
  assert.equal(formatExactNumberLatex(general.measurements[1].value).latex, '\\approx 2.0727')
  assert.equal(recognizeExactValue(general.points.A.z).exact, false)
  assert.equal(recognizeExactValue(general.measurements[1].value).exact, false)
  assert.equal(formatExactCoordinateLatex('O1', vec(1, 1, 1.5)), String.raw`O_{1}\!\left(1,\,1,\,\tfrac{3}{2}\right)`)
  assert.equal(formatExactCoordinateLatex('A1', vec()), String.raw`A_{1}(0,\,0,\,0)`)
  assert.equal(formatExactCoordinateLatex('C₁', vec()), String.raw`C_{1}(0,\,0,\,0)`)
})

test('the engine supplies the exact sphere diameter and regular-section readings', () => {
  const corner = buildPresetScene('corner-sphere', 2)
  const section = buildPresetScene('cube-mnp', 0.25)
  const readings = model => model.measurements.map(({ value }) => formatExactNumberLatex(value).latex)
  assert.deepEqual(readings(corner), ['=\\sqrt{3}', '=2\\sqrt{3}'])
  assert.deepEqual(readings(section), ['=3\\sqrt{3}', '=6\\sqrt{2}'])
})
