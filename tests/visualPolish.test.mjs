import test from 'node:test'
import assert from 'node:assert/strict'
import { axisLayout } from '../src/engine/axisLayout.ts'
import { buildSceneDSL } from '../src/engine/sceneDsl.ts'
import { compileLocalCustomProblem, TRAPEZOID_EXAMPLE } from '../shared/customProblem.ts'
import { PROBLEM_HISTORY_KEY, readProblemHistory, saveProblem, validateHistoryEntry, writeProblemHistory } from '../src/services/problemHistory.ts'
import { clampDirectorPanelWidth, directorWidthForKey } from '../src/components/directorLayout.ts'
import { ENTERED_SESSION_KEY, readCoverView, rememberCoverView } from '../src/services/coverSession.ts'
import { GESTURE_HINT_STORAGE_KEY, ONBOARDING_STORAGE_KEY, hasCompletedOnboarding, hasSeenGestureHint, markGestureHintSeen, markOnboardingCompleted } from '../src/services/onboardingSession.ts'
import { formatCanvasLabel, formatLineLabel, formatPointDisplay, formatSubscripts, humanizeSyntheticPointIds, parseSyntheticPoint } from '../src/engine/studentConstruction.ts'
import { formatPointNameLatex } from '../src/engine/exactMath.ts'

test('the cover opens per tab, remembers entry on reload, and clears it on return', () => {
  const tab = () => {
    const values = new Map()
    const storage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    }
    return () => storage
  }
  const firstTab = tab(), secondTab = tab()
  assert.equal(readCoverView(firstTab), 'cover')
  rememberCoverView('workbench', firstTab)
  assert.equal(firstTab().getItem(ENTERED_SESSION_KEY), '1')
  assert.equal(readCoverView(firstTab), 'workbench')
  assert.equal(readCoverView(secondTab), 'cover')
  rememberCoverView('cover', firstTab)
  assert.equal(firstTab().getItem(ENTERED_SESSION_KEY), null)
  assert.equal(readCoverView(firstTab), 'cover')
})

test('restricted embedded storage still permits cover navigation', () => {
  const blocked = () => { throw new Error('Storage is unavailable') }
  assert.equal(readCoverView(blocked), 'cover')
  assert.doesNotThrow(() => rememberCoverView('workbench', blocked))
  assert.doesNotThrow(() => rememberCoverView('cover', blocked))
})

test('the director resizer clamps pointer and keyboard widths and keeps room for the stage', () => {
  assert.deepEqual([-100, 380, 517.7, 640, 940, NaN, Infinity].map(width => clampDirectorPanelWidth(width, 1440)), [380, 380, 518, 640, 640, 420, 420])
  assert.equal(clampDirectorPanelWidth(640, 1050), 530)
  assert.equal(clampDirectorPanelWidth(640, 901), 381)
  assert.equal(clampDirectorPanelWidth(640, 390), 380)
  assert.equal(clampDirectorPanelWidth(directorWidthForKey('ArrowLeft', 635, 640)), 640)
  assert.equal(clampDirectorPanelWidth(directorWidthForKey('ArrowRight', 390, 640)), 380)
  assert.equal(directorWidthForKey('Home', 560, 640), 380)
  assert.equal(directorWidthForKey('End', 420, 600), 600)
  assert.equal(directorWidthForKey('Enter', 640, 640), 420)
  assert.equal(directorWidthForKey('Escape', 380, 640), 420)
  assert.equal(directorWidthForKey('ArrowDown', 420, 640), undefined)
})

const compiled = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
assert.equal(compiled.ok, true)
const sceneDsl = compiled.sceneDsl

test('the AB=4, PA=3 pyramid has separate +XYZ lengths beyond every vertex', () => {
  const { polyhedron, origin } = buildSceneDSL(sceneDsl, sceneDsl.parameter.initial)
  const vertices = Object.values(polyhedron.vertices)
  const { lengths, scale } = axisLayout(vertices, origin)
  const maxima = ['x', 'y', 'z'].map(axis => Math.max(...vertices.map(point => point[axis] - origin[axis])))
  assert.deepEqual(maxima, [4, 2, 3])
  assert.deepEqual(lengths, [5.55, 3.8, 4.3])
  lengths.forEach((length, i) => assert.ok(length > maxima[i]))
  assert.equal(scale, 4 / 3)
})

test('axis layout handles translation, a negative extent and a compact model', () => {
  const origin = { x: 10, y: -7, z: 2 }
  const vertices = [{ ...origin }, { x: 9.9, y: -6.8, z: 2.3 }]
  assert.deepEqual(axisLayout(vertices, origin).lengths, [2.8, 2.8, 2.8])
})

test('history deduplicates normalized statements and caps recency at twenty entries', () => {
  let { entries, saved } = saveProblem([], sceneDsl, TRAPEZOID_EXAMPLE)
  entries = saveProblem(entries, sceneDsl, `${TRAPEZOID_EXAMPLE} 另一题`).entries
  const duplicate = saveProblem(entries, sceneDsl, `  ${TRAPEZOID_EXAMPLE.replace('AB=4', 'AB ＝ 4')}  `)
  assert.equal(duplicate.entries.length, 2)
  assert.equal(duplicate.saved.id, saved.id)
  assert.equal(duplicate.entries[0].id, saved.id)
  entries = duplicate.entries
  for (let i = 0; i < 22; i++) ({ entries, saved } = saveProblem(entries, sceneDsl, `${TRAPEZOID_EXAMPLE} 第${i}题`))
  assert.equal(entries.length, 20)
  assert.equal(entries[0].id, saved.id)
  assert.ok(entries[19].statement.endsWith('第2题'))
})

test('history tolerates corrupt JSON and unavailable storage and revalidates each restored scene', t => {
  const saved = saveProblem([], sceneDsl, TRAPEZOID_EXAMPLE, 'PA 垂直底面').saved
  const values = new Map([[PROBLEM_HISTORY_KEY, '{broken JSON']])
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: name => values.get(name),
    setItem: (name, value) => values.set(name, value),
  } })
  assert.deepEqual(readProblemHistory(), [])
  const damaged = { ...saved, id: 'invalid', sceneDsl: { version: 1 } }
  values.set(PROBLEM_HISTORY_KEY, JSON.stringify([damaged, saved]))
  const [restored, extra] = readProblemHistory()
  assert.equal(extra, undefined)
  assert.equal(restored.diagramNotes, 'PA 垂直底面')
  assert.deepEqual(buildSceneDSL(restored.sceneDsl, restored.sceneDsl.parameter.initial).custom,
    buildSceneDSL(sceneDsl, sceneDsl.parameter.initial).custom)
  assert.equal(validateHistoryEntry(damaged), null)
  writeProblemHistory([damaged, { ...saved, guide: { level: 2, turns: [{ role: 'user', text: '怎么找公共棱？' }] } }])
  assert.equal(JSON.parse(values.get(PROBLEM_HISTORY_KEY)).length, 1)
  assert.equal(readProblemHistory()[0].guide.turns[0].text, '怎么找公共棱？')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage disabled') } })
  assert.deepEqual(readProblemHistory(), [])
  assert.doesNotThrow(() => writeProblemHistory([saved]))
})

test('synthetic intersection and midpoint identifiers render as human-readable math labels', () => {
  assert.equal(formatPointDisplay('IBB1'), 'BB₁ 交点')
  assert.equal(formatPointDisplay('IC1D1'), 'C₁D₁ 交点')
  assert.equal(formatPointDisplay('KAA1'), 'AA₁ 中点')
  assert.equal(formatPointDisplay('A2'), 'A₂')
  assert.equal(formatLineLabel('IDD1', 'IBB1'), 'DD₁–BB₁ 截面线')
  assert.equal(formatLineLabel('M', 'N'), 'MN')
  assert.equal(formatCanvasLabel('观察 IBB1 与 A1B2'), '观察 BB₁ 交点 与 A₁B₂')
  assert.equal(humanizeSyntheticPointIds('连接 $IDD1$、$I_{B_1C_1}$ 与 IBB₁ 构成对角线', ['IDD1', 'IB1C1', 'IBB1', 'M']), '连接 棱 $DD_1$ 交点、棱 $B_1C_1$ 交点 与 棱 $BB_1$ 交点 构成对角线')
  assert.equal(humanizeSyntheticPointIds('观察 IBB1 与 KAA1', ['IBB1', 'KAA1'], 'plain'), '观察 BB₁ 交点 与 AA₁ 中点')
})

test('primed vertices retain their names in canvas, line and LaTeX labels', () => {
  assert.equal(formatSubscripts("A'D12'"), 'A′D₁₂′')
  assert.equal(formatPointNameLatex('A′D₁₂′'), "A'D_{12}'")
  assert.equal(formatLineLabel("A'", 'E'), 'A′E')
  assert.equal(formatLineLabel("KA'E", "D'"), 'A′E 中点—D′')
  assert.deepEqual(parseSyntheticPoint('KA′E'), { kind: 'midpoint', edge: "A'E" })
  assert.equal(humanizeSyntheticPointIds("连接 $KA'E$ 与 D'。", ["KA'E", "D'"]), "连接 棱 $A'E$ 中点 与 D'。")
  assert.equal(formatCanvasLabel('KA′E 至 D′'), 'A′E 中点 至 D′')
})

test('onboarding completion and gesture hint state persist and degrade safely when storage fails', () => {
  const values = new Map()
  const storage = () => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, val) => values.set(key, val),
  })
  assert.equal(hasCompletedOnboarding(storage), false)
  assert.equal(hasSeenGestureHint(storage), false)
  markOnboardingCompleted(storage)
  markGestureHintSeen(storage)
  assert.equal(values.get(ONBOARDING_STORAGE_KEY), '1')
  assert.equal(values.get(GESTURE_HINT_STORAGE_KEY), '1')
  assert.equal(hasCompletedOnboarding(storage), true)
  assert.equal(hasSeenGestureHint(storage), true)

  const blocked = () => { throw new Error('Storage disabled') }
  assert.equal(hasCompletedOnboarding(blocked), false)
  assert.equal(hasSeenGestureHint(blocked), false)
  assert.doesNotThrow(() => markOnboardingCompleted(blocked))
  assert.doesNotThrow(() => markGestureHintSeen(blocked))
})
