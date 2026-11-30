import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clipboardImage } from '../src/services/quickProblemImport.ts'

const file = (name, type) => new File(['test'], name, { type })
const item = value => ({ kind: 'file', type: value.type, getAsFile: () => value })

test('clipboard image selection keeps image priority even beside plain text and other files', () => {
  const image = file('题图.png', 'image/png')
  assert.equal(clipboardImage({ files: [file('题干.txt', 'text/plain'), image], items: [] }), image)
  assert.equal(clipboardImage({ files: [image], items: [item(file('other.jpg', 'image/jpeg'))] }), image)
})

test('clipboard items support screenshots and skip unreadable image entries', () => {
  const image = file('paste.webp', 'image/webp')
  const missing = { kind: 'file', type: 'image/png', getAsFile: () => null }
  assert.equal(clipboardImage({ files: [], items: [missing, item(image)] }), image)
})

test('plain text, LaTeX, empty and non-image clipboards are left to normal input pasting', () => {
  const text = file('problem.tex', 'text/plain')
  assert.equal(clipboardImage({ files: [text], items: [item(text)] }), null)
  assert.equal(clipboardImage({ files: [], items: [{ kind: 'string', type: 'text/plain' }] }), null)
  assert.equal(clipboardImage({ files: [], items: [] }), null)
})

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const director = source('src/components/DirectorPanel.tsx')
const modeling = source('src/components/ModelingPanel.tsx')
const app = source('src/App.tsx')
const actions = source('src/components/QuickProblemActions.tsx')

test('both input modes share quick actions and paste handling before their submit buttons', () => {
  for (const id of ['director-input', 'stage-input']) {
    const input = director.slice(director.indexOf('<input id="' + id + '"')).split('</form>')[0]
    assert.ok(input.includes('onPaste={pasteProblemImage}'))
    assert.ok(input.indexOf('<QuickProblemActions') < input.indexOf('type="submit"'))
    assert.match(input, /session.*mode.*modeling.*open/)
  }
  assert.match(director, /if \(!image\) return\s+event.preventDefault\(\)/)
  assert.ok(director.includes('hidden={teacher ? !modeling : !showProblem}'))
})

test('queued imports reuse the existing pipeline and survive StrictMode effect replay', () => {
  assert.match(modeling, /void importFile\(request.file\)\s+onConsumeImport\(request.id\)/)
  assert.ok(modeling.includes('setTimeout(() => consumeQueuedImport(queuedImport), 0)'))
  assert.ok(modeling.includes('return () => window.clearTimeout(timer)'))
  assert.ok(app.includes('current?.id === id ? null : current'))
  assert.ok(app.includes('setQueuedImport({ id: ++importSequence.current, file })'))
  assert.ok(modeling.includes('className="import-problem-button" onClick={() => fileInput.current?.click()}'))
  assert.doesNotMatch(actions, /requestProblemExtraction|prepareProblemImage|requestProblem\(/)
})

test('new problem opens a fresh focused editor; quick import expands the student problem region', () => {
  const quickImport = app.split('function quickImportImage')[1].split('function quickNewProblem')[0]
  const quickNew = app.split('function quickNewProblem')[1].split('function changeMode')[0]
  for (const action of [quickImport, quickNew]) {
    assert.ok(action.includes("chooseWorkspace('modeling')"))
    assert.ok(action.includes('setPanelOpen(true)'))
    assert.ok(action.includes('expanded: true'))
  }
  assert.ok(quickNew.includes("setDraft({ text: '', expanded: true })"))
  assert.ok(quickNew.includes('setEditorRevision(editorRevision + 1)'))
  assert.ok(quickNew.includes('setEditorFocusRevision(editorRevision + 1)'))
  assert.ok(modeling.includes('if (focusEditor) editor.current?.focus'))
})

test('the nonmodal quick dialog has keyboard dismissal, focus return and image-only selection', () => {
  assert.ok(actions.includes('aria-label="导入或新建题目" aria-expanded={expanded}'))
  assert.ok(actions.includes('role="dialog" aria-labelledby="quick-problem-title"'))
  assert.ok(actions.includes('accept="image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp"'))
  assert.ok(actions.includes("event.currentTarget.value = ''"))
  for (const event of ['pointerdown', 'focusin', 'keydown']) {
    assert.ok(actions.includes("addEventListener('" + event + "'"))
    assert.ok(actions.includes("removeEventListener('" + event + "'"))
  }
  assert.ok(actions.includes('trigger.current?.focus({ preventScroll: true })'))
})
